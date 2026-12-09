/**
 * 桥梁结构变标高引擎：
 * 1. 空间聚墩 + 桥轴线主方向（PCA）排序 + 就近抓取图面墩号
 * 2. Excel / TSV / CSV 标高表智能解析与墩位匹配
 * 3. 纵坡 / 变坡控制点沿线插值
 * 4. 同墩构件（垫层 / 桩基 / 承台 / 墩柱）上下自动咬合解析器
 *
 * 全纯函数，零外部依赖，可在 Node 单测与渲染进程直接调用。
 */

import type { Quat } from '@bimvz/core-types'
import type { DrawShape, Drawing, Pt } from './types.js'

/** 单个 CAD 轮廓的精细工程参数覆写（在可视化平面图点选构件直接填写，优先级最高） */
export interface ShapeParamOverride {
  /** 底标高（米） */
  baseY?: number
  /** 顶标高（米）；若同时给了 baseY 则反算高度，若未给 baseY 则由 topY - height 反算底标高 */
  topY?: number
  /** 高度 / 厚度 / 桩长（米） */
  height?: number
  /** 横坡（百分比，如 2 表示 +2%，沿构件横向倾斜） */
  crossSlopePct?: number
  /** 纵坡（百分比，如 1.5 表示 +1.5%，沿桥轴线/构件纵向倾斜） */
  longSlopePct?: number
  /** 备注或自定义名称（如 "12#盖梁"） */
  note?: string
}

/**
 * 合成构件的三维旋转四元数：先绕 Y 轴偏航 yaw，再施加纵坡（绕局部 Z）与横坡（绕局部 X）。
 * 坡度用工程百分比传入（如 2 表示 2%，倾角 atan(0.02)）。
 */
export function slopeRotationQuat(yawRad: number, crossSlopePct = 0, longSlopePct = 0): Quat {
  const rx = Math.atan((crossSlopePct || 0) / 100)
  const rz = Math.atan((longSlopePct || 0) / 100)
  // 按 Y-X-Z 内旋顺序（Three.js Euler 'YXZ'）合成四元数：先摆正桥向 yaw，再加横坡/纵坡
  const cy = Math.cos(yawRad * 0.5)
  const sy = Math.sin(yawRad * 0.5)
  const cx = Math.cos(rx * 0.5)
  const sx = Math.sin(rx * 0.5)
  const cz = Math.cos(rz * 0.5)
  const sz = Math.sin(rz * 0.5)
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz,
  ]
}

/** 构件在桥梁竖向咬合体系中的结构角色 */
export type StructuralRole = 'pile' | 'cushion' | 'pileCap' | 'pierShaft' | 'other'

/** 墩号命名来源：原图直接墩号 / 桩位名前缀投票 / 用户手动框选 / 沿线顺序兜底 */
export type PierLabelSource = 'direct' | 'pile-vote' | 'manual' | 'auto'

/**
 * 判断某结构物在工程上是否具有横坡/纵坡概念。
 * 桩基、承台、垫层、基础、钢板桩、竖直墩柱普遍无横纵坡，界面不展示坡度项以避免误导；
 * 盖梁、箱梁、T梁、桥面板、铺装、护栏等上部/梁底支承构件才展示横纵坡。
 */
export function supportsSlopeForRole(
  layerName: string,
  role?: StructuralRole,
  componentKind?: string
): boolean {
  if (
    componentKind === 'pile' ||
    componentKind === 'pileCap' ||
    componentKind === 'pierShaft' ||
    componentKind === 'footing' ||
    componentKind === 'column'
  ) {
    return false
  }
  if (role === 'pile' || role === 'pileCap' || role === 'cushion' || role === 'pierShaft') {
    return false
  }
  if (/桩基|桩位|灌注桩|钻孔桩|钢板桩|承台|垫层|基础|墩柱|墩身/.test(layerName) && !/盖梁|帽/.test(layerName)) {
    return false
  }
  return true
}

/** 自动空间聚类得到的一座墩台 */
export interface PierCluster {
  id: string
  /** 沿桥轴线从起点到终点的排序序号（0 开始） */
  index: number
  /** 识别到的图面墩号或默认编号（如 0#台、1#墩） */
  label: string
  /** 墩号来源，便于用户判断可信度 */
  labelSource: PierLabelSource
  /** 聚墩中心（当前图纸单位，通常为米） */
  center: Pt
  /** 聚墩联合二维包围盒 [minX, minY, maxX, maxY]（图纸单位，用于平面预览高亮） */
  bbox: [number, number, number, number]
  /** 沿桥轴线距首墩的距离（米） */
  stationM: number
  /** 距上一座墩的跨径（米），首墩为 null */
  spanFromPrevM: number | null
  /** 沿桥轴线的归一化位置 0..1 */
  ratio: number
  /** 该墩周边抓到的原始图纸文字（如桩号、墩号、桩位名），供用户核对图纸 */
  nearbyTexts: string[]
  /** 属于本墩的所有轮廓 id */
  shapeIds: number[]
  /** 各图层在本墩的轮廓数量统计 */
  counts: Record<string, number>
}

/** 单个墩台的标高与尺寸配置（全部以米为单位） */
export interface PierElevationSpec {
  /** 对应的 PierCluster.id（或按 label 匹配） */
  pierId?: string
  label: string
  /** 承台底标高（米），整座墩的竖向基准 */
  capBaseY: number
  /** 承台厚度（米） */
  capHeight: number
  /** 墩身高度（米）；若同时填了 pierTopY 则优先按 pierTopY - 承台顶 反算 */
  pierHeight: number
  /** 可选：墩顶 / 盖梁底标高（米），填了会自动反算墩高，保证与梁底严密咬合 */
  pierTopY?: number
  /** 桩长（米）；若同时填了 pileBottomY 则优先按 承台底 - pileBottomY 反算 */
  pileLength: number
  /** 可选：桩底标高（米），填了会自动反算桩长 */
  pileBottomY?: number
  /** 垫层厚度（米），默认 0.2 */
  cushionHeight?: number
}

/** 解析 Excel 粘贴文本得到的一行原始标高记录 */
export interface ParsedElevationRow {
  label: string
  capBaseY?: number
  capTopY?: number
  capHeight?: number
  pierTopY?: number
  pierHeight?: number
  pileLength?: number
  pileBottomY?: number
  cushionHeight?: number
}

