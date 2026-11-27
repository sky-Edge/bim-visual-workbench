/**
 * DWG / DXF 读图。
 *
 * DWG 走 @node-projects/acad-ts（MIT，纯 TS，支持 AC1009～AC1032），
 * 直接解二进制，不依赖 ODA、不依赖本机 CAD。
 * 图块引用（INSERT）在这里就展开成世界坐标，后面不用再管块。
 *
 * 入参是 { name, data } 而不是浏览器 File —— 主进程、渲染进程、单测都能调。
 */

import { DwgReader, DxfReader } from '@node-projects/acad-ts'
import type { DrawOpen, DrawShape, DrawText, Drawing, LayerStat, Pt, UnitChoice } from './types'
import { UNIT_SCALE } from './types'

const MAX_SHAPES = 12000
const MAX_OPENS = 14000
/**
 * 每层散线配额。总上限只有一万多条，如果按实体顺序截断，
 * 排在前面的图层会吃掉全部额度，后面的图层在预览里一片空白。
 * 按层给配额，保证每一层都能看见一点，够判断"这层画的是什么"。
 */
const PER_LAYER_OPENS = 420
/** 点位总量与每层配额：点很小，可以多放一些 */
const MAX_POINTS = 30000
const PER_LAYER_POINTS = 3000
const MAX_TEXTS = 5000
const MAX_ENTITIES = 200000

type Mat = [number, number, number, number, number, number] // a b c d e f

const IDENTITY: Mat = [1, 0, 0, 1, 0, 0]

function applyMat(p: Pt, m: Mat): Pt {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] }
}

function mulMat(parent: Mat, m: Mat): Mat {
  return [
    parent[0] * m[0] + parent[2] * m[1],
    parent[1] * m[0] + parent[3] * m[1],
    parent[0] * m[2] + parent[2] * m[3],
    parent[1] * m[2] + parent[3] * m[3],
    parent[0] * m[4] + parent[2] * m[5] + parent[4],
    parent[1] * m[4] + parent[3] * m[5] + parent[5],
  ]
}

/** 块引用的局部矩阵：先减块基点，再缩放旋转，最后平移到插入点 */
function insertMatrix(
  ins: Pt,
  rot: number,
  sx: number,
  sy: number,
  base: Pt,
): Mat {
  const c = Math.cos(rot)
  const s = Math.sin(rot)
  const a = c * sx
  const b = s * sx
  const cc = -s * sy
  const d = c * sy
  return [a, b, cc, d, ins.x - (a * base.x + cc * base.y), ins.y - (b * base.x + d * base.y)]
}

function shoelace(pts: Pt[]): number {
  let s = 0
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]
    const q = pts[(i + 1) % pts.length]
    s += p.x * q.y - q.x * p.y
  }
  return Math.abs(s) / 2
}

function bboxOf(pts: Pt[]): [number, number, number, number] {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const p of pts) {
    if (p.x < x0) x0 = p.x
    if (p.y < y0) y0 = p.y
    if (p.x > x1) x1 = p.x
    if (p.y > y1) y1 = p.y
  }
  return [x0, y0, x1, y1]
}

/** 去掉相邻重复点（闭合多段线末点常与首点重合） */
function dedupe(pts: Pt[]): Pt[] {
  const out: Pt[] = []
  for (const p of pts) {
    const last = out[out.length - 1]
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 1e-9) out.push(p)
  }
  if (out.length > 2) {
    const a = out[0]
    const b = out[out.length - 1]
    if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-9) out.pop()
  }
  return out
}

/** Ramer–Douglas–Peucker 简化，只对点数很多的轮廓用 */
export function simplify(pts: Pt[], eps: number): Pt[] {
  if (pts.length <= 4 || eps <= 0) return pts
  const keep = new Uint8Array(pts.length)
  keep[0] = 1
  keep[pts.length - 1] = 1
  const stack: [number, number][] = [[0, pts.length - 1]]
  while (stack.length) {
    const [i0, i1] = stack.pop()!
    let maxD = 0
    let idx = -1
    const a = pts[i0]
    const b = pts[i1]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len = Math.hypot(dx, dy) || 1
    for (let i = i0 + 1; i < i1; i++) {
      const p = pts[i]
      const d = Math.abs(dy * (p.x - a.x) - dx * (p.y - a.y)) / len
      if (d > maxD) {
        maxD = d
        idx = i
      }
    }
    if (maxD > eps && idx > 0) {
      keep[idx] = 1
      stack.push([i0, idx], [idx, i1])
    }
  }
  const out: Pt[] = []
  for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i])
  return out.length >= 3 ? out : pts
}

