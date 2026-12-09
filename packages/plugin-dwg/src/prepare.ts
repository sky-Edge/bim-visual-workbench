/**
 * 翻模前的两道预处理：坐标归零、填充图案排除。
 *
 * 这两条不做，翻出来的东西是错的 —— 不是"差一点"，是不能看。
 */

import { pointInPolygon } from './triangulate.js'
import type { DrawShape, Drawing, Pt } from './types.js'

/* ---------------- 坐标归零 ---------------- */

/**
 * 真实图纸的坐标常在 50 万量级（大地坐标）。float32 在那个量级的分辨率只剩 3 cm，
 * 直接建模会抖、会穿插。翻模前整体平移到图幅中心。
 *
 * 原始原点记在返回值里，需要还原世界坐标时加回去。
 */
export function recenterDrawing(d: Drawing, origin?: Pt): { drawing: Drawing; origin: Pt } {
  const cx = origin?.x ?? (d.core[0] + d.core[2]) / 2
  const cy = origin?.y ?? (d.core[1] + d.core[3]) / 2

  const shiftPt = (p: Pt): Pt => ({ x: p.x - cx, y: p.y - cy })

  const shapes: DrawShape[] = d.shapes.map((s) => ({
    ...s,
    pts: s.pts.map(shiftPt),
    ...(s.holes ? { holes: s.holes.map((h) => h.map(shiftPt)) } : {}),
    ...(s.center ? { center: shiftPt(s.center) } : {}),
    bbox: [s.bbox[0] - cx, s.bbox[1] - cy, s.bbox[2] - cx, s.bbox[3] - cy],
  }))

  const shiftBbox = (b: [number, number, number, number]): [number, number, number, number] => [
    b[0] - cx,
    b[1] - cy,
    b[2] - cx,
    b[3] - cy,
  ]

  return {
    origin: { x: cx, y: cy },
    drawing: {
      ...d,
      bbox: shiftBbox(d.bbox),
      core: shiftBbox(d.core),
      shapes,
      opens: d.opens.map((o) => ({ ...o, pts: o.pts.map(shiftPt) })),
      points: d.points.map((p) => ({ ...p, at: shiftPt(p.at) })),
      texts: d.texts.map((t) => ({ ...t, at: shiftPt(t.at) })),
      layers: d.layers.map((l) => ({ ...l, bbox: l.bbox ? shiftBbox(l.bbox) : null })),
    },
  }
}

/* ---------------- 填充图案识别 ---------------- */

export interface HatchSuspect {
  layer: string
  /** 该层闭合轮廓数 */
  count: number
  /** 等效边长中位数（米） */
  medianEdge: number
  /** 尺寸一致性：(P90 - P10) / 中位。越小越像图案 */
  spread: number
  /** 判定依据 */
  reason: string
}

/** 一行里 ≥ 这么多轮廓才开始怀疑是填充图案 */
const MIN_COUNT = 40
/** 尺寸离散度低于这个值就认为"全一样大" */
const MAX_SPREAD = 0.06

function edgesOf(shapes: DrawShape[]): number[] {
  return shapes.map((s) => Math.sqrt(Math.max(0, s.area)))
}

function quantile(a: number[], p: number): number {
  if (!a.length) return 0
  const s = [...a].sort((x, y) => x - y)
  return s[Math.min(s.length - 1, Math.floor(s.length * p))]
}

/**
 * 找出疑似填充图案的图层。
 *
 * 真实案例：某张图的「垫石轴线」层有 489 个边长全为 0.77 m 的方块，
 * 这是 HATCH 边界，不是构件。不排除的话翻出来是 489 个小方块铺满地面。
 */
export function detectHatchLayers(d: Drawing): HatchSuspect[] {
  const byLayer = new Map<string, DrawShape[]>()
  for (const s of d.shapes) {
    const arr = byLayer.get(s.layer) ?? []
    arr.push(s)
    byLayer.set(s.layer, arr)
  }

  const out: HatchSuspect[] = []
  for (const [layer, arr] of byLayer) {
    const n = arr.length
    const edges = edgesOf(arr)
    const med = quantile(edges, 0.5)
    const p10 = quantile(edges, 0.1)
    const p90 = quantile(edges, 0.9)
    const spread = med > 1e-9 ? (p90 - p10) / med : 1

    // 图层名字本身就是线索
    const nameHint = /轴线|填充|图案|hatch|填充|grid/i.test(layer)
    const sizeSuspect = n >= MIN_COUNT && spread <= MAX_SPREAD

    if (nameHint || sizeSuspect) {
      const reasons: string[] = []
      if (nameHint) reasons.push('图层名含「轴线/填充/图案」')
      if (sizeSuspect) reasons.push(`${n} 个轮廓，尺寸离散度仅 ${(spread * 100).toFixed(1)}%`)
      out.push({
        layer,
        count: n,
        medianEdge: med,
        spread,
        reason: reasons.join('；'),
      })
    }
  }
  return out.sort((a, b) => b.count - a.count)
}