/** 纵坡沿线控制点 */
export interface GradeControlPoint {
  /** 沿桥轴线位置比例 0..1 */
  ratio: number
  /** 该位置的基准标高（米） */
  elevation: number
  label?: string
}

/** 桥轴线主方向描述 */
export interface BridgeAxis {
  origin: Pt
  /** 单位主轴方向向量 */
  dir: Pt
  /** 沿主轴总跨度（米） */
  length: number
  minProj: number
  maxProj: number
}

/** 轮廓中心点 */
export function shapeCenter(s: DrawShape): Pt {
  if (s.center) return s.center
  return { x: (s.bbox[0] + s.bbox[2]) / 2, y: (s.bbox[1] + s.bbox[3]) / 2 }
}

/** 根据图层名推断其在桥梁竖向咬合体系中的结构角色 */
export function guessStructuralRole(layerName: string, typeHint?: string): StructuralRole {
  if (typeHint === 'pile') return 'pile'
  if (typeHint === 'pileCap') return 'pileCap'
  if (typeHint === 'pierShaft') return 'pierShaft'
  if (/垫层/.test(layerName)) return 'cushion'
  if (/桩基|桩位|灌注桩|钻孔桩/.test(layerName) && !/钢板桩/.test(layerName)) return 'pile'
  if (/承台/.test(layerName)) return 'pileCap'
  if (/墩柱|墩身|桥墩/.test(layerName)) return 'pierShaft'
  return 'other'
}

/**
 * 通过 2D 主成分分析（PCA）拟合一组点的桥轴线主方向。
 * 方向规范化：优先指向 +X，若近似南北走向则指向 +Y。
 */
export function fitBridgeAxis(points: readonly Pt[]): BridgeAxis {
  if (!points.length) {
    return { origin: { x: 0, y: 0 }, dir: { x: 1, y: 0 }, length: 0, minProj: 0, maxProj: 0 }
  }
  let mx = 0
  let my = 0
  for (const p of points) {
    mx += p.x
    my += p.y
  }
  mx /= points.length
  my /= points.length

  let sxx = 0
  let syy = 0
  let sxy = 0
  for (const p of points) {
    const dx = p.x - mx
    const dy = p.y - my
    sxx += dx * dx
    syy += dy * dy
    sxy += dx * dy
  }

  let ux = 1
  let uy = 0
  if (Math.abs(sxy) > 1e-9 || Math.abs(sxx - syy) > 1e-9) {
    const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy)
    ux = Math.cos(theta)
    uy = Math.sin(theta)
  }
  if (ux < -1e-6 || (Math.abs(ux) <= 1e-6 && uy < 0)) {
    ux = -ux
    uy = -uy
  }

  let minProj = Infinity
  let maxProj = -Infinity
  for (const p of points) {
    const proj = (p.x - mx) * ux + (p.y - my) * uy
    if (proj < minProj) minProj = proj
    if (proj > maxProj) maxProj = proj
  }
  const length = Math.max(0, maxProj - minProj)
  return {
    origin: { x: mx + minProj * ux, y: my + minProj * uy },
    dir: { x: ux, y: uy },
    length,
    minProj,
    maxProj,
  }
}

/** 计算点在桥轴线上的投影距离（米）与归一化比例 0..1 */
export function projectOnAxis(p: Pt, axis: BridgeAxis): { stationM: number; ratio: number } {
  const stationM = (p.x - axis.origin.x) * axis.dir.x + (p.y - axis.origin.y) * axis.dir.y
  const ratio = axis.length > 1e-6 ? Math.min(1, Math.max(0, stationM / axis.length)) : 0
  return { stationM: Math.max(0, stationM), ratio }
}