export interface ParseStage {
  (stage: string, progress: number): void
}

export interface DrawingInput {
  /** 文件名，用来在扩展名判断格式 */
  name: string
  /** 文件内容 */
  data: ArrayBuffer | Uint8Array
}

export async function readDrawing(input: DrawingInput, onStage?: ParseStage): Promise<Drawing> {
  const t0 = performance.now()
  onStage?.('读取文件', 0.02)
  // 统一成独立的 ArrayBuffer：Uint8Array 的 buffer 可能是 SharedArrayBuffer，
  // 解析库只认 ArrayBuffer，拷一份最省心（文件就几百 KB）
  let buf: ArrayBuffer
  if (input.data instanceof Uint8Array) {
    buf = new ArrayBuffer(input.data.byteLength)
    new Uint8Array(buf).set(input.data)
  } else {
    buf = input.data
  }
  const file = { name: input.name, size: buf.byteLength }
  const head = new Uint8Array(buf.slice(0, 6))
  const magic = String.fromCharCode(...head)
  const isDwg = magic.startsWith('AC10') || magic.startsWith('AC1')
  const isDxfText = magic.startsWith('0\nSECT') || magic.startsWith('  0')

  onStage?.(isDwg ? '解析 DWG 二进制' : '解析 DXF 文本', 0.08)

  let doc: unknown
  try {
    if (isDwg) {
      doc = DwgReader.readFromStream(buf, () => undefined)
    } else if (isDxfText || input.name.toLowerCase().endsWith('.dxf')) {
      doc = DxfReader.readFromStream(new Uint8Array(buf), () => undefined)
    } else {
      throw new Error('既不是 DWG 也不是 DXF')
    }
  } catch (err) {
    throw new Error(
      `图纸打不开：${(err as Error).message}。如果是天正加密图纸，请在 CAD 里另存为 DXF 后再试。`,
    )
  }

  const d = doc as {
    header?: { version?: number; insUnits?: number }
    modelSpace?: { entities: Iterable<unknown> }
  }
  if (!d.modelSpace) throw new Error('这张图纸没有模型空间内容（可能只有布局/图纸空间）')

  // 采样点用于稳健范围（CAD 里常有飞出去的杂点，把图幅撑到几十公里）
  const sampleX: number[] = []
  const sampleY: number[] = []
  let sampleTick = 0
  const sample = (p: Pt) => {
    if ((sampleTick++ & 7) !== 0) return
    if (sampleX.length >= 60000) return
    sampleX.push(p.x)
    sampleY.push(p.y)
  }

  const layers = new Map<string, LayerStat>()
  const openCount = new Map<string, number>()
  const pointCount = new Map<string, number>()
  /** 该层还能不能再放散线 */
  const canOpen = (layer: string) => {
    if (opens.length >= MAX_OPENS) return false
    return (openCount.get(layer) ?? 0) < PER_LAYER_OPENS
  }
  const countOpen = (layer: string) => openCount.set(layer, (openCount.get(layer) ?? 0) + 1)
  const shapes: DrawShape[] = []
  const opens: DrawOpen[] = []
  const points: { layer: string; at: Pt }[] = []
  const texts: DrawText[] = []
  let entityCount = 0
  let expanded = 0
  let skipped = 0
  const warnings: string[] = []

  const layerOf = (e: Record<string, unknown>, parentLayer?: string): string => {
    const l = (e.layer as { name?: string } | undefined)?.name
    if (!l || l === '0') return parentLayer || l || '0'
    return l
  }

  const stat = (name: string): LayerStat => {
    let s = layers.get(name)
    if (!s) {
      s = {
        name,
        entities: 0,
        closedPolys: 0,
        openPolys: 0,
        lines: 0,
        hatches: 0,
        circles: 0,
        texts: 0,
        inserts: 0,
        bbox: null,
      }
      layers.set(name, s)
    }
    return s
  }

  const growBox = (s: LayerStat, b: [number, number, number, number]) => {
    if (!s.bbox) s.bbox = [...b]
    else {
      s.bbox[0] = Math.min(s.bbox[0], b[0])
      s.bbox[1] = Math.min(s.bbox[1], b[1])
      s.bbox[2] = Math.max(s.bbox[2], b[2])
      s.bbox[3] = Math.max(s.bbox[3], b[3])
    }
  }

  const pushShape = (s: DrawShape) => {
    if (shapes.length >= MAX_SHAPES) {
      skipped++
      return
    }
    shapes.push(s)
  }

  const walk = (entities: Iterable<unknown>, m: Mat, parentLayer: string | undefined, depth: number) => {
    if (depth > 4) return
    for (const raw of entities) {
      if (expanded >= MAX_ENTITIES) return
      const e = raw as Record<string, unknown> & { objectName?: string }
      const kind = (e.objectName as string) || (e.constructor as { name?: string })?.name || ''
      const layer = layerOf(e, parentLayer)
      const st = stat(layer)
      st.entities++
      expanded++

      if (kind === 'INSERT') {
        st.inserts++
        const ins = e as unknown as {
          block: { blockEntity?: { basePoint?: { x: number; y: number } }; entities?: Iterable<unknown> } | null
          insertPoint: { x: number; y: number }
          rotation: number
          xScale: number
          yScale: number
        }
        if (!ins.block?.entities) continue
        const bp = ins.block.blockEntity?.basePoint
        const child = mulMat(
          m,
          insertMatrix(
            { x: ins.insertPoint.x, y: ins.insertPoint.y },
            ins.rotation || 0,
            ins.xScale || 1,
            ins.yScale || 1,
            { x: bp?.x ?? 0, y: bp?.y ?? 0 },
          ),
        )
        walk(ins.block.entities, child, layer, depth + 1)
        continue
      }

      if (kind === 'LWPOLYLINE' || kind === 'POLYLINE') {
        const pl = e as unknown as {
          isClosed: boolean
          getPoints: (p?: number) => { x: number; y: number }[]
          vertices?: { location: { x: number; y: number } }[]
        }
        let pts: Pt[] = []
        try {
          pts = (pl.getPoints?.(0.6) ?? []).map((p) => applyMat({ x: p.x, y: p.y }, m))
        } catch {
          pts = (pl.vertices ?? []).map((v) => applyMat({ x: v.location.x, y: v.location.y }, m))
        }
        pts = dedupe(pts)
        if (pts.length < 2) continue
        for (const q of pts) sample(q)
        const b = bboxOf(pts)
        growBox(st, b)
        if (pl.isClosed && pts.length >= 3) {
          st.closedPolys++
          const eps = Math.hypot(b[2] - b[0], b[3] - b[1]) * 0.0015
          const simp = simplify(pts, eps)
          if (!st.polySizes) st.polySizes = []
          if (st.polySizes.length < 400) {
            st.polySizes.push([Math.abs(shoelace(simp)), Math.max(b[2] - b[0], b[3] - b[1])])
          }
          pushShape({
            id: shapes.length,
            layer,
            kind: 'poly',
            pts: simp,
            area: shoelace(simp),
            bbox: bboxOf(simp),
          })
        } else {
          st.openPolys++
          if (canOpen(layer)) {
            opens.push({ id: opens.length, layer, pts })
            countOpen(layer)
          }
        }
        continue
      }

      if (kind === 'HATCH') {
        const h = e as unknown as { paths?: { getPoints: (p?: number) => { x: number; y: number }[] }[] }
        st.hatches++
        for (const path of h.paths ?? []) {
          let pts: Pt[] = []
          try {
            pts = (path.getPoints?.(0.6) ?? []).map((p) => applyMat({ x: p.x, y: p.y }, m))
          } catch {
            continue
          }
          pts = dedupe(pts)
          if (pts.length < 3) continue
          const b = bboxOf(pts)
          growBox(st, b)
          for (const q of pts) sample(q)
          const eps = Math.hypot(b[2] - b[0], b[3] - b[1]) * 0.0015
          const simp = simplify(pts, eps)
          pushShape({
            id: shapes.length,
            layer,
            kind: 'poly',
            pts: simp,
            area: shoelace(simp),
            bbox: bboxOf(simp),
            fromHatch: true,
          })
        }
        continue
      }

      if (kind === 'CIRCLE') {
        const c = e as unknown as { center: { x: number; y: number }; radius: number }
        const center = applyMat({ x: c.center.x, y: c.center.y }, m)
        const sx = Math.hypot(m[0], m[1])
        const sy = Math.hypot(m[2], m[3])
        const r = c.radius * ((sx + sy) / 2)
        st.circles++
        if (!st.radii) st.radii = []
        if (st.radii.length < 400) {
          const rr = (e as unknown as { radius?: number }).radius
          if (typeof rr === 'number' && rr > 0) st.radii.push(rr)
        }
        const b: [number, number, number, number] = [center.x - r, center.y - r, center.x + r, center.y + r]
        growBox(st, b)
        pushShape({ id: shapes.length, layer, kind: 'circle', pts: [], center, r, area: Math.PI * r * r, bbox: b })
        continue
      }

      if (kind === 'POINT') {
        const pe = e as unknown as { location?: { x: number; y: number } }
        const loc = pe.location
        if (loc) {
          const a = applyMat({ x: loc.x, y: loc.y }, m)
          st.points = (st.points ?? 0) + 1
          growBox(st, [a.x, a.y, a.x, a.y])
          const n = pointCount.get(layer) ?? 0
          if (points.length < MAX_POINTS && n < PER_LAYER_POINTS) {
            points.push({ layer, at: a })
            pointCount.set(layer, n + 1)
          }
        }
        continue
      }

      if (kind === 'LINE') {
        const l = e as unknown as {
          startPoint: { x: number; y: number }
          endPoint: { x: number; y: number }
        }
        const a = applyMat({ x: l.startPoint.x, y: l.startPoint.y }, m)
        const b = applyMat({ x: l.endPoint.x, y: l.endPoint.y }, m)
        sample(a)
        sample(b)
        st.lines++
        growBox(st, [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)])
        if (canOpen(layer)) {
          opens.push({ id: opens.length, layer, pts: [a, b] })
          countOpen(layer)
        }
        continue
      }

      if (kind === 'TEXT' || kind === 'MTEXT') {
        const t = e as unknown as {
          value?: string
          plainText?: string
          insertPoint?: { x: number; y: number }
          height?: number
        }
        st.texts++
        const txt = (t.plainText ?? t.value ?? '').replace(/\\P/g, ' ').trim()
        if (txt && texts.length < MAX_TEXTS && t.insertPoint) {
          texts.push({
            layer,
            text: txt.slice(0, 120),
            at: applyMat({ x: t.insertPoint.x, y: t.insertPoint.y }, m),
            h: t.height ?? 1,
          })
        }
        continue
      }

      if (kind === 'SOLID' || kind === 'POINT' || kind === 'ARC' || kind === 'DIMENSION') {
        continue
      }

      // 天正 / 第三方自定义对象
      if (kind === 'PROXYENTITY' || kind === 'MULTILEADER' || kind === 'IMAGE' || kind === 'WIPEOUT') {
        skipped++
        continue
      }
    }
  }

  onStage?.(`解析 ${entityCount} 个实体`, 0.35)
  walk(d.modelSpace.entities, IDENTITY, undefined, 0)
  entityCount = expanded

  if (!shapes.length && !opens.length && !points.length) {
    throw new Error('图纸里没有可用的图形（只有文字或图片），无法翻模')
  }

  let bbox: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const s of layers.values()) {
    if (!s.bbox) continue
    bbox[0] = Math.min(bbox[0], s.bbox[0])
    bbox[1] = Math.min(bbox[1], s.bbox[1])
    bbox[2] = Math.max(bbox[2], s.bbox[2])
    bbox[3] = Math.max(bbox[3], s.bbox[3])
  }
  if (!isFinite(bbox[0])) bbox = [0, 0, 100, 100]

  // 稳健范围：2%–98% 分位，剔掉飞点
  const pct = (arr: number[], q: number) => {
    if (!arr.length) return 0
    const a = [...arr].sort((x, y) => x - y)
    return a[Math.min(a.length - 1, Math.max(0, Math.floor(a.length * q)))]
  }
  let core: [number, number, number, number] = [...bbox]
  if (sampleX.length > 200) {
    core = [pct(sampleX, 0.02), pct(sampleY, 0.02), pct(sampleX, 0.98), pct(sampleY, 0.98)]
    // 分位范围退化时退回全幅
    if (!(core[2] - core[0] > 0) || !(core[3] - core[1] > 0)) core = [...bbox]
  }

  const w = core[2] - core[0]
  const h = core[3] - core[1]
  const sizeM = {
    m: { w: w * UNIT_SCALE.m, h: h * UNIT_SCALE.m },
    mm: { w: w * UNIT_SCALE.mm, h: h * UNIT_SCALE.mm },
    cm: { w: w * UNIT_SCALE.cm, h: h * UNIT_SCALE.cm },
  }

  // 单位推断：不猜 INSUNITS（国内图纸经常不设），按整幅图尺度倒推
  const maxD = Math.max(w, h)
  let guessUnit: UnitChoice = 'mm'
  let reason = ''
  for (const u of ['m', 'mm', 'cm'] as UnitChoice[]) {
    const dm = maxD * UNIT_SCALE[u]
    if (dm >= 8 && dm <= 12000) {
      guessUnit = u
      reason = `整幅图按「${u === 'm' ? '米' : u === 'mm' ? '毫米' : '厘米'}」解释为 ${dm.toFixed(1)} m 见方，落在常规工点尺度内`
      break
    }
  }
  if (!reason) {
    guessUnit = 'mm'
    reason = `整幅图 ${maxD.toFixed(0)} 个图形单位，按三种单位都超出常规工点尺度，暂按毫米处理，务必核对`
  }

  if (skipped > 0) warnings.push(`${skipped} 个自定义对象（天正/代理实体/图片）未解析，如需翻模请在 CAD 里炸开后再导出`)
  if (shapes.length >= MAX_SHAPES) warnings.push(`闭合轮廓超过 ${MAX_SHAPES} 个，已截断，建议分图层分批翻模`)
  if (expanded >= MAX_ENTITIES) warnings.push('实体数超过解析上限，已截断')
  if (!shapes.length) warnings.push('没有识别到闭合轮廓，只能用未闭合线串接或手工补线')

  onStage?.('统计图层', 0.9)

  return {
    fileName: file.name,
    fileSize: file.size,
    format: isDwg ? 'dwg' : 'dxf',
    version: versionName(d.header?.version),
    bbox,
    core,
    layers: [...layers.values()].sort((a, b) => b.entities - a.entities),
    shapes,
    opens,
    points,
    texts,
    entityCount,
    expandedCount: expanded,
    parseMs: Math.round(performance.now() - t0),
    sizeM,
    guess: { unit: guessUnit, reason },
    warnings,
    layerNames: [...layers.keys()],
  }
}

function versionName(v?: number): string {
  const map: Record<number, string> = {
    1: 'R1.1',
    2: 'R1.2',
    3: 'R1.3',
    4: 'R1.4',
    5: 'R2.0',
    6: 'R2.1',
    7: 'R2.2',
    8: 'R2.5',
    9: 'R2.6',
    10: 'R9',
    11: 'R10',
    12: 'R11/R12',
    13: 'R13',
    14: 'R14',
    15: '2000',
    16: '2004',
    17: '2007',
    18: '2010',
    19: '2013',
    20: '2018',
    21: '2018',
    24: '2018',
    25: '2018',
    26: '2018',
    27: '2018',
    28: '2018',
    29: '2018',
    30: '2018',
    31: '2018',
    32: '2018',
    33: '2018',
  }
  return v !== undefined ? `DWG ${map[v] ?? v}` : '未知版本'
}