/** 从图纸里剔除指定图层的轮廓，返回新图纸（不改原对象） */
export function dropLayers(d: Drawing, layers: Iterable<string>): Drawing {
  const drop = new Set(layers)
  if (!drop.size) return d
  const shapes = d.shapes.filter((s) => !drop.has(s.layer))
  const opens = d.opens.filter((o) => !drop.has(o.layer))
  const kept = new Set(d.shapes.map((s) => s.layer))
  return {
    ...d,
    shapes,
    opens,
    layers: d.layers.filter((l) => kept.has(l.name) || !drop.has(l.name)),
  }
}

/** 只留这些图层的轮廓（白名单，翻模时用） */
export function keepLayers(d: Drawing, layers: Iterable<string>): Drawing {
  const keep = new Set(layers)
  if (!keep.size) return d
  return {
    ...d,
    shapes: d.shapes.filter((s) => keep.has(s.layer)),
    opens: d.opens.filter((o) => keep.has(o.layer)),
  }
}

/** 按矩形裁掉范围外的轮廓（图纸坐标，需在 recenter 之前调用） */
export function clipToRect(d: Drawing, rect: [number, number, number, number]): Drawing {
  const [x0, y0, x1, y1] = rect
  const inside = (s: DrawShape): boolean => {
    const cx = (s.bbox[0] + s.bbox[2]) / 2
    const cy = (s.bbox[1] + s.bbox[3]) / 2
    return cx >= Math.min(x0, x1) && cx <= Math.max(x0, x1) && cy >= Math.min(y0, y1) && cy <= Math.max(y0, y1)
  }
  return { ...d, shapes: d.shapes.filter(inside), opens: d.opens.filter((o) => o.pts.some((p) => p.x >= Math.min(x0, x1) && p.x <= Math.max(x0, x1) && p.y >= Math.min(y0, y1) && p.y <= Math.max(y0, y1))) }
}

/** 轮廓 A 的包围盒是否完全包住轮廓 B */
function bboxContains(outer: [number, number, number, number], inner: [number, number, number, number], eps = 1e-6): boolean {
  return (
    inner[0] >= outer[0] - eps &&
    inner[1] >= outer[1] - eps &&
    inner[2] <= outer[2] + eps &&
    inner[3] <= outer[3] + eps
  )
}

/**
 * 识别同图层内的带洞轮廓（例如空心涵洞、箱体截面、空心墩）：
 * 面积较小的闭合多边形若全部顶点落在较大轮廓内，则作为内环挂到其最近父轮廓的 holes；
 * 奇偶嵌套时（洞中的实心岛）保持独立外轮廓，不误吞。
 */
export function groupHoles(d: Drawing): Drawing {
  const byLayer = new Map<string, DrawShape[]>()
  for (const s of d.shapes) {
    const arr = byLayer.get(s.layer) ?? []
    arr.push(s)
    byLayer.set(s.layer, arr)
  }

  const resultShapes: DrawShape[] = []
  let mergedAny = false

  for (const [, list] of byLayer) {
    const circles = list.filter((s) => s.kind === 'circle')
    const polys = list.filter((s) => s.kind === 'poly' && s.pts.length >= 3).sort((a, b) => b.area - a.area)
    resultShapes.push(...circles)
    if (polys.length <= 1) {
      resultShapes.push(...polys)
      continue
    }

    // 计算每个多边形的直接父级（包含它的最小面积轮廓）与嵌套深度
    const parentIdx = new Array<number>(polys.length).fill(-1)
    for (let i = 1; i < polys.length; i++) {
      const child = polys[i]
      // 倒序找面积比自己大的最小包含者
      for (let j = i - 1; j >= 0; j--) {
        const cand = polys[j]
        if (cand.area <= child.area * 1.01) continue
        if (!bboxContains(cand.bbox, child.bbox)) continue
        const sample = child.pts[0]
        if (pointInPolygon(sample, cand.pts) && child.pts.every((pt) => pointInPolygon(pt, cand.pts))) {
          parentIdx[i] = j
          break
        }
      }
    }

    const depthOf = (i: number): number => {
      let dep = 0
      let cur = parentIdx[i]
      while (cur >= 0) {
        dep++
        cur = parentIdx[cur]
      }
      return dep
    }

    const holesMap = new Map<number, Pt[][]>()
    const consumedAsHole = new Set<number>()
    for (let i = 0; i < polys.length; i++) {
      const dep = depthOf(i)
      // 奇数层（1, 3...）是直接父级的内洞；偶数层（0, 2...）是独立外轮廓（含洞中岛）
      if (dep % 2 === 1) {
        const p = parentIdx[i]
        const arr = holesMap.get(p) ?? []
        arr.push(polys[i].pts)
        holesMap.set(p, arr)
        consumedAsHole.add(i)
        mergedAny = true
      }
    }

    for (let i = 0; i < polys.length; i++) {
      if (consumedAsHole.has(i)) continue
      const holes = holesMap.get(i)
      if (holes?.length) {
        const holeArea = holes.reduce((acc, h) => acc + Math.abs(signedAreaOf(h)), 0)
        resultShapes.push({
          ...polys[i],
          holes: [...(polys[i].holes ?? []), ...holes],
          area: Math.max(1e-9, polys[i].area - holeArea),
        })
      } else {
        resultShapes.push(polys[i])
      }
    }
  }

  return mergedAny ? { ...d, shapes: resultShapes } : d
}

function signedAreaOf(pts: Pt[]): number {
  let s = 0
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    s += a.x * b.y - b.x * a.y
  }
  return s / 2
}