/** 匹配工程图面常见墩号/台号文字（精确墩标签） */
const PIER_LABEL_RE =
  /^(?:[左右上下]幅?)?(?:[A-Za-z]?\d{1,3}[#＃号](?:桥?[墩台柱]|主墩|边墩|过渡墩)?|[Pp]\d{1,3}|[Zz]\d{1,3}|[Aa]\d{1,2}|[0-9]{1,3}号?[墩台])$/

/** 匹配桩位编号（如 12-1 / 12#-3 / P5-2 / Z3-4 / 左1-2），提取前缀作为墩号投票 */
const PILE_TAG_PREFIX_RE =
  /^((?:[左右上下]幅?)?(?:[A-Za-z]?\d{1,3}[#＃号]?))[-_—](\d{1,2}[#＃]?)$/

/** 两个二维包围盒之间的最小净距离（相交或包含时为 0） */
function bboxGap(
  a: [number, number, number, number],
  b: [number, number, number, number]
): number {
  const gx = Math.max(0, Math.max(a[0] - b[2], b[0] - a[2]))
  const gy = Math.max(0, Math.max(a[1] - b[3], b[1] - a[3]))
  return Math.hypot(gx, gy)
}

function unionBbox(boxes: readonly [number, number, number, number][]): [number, number, number, number] {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const b of boxes) {
    if (b[0] < x0) x0 = b[0]
    if (b[1] < y0) y0 = b[1]
    if (b[2] > x1) x1 = b[2]
    if (b[3] > y1) y1 = b[3]
  }
  return [x0, y0, x1, y1]
}

function pointToBboxGap(p: Pt, b: [number, number, number, number]): number {
  const gx = Math.max(0, Math.max(b[0] - p.x, p.x - b[2]))
  const gy = Math.max(0, Math.max(b[1] - p.y, p.y - b[3]))
  return Math.hypot(gx, gy)
}

export interface ClusterPiersOptions {
  /** 纵向断面容差（沿桥轴线方向，米），默认 8；兼容旧参数 radius */
  longitudinalRadius?: number
  /** 横向幅宽容差（垂直桥轴线方向，米，仅 mergeTwinDecks=true 生效），默认 32 */
  transverseRadius?: number
  /** 是否将同一桥跨断面的左右幅合并为同一座墩，默认 true */
  mergeTwinDecks?: boolean
  /**
   * 兼容旧参数：聚墩半径（米）。未指定 longitudinalRadius 时用作纵向容差。
   */
  radius?: number
  /**
   * 可选：明确指定目标墩数（例如与 Excel 标高表行数对齐）。
   * 当自然聚类得到的数量超过该值时，通过层次凝聚按桥梁工程距离精确合并到该数量。
   */
  targetPierCount?: number
  /** 附属构件（桩/垫层/钢板桩等）吸附到最近墩位的最大边界净距（米），默认 10 */
  attachRadius?: number
  /** 只处理这些图层；省略则处理全部图层 */
  layers?: Iterable<string>
  /** 可选图层角色覆盖（来自用户在界面选定的类型） */
  layerRoles?: Record<string, StructuralRole>
}

export interface ClusterPiersResult {
  clusters: PierCluster[]
  axis: BridgeAxis
  /** 未吸附到任何主体墩位的孤立轮廓 id（如远离桥墩的施工便道/围挡/杂件，不冒充假墩） */
  unassignedShapeIds: number[]
  /** 本次聚墩使用的主体锚点角色说明 */
  anchorSummary: string
}

/**
 * 桥梁专用空间聚墩：
 * 1. 主体锚点优先（优先用承台/墩柱做种子，避免钢板桩或孤立杂件冒充假墩）；
 * 2. 轮廓边界净距（bboxGap）替代纯中心距离，不受大承台尺寸影响；
 * 3. 各向异性断面聚类：沿桥轴线用紧凑纵向容差、垂直桥轴线放宽横向容差以合并左右幅；
 * 4. 支持 targetPierCount（按 Excel 行数层次凝聚精确对齐目标墩数）；
 * 5. 文字投票法抓取墩号：支持直接墩号与「桩位名」前缀投票（如 12-1 / 12-2 → 12#）。
 */
export function clusterPiers(d: Drawing, opts: ClusterPiersOptions = {}): ClusterPiersResult {
  const longR = Math.max(1, opts.longitudinalRadius ?? opts.radius ?? 8)
  const mergeTwin = opts.mergeTwinDecks !== false
  const transR = mergeTwin ? Math.max(longR, opts.transverseRadius ?? 32) : longR
  const attachR = Math.max(3, opts.attachRadius ?? Math.max(10, longR))
  const allow = opts.layers ? new Set(opts.layers) : null
  const shapes = allow ? d.shapes.filter((s) => allow.has(s.layer)) : d.shapes

  if (!shapes.length) {
    return { clusters: [], axis: fitBridgeAxis([]), unassignedShapeIds: [], anchorSummary: '无轮廓' }
  }

  const roleOf = (s: DrawShape): StructuralRole =>
    opts.layerRoles?.[s.layer] ?? guessStructuralRole(s.layer)

  // 1. 选定主体锚点层：优先承台+墩柱 → 次选桩基 → 兜底全量
  const primaryCapPier = shapes.filter((s) => {
    const r = roleOf(s)
    return r === 'pileCap' || r === 'pierShaft'
  })
  const primaryPiles = primaryCapPier.length ? [] : shapes.filter((s) => roleOf(s) === 'pile')
  const anchors = primaryCapPier.length ? primaryCapPier : primaryPiles.length ? primaryPiles : shapes
  const anchorSummary = primaryCapPier.length
    ? '以承台/墩柱为主体锚点'
    : primaryPiles.length
      ? '以桩基为主体锚点'
      : '以全部轮廓聚墩'
  const anchorSet = new Set(anchors.map((s) => s.id))
  const satellites = shapes.filter((s) => !anchorSet.has(s.id))

  // 2. 先用边界净距把同一承台/墩柱紧贴的轮廓合并成基础单元（Unit）
  const touchTol = primaryCapPier.length ? 2.0 : Math.min(longR, 4.5)
  const na = anchors.length
  const parent = Array.from({ length: na }, (_, i) => i)
  const find = (x: number): number => {
    let r = x
    while (parent[r] !== r) r = parent[r]!
    while (parent[x] !== r) {
      const nxt = parent[x]!
      parent[x] = r
      x = nxt
    }
    return r
  }
  const unite = (a: number, b: number): void => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[ra] = rb
  }

  for (let i = 0; i < na; i++) {
    const bi = anchors[i]!.bbox
    for (let j = i + 1; j < na; j++) {
      if (bboxGap(bi, anchors[j]!.bbox) <= touchTol) unite(i, j)
    }
  }

  interface Unit {
    shapes: DrawShape[]
    bbox: [number, number, number, number]
    center: Pt
  }

  const unitBuckets = new Map<number, DrawShape[]>()
  for (let i = 0; i < na; i++) {
    const r = find(i)
    const arr = unitBuckets.get(r)
    if (arr) arr.push(anchors[i]!)
    else unitBuckets.set(r, [anchors[i]!])
  }

  const makeUnit = (list: DrawShape[]): Unit => {
    const bbox = unionBbox(list.map((s) => s.bbox))
    return {
      shapes: list,
      bbox,
      center: { x: (bbox[0] + bbox[2]) / 2, y: (bbox[1] + bbox[3]) / 2 },
    }
  }

  let units: Unit[] = [...unitBuckets.values()].map(makeUnit)

  // 3. 在主体锚点单元上拟合桥轴线主方向
  const axis = fitBridgeAxis(units.map((u) => u.center))
  const perpDir: Pt = { x: -axis.dir.y, y: axis.dir.x }

  const longDist = (a: Pt, b: Pt): number =>
    Math.abs((a.x - b.x) * axis.dir.x + (a.y - b.y) * axis.dir.y)
  const transDist = (a: Pt, b: Pt): number =>
    Math.abs((a.x - b.x) * perpDir.x + (a.y - b.y) * perpDir.y)

  // 4. 各向异性断面合并（合并同一跨断面的左右幅，不把相邻跨粘连）
  const nu = units.length
  const uParent = Array.from({ length: nu }, (_, i) => i)
  const uFind = (x: number): number => {
    let r = x
    while (uParent[r] !== r) r = uParent[r]!
    while (uParent[x] !== r) {
      const nxt = uParent[x]!
      uParent[x] = r
      x = nxt
    }
    return r
  }
  const uUnite = (a: number, b: number): void => {
    const ra = uFind(a)
    const rb = uFind(b)
    if (ra !== rb) uParent[ra] = rb
  }

  for (let i = 0; i < nu; i++) {
    for (let j = i + 1; j < nu; j++) {
      const ua = units[i]!
      const ub = units[j]!
      if (mergeTwin) {
        const dl = longDist(ua.center, ub.center)
        const dt = transDist(ua.center, ub.center)
        if (dl <= longR && dt <= transR) uUnite(i, j)
      } else {
        if (bboxGap(ua.bbox, ub.bbox) <= longR) uUnite(i, j)
      }
    }
  }

  const mergedMap = new Map<number, DrawShape[]>()
  for (let i = 0; i < nu; i++) {
    const r = uFind(i)
    const arr = mergedMap.get(r)
    if (arr) arr.push(...units[i]!.shapes)
    else mergedMap.set(r, [...units[i]!.shapes])
  }
  units = [...mergedMap.values()].map(makeUnit)

  // 5. 若用户明确指定目标墩数（例如与 Excel 行数对齐），按桥梁工程距离层次凝聚到精确目标数
  const targetN = opts.targetPierCount && opts.targetPierCount >= 1 ? Math.floor(opts.targetPierCount) : 0
  if (targetN > 0 && units.length > targetN) {
    // 若开启合并左右幅，横向权重设低（0.22），优先合并同断面左右幅，再按最近邻凝聚
    const transWeight = mergeTwin ? 0.22 : 1.0
    const clusterDist = (a: Unit, b: Unit): number => {
      const dl = longDist(a.center, b.center)
      const dt = transDist(a.center, b.center) * transWeight
      return Math.hypot(dl, dt)
    }
    while (units.length > targetN) {
      let bestI = 0
      let bestJ = 1
      let bestD = Infinity
      for (let i = 0; i < units.length; i++) {
        for (let j = i + 1; j < units.length; j++) {
          const dist = clusterDist(units[i]!, units[j]!)
          if (dist < bestD) {
            bestD = dist
            bestI = i
            bestJ = j
          }
        }
      }
      const combined = makeUnit([...units[bestI]!.shapes, ...units[bestJ]!.shapes])
      units.splice(bestJ, 1)
      units[bestI] = combined
    }
  }

  // 6. 将非锚点附属轮廓（桩基/垫层/钢板桩等）按边界净距吸附到最近墩位
  const unassignedShapeIds: number[] = []
  for (const sat of satellites) {
    let bestIdx = -1
    let bestGap = attachR
    for (let i = 0; i < units.length; i++) {
      const g = bboxGap(sat.bbox, units[i]!.bbox)
      if (g <= bestGap) {
        bestGap = g
        bestIdx = i
      }
    }
    if (bestIdx >= 0) {
      units[bestIdx]!.shapes.push(sat)
    } else {
      unassignedShapeIds.push(sat.id)
    }
  }

  // 7. 沿桥轴线从起点到终点排序（区分左右幅时，同断面按横向从左到右排）
  const sorted = units
    .map((u) => {
      const bbox = unionBbox(u.shapes.map((s) => s.bbox))
      const center = { x: (bbox[0] + bbox[2]) / 2, y: (bbox[1] + bbox[3]) / 2 }
      const proj = projectOnAxis(center, axis)
      const trans = (center.x - axis.origin.x) * perpDir.x + (center.y - axis.origin.y) * perpDir.y
      const counts: Record<string, number> = {}
      const shapeIds: number[] = []
      for (const s of u.shapes) {
        shapeIds.push(s.id)
        counts[s.layer] = (counts[s.layer] ?? 0) + 1
      }
      return { bbox, center, stationM: proj.stationM, ratio: proj.ratio, trans, shapeIds, counts }
    })
    .sort((a, b) => {
      if (Math.abs(a.stationM - b.stationM) > 1.5) return a.stationM - b.stationM
      return a.trans - b.trans
    })

  // 8. 墩号识别：优先直接墩号文字，次选「桩位名」前缀投票（如 12-1/12-2 → 12#），兜底顺序编号
  const directLabels = d.texts
    .map((t) => ({ text: t.text.trim(), at: t.at }))
    .filter((t) => t.text.length > 0 && t.text.length <= 14 && PIER_LABEL_RE.test(t.text))

  const pilePrefixTexts = d.texts
    .map((t) => {
      const m = t.text.trim().match(PILE_TAG_PREFIX_RE)
      return m ? { prefix: m[1]!, at: t.at } : null
    })
    .filter((x): x is { prefix: string; at: Pt } => x !== null)

  const usedLabel = new Set<string>()
  const textSearchPad = Math.max(longR, 8)
  const nearbySearchPad = Math.max(longR * 1.2, 10)

  const clusters: PierCluster[] = sorted.map((g, index) => {
    // 优先找距离本墩包围盒最近的直接墩号文字
    let bestDirect: string | null = null
    let bestDirectD = textSearchPad
    for (const lt of directLabels) {
      if (usedLabel.has(lt.text)) continue
      const gap = pointToBboxGap(lt.at, g.bbox)
      if (gap < bestDirectD) {
        bestDirectD = gap
        bestDirect = lt.text
      }
    }

    let pickedLabel = bestDirect
    let labelSource: PierLabelSource = bestDirect ? 'direct' : 'auto'
    if (!pickedLabel && pilePrefixTexts.length > 0) {
      // 次选：统计落在本墩包围盒附近的桩位名前缀投票
      const votes = new Map<string, number>()
      for (const pt of pilePrefixTexts) {
        if (pointToBboxGap(pt.at, g.bbox) <= Math.max(4, longR * 0.6)) {
          votes.set(pt.prefix, (votes.get(pt.prefix) ?? 0) + 1)
        }
      }
      let topPrefix: string | null = null
      let topVotes = 0
      for (const [pref, cnt] of votes) {
        if (cnt > topVotes && !usedLabel.has(pref)) {
          topVotes = cnt
          topPrefix = pref
        }
      }
      if (topPrefix && topVotes >= 1) {
        pickedLabel = /[#＃号墩台]$/.test(topPrefix) ? topPrefix : `${topPrefix}#`
        labelSource = 'pile-vote'
      }
    }

    if (pickedLabel) usedLabel.add(pickedLabel)

    // 收集该墩周边的原始图纸文字（按距离从近到远去重取前 5 条），给用户提供核对依据
    const nearbyPairs: { text: string; dist: number }[] = []
    for (const t of d.texts) {
      const txt = t.text.trim()
      if (!txt || txt.length > 24) continue
      const gap = pointToBboxGap(t.at, g.bbox)
      if (gap <= nearbySearchPad) {
        nearbyPairs.push({ text: txt, dist: gap })
      }
    }
    nearbyPairs.sort((a, b) => a.dist - b.dist)
    const nearbyTexts: string[] = []
    const seenTxt = new Set<string>()
    for (const item of nearbyPairs) {
      if (seenTxt.has(item.text)) continue
      seenTxt.add(item.text)
      nearbyTexts.push(item.text)
      if (nearbyTexts.length >= 5) break
    }

    const prevStation = index > 0 ? sorted[index - 1]!.stationM : null
    const spanFromPrevM =
      prevStation !== null ? Math.round(Math.max(0, g.stationM - prevStation) * 10) / 10 : null

    return {
      id: `pier-${index}`,
      index,
      label: pickedLabel ?? `${index + 1}#墩`,
      labelSource,
      center: g.center,
      bbox: g.bbox,
      stationM: Math.round(g.stationM * 100) / 100,
      spanFromPrevM,
      ratio: g.ratio,
      nearbyTexts,
      shapeIds: g.shapeIds,
      counts: g.counts,
    }
  })

  return { clusters, axis, unassignedShapeIds, anchorSummary }
}

/** 重新计算沿线跨径与序号（供合并、移出、反转后调用） */
function recomputeClusterMetrics(list: PierCluster[]): PierCluster[] {
  if (!list.length) return []
  const stations = list.map((c) => c.stationM)
  const minS = Math.min(...stations)
  const maxS = Math.max(...stations)
  const totalSpan = Math.max(0, maxS - minS)
  return list.map((c, idx) => {
    const prev = idx > 0 ? list[idx - 1]! : null
    const spanFromPrevM = prev ? Math.round(Math.abs(c.stationM - prev.stationM) * 10) / 10 : null
    const ratio = totalSpan > 1e-6 ? Math.min(1, Math.max(0, Math.abs(c.stationM - list[0]!.stationM) / totalSpan)) : 0
    return {
      ...c,
      index: idx,
      spanFromPrevM,
      ratio,
    }
  })
}

/** 一键反转起终点排序方向（例如设计图 0#台在东侧而非西侧时，直接倒序匹配 Excel） */
export function reversePierClusters(clusters: readonly PierCluster[]): PierCluster[] {
  if (clusters.length <= 1) return [...clusters]
  const totalLen = Math.max(...clusters.map((c) => c.stationM))
  const reversed = [...clusters].reverse().map((c, idx) => ({
    ...c,
    index: idx,
    stationM: Math.round(Math.max(0, totalLen - c.stationM) * 100) / 100,
    // 仅自动顺序编号的墩随反转重排编号，原图抓取的墩号保持不变
    label: c.labelSource === 'auto' ? `${idx + 1}#墩` : c.label,
  }))
  return recomputeClusterMetrics(reversed)
}

/** 手动将相邻两座墩合并为一座墩（保留前墩标签与合并后全部轮廓） */
export function mergePierClusters(
  clusters: readonly PierCluster[],
  targetIdx: number,
  sourceIdx: number
): PierCluster[] {
  if (
    targetIdx === sourceIdx ||
    targetIdx < 0 ||
    sourceIdx < 0 ||
    targetIdx >= clusters.length ||
    sourceIdx >= clusters.length
  ) {
    return [...clusters]
  }
  const t = clusters[targetIdx]!
  const s = clusters[sourceIdx]!
  const mergedCounts: Record<string, number> = { ...t.counts }
  for (const [k, v] of Object.entries(s.counts)) {
    mergedCounts[k] = (mergedCounts[k] ?? 0) + v
  }
  const mergedBbox = unionBbox([t.bbox, s.bbox])
  const mergedTexts = Array.from(new Set([...t.nearbyTexts, ...s.nearbyTexts])).slice(0, 6)
  const merged: PierCluster = {
    ...t,
    shapeIds: [...t.shapeIds, ...s.shapeIds],
    counts: mergedCounts,
    bbox: mergedBbox,
    nearbyTexts: mergedTexts,
    center: {
      x: (mergedBbox[0] + mergedBbox[2]) / 2,
      y: (mergedBbox[1] + mergedBbox[3]) / 2,
    },
  }
  const out: PierCluster[] = []
  for (let i = 0; i < clusters.length; i++) {
    if (i === sourceIdx) continue
    out.push(i === targetIdx ? merged : clusters[i]!)
  }
  return recomputeClusterMetrics(out)
}

/**
 * 用户在平面图上手动框选一批轮廓划定为独立墩位并命名：
 * - 自动将框内轮廓从原有墩位中剥离（旧墩若被抽空则移除）；
 * - 按桥轴线投影自动插入合理位置并重算跨径与序号；
 * - 标记 labelSource = 'manual'，反转排序时保留用户自定义墩号。
 */
export function createManualPierCluster(
  clusters: readonly PierCluster[],
  drawing: Drawing,
  shapeIds: readonly number[],
  label: string,
  axis: BridgeAxis
): { clusters: PierCluster[]; insertedIndex: number } {
  const pickedSet = new Set(shapeIds)
  const shapeMap = new Map(drawing.shapes.map((s) => [s.id, s]))
  const pickedShapes = [...pickedSet]
    .map((id) => shapeMap.get(id))
    .filter((s): s is DrawShape => Boolean(s))
  if (!pickedShapes.length) return { clusters: [...clusters], insertedIndex: -1 }

  // 1. 从已有墩位里剥离这些轮廓
  const remaining: PierCluster[] = []
  for (const c of clusters) {
    const keptIds = c.shapeIds.filter((id) => !pickedSet.has(id))
    if (!keptIds.length) continue
    if (keptIds.length === c.shapeIds.length) {
      remaining.push(c)
      continue
    }
    const keptShapes = keptIds
      .map((id) => shapeMap.get(id))
      .filter((s): s is DrawShape => Boolean(s))
    const nextBbox = unionBbox(keptShapes.map((s) => s.bbox))
    const nextCounts: Record<string, number> = {}
    for (const s of keptShapes) nextCounts[s.layer] = (nextCounts[s.layer] ?? 0) + 1
    const nextCenter = { x: (nextBbox[0] + nextBbox[2]) / 2, y: (nextBbox[1] + nextBbox[3]) / 2 }
    const proj = projectOnAxis(nextCenter, axis)
    remaining.push({
      ...c,
      shapeIds: keptIds,
      counts: nextCounts,
      bbox: nextBbox,
      center: nextCenter,
      stationM: Math.round(proj.stationM * 100) / 100,
    })
  }

  // 2. 构造新的手动墩位
  const newBbox = unionBbox(pickedShapes.map((s) => s.bbox))
  const newCenter = { x: (newBbox[0] + newBbox[2]) / 2, y: (newBbox[1] + newBbox[3]) / 2 }
  const newCounts: Record<string, number> = {}
  for (const s of pickedShapes) newCounts[s.layer] = (newCounts[s.layer] ?? 0) + 1
  const proj = projectOnAxis(newCenter, axis)

  const nearbyPairs: { text: string; dist: number }[] = []
  for (const t of drawing.texts) {
    const txt = t.text.trim()
    if (!txt || txt.length > 24) continue
    const gap = pointToBboxGap(t.at, newBbox)
    if (gap <= 10) nearbyPairs.push({ text: txt, dist: gap })
  }
  nearbyPairs.sort((a, b) => a.dist - b.dist)
  const nearbyTexts = Array.from(new Set(nearbyPairs.map((p) => p.text))).slice(0, 5)

  const newId = `pier-manual-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`
  const created: PierCluster = {
    id: newId,
    index: remaining.length,
    label: label.trim() || `${remaining.length + 1}#墩`,
    labelSource: 'manual',
    center: newCenter,
    bbox: newBbox,
    stationM: Math.round(proj.stationM * 100) / 100,
    spanFromPrevM: null,
    ratio: proj.ratio,
    nearbyTexts,
    shapeIds: pickedShapes.map((s) => s.id),
    counts: newCounts,
  }

  // 3. 按当前墩表走势（正向或已反转）插入合适位置
  const isReversedOrder =
    remaining.length >= 2 && remaining[0]!.stationM > remaining[remaining.length - 1]!.stationM
  const combined = [...remaining, created].sort((a, b) =>
    isReversedOrder ? b.stationM - a.stationM : a.stationM - b.stationM
  )
  const recomputed = recomputeClusterMetrics(combined)
  const insertedIndex = recomputed.findIndex((c) => c.id === newId)
  return { clusters: recomputed, insertedIndex }
}

/** 清洗数字字段（去掉单位 m / 米、标高符号 ▽ / + 等） */
function parseNum(raw: string | undefined): number | undefined {
  if (!raw) return undefined
  const cleaned = raw.trim().replace(/^[▽▼±+]+/, '').replace(/(米|m|M)$/i, '').trim()
  if (!cleaned) return undefined
  const v = Number(cleaned)
  return Number.isFinite(v) ? v : undefined
}

type ColKey =
  | 'label'
  | 'capBaseY'
  | 'capTopY'
  | 'capHeight'
  | 'pierTopY'
  | 'pierHeight'
  | 'pileLength'
  | 'pileBottomY'
  | 'cushionHeight'

function detectHeaderCol(cell: string): ColKey | null {
  const s = cell.trim().toLowerCase()
  if (!s) return null
  if (/墩号|墩台|编号|名称|桥墩|pier|name|^id$/.test(s)) return 'label'
  if (/承台顶|captop/.test(s)) return 'capTopY'
  if (/承台厚|承台高|caph/.test(s)) return 'capHeight'
  if (/墩顶|盖梁底|梁底|顶标高|piertop/.test(s)) return 'pierTopY'
  if (/墩高|墩身高|墩柱高|pierh/.test(s)) return 'pierHeight'
  if (/桩底|pilebot/.test(s)) return 'pileBottomY'
  if (/桩长|pilel/.test(s)) return 'pileLength'
  if (/垫层|cushion/.test(s)) return 'cushionHeight'
  if (/承台底|基底|底标高|基准标高|标高|capbase|^base/.test(s)) return 'capBaseY'
  return null
}

/** 切分一行文本：优先按 Tab（Excel 复制原生分隔符），否则按逗号或连续空白 */
function splitLine(line: string): string[] {
  if (line.includes('\t')) return line.split('\t').map((c) => c.trim())
  if (/[,，;]/.test(line)) return line.split(/[,，;]/).map((c) => c.trim())
  return line.trim().split(/\s+/)
}

/**
 * 解析直接从 Excel 复制粘贴或 CSV 导入的桥梁墩台标高表。
 *
 * 支持：
 * - 带中文/英文表头（任意列顺序，自动识别承台底/承台顶/承台厚/墩顶/墩高/桩长/桩底/垫层厚）
 * - 无表头：
 *   - 1 列纯数字：按序作为承台底标高
 *   - 2 列：墩号、承台底标高
 *   - 3~5 列：墩号、承台底标高、承台厚、墩高、桩长
 */
export function parseElevationTable(text: string): ParsedElevationRow[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'))
  if (!lines.length) return []

  const firstCells = splitLine(lines[0]!)
  const headerCols = firstCells.map(detectHeaderCol)
  const hasHeader = headerCols.some((c) => c !== null)

  const rows: ParsedElevationRow[] = []
  const startIdx = hasHeader ? 1 : 0

  for (let i = startIdx; i < lines.length; i++) {
    const cells = splitLine(lines[i]!)
    if (!cells.length) continue

    if (hasHeader) {
      const rec: ParsedElevationRow = { label: '' }
      for (let c = 0; c < cells.length; c++) {
        const key = headerCols[c]
        if (!key) continue
        if (key === 'label') {
          rec.label = cells[c]!
        } else {
          const num = parseNum(cells[c])
          if (num !== undefined) rec[key] = num
        }
      }
      if (!rec.label && rec.capBaseY === undefined && rec.capTopY === undefined && rec.pierTopY === undefined) {
        continue
      }
      if (!rec.label) rec.label = `${rows.length + 1}#墩`
      rows.push(rec)
    } else {
      // 无表头模式
      if (cells.length === 1) {
        const y = parseNum(cells[0])
        if (y !== undefined) rows.push({ label: `${rows.length + 1}#墩`, capBaseY: y })
        continue
      }
      // 如果第 1 列和第 2 列都是纯数字且首列不像墩号（含小数），也兼容「仅标高列表」
      const label = cells[0] || `${rows.length + 1}#墩`
      const capBaseY = parseNum(cells[1])
      const capHeight = parseNum(cells[2])
      const pierHeight = parseNum(cells[3])
      const pileLength = parseNum(cells[4])
      if (
        capBaseY === undefined &&
        capHeight === undefined &&
        pierHeight === undefined &&
        pileLength === undefined
      ) {
        continue
      }
      rows.push({
        label,
        ...(capBaseY !== undefined ? { capBaseY } : {}),
        ...(capHeight !== undefined ? { capHeight } : {}),
        ...(pierHeight !== undefined ? { pierHeight } : {}),
        ...(pileLength !== undefined ? { pileLength } : {}),
      })
    }
  }

  return rows
}

/** 归一化墩号以便宽松匹配：'1#墩' / '01号墩' / 'P1' / '1#' → '1'（保留前缀字母区分左右幅/A/P） */
export function normalizePierKey(label: string): string {
  const s = label
    .trim()
    .toLowerCase()
    .replace(/[#＃号\s_-]/g, '')
    .replace(/(桥墩|主墩|边墩|过渡墩|墩|台|柱)$/g, '')
  // 去掉纯数字前导零，如 01 → 1
  return s.replace(/^([a-z\u4e00-\u9fa5]*)0+(\d+)$/, '$1$2')
}

export interface MatchElevationResult {
  specs: PierElevationSpec[]
  exactMatched: number
  orderMatched: number
  unmatchedClusters: number
}

/**
 * 将解析后的标高表行匹配到空间聚墩结果：
 * 1. 先按归一化墩号精确匹配；
 * 2. 未匹配的行按顺序依次补给剩余墩位；
 * 3. 自动处理「承台顶标高 → 反算承台底标高」等工程等价列。
 */
export function matchElevationRows(
  clusters: readonly PierCluster[],
  parsedRows: readonly ParsedElevationRow[],
  defaults: { capBaseY?: number; capHeight?: number; pierHeight?: number; pileLength?: number; cushionHeight?: number } = {}
): MatchElevationResult {
  const defBase = defaults.capBaseY ?? 0
  const defCapH = defaults.capHeight ?? 2
  const defPierH = defaults.pierHeight ?? 6
  const defPileL = defaults.pileLength ?? 12
  const defCushionH = defaults.cushionHeight ?? 0.2

  const byKey = new Map<string, { row: ParsedElevationRow; rowIdx: number }>()
  parsedRows.forEach((row, rowIdx) => {
    const k = normalizePierKey(row.label)
    if (k && !byKey.has(k)) byKey.set(k, { row, rowIdx })
  })

  const usedRows = new Set<number>()
  const assigned = new Array<ParsedElevationRow | null>(clusters.length).fill(null)
  let exactMatched = 0
  let orderMatched = 0

  // 第一轮：按墩号精确匹配
  clusters.forEach((c, ci) => {
    const k = normalizePierKey(c.label)
    const hit = byKey.get(k)
    if (hit && !usedRows.has(hit.rowIdx)) {
      assigned[ci] = hit.row
      usedRows.add(hit.rowIdx)
      exactMatched++
    }
  })

  // 第二轮：剩余行按顺序补入未匹配的墩位
  const remainingRows = parsedRows.filter((_, i) => !usedRows.has(i))
  let rCursor = 0
  clusters.forEach((_, ci) => {
    if (assigned[ci] || rCursor >= remainingRows.length) return
    assigned[ci] = remainingRows[rCursor++]!
    orderMatched++
  })

  let unmatchedClusters = 0
  const specs: PierElevationSpec[] = clusters.map((c, ci) => {
    const r = assigned[ci]
    if (!r) {
      unmatchedClusters++
      return {
        pierId: c.id,
        label: c.label,
        capBaseY: defBase,
        capHeight: defCapH,
        pierHeight: defPierH,
        pileLength: defPileL,
        cushionHeight: defCushionH,
      }
    }
    const capHeight = r.capHeight ?? defCapH
    const capBaseY = r.capBaseY !== undefined ? r.capBaseY : r.capTopY !== undefined ? r.capTopY - capHeight : defBase
    const capTopY = capBaseY + capHeight
    const pierHeight =
      r.pierHeight !== undefined
        ? r.pierHeight
        : r.pierTopY !== undefined
          ? Math.max(0.2, Math.round((r.pierTopY - capTopY) * 1000) / 1000)
          : defPierH
    const pileLength =
      r.pileLength !== undefined
        ? r.pileLength
        : r.pileBottomY !== undefined
          ? Math.max(0.5, Math.round((capBaseY - r.pileBottomY) * 1000) / 1000)
          : defPileL

    return {
      pierId: c.id,
      label: r.label || c.label,
      capBaseY,
      capHeight,
      pierHeight,
      ...(r.pierTopY !== undefined ? { pierTopY: r.pierTopY } : {}),
      pileLength,
      ...(r.pileBottomY !== undefined ? { pileBottomY: r.pileBottomY } : {}),
      cushionHeight: r.cushionHeight ?? defCushionH,
    }
  })

  return { specs, exactMatched, orderMatched, unmatchedClusters }
}

/** 按沿线控制点分段线性插值计算基准标高 */
export function evaluateGradeProfile(ratio: number, points: readonly GradeControlPoint[]): number {
  if (!points.length) return 0
  const sorted = [...points].sort((a, b) => a.ratio - b.ratio)
  if (ratio <= sorted[0]!.ratio) return sorted[0]!.elevation
  const last = sorted[sorted.length - 1]!
  if (ratio >= last.ratio) return last.elevation
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]!
    const b = sorted[i + 1]!
    if (ratio >= a.ratio && ratio <= b.ratio) {
      const span = b.ratio - a.ratio
      const t = span > 1e-9 ? (ratio - a.ratio) / span : 0
      return a.elevation + (b.elevation - a.elevation) * t
    }
  }
  return last.elevation
}

/** 由起点标高 + 路线纵坡百分比（如 2.5 表示 +2.5%）+ 桥轴线总长生成起终点控制点 */
export function gradePointsFromSlope(
  startElevation: number,
  slopePercent: number,
  axisLengthM: number
): GradeControlPoint[] {
  const endElevation = Math.round((startElevation + (slopePercent / 100) * Math.max(0, axisLengthM)) * 1000) / 1000
  return [
    { ratio: 0, elevation: startElevation, label: '起点' },
    { ratio: 1, elevation: endElevation, label: '终点' },
  ]
}

export interface ResolvedShapeElevation {
  baseY: number
  /** 若给定则覆盖该构件高度（或桩长） */
  height?: number
  /** 归属墩号（用于按墩建组与命名） */
  pierLabel?: string
  /** 原始绝对标高（启用相对标高归零时记录到 userData 备查） */
  absoluteBaseY?: number
  /** 供三维核对标牌显示的该墩承台底/墩顶设计标高摘要 */
  pierSummaryText?: string
}

export type ShapeElevationResolver = (
  shape: DrawShape,
  layer: { layer: string; role?: StructuralRole; height?: number; baseY?: number }
) => ResolvedShapeElevation | null

/**
 * 构造「按墩标高表」逐构件标高解析器：
 * 同墩内的垫层、桩基、承台、墩柱严格按上下咬合关系自动推算标高与高度。
 * normalizeToZero = true 时，以全场最低承台底标高作为 Y=0，同时在 absoluteBaseY 中保留真实设计标高。
 */
export function createPierElevationResolver(
  clusters: readonly PierCluster[],
  specs: readonly PierElevationSpec[],
  opts: { normalizeToZero?: boolean } = {}
): { resolver: ShapeElevationResolver; datumOffset: number } {
  const specByPierId = new Map<string, PierElevationSpec>()
  const specByLabel = new Map<string, PierElevationSpec>()
  for (const sp of specs) {
    if (sp.pierId) specByPierId.set(sp.pierId, sp)
    specByLabel.set(normalizePierKey(sp.label), sp)
  }

  let datumOffset = 0
  if (opts.normalizeToZero && specs.length > 0) {
    datumOffset = Math.min(...specs.map((s) => s.capBaseY))
  }

  const shapeToSpec = new Map<number, { cluster: PierCluster; spec: PierElevationSpec }>()
  for (const c of clusters) {
    const spec = specByPierId.get(c.id) ?? specByLabel.get(normalizePierKey(c.label))
    if (!spec) continue
    for (const sid of c.shapeIds) {
      shapeToSpec.set(sid, { cluster: c, spec })
    }
  }

  const resolver: ShapeElevationResolver = (shape, layer) => {
    const hit = shapeToSpec.get(shape.id)
    if (!hit) return null
    const { spec } = hit
    const role = layer.role ?? guessStructuralRole(layer.layer)
    const capBaseAbs = spec.capBaseY
    const capBaseY = capBaseAbs - datumOffset
    const capH = Math.max(0.1, spec.capHeight)
    const capTopY = capBaseY + capH
    const cushionH = Math.max(0.05, spec.cushionHeight ?? layer.height ?? 0.2)
    const pierTopAbs =
      spec.pierTopY !== undefined ? spec.pierTopY : capBaseAbs + capH + Math.max(0.2, spec.pierHeight)
    const pierSummaryText = `${spec.label} · 承台底${capBaseAbs.toFixed(1)} / 墩顶${pierTopAbs.toFixed(1)}`

    if (role === 'cushion') {
      return {
        baseY: capBaseY - cushionH,
        height: cushionH,
        pierLabel: spec.label,
        absoluteBaseY: capBaseAbs - cushionH,
        pierSummaryText,
      }
    }
    if (role === 'pile') {
      const pileLen =
        spec.pileBottomY !== undefined
          ? Math.max(0.5, capBaseAbs - spec.pileBottomY)
          : Math.max(0.5, spec.pileLength)
      return {
        baseY: capBaseY - pileLen,
        height: pileLen,
        pierLabel: spec.label,
        absoluteBaseY: capBaseAbs - pileLen,
        pierSummaryText,
      }
    }
    if (role === 'pileCap') {
      return {
        baseY: capBaseY,
        height: capH,
        pierLabel: spec.label,
        absoluteBaseY: capBaseAbs,
        pierSummaryText,
      }
    }
    if (role === 'pierShaft') {
      const pierH =
        spec.pierTopY !== undefined
          ? Math.max(0.2, spec.pierTopY - (capBaseAbs + capH))
          : Math.max(0.2, spec.pierHeight)
      return {
        baseY: capTopY,
        height: pierH,
        pierLabel: spec.label,
        absoluteBaseY: capBaseAbs + capH,
        pierSummaryText,
      }
    }
    // 其他图层（如钢板桩、挡块、盖梁等）：叠加该层自身的相对标高偏移
    const rel = layer.baseY ?? 0
    return {
      baseY: capBaseY + rel,
      pierLabel: spec.label,
      absoluteBaseY: capBaseAbs + rel,
      pierSummaryText,
    }
  }

  return { resolver, datumOffset }
}

/**
 * 构造「沿线纵坡控制点」逐构件标高解析器：
 * 把每个轮廓中心投影到桥轴线，按控制点插值出基准标高，再叠加各图层自身 baseY 偏移。
 */
export function createGradeElevationResolver(
  axis: BridgeAxis,
  points: readonly GradeControlPoint[],
  opts: { normalizeToZero?: boolean } = {}
): { resolver: ShapeElevationResolver; datumOffset: number } {
  let datumOffset = 0
  if (opts.normalizeToZero && points.length > 0) {
    datumOffset = Math.min(...points.map((p) => p.elevation))
  }

  const resolver: ShapeElevationResolver = (shape, layer) => {
    const { ratio } = projectOnAxis(shapeCenter(shape), axis)
    const gradeAbs = evaluateGradeProfile(ratio, points)
    const rel = layer.baseY ?? 0
    return {
      baseY: gradeAbs - datumOffset + rel,
      absoluteBaseY: gradeAbs + rel,
    }
  }

  return { resolver, datumOffset }
}
