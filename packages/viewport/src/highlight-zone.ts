/**
 * 3D 场景区域高亮（荧光底面 + 底部高亮轮廓 + 四周向上渐隐发光光幕 + 顶部悬浮文字牌）
 * 以及框选/多边形绘制过程中的实时草图渲染与纯几何计算工具。
 */

import * as THREE from 'three'
import type { HighlightZoneItem, HighlightZonePattern, Vec3 } from './contract'

export interface HighlightZoneBounds2D {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  width: number
  depth: number
  radius: number
}

export interface HighlightZoneDraft {
  mode: 'rect' | 'polygon'
  /** 已确认的地面轮廓顶点（XZ 世界坐标，米） */
  points: Array<[number, number]>
  /** 当前光标落点（XZ 世界坐标，用于实时拖拽/引导预览） */
  cursor?: [number, number] | null
  /** 地面基准标高（世界 Y，米） */
  baseY: number
  /** 预览光幕高度（米，默认 10） */
  height?: number
  /** 预览荧光主色（默认 '#00f5d4'） */
  color?: string
  /** 多边形模式下鼠标是否处于起点闭合吸附范围 */
  snapToStart?: boolean
  /** 便道走线语义：实时标签显示走线总长（米）而非面积 */
  showLength?: boolean
}

export interface ZoneTimeUniform {
  value: number
}

const DEFAULT_COLOR = '#00f5d4'
const DEFAULT_OPACITY = 0.72
const DEFAULT_GLOW = 1.45
const DEFAULT_HEIGHT = 10
const DEFAULT_LABEL_OFFSET = 1.5

/* ---------------- 纯几何计算工具 ---------------- */

/** 由对角两点生成地面矩形四顶点（XZ 平面有序闭合轮廓） */
export function rectPointsFromCorners(
  a: readonly [number, number],
  b: readonly [number, number]
): Array<[number, number]> {
  const minX = Math.min(a[0], b[0])
  const maxX = Math.max(a[0], b[0])
  const minZ = Math.min(a[1], b[1])
  const maxZ = Math.max(a[1], b[1])
  return [
    [minX, minZ],
    [maxX, minZ],
    [maxX, maxZ],
    [minX, maxZ],
  ]
}

/** 计算 XZ 平面多边形有符号面积（鞋带公式） */
export function computePolygonSignedArea(points: ReadonlyArray<readonly [number, number]>): number {
  const n = points.length
  if (n < 3) return 0
  let sum = 0
  for (let i = 0; i < n; i++) {
    const a = points[i]!
    const b = points[(i + 1) % n]!
    sum += a[0] * b[1] - b[0] * a[1]
  }
  return sum * 0.5
}

/** 计算 XZ 平面多边形面积（平方米） */
export function computePolygonArea(points: ReadonlyArray<readonly [number, number]>): number {
  return Math.abs(computePolygonSignedArea(points))
}

/** 计算 XZ 平面闭合多边形周长（米） */
export function computePolygonPerimeter(points: ReadonlyArray<readonly [number, number]>): number {
  const n = points.length
  if (n < 2) return 0
  let sum = 0
  for (let i = 0; i < n; i++) {
    const a = points[i]!
    const b = points[(i + 1) % n]!
    sum += Math.hypot(b[0] - a[0], b[1] - a[1])
  }
  return sum
}

/** 计算 XZ 平面多边形质心；退化时回退为顶点均值 */
export function computePolygonCentroid(points: ReadonlyArray<readonly [number, number]>): [number, number] {
  const n = points.length
  if (n === 0) return [0, 0]
  if (n < 3) {
    let sx = 0
    let sz = 0
    for (const p of points) {
      sx += p[0]
      sz += p[1]
    }
    return [sx / n, sz / n]
  }

  let area2 = 0
  let cx = 0
  let cz = 0
  for (let i = 0; i < n; i++) {
    const a = points[i]!
    const b = points[(i + 1) % n]!
    const cross = a[0] * b[1] - b[0] * a[1]
    area2 += cross
    cx += (a[0] + b[0]) * cross
    cz += (a[1] + b[1]) * cross
  }

  if (Math.abs(area2) > 1e-6) {
    const inv = 1 / (3 * area2)
    return [cx * inv, cz * inv]
  }

  let sx = 0
  let sz = 0
  for (const p of points) {
    sx += p[0]
    sz += p[1]
  }
  return [sx / n, sz / n]
}

/** 计算 XZ 平面多边形包围盒与等效半径 */
export function computePolygonBounds2D(points: ReadonlyArray<readonly [number, number]>): HighlightZoneBounds2D {
  if (points.length === 0) {
    return { minX: 0, maxX: 0, minZ: 0, maxZ: 0, width: 0, depth: 0, radius: 0 }
  }
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const p of points) {
    if (p[0] < minX) minX = p[0]
    if (p[0] > maxX) maxX = p[0]
    if (p[1] < minZ) minZ = p[1]
    if (p[1] > maxZ) maxZ = p[1]
  }
  const width = Math.max(0, maxX - minX)
  const depth = Math.max(0, maxZ - minZ)
  const radius = Math.hypot(width, depth) * 0.5
  return { minX, maxX, minZ, maxZ, width, depth, radius }
}

/** 判断多边形是否为有效区域（非空、坐标有限、面积与跨度不小于退化阈值） */
export function isValidZonePolygon(
  points: ReadonlyArray<readonly [number, number]>,
  minArea = 0.089,
  minSpan = 0.3
): boolean {
  if (points.length < 3) return false
  for (const p of points) {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return false
  }
  const bounds = computePolygonBounds2D(points)
  if (Math.max(bounds.width, bounds.depth) < minSpan - 1e-6) return false
  const area = computePolygonArea(points)
  return area >= minArea
}

/** 射线法判断 XZ 平面点是否落在闭合多边形内部（含凹多边形） */
export function pointInPolygon2D(
  pt: readonly [number, number],
  poly: ReadonlyArray<readonly [number, number]>
): boolean {
  const n = poly.length
  if (n < 3) return false
  const x = pt[0]
  const z = pt[1]
  let inside = false
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i]![0]
    const zi = poly[i]![1]
    const xj = poly[j]![0]
    const zj = poly[j]![1]
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-12) + xi
    if (intersect) inside = !inside
  }
  return inside
}

function orient2D(
  a: readonly [number, number],
  b: readonly [number, number],
  c: readonly [number, number]
): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

function onSegment2D(
  p: readonly [number, number],
  a: readonly [number, number],
  b: readonly [number, number]
): boolean {
  return (
    p[0] >= Math.min(a[0], b[0]) - 1e-6 &&
    p[0] <= Math.max(a[0], b[0]) + 1e-6 &&
    p[1] >= Math.min(a[1], b[1]) - 1e-6 &&
    p[1] <= Math.max(a[1], b[1]) + 1e-6
  )
}

/** 判断 XZ 平面两条线段 ab 与 cd 是否相交 */
export function segmentsIntersect2D(
  a: readonly [number, number],
  b: readonly [number, number],
  c: readonly [number, number],
  d: readonly [number, number]
): boolean {
  const o1 = orient2D(a, b, c)
  const o2 = orient2D(a, b, d)
  const o3 = orient2D(c, d, a)
  const o4 = orient2D(c, d, b)

  if (((o1 > 1e-7 && o2 < -1e-7) || (o1 < -1e-7 && o2 > 1e-7)) && ((o3 > 1e-7 && o4 < -1e-7) || (o3 < -1e-7 && o4 > 1e-7))) {
    return true
  }
  if (Math.abs(o1) <= 1e-7 && onSegment2D(c, a, b)) return true
  if (Math.abs(o2) <= 1e-7 && onSegment2D(d, a, b)) return true
  if (Math.abs(o3) <= 1e-7 && onSegment2D(a, c, d)) return true
  if (Math.abs(o4) <= 1e-7 && onSegment2D(b, c, d)) return true
  return false
}

/** 判断两个 XZ 平面多边形是否存在重叠（包含、被包含或边相交） */
export function polygonsOverlap2D(
  a: ReadonlyArray<readonly [number, number]>,
  b: ReadonlyArray<readonly [number, number]>
): boolean {
  if (a.length < 3 || b.length < 3) return false
  const ba = computePolygonBounds2D(a)
  const bb = computePolygonBounds2D(b)
  if (ba.maxX < bb.minX || bb.maxX < ba.minX || ba.maxZ < bb.minZ || bb.maxZ < ba.minZ) {
    return false
  }
  for (const p of a) {
    if (pointInPolygon2D(p, b)) return true
  }
  for (const p of b) {
    if (pointInPolygon2D(p, a)) return true
  }
  const ca = computePolygonCentroid(a)
  if (pointInPolygon2D(ca, b)) return true
  const cb = computePolygonCentroid(b)
  if (pointInPolygon2D(cb, a)) return true

  for (let i = 0; i < a.length; i++) {
    const a1 = a[i]!
    const a2 = a[(i + 1) % a.length]!
    for (let j = 0; j < b.length; j++) {
      const b1 = b[j]!
      const b2 = b[(j + 1) % b.length]!
      if (segmentsIntersect2D(a1, a2, b1, b2)) return true
    }
  }
  return false
}

/** 判断内多边形 inner 是否主体落在外多边形 outer 内部（用于自动识别子母级区域） */
export function isPolygonContainedIn(
  inner: ReadonlyArray<readonly [number, number]>,
  outer: ReadonlyArray<readonly [number, number]>
): boolean {
  if (inner.length < 3 || outer.length < 3) return false
  const areaIn = computePolygonArea(inner)
  const areaOut = computePolygonArea(outer)
  if (areaIn <= 1e-4 || areaOut <= 1e-4 || areaIn >= areaOut * 0.98) return false

  const centroid = computePolygonCentroid(inner)
  if (!pointInPolygon2D(centroid, outer)) return false

  // 采样所有顶点与边中点，要求至少 75% 落在母区内
  const samples: Array<[number, number]> = []
  for (let i = 0; i < inner.length; i++) {
    const p = inner[i]!
    const q = inner[(i + 1) % inner.length]!
    samples.push([p[0], p[1]])
    samples.push([(p[0] + q[0]) * 0.5, (p[1] + q[1]) * 0.5])
  }
  let insideCount = 0
  for (const s of samples) {
    if (pointInPolygon2D(s, outer)) insideCount++
  }
  return insideCount / samples.length >= 0.75
}

/** 从候选区域中查找包含给定轮廓的最小面积母区（优先归属最内层直接母区） */
export function findBestContainingZone<
  T extends { objectId: string; points: ReadonlyArray<readonly [number, number]> },
>(points: ReadonlyArray<readonly [number, number]>, candidates: readonly T[]): T | null {
  let best: T | null = null
  let bestArea = Infinity
  for (const cand of candidates) {
    if (!isPolygonContainedIn(points, cand.points)) continue
    const area = computePolygonArea(cand.points)
    if (area < bestArea) {
      bestArea = area
      best = cand
    }
  }
  return best
}

/** 查找与给定轮廓发生重叠的全部既有区域（用于自动避开同色与分配错层图案） */
export function findOverlappingZones<
  T extends { objectId: string; points: ReadonlyArray<readonly [number, number]> },
>(points: ReadonlyArray<readonly [number, number]>, candidates: readonly T[]): T[] {
  return candidates.filter((cand) => polygonsOverlap2D(points, cand.points))
}

function pickParentOuterAnchor(
  parentPts: ReadonlyArray<readonly [number, number]>,
  parentCentroid: [number, number],
  childCentroids: ReadonlyArray<readonly [number, number]>
): [number, number] {
  if (childCentroids.length === 0 || parentPts.length < 3) return parentCentroid
  let avgX = 0
  let avgZ = 0
  for (const c of childCentroids) {
    avgX += c[0]
    avgZ += c[1]
  }
  avgX /= childCentroids.length
  avgZ /= childCentroids.length

  // 取离所有子区均值中心最远的边界点（顶点或边中点），再向母区质心回缩 14% 保证稳落界内
  let bestPt: [number, number] = [parentPts[0]![0], parentPts[0]![1]]
  let bestDist = -1
  for (let i = 0; i < parentPts.length; i++) {
    const a = parentPts[i]!
    const b = parentPts[(i + 1) % parentPts.length]!
    const candidates: Array<[number, number]> = [
      [a[0], a[1]],
      [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5],
    ]
    for (const pt of candidates) {
      const d = Math.hypot(pt[0] - avgX, pt[1] - avgZ)
      if (d > bestDist) {
        bestDist = d
        bestPt = pt
      }
    }
  }
  return [
    bestPt[0] + (parentCentroid[0] - bestPt[0]) * 0.14,
    bestPt[1] + (parentCentroid[1] - bestPt[1]) * 0.14,
  ]
}

const CHILD_OVERLAP_PATTERNS: ReadonlyArray<Exclude<HighlightZonePattern, 'auto'>> = [
  'hatch',
  'crosshatch',
  'dots',
]

/**
 * 统一解析区域高亮的子母级归属、重叠分层标高、图案错开、实虚线样式与防重叠文字牌偏移。
 * 纯函数无副作用，视口预览、离屏出图与单测共用。
 */
export function resolveHighlightZoneLayouts(items: readonly HighlightZoneItem[]): HighlightZoneItem[] {
  if (items.length === 0) return []

  const byId = new Map<string, HighlightZoneItem>()
  const childrenById = new Map<string, HighlightZoneItem[]>()
  for (const item of items) {
    if (item.points.length < 3) continue
    byId.set(item.objectId, item)
  }
  for (const item of items) {
    if (item.points.length < 3) continue
    const pid = item.parentZoneId
    if (pid && pid !== item.objectId && byId.has(pid)) {
      const list = childrenById.get(pid) ?? []
      list.push(item)
      childrenById.set(pid, list)
    }
  }

  const depthCache = new Map<string, number>()
  const computeDepth = (id: string): number => {
    const hit = depthCache.get(id)
    if (hit !== undefined) return hit
    let d = 0
    let cur = byId.get(id)
    const seen = new Set<string>([id])
    while (cur?.parentZoneId && byId.has(cur.parentZoneId) && !seen.has(cur.parentZoneId)) {
      seen.add(cur.parentZoneId)
      d++
      cur = byId.get(cur.parentZoneId)
    }
    depthCache.set(id, d)
    return d
  }

  const areaMap = new Map<string, number>()
  const centroidMap = new Map<string, [number, number]>()
  const boundsMap = new Map<string, HighlightZoneBounds2D>()
  for (const [id, item] of byId) {
    areaMap.set(id, computePolygonArea(item.points))
    centroidMap.set(id, computePolygonCentroid(item.points))
    boundsMap.set(id, computePolygonBounds2D(item.points))
  }

  // 先按层级浅→深、面积大→小排序，确保母区/大区在下层，子区/小区在上层
  const ordered = Array.from(byId.values()).sort((a, b) => {
    const da = computeDepth(a.objectId)
    const db = computeDepth(b.objectId)
    if (da !== db) return da - db
    const aa = areaMap.get(a.objectId) ?? 0
    const ab = areaMap.get(b.objectId) ?? 0
    if (Math.abs(aa - ab) > 1e-3) return ab - aa
    return a.objectId.localeCompare(b.objectId)
  })

  // 为重叠区域分配互不冲突的垂直层级槽位（消除 Z-fighting 与视觉混糊）
  const assignedLayer = new Map<string, number>()
  const assignedLocalSlot = new Map<string, number>()

  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i]!
    const depth = computeDepth(item.objectId)
    const baseLayer = depth * 4
    const usedLayers = new Set<number>()
    const usedSlots = new Set<number>()
    for (let j = 0; j < i; j++) {
      const prev = ordered[j]!
      if (!polygonsOverlap2D(item.points, prev.points)) continue
      const prevLayer = assignedLayer.get(prev.objectId)
      if (prevLayer !== undefined) usedLayers.add(prevLayer)
      if (computeDepth(prev.objectId) === depth) {
        const prevSlot = assignedLocalSlot.get(prev.objectId)
        if (prevSlot !== undefined) usedSlots.add(prevSlot)
      }
    }
    let slot = 0
    while (usedLayers.has(baseLayer + slot) || usedSlots.has(slot)) {
      slot++
    }
    assignedLayer.set(item.objectId, baseLayer + slot)
    assignedLocalSlot.set(item.objectId, slot)
  }

  // 计算每区的锚点（母区有子区时移至外缘，避免导引线压在子区中心）
  const anchorMap = new Map<string, [number, number]>()
  for (const item of ordered) {
    const centroid = centroidMap.get(item.objectId)!
    const children = childrenById.get(item.objectId) ?? []
    if (item.anchorXZ) {
      anchorMap.set(item.objectId, item.anchorXZ)
    } else if (children.length > 0) {
      const childCentroids = children.map((c) => centroidMap.get(c.objectId)!)
      anchorMap.set(item.objectId, pickParentOuterAnchor(item.points, centroid, childCentroids))
    } else {
      anchorMap.set(item.objectId, centroid)
    }
  }

  // 文字牌防重叠推斥排布
  interface LabelBox {
    id: string
    ax: number
    az: number
    x: number
    z: number
    y: number
    radiusXZ: number
    halfH: number
  }
  const labelBoxes: LabelBox[] = []
  const labelBoostMap = new Map<string, number>()

  for (const item of ordered) {
    const depth = computeDepth(item.objectId)
    const children = childrenById.get(item.objectId) ?? []
    const role: 'parent' | 'child' | 'standalone' =
      children.length > 0 ? 'parent' : item.parentZoneId && byId.has(item.parentZoneId) ? 'child' : 'standalone'
    const boost = role === 'parent' ? 3.2 : 0
    labelBoostMap.set(item.objectId, boost)

    if (item.showLabel === false || !item.label.trim()) continue
    const bounds = boundsMap.get(item.objectId)!
    const height = Math.max(0.5, Number.isFinite(item.height) ? item.height : DEFAULT_HEIGHT)
    const span = Math.max(bounds.width, bounds.depth, height)
    const scaleY = THREE.MathUtils.clamp(span * 0.075, 1.35, 9.5) * (role === 'parent' ? 1.12 : role === 'child' ? 0.94 : 1.0)
    const baseOffset = Number.isFinite(item.labelOffset) ? (item.labelOffset as number) : DEFAULT_LABEL_OFFSET
    const y = item.baseY + height + baseOffset + boost + depth * 0.25
    const anchor = anchorMap.get(item.objectId)!
    const initDx = item.labelOffsetXZ?.[0] ?? 0
    const initDz = item.labelOffsetXZ?.[1] ?? 0
    labelBoxes.push({
      id: item.objectId,
      ax: anchor[0],
      az: anchor[1],
      x: anchor[0] + initDx,
      z: anchor[1] + initDz,
      y,
      radiusXZ: scaleY * 2.25,
      halfH: scaleY * 0.62,
    })
  }

  for (let iter = 0; iter < 10; iter++) {
    let moved = false
    for (let i = 0; i < labelBoxes.length; i++) {
      for (let j = i + 1; j < labelBoxes.length; j++) {
        const a = labelBoxes[i]!
        const b = labelBoxes[j]!
        if (Math.abs(a.y - b.y) > (a.halfH + b.halfH) * 1.15) continue
        const dx = b.x - a.x
        const dz = b.z - a.z
        const dist = Math.hypot(dx, dz)
        const minSep = (a.radiusXZ + b.radiusXZ) * 0.88
        if (dist >= minSep) continue

        moved = true
        const push = (minSep - dist) * 0.52
        let ux: number
        let uz: number
        if (dist > 1e-4) {
          ux = dx / dist
          uz = dz / dist
        } else {
          const angle = ((i * 1.7 + j * 2.39996) % (Math.PI * 2))
          ux = Math.cos(angle)
          uz = Math.sin(angle)
        }
        a.x -= ux * push
        a.z -= uz * push
        b.x += ux * push
        b.z += uz * push
      }
    }
    if (!moved) break
  }

  const labelOffsetMap = new Map<string, [number, number]>()
  for (const box of labelBoxes) {
    const dx = box.x - box.ax
    const dz = box.z - box.az
    if (Math.hypot(dx, dz) > 0.05) {
      labelOffsetMap.set(box.id, [dx, dz])
    }
  }

  return items.map((item) => {
    if (item.points.length < 3) return item
    const id = item.objectId
    const depth = computeDepth(id)
    const children = childrenById.get(id) ?? []
    const parentItem = item.parentZoneId && item.parentZoneId !== id ? byId.get(item.parentZoneId) : undefined
    const role: 'parent' | 'child' | 'standalone' =
      children.length > 0 ? 'parent' : parentItem ? 'child' : 'standalone'
    const layerIdx = assignedLayer.get(id) ?? 0
    const localSlot = assignedLocalSlot.get(id) ?? 0

    let resolvedPattern: HighlightZonePattern = item.pattern ?? 'auto'
    if (resolvedPattern === 'auto') {
      if (role === 'parent') resolvedPattern = 'grid'
      else if (role === 'child') resolvedPattern = CHILD_OVERLAP_PATTERNS[localSlot % CHILD_OVERLAP_PATTERNS.length]!
      else resolvedPattern = localSlot === 0 ? 'grid' : CHILD_OVERLAP_PATTERNS[(localSlot - 1) % CHILD_OVERLAP_PATTERNS.length]!
    }

    const resolvedContour: 'solid' | 'dashed' =
      item.contourStyle ?? (role === 'child' || localSlot > 0 ? 'dashed' : 'solid')

    const parentAnchorXZ = parentItem ? anchorMap.get(parentItem.objectId) : undefined
    const parentAnchor: Vec3 | undefined =
      parentItem && parentAnchorXZ
        ? [parentAnchorXZ[0], parentItem.baseY + 0.14, parentAnchorXZ[1]]
        : undefined

    const baseOffset = Number.isFinite(item.labelOffset) ? (item.labelOffset as number) : DEFAULT_LABEL_OFFSET
    const boost = labelBoostMap.get(id) ?? 0

    return {
      ...item,
      hierarchyRole: item.hierarchyRole ?? role,
      hierarchyDepth: item.hierarchyDepth ?? depth,
      childCount: item.childCount ?? children.length,
      parentZoneLabel: item.parentZoneLabel ?? parentItem?.label,
      parentZoneColor: item.parentZoneColor ?? parentItem?.color,
      parentZoneAnchor: item.parentZoneAnchor ?? parentAnchor,
      pattern: resolvedPattern,
      contourStyle: resolvedContour,
      layerOffsetY: item.layerOffsetY ?? 0.03 + layerIdx * 0.024,
      anchorXZ: item.anchorXZ ?? anchorMap.get(id),
      labelOffsetXZ: item.labelOffsetXZ ?? labelOffsetMap.get(id),
      labelOffset: baseOffset + boost,
    }
  })
}

/* ---------------- 几何体构建（纯 Three BufferGeometry，可脱离 WebGL 单测） ---------------- */

/**
 * 构造地面荧光底面几何（基于 THREE.Shape 映射到 XZ 平面，抬高 yOffset 避免与地面 z-fighting）。
 * Shape 在 XY 平面使用 (x, -z)，经 rotateX(-PI/2) 后精确落到 (x, 0, z) 且法线朝 +Y。
 */
export function buildFloorGeometry(
  points: ReadonlyArray<readonly [number, number]>,
  baseY: number,
  yOffset = 0.03
): THREE.BufferGeometry {
  if (points.length < 3) return new THREE.BufferGeometry()
  const shape = new THREE.Shape()
  const p0 = points[0]!
  shape.moveTo(p0[0], -p0[1])
  for (let i = 1; i < points.length; i++) {
    const p = points[i]!
    shape.lineTo(p[0], -p[1])
  }
  shape.closePath()
  const geo = new THREE.ShapeGeometry(shape, 1)
  geo.rotateX(-Math.PI / 2)
  geo.translate(0, baseY + yOffset, 0)
  geo.computeVertexNormals()
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

/**
 * 构造沿闭合多边形各边垂直向上的光幕几何：
 * - Y 范围：[baseY, baseY + height]
 * - UV.x：沿周长累积的世界米数（保证竖向光纹与网格密度均匀）
 * - UV.y：归一化高度 v ∈ [0, 1]（0 = 地面底边，1 = 顶边消隐处）
 */
export function buildCurtainGeometry(
  points: ReadonlyArray<readonly [number, number]>,
  baseY: number,
  height: number
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry()
  const n = points.length
  const h = Math.max(0.05, height)
  if (n < 3) return geo

  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  let uCursor = 0
  let vBase = 0
  for (let i = 0; i < n; i++) {
    const a = points[i]!
    const b = points[(i + 1) % n]!
    const dx = b[0] - a[0]
    const dz = b[1] - a[1]
    const segLen = Math.hypot(dx, dz)
    if (segLen < 1e-5) continue

    const u0 = uCursor
    const u1 = uCursor + segLen
    uCursor = u1

    // 4 个顶点：左下(0)、右下(1)、右上(2)、左上(3)
    positions.push(
      a[0], baseY, a[1],
      b[0], baseY, b[1],
      b[0], baseY + h, b[1],
      a[0], baseY + h, a[1]
    )
    uvs.push(
      u0, 0,
      u1, 0,
      u1, 1,
      u0, 1
    )
    indices.push(
      vBase, vBase + 1, vBase + 2,
      vBase, vBase + 2, vBase + 3
    )
    vBase += 4
  }

  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

/**
 * 构造地面闭合高亮荧光细带（带转角斜接限幅），避免 WebGL lineWidth=1 在高分屏下过细。
 * UV.y ∈ [0, 1]，0.5 为最亮中心线。
 */
export function buildContourRibbonGeometry(
  points: ReadonlyArray<readonly [number, number]>,
  y: number,
  width: number
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry()
  // 过滤过近重复点防止零长边
  const clean: Array<[number, number]> = []
  for (const p of points) {
    const prev = clean[clean.length - 1]
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 1e-4) {
      clean.push([p[0], p[1]])
    }
  }
  if (clean.length >= 2) {
    const first = clean[0]!
    const last = clean[clean.length - 1]!
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-4) clean.pop()
  }

  const n = clean.length
  if (n < 3) return geo
  const halfW = Math.max(0.02, width * 0.5)

  const inner: Array<[number, number]> = []
  const outer: Array<[number, number]> = []
  const edgeLens: number[] = []

  for (let i = 0; i < n; i++) {
    const prev = clean[(i - 1 + n) % n]!
    const curr = clean[i]!
    const next = clean[(i + 1) % n]!

    const dx1 = curr[0] - prev[0]
    const dz1 = curr[1] - prev[1]
    const l1 = Math.hypot(dx1, dz1) || 1
    const nx1 = -dz1 / l1
    const nz1 = dx1 / l1

    const dx2 = next[0] - curr[0]
    const dz2 = next[1] - curr[1]
    const l2 = Math.hypot(dx2, dz2) || 1
    edgeLens.push(l2)
    const nx2 = -dz2 / l2
    const nz2 = dx2 / l2

    let mx = nx1 + nx2
    let mz = nz1 + nz2
    const mLen = Math.hypot(mx, mz)
    if (mLen < 1e-4) {
      mx = nx2
      mz = nz2
    } else {
      mx /= mLen
      mz /= mLen
    }
    const dot = Math.max(0.45, mx * nx2 + mz * nz2)
    const scale = Math.min(2.0, 1 / dot) * halfW

    inner.push([curr[0] - mx * scale, curr[1] - mz * scale])
    outer.push([curr[0] + mx * scale, curr[1] + mz * scale])
  }

  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  let uCursor = 0
  let vBase = 0

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const in0 = inner[i]!
    const out0 = outer[i]!
    const in1 = inner[j]!
    const out1 = outer[j]!
    const u0 = uCursor
    const u1 = uCursor + edgeLens[i]!
    uCursor = u1

    positions.push(
      in0[0], y, in0[1],
      out0[0], y, out0[1],
      out1[0], y, out1[1],
      in1[0], y, in1[1]
    )
    uvs.push(
      u0, 0,
      u0, 1,
      u1, 1,
      u1, 0
    )
    indices.push(
      vBase, vBase + 1, vBase + 2,
      vBase, vBase + 2, vBase + 3
    )
    vBase += 4
  }

  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

/* ---------------- 自定义荧光着色器 ---------------- */

const FLOOR_VERTEX_SHADER = /* glsl */ `
  varying vec2 vWorldXZ;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldXZ = wp.xz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

const FLOOR_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uGlowIntensity;
  uniform float uTime;
  uniform float uSelected;
  uniform vec2 uCentroid;
  uniform float uRadius;
  uniform float uGridStep;
  uniform float uPatternMode;
  uniform float uIsParent;
  uniform float uIsChild;

  varying vec2 vWorldXZ;

  void main() {
    vec2 rel = vWorldXZ - uCentroid;
    float radial = clamp(length(rel) / max(uRadius, 0.5), 0.0, 1.0);
    float stepSize = max(uGridStep, 0.5);

    float pattern = 0.0;
    if (uPatternMode < 0.5) {
      // 0: 正交工程微网格（母区 / 默认）
      vec2 gPhase = abs(fract(vWorldXZ / stepSize - 0.5) - 0.5);
      float gx = 1.0 - smoothstep(0.0, 0.045, gPhase.x);
      float gz = 1.0 - smoothstep(0.0, 0.045, gPhase.y);
      pattern = max(gx, gz);
    } else if (uPatternMode < 1.5) {
      // 1: 45° 斜向荧光警戒条纹（子区 / 重叠区分）
      float diag = (vWorldXZ.x + vWorldXZ.y) / (stepSize * 0.85);
      float phase = abs(fract(diag - uTime * 0.04) - 0.5);
      pattern = 1.0 - smoothstep(0.08, 0.17, phase);
    } else if (uPatternMode < 2.5) {
      // 2: -45° 反向斜纹 + 轻量交叉（重叠同级/第二子区区分）
      float d1 = abs(fract((vWorldXZ.x - vWorldXZ.y) / (stepSize * 0.85) + uTime * 0.03) - 0.5);
      float d2 = abs(fract((vWorldXZ.x + vWorldXZ.y) / (stepSize * 1.7)) - 0.5);
      float s1 = 1.0 - smoothstep(0.07, 0.16, d1);
      float s2 = (1.0 - smoothstep(0.03, 0.08, d2)) * 0.45;
      pattern = max(s1, s2);
    } else {
      // 3: 科技点阵矩阵（多区重叠区分）
      vec2 cell = fract(vWorldXZ / (stepSize * 0.72)) - 0.5;
      float d = length(cell);
      pattern = 1.0 - smoothstep(0.11, 0.21, d);
    }

    // 缓慢外扩脉冲微光
    float wave = 0.5 + 0.5 * sin(radial * 6.28318 - uTime * 1.4);
    float pulse = pow(wave, 4.0) * 0.07;

    // 母区中心极通透，避免把内部子区和地形糊死；子区填充更聚焦凝练
    float baseCenter = uIsParent > 0.5 ? 0.045 : (uIsChild > 0.5 ? 0.16 : 0.10);
    float baseEdge = uIsParent > 0.5 ? 0.18 : (uIsChild > 0.5 ? 0.30 : 0.24);
    float patternWeight = uIsParent > 0.5 ? 0.12 : (uIsChild > 0.5 ? 0.24 : 0.16);

    float fill = mix(baseCenter, baseEdge, smoothstep(0.20, 1.0, radial)) + pattern * patternWeight + pulse + uSelected * 0.07;
    float maxAlpha = uIsParent > 0.5 ? 0.36 : 0.58;
    float alpha = clamp(fill * uOpacity, 0.0, maxAlpha);

    vec3 col = uColor * (0.92 + pattern * 0.52 + uSelected * 0.24) * max(0.85, uGlowIntensity * 0.72);
    gl_FragColor = vec4(col, alpha);
  }
`

const CONTOUR_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const CONTOUR_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uGlowIntensity;
  uniform float uSelected;
  uniform float uTime;
  uniform float uDashed;

  varying vec2 vUv;

  void main() {
    float distCenter = abs(vUv.y - 0.5) * 2.0;
    float core = exp(-distCenter * distCenter * 4.2);
    float halo = pow(max(0.0, 1.0 - distCenter), 1.6) * 0.65;
    float shimmer = 0.92 + 0.08 * sin(vUv.x * 1.4 - uTime * 2.6);

    // 子区/重叠区采用流动脉冲虚线边框，与母区实线边框形成一眼可读的区分
    float dashMask = 1.0;
    if (uDashed > 0.5) {
      float dashPhase = fract(vUv.x * 0.35 - uTime * 0.45);
      dashMask = smoothstep(0.06, 0.14, dashPhase) * smoothstep(0.76, 0.66, dashPhase);
      dashMask = mix(0.18, 1.0, dashMask);
    }

    // 核心略带白炽荧光感，乘以 uGlowIntensity 触发 HDR Bloom（阈值 1.08）
    vec3 hotColor = mix(uColor, vec3(1.0), core * (0.42 + uSelected * 0.14));
    vec3 col = hotColor * uGlowIntensity * (1.28 + uSelected * 0.34) * shimmer * dashMask;
    float alpha = clamp((core + halo) * max(0.65, uOpacity) * dashMask, 0.0, 1.0);
    gl_FragColor = vec4(col, alpha);
  }
`

const CURTAIN_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const CURTAIN_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uGlowIntensity;
  uniform float uTime;
  uniform float uHeight;
  uniform float uSelected;
  uniform float uIsParent;

  varying vec2 vUv;

  void main() {
    float v = clamp(vUv.y, 0.0, 1.0);

    // 底部至顶部指数+幂函数柔和渐隐，顶部 v=1 前完全归零消除硬顶边
    float baseFade = pow(1.0 - v, 2.25);
    float topFadeOut = smoothstep(1.0, 0.78, v);

    // 紧贴地面的强荧光灯带与次级辉光
    float bottomCore = exp(-v * 26.0) * 1.35 + exp(-v * 8.0) * 0.42;

    // 细腻向上缓慢流动的扫描光波
    float scanPhase = fract(v * 1.45 - uTime * 0.26);
    float scanWave = smoothstep(0.0, 0.14, scanPhase) * smoothstep(0.46, 0.14, scanPhase) * (1.0 - v);

    // 沿周长分布的竖向光幕丝绸流光
    float ribbonWave = 0.5 + 0.5 * sin(vUv.x * 1.85 + sin(vUv.x * 0.42 + uTime * 0.35) * 1.6);
    float verticalStreaks = pow(ribbonWave, 3.0) * 0.24 * (1.0 - v * 0.65);

    // 极细腻上升科技横纹与竖纹
    float gridScaleY = clamp(uHeight * 0.55, 2.0, 14.0);
    float hLine = smoothstep(0.955, 0.996, abs(sin((v * gridScaleY - uTime * 0.45) * 3.14159)));
    float vLine = smoothstep(0.94, 0.994, abs(sin(vUv.x * 0.785398)));
    float techGrid = (hLine * 0.10 + vLine * 0.07) * baseFade;

    float wallScale = uIsParent > 0.5 ? 0.68 : 1.0;
    float energy = (baseFade * 0.56 * wallScale + bottomCore + scanWave * 0.26 * wallScale + verticalStreaks + techGrid) * topFadeOut;
    float alpha = clamp(energy * uOpacity, 0.0, 1.0) * topFadeOut;

    vec3 coreTint = mix(uColor, mix(uColor, vec3(1.0), 0.54), clamp(bottomCore * 0.48 + uSelected * 0.12, 0.0, 0.72));
    vec3 finalRgb = coreTint * uGlowIntensity * (0.90 + bottomCore * 0.68 + scanWave * 0.35 + uSelected * 0.18) * topFadeOut;

    gl_FragColor = vec4(finalRgb, alpha);
  }
`

function patternToFloat(pattern?: HighlightZonePattern): number {
  if (pattern === 'hatch') return 1.0
  if (pattern === 'crosshatch') return 2.0
  if (pattern === 'dots') return 3.0
  return 0.0
}

function createFloorMaterial(
  color: THREE.Color,
  opacity: number,
  glowIntensity: number,
  selected: boolean,
  centroid: [number, number],
  radius: number,
  timeUniform: ZoneTimeUniform,
  opts?: {
    pattern?: HighlightZonePattern
    isParent?: boolean
    isChild?: boolean
    depthTier?: number
  }
): THREE.ShaderMaterial {
  const gridStep = radius > 60 ? 5.0 : radius > 20 ? 2.0 : 1.0
  const tier = opts?.depthTier ?? 0
  return new THREE.ShaderMaterial({
    vertexShader: FLOOR_VERTEX_SHADER,
    fragmentShader: FLOOR_FRAGMENT_SHADER,
    uniforms: {
      uColor: { value: color.clone() },
      uOpacity: { value: opacity },
      uGlowIntensity: { value: glowIntensity },
      uTime: timeUniform,
      uSelected: { value: selected ? 1.0 : 0.0 },
      uCentroid: { value: new THREE.Vector2(centroid[0], centroid[1]) },
      uRadius: { value: Math.max(0.5, radius) },
      uGridStep: { value: gridStep },
      uPatternMode: { value: patternToFloat(opts?.pattern) },
      uIsParent: { value: opts?.isParent ? 1.0 : 0.0 },
      uIsChild: { value: opts?.isChild ? 1.0 : 0.0 },
    },
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -Math.max(1, tier + 1),
    polygonOffsetUnits: -Math.max(1, tier + 1),
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
  })
}

function createContourMaterial(
  color: THREE.Color,
  opacity: number,
  glowIntensity: number,
  selected: boolean,
  timeUniform: ZoneTimeUniform,
  dashed = false
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: CONTOUR_VERTEX_SHADER,
    fragmentShader: CONTOUR_FRAGMENT_SHADER,
    uniforms: {
      uColor: { value: color.clone() },
      uOpacity: { value: opacity },
      uGlowIntensity: { value: glowIntensity },
      uSelected: { value: selected ? 1.0 : 0.0 },
      uTime: timeUniform,
      uDashed: { value: dashed ? 1.0 : 0.0 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  })
}

function createCurtainMaterial(
  color: THREE.Color,
  opacity: number,
  glowIntensity: number,
  height: number,
  selected: boolean,
  timeUniform: ZoneTimeUniform,
  isParent = false
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: CURTAIN_VERTEX_SHADER,
    fragmentShader: CURTAIN_FRAGMENT_SHADER,
    uniforms: {
      uColor: { value: color.clone() },
      uOpacity: { value: opacity },
      uGlowIntensity: { value: glowIntensity },
      uTime: timeUniform,
      uHeight: { value: Math.max(0.5, height) },
      uSelected: { value: selected ? 1.0 : 0.0 },
      uIsParent: { value: isParent ? 1.0 : 0.0 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  })
}

/* ---------------- 顶部悬浮文字牌 ---------------- */

interface ZoneLabelRenderMeta {
  hierarchyRole?: 'parent' | 'child' | 'standalone'
  childCount?: number
  parentZoneLabel?: string
  parentZoneColor?: string
}

function makeZoneLabelSprite(
  text: string,
  hexColor: string,
  worldScaleY: number,
  selected: boolean,
  objectId?: string,
  meta?: ZoneLabelRenderMeta
): THREE.Sprite {
  const isParent = meta?.hierarchyRole === 'parent' && (meta.childCount ?? 0) > 0
  const isChild = meta?.hierarchyRole === 'child' && Boolean(meta.parentZoneLabel)
  const aspect = isChild ? 4.4 : isParent ? 4.6 : 4.2
  let texture: THREE.Texture

  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas')
    canvas.width = 820
    canvas.height = Math.round(canvas.width / aspect)
    const ctx = canvas.getContext('2d')
    if (ctx) {
      const w = canvas.width
      const h = canvas.height
      const pad = 18
      const r = 24
      const fontFamily = '"Microsoft YaHei", "PingFang SC", "Segoe UI", sans-serif'
      ctx.clearRect(0, 0, w, h)

      // 荧光外发光阴影
      ctx.save()
      ctx.shadowColor = hexColor
      ctx.shadowBlur = selected ? 26 : 16
      ctx.fillStyle = selected ? 'rgba(12, 26, 44, 0.94)' : 'rgba(10, 18, 30, 0.88)'
      ctx.beginPath()
      ctx.roundRect(pad, pad, w - pad * 2, h - pad * 2, r)
      ctx.fill()

      ctx.lineWidth = selected ? 5.5 : isParent ? 4.2 : 3.5
      ctx.strokeStyle = hexColor
      ctx.stroke()
      ctx.restore()

      // 内层细亮玻璃高光边（母区使用双层细边强化层级感）
      ctx.save()
      ctx.strokeStyle = isParent ? 'rgba(255, 255, 255, 0.28)' : 'rgba(255, 255, 255, 0.16)'
      ctx.lineWidth = isParent ? 2 : 1.5
      ctx.beginPath()
      ctx.roundRect(pad + 5, pad + 5, w - (pad + 5) * 2, h - (pad + 5) * 2, r - 4)
      ctx.stroke()
      ctx.restore()

      if (isChild && meta?.parentZoneLabel) {
        const pColor = meta.parentZoneColor || hexColor
        // 顶部隶属眉标：↳ 隶属：母区名称
        const eyebrowY = pad + 42
        const eyebrowX = pad + 34
        ctx.save()
        ctx.fillStyle = pColor
        ctx.beginPath()
        ctx.arc(eyebrowX + 6, eyebrowY, 6, 0, Math.PI * 2)
        ctx.fill()
        ctx.font = `600 26px ${fontFamily}`
        ctx.fillStyle = 'rgba(203, 213, 225, 0.92)'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(`↳ 隶属 · ${meta.parentZoneLabel}`, eyebrowX + 20, eyebrowY, w - eyebrowX - pad - 44)
        ctx.restore()

        // 子区主标题行
        const dotX = pad + 40
        const mainY = h * 0.65
        ctx.save()
        ctx.shadowColor = hexColor
        ctx.shadowBlur = 14
        ctx.fillStyle = hexColor
        ctx.beginPath()
        ctx.arc(dotX, mainY, 9.5, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = '#ffffff'
        ctx.beginPath()
        ctx.arc(dotX, mainY, 4, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()

        const textLeft = dotX + 26
        const maxTextW = w - textLeft - pad - 24
        let fontSize = 48
        ctx.font = `700 ${fontSize}px ${fontFamily}`
        while (ctx.measureText(text).width > maxTextW && fontSize > 24) {
          fontSize -= 2
          ctx.font = `700 ${fontSize}px ${fontFamily}`
        }
        ctx.fillStyle = '#f8fafc'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)'
        ctx.shadowBlur = 6
        ctx.fillText(text, textLeft, mainY + 1, maxTextW)
      } else {
        // 左侧荧光状态光点
        const dotX = pad + 38
        const dotY = h * 0.5
        ctx.save()
        ctx.shadowColor = hexColor
        ctx.shadowBlur = 14
        ctx.fillStyle = hexColor
        ctx.beginPath()
        ctx.arc(dotX, dotY, 10, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = '#ffffff'
        ctx.beginPath()
        ctx.arc(dotX, dotY, 4.5, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()

        let textLeft = dotX + 26
        let badgeRightWidth = 0

        if (isParent) {
          // 母区右侧统计角标：「母区 · N子区」
          const badgeText = `母区 · ${meta?.childCount ?? 0}子区`
          ctx.font = `700 28px ${fontFamily}`
          const bw = Math.min(240, ctx.measureText(badgeText).width + 34)
          const bh = 48
          const bx = w - pad - 22 - bw
          const by = (h - bh) * 0.5
          ctx.save()
          ctx.fillStyle = 'rgba(255, 255, 255, 0.10)'
          ctx.strokeStyle = hexColor
          ctx.lineWidth = 2
          ctx.beginPath()
          ctx.roundRect(bx, by, bw, bh, 14)
          ctx.fill()
          ctx.stroke()
          ctx.fillStyle = '#f8fafc'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(badgeText, bx + bw * 0.5, by + bh * 0.5 + 1, bw - 16)
          ctx.restore()
          badgeRightWidth = bw + 20
        }

        const maxTextW = w - textLeft - pad - 24 - badgeRightWidth
        let fontSize = isParent ? 54 : 56
        ctx.font = `700 ${fontSize}px ${fontFamily}`
        while (ctx.measureText(text).width > maxTextW && fontSize > 26) {
          fontSize -= 2
          ctx.font = `700 ${fontSize}px ${fontFamily}`
        }
        ctx.fillStyle = '#f8fafc'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)'
        ctx.shadowBlur = 6
        ctx.fillText(text, textLeft, h * 0.5 + 1, maxTextW)
      }
    }

    const canvasTex = new THREE.CanvasTexture(canvas)
    canvasTex.colorSpace = THREE.SRGBColorSpace
    canvasTex.generateMipmaps = false
    canvasTex.minFilter = THREE.LinearFilter
    canvasTex.magFilter = THREE.LinearFilter
    texture = canvasTex
  } else {
    // Node 无头单测环境下安全降级为 1x1 占位纹理
    const data = new Uint8Array([0, 245, 212, 255])
    texture = new THREE.DataTexture(data, 1, 1)
    texture.needsUpdate = true
  }

  const mat = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })
  const sprite = new THREE.Sprite(mat)
  sprite.scale.set(worldScaleY * aspect, worldScaleY, 1)
  sprite.renderOrder = 999
  sprite.userData.skipAO = true
  sprite.userData.zoneBaseScaleY = worldScaleY
  sprite.userData.zoneAspect = aspect
  if (objectId) {
    sprite.userData.objectId = objectId
    sprite.userData.zoneLabelPickable = true
  }
  return sprite
}

/* ---------------- 完整高亮区域组构建 ---------------- */

/**
 * 构建单个 3D 荧光高亮区域对象组（荧光底面 + 高亮轮廓边 + 向上渐隐光幕 + 子母角标/连线 + 防重叠悬浮文字牌）。
 */
export function buildHighlightZoneGroup(
  item: HighlightZoneItem,
  timeUniform: ZoneTimeUniform
): THREE.Group {
  const group = new THREE.Group()
  group.name = `highlight-zone:${item.objectId}`
  group.userData.objectId = item.objectId
  group.userData.isHighlightZone = true
  group.userData.skipAO = true

  if (item.points.length < 3) return group

  const hex = item.color || DEFAULT_COLOR
  const color = new THREE.Color(hex)
  const opacity = THREE.MathUtils.clamp(item.opacity ?? DEFAULT_OPACITY, 0.15, 1.0)
  const glowIntensity = THREE.MathUtils.clamp(item.glowIntensity ?? DEFAULT_GLOW, 0.5, 3.0)
  const height = Math.max(0.5, Number.isFinite(item.height) ? item.height : DEFAULT_HEIGHT)
  const labelOffset = Number.isFinite(item.labelOffset) ? (item.labelOffset as number) : DEFAULT_LABEL_OFFSET
  const selected = Boolean(item.selected)
  const showLabel = item.showLabel !== false
  const role = item.hierarchyRole ?? (item.parentZoneId ? 'child' : (item.childCount ?? 0) > 0 ? 'parent' : 'standalone')
  const isParent = role === 'parent'
  const isChild = role === 'child'
  const depthTier = item.hierarchyDepth ?? (isChild ? 1 : 0)
  const floorOffset = Number.isFinite(item.layerOffsetY) ? (item.layerOffsetY as number) : 0.03 + depthTier * 0.05
  const dashed = item.contourStyle ? item.contourStyle === 'dashed' : isChild
  const pattern: HighlightZonePattern = item.pattern && item.pattern !== 'auto'
    ? item.pattern
    : isChild
      ? 'hatch'
      : 'grid'

  const centroid = computePolygonCentroid(item.points)
  const anchor = item.anchorXZ ?? centroid
  const bounds = computePolygonBounds2D(item.points)

  // 1. 荧光半透明底面（按层级与重叠自动错开标高，彻底消除 Z-fighting；底纹按子母/重叠自动区分）
  const floorGeo = buildFloorGeometry(item.points, item.baseY, floorOffset)
  const floorMat = createFloorMaterial(color, opacity, glowIntensity, selected, centroid, bounds.radius, timeUniform, {
    pattern,
    isParent,
    isChild,
    depthTier,
  })
  const floorMesh = new THREE.Mesh(floorGeo, floorMat)
  floorMesh.name = 'zone-floor'
  floorMesh.renderOrder = 20 + depthTier * 2
  floorMesh.userData.objectId = item.objectId
  floorMesh.userData.zonePickable = true
  floorMesh.userData.skipAO = true
  group.add(floorMesh)

  // 2. 底部高亮荧光轮廓带（实线母区 / 流动虚线子区与重叠区）+ 远景清晰轮廓线
  const contourY = item.baseY + floorOffset + 0.016
  const ribbonWidth =
    THREE.MathUtils.clamp(bounds.radius * 0.018, 0.08, 0.42) *
    (selected ? 1.25 : isParent ? 1.18 : 1.0)
  const ribbonGeo = buildContourRibbonGeometry(item.points, contourY, ribbonWidth)
  const ribbonMat = createContourMaterial(color, opacity, glowIntensity, selected, timeUniform, dashed)
  const ribbonMesh = new THREE.Mesh(ribbonGeo, ribbonMat)
  ribbonMesh.name = 'zone-contour-ribbon'
  ribbonMesh.renderOrder = 22 + depthTier * 2
  ribbonMesh.userData.skipAO = true
  group.add(ribbonMesh)

  const linePts = item.points.map((p) => new THREE.Vector3(p[0], contourY + 0.012, p[1]))
  const lineGeo = new THREE.BufferGeometry().setFromPoints(linePts)
  const coreLineColor = color.clone().lerp(new THREE.Color(0xffffff), selected ? 0.42 : 0.25)
  if (dashed) {
    const dashLen = THREE.MathUtils.clamp(bounds.radius * 0.06, 0.6, 2.2)
    const dashedLineMat = new THREE.LineDashedMaterial({
      color: coreLineColor,
      dashSize: dashLen,
      gapSize: dashLen * 0.55,
      transparent: true,
      opacity: Math.min(1, opacity + 0.28),
      depthWrite: false,
    })
    const contourLine = new THREE.LineLoop(lineGeo, dashedLineMat)
    contourLine.computeLineDistances()
    contourLine.name = 'zone-contour-line'
    contourLine.renderOrder = 23 + depthTier * 2
    contourLine.userData.skipAO = true
    group.add(contourLine)
  } else {
    const lineMat = new THREE.LineBasicMaterial({
      color: coreLineColor,
      transparent: true,
      opacity: Math.min(1, opacity + 0.25),
      depthWrite: false,
    })
    const contourLine = new THREE.LineLoop(lineGeo, lineMat)
    contourLine.name = 'zone-contour-line'
    contourLine.renderOrder = 23 + depthTier * 2
    contourLine.userData.skipAO = true
    group.add(contourLine)
  }

  // 2b. 母级区域（或选中区域）顶点角标竖向光柱，强化外围包络界限感
  if (isParent || selected) {
    const beaconH = Math.min(height * 0.48, isParent ? 5.5 : 3.2)
    const beaconPts: THREE.Vector3[] = []
    for (const p of item.points) {
      beaconPts.push(new THREE.Vector3(p[0], contourY, p[1]))
      beaconPts.push(new THREE.Vector3(p[0], contourY + beaconH, p[1]))
    }
    const beaconGeo = new THREE.BufferGeometry().setFromPoints(beaconPts)
    const beaconMat = new THREE.LineBasicMaterial({
      color: coreLineColor,
      transparent: true,
      opacity: isParent ? 0.88 : 0.72,
      depthWrite: false,
    })
    const beacons = new THREE.LineSegments(beaconGeo, beaconMat)
    beacons.name = 'zone-corner-beacons'
    beacons.renderOrder = 24 + depthTier * 2
    beacons.userData.skipAO = true
    group.add(beacons)
  }

  // 3. 四周从地面向上渐隐发光光幕
  const curtainGeo = buildCurtainGeometry(item.points, item.baseY, height)
  const curtainMat = createCurtainMaterial(color, opacity, glowIntensity, height, selected, timeUniform, isParent)
  const curtainMesh = new THREE.Mesh(curtainGeo, curtainMat)
  curtainMesh.name = 'zone-curtain'
  curtainMesh.renderOrder = 25 + depthTier * 2
  curtainMesh.userData.objectId = item.objectId
  curtainMesh.userData.zonePickable = true
  curtainMesh.userData.skipAO = true
  group.add(curtainMesh)

  // 3b. 子级区域与母区锚点之间的归属引导虚线
  if (isChild && item.parentZoneAnchor) {
    const [px, py, pz] = item.parentZoneAnchor
    const tetherY = Math.max(item.baseY + floorOffset + 0.08, py)
    const tetherGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(anchor[0], item.baseY + floorOffset + 0.08, anchor[1]),
      new THREE.Vector3(px, tetherY, pz),
    ])
    const pColor = item.parentZoneColor ? new THREE.Color(item.parentZoneColor) : color
    const tetherColor = color.clone().lerp(pColor, 0.5)
    const tetherMat = new THREE.LineDashedMaterial({
      color: tetherColor,
      dashSize: Math.max(0.8, bounds.radius * 0.08),
      gapSize: Math.max(0.5, bounds.radius * 0.05),
      transparent: true,
      opacity: selected ? 0.88 : 0.44,
      depthWrite: false,
    })
    const tetherLine = new THREE.Line(tetherGeo, tetherMat)
    tetherLine.computeLineDistances()
    tetherLine.name = 'zone-parent-tether'
    tetherLine.renderOrder = 24 + depthTier * 2
    tetherLine.userData.skipAO = true
    group.add(tetherLine)
  }

  // 4. 顶部悬浮文字标识 + 防重叠斜引线
  const trimmedLabel = item.label.trim()
  if (showLabel && trimmedLabel.length > 0) {
    const span = Math.max(bounds.width, bounds.depth, height)
    const roleScale = isParent ? 1.12 : isChild ? 0.94 : 1.0
    const labelScaleY = THREE.MathUtils.clamp(span * 0.075, 1.35, 9.5) * roleScale
    const labelY = item.baseY + height + labelOffset + depthTier * 0.25
    const labelX = anchor[0] + (item.labelOffsetXZ?.[0] ?? 0)
    const labelZ = anchor[1] + (item.labelOffsetXZ?.[1] ?? 0)

    const sprite = makeZoneLabelSprite(trimmedLabel, hex, labelScaleY, selected, item.objectId, {
      hierarchyRole: role,
      childCount: item.childCount,
      parentZoneLabel: item.parentZoneLabel,
      parentZoneColor: item.parentZoneColor,
    })
    sprite.name = 'zone-label'
    sprite.position.set(labelX, labelY, labelZ)
    group.add(sprite)

    // 导引线：从锚点光幕中下部连到避让后的文字牌下沿
    const guideStartY = item.baseY + Math.min(height * 0.35, 3.5)
    const guideEndY = Math.max(guideStartY + 0.2, labelY - labelScaleY * 0.48)
    const guideGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(anchor[0], guideStartY, anchor[1]),
      new THREE.Vector3(labelX, guideEndY, labelZ),
    ])
    const guideMat = new THREE.LineBasicMaterial({
      color: coreLineColor,
      transparent: true,
      opacity: selected ? 0.88 : 0.62,
      depthWrite: false,
    })
    const guideLine = new THREE.Line(guideGeo, guideMat)
    guideLine.name = 'zone-label-guide'
    guideLine.renderOrder = 26 + depthTier * 2
    guideLine.userData.skipAO = true
    group.add(guideLine)

    // 导引线底部微光锚点
    const dotRadius = THREE.MathUtils.clamp(span * 0.006, 0.08, 0.35)
    const dotGeo = new THREE.SphereGeometry(dotRadius, 10, 10)
    const dotMat = new THREE.MeshBasicMaterial({
      color: coreLineColor,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    })
    const dot = new THREE.Mesh(dotGeo, dotMat)
    dot.name = 'zone-label-anchor'
    dot.position.set(anchor[0], guideStartY, anchor[1])
    dot.renderOrder = 27 + depthTier * 2
    dot.userData.skipAO = true
    group.add(dot)
  }

  return group
}

/** 构建文字指示放置模式下的实时光标预览锚点（地面光环 + 竖向指示线） */
export function buildDraftCalloutGroup(point: Vec3, hexColor = '#ffd166'): THREE.Group {
  const group = new THREE.Group()
  group.name = 'callout-draft'
  group.userData.skipAO = true

  const color = new THREE.Color(hexColor)
  const [x, y, z] = point

  const ringGeo = new THREE.RingGeometry(0.35, 0.62, 28)
  ringGeo.rotateX(-Math.PI / 2)
  const ring = new THREE.Mesh(
    ringGeo,
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    })
  )
  ring.position.set(x, y + 0.06, z)
  ring.renderOrder = 995
  ring.userData.skipAO = true
  group.add(ring)

  const dot = new THREE.Mesh(
    new THREE.SphereGeometry(0.18, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, depthWrite: false })
  )
  dot.position.set(x, y + 0.08, z)
  dot.renderOrder = 996
  dot.userData.skipAO = true
  group.add(dot)

  const stemGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(x, y + 0.08, z),
    new THREE.Vector3(x + 1.8, y + 5.2, z),
  ])
  const stem = new THREE.Line(
    stemGeo,
    new THREE.LineDashedMaterial({
      color,
      dashSize: 0.45,
      gapSize: 0.25,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
      depthWrite: false,
    })
  )
  stem.computeLineDistances()
  stem.renderOrder = 995
  stem.userData.skipAO = true
  group.add(stem)

  return group
}

/* ---------------- 框选/多边形绘制草图构建 ---------------- */

/** 构建实时交互绘制草图（拖拽矩形光幕、多边形顶点、光标引导线、起点吸附环、实时尺寸/面积标签） */
export function buildDraftZoneGroup(
  draft: HighlightZoneDraft,
  timeUniform: ZoneTimeUniform
): THREE.Group {
  const group = new THREE.Group()
  group.name = 'highlight-zone-draft'
  group.userData.skipAO = true

  const hex = draft.color || DEFAULT_COLOR
  const color = new THREE.Color(hex)
  const brightColor = color.clone().lerp(new THREE.Color(0xffffff), 0.35)
  const height = Math.max(0.5, draft.height ?? DEFAULT_HEIGHT)
  const baseY = draft.baseY

  if (draft.mode === 'rect') {
    const start = draft.points[0]
    const cur = draft.cursor
    if (!start || !cur) return group
    const rectPts = rectPointsFromCorners(start, cur)
    const bounds = computePolygonBounds2D(rectPts)
    const area = bounds.width * bounds.depth

    if (bounds.width > 0.05 && bounds.depth > 0.05) {
      const centroid = computePolygonCentroid(rectPts)

      const floorMesh = new THREE.Mesh(
        buildFloorGeometry(rectPts, baseY, 0.04),
        createFloorMaterial(color, 0.65, 1.35, true, centroid, bounds.radius, timeUniform)
      )
      floorMesh.renderOrder = 30
      floorMesh.userData.skipAO = true
      group.add(floorMesh)

      const ribbonWidth = THREE.MathUtils.clamp(bounds.radius * 0.02, 0.08, 0.35)
      const ribbonMesh = new THREE.Mesh(
        buildContourRibbonGeometry(rectPts, baseY + 0.06, ribbonWidth),
        createContourMaterial(color, 0.85, 1.5, true, timeUniform)
      )
      ribbonMesh.renderOrder = 31
      ribbonMesh.userData.skipAO = true
      group.add(ribbonMesh)

      const curtainMesh = new THREE.Mesh(
        buildCurtainGeometry(rectPts, baseY, height),
        createCurtainMaterial(color, 0.56, 1.35, height, true, timeUniform)
      )
      curtainMesh.renderOrder = 32
      curtainMesh.userData.skipAO = true
      group.add(curtainMesh)

      const span = Math.max(bounds.width, bounds.depth, height)
      const labelScaleY = THREE.MathUtils.clamp(span * 0.07, 1.3, 8.0)
      const tagText = `${bounds.width.toFixed(1)}m × ${bounds.depth.toFixed(1)}m · ${area.toFixed(1)}㎡`
      const sprite = makeZoneLabelSprite(tagText, hex, labelScaleY, true)
      sprite.position.set(centroid[0], baseY + height * 0.65 + 1.2, centroid[1])
      group.add(sprite)
    }

    // 起点与当前角点标记
    const dotRadius = THREE.MathUtils.clamp(Math.hypot(cur[0] - start[0], cur[1] - start[1]) * 0.014, 0.12, 0.55)
    for (const pt of [start, cur]) {
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(dotRadius, 12, 12),
        new THREE.MeshBasicMaterial({ color: brightColor, depthTest: false, depthWrite: false })
      )
      dot.position.set(pt[0], baseY + 0.09, pt[1])
      dot.renderOrder = 995
      dot.userData.skipAO = true
      group.add(dot)
    }
    return group
  }

  // polygon 模式
  const pts = draft.points
  const cur = draft.cursor ?? null
  if (pts.length === 0 && !cur) return group

  const allPts: Array<[number, number]> = cur ? [...pts, cur] : [...pts]
  const bounds = computePolygonBounds2D(allPts)
  const refSpan = Math.max(bounds.width, bounds.depth, 6)
  const dotRadius = THREE.MathUtils.clamp(refSpan * 0.014, 0.14, 0.65)

  // 预览多边形（>= 3 点时实时渲染半透明底面与光幕）
  const previewPts: Array<[number, number]> =
    draft.snapToStart && pts.length >= 3
      ? pts
      : cur && pts.length >= 2
        ? [...pts, cur]
        : pts

  if (previewPts.length >= 3 && computePolygonArea(previewPts) > 0.05) {
    const pBounds = computePolygonBounds2D(previewPts)
    const centroid = computePolygonCentroid(previewPts)
    const area = computePolygonArea(previewPts)

    const floorMesh = new THREE.Mesh(
      buildFloorGeometry(previewPts, baseY, 0.04),
      createFloorMaterial(color, 0.58, 1.3, Boolean(draft.snapToStart), centroid, pBounds.radius, timeUniform)
    )
    floorMesh.renderOrder = 30
    floorMesh.userData.skipAO = true
    group.add(floorMesh)

    const curtainMesh = new THREE.Mesh(
      buildCurtainGeometry(previewPts, baseY, height),
      createCurtainMaterial(color, 0.50, 1.3, height, Boolean(draft.snapToStart), timeUniform)
    )
    curtainMesh.renderOrder = 32
    curtainMesh.userData.skipAO = true
    group.add(curtainMesh)

    const labelScaleY = THREE.MathUtils.clamp(Math.max(pBounds.width, pBounds.depth, height) * 0.068, 1.3, 8.0)
    const perimeter = computePolygonPerimeter(previewPts)
    const tagText = draft.snapToStart
      ? draft.showLength
        ? `点击起点闭合 · ${area.toFixed(1)}㎡ · 周长 ${perimeter.toFixed(1)}m`
        : `点击起点闭合 · ${area.toFixed(1)}㎡`
      : draft.showLength
        ? `${pts.length} 点 · ${area.toFixed(1)}㎡ · 周长 ${perimeter.toFixed(1)}m`
        : `${pts.length} 顶点 · ${area.toFixed(1)}㎡`
    const sprite = makeZoneLabelSprite(tagText, hex, labelScaleY, Boolean(draft.snapToStart))
    sprite.position.set(centroid[0], baseY + height * 0.65 + 1.2, centroid[1])
    group.add(sprite)
  }

  // 已落点实线折线
  if (pts.length >= 2) {
    const linePts = pts.map((p) => new THREE.Vector3(p[0], baseY + 0.08, p[1]))
    const solidLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(linePts),
      new THREE.LineBasicMaterial({
        color: brightColor,
        transparent: true,
        opacity: 0.96,
        depthWrite: false,
      })
    )
    solidLine.renderOrder = 992
    solidLine.userData.skipAO = true
    group.add(solidLine)
  }

  // 当前光标引导虚线（从末点到光标，或吸附到起点）
  if (pts.length >= 1 && (cur || draft.snapToStart)) {
    const last = pts[pts.length - 1]!
    const target = draft.snapToStart ? pts[0]! : cur!
    const guidePts = [
      new THREE.Vector3(last[0], baseY + 0.09, last[1]),
      new THREE.Vector3(target[0], baseY + 0.09, target[1]),
    ]
    const guideGeo = new THREE.BufferGeometry().setFromPoints(guidePts)
    const guideMat = new THREE.LineDashedMaterial({
      color: draft.snapToStart ? 0xffe600 : brightColor,
      dashSize: Math.max(0.45, refSpan * 0.025),
      gapSize: Math.max(0.28, refSpan * 0.015),
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    })
    const guideLine = new THREE.Line(guideGeo, guideMat)
    guideLine.computeLineDistances()
    guideLine.renderOrder = 993
    guideLine.userData.skipAO = true
    group.add(guideLine)
  }

  // 已落点圆点（起点放大高亮）
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!
    const isFirst = i === 0
    const r = isFirst ? dotRadius * 1.35 : dotRadius
    const dotColor = isFirst && draft.snapToStart ? 0xffe600 : isFirst ? 0xffffff : brightColor
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(r, 12, 12),
      new THREE.MeshBasicMaterial({ color: dotColor, depthTest: false, depthWrite: false })
    )
    dot.position.set(p[0], baseY + 0.1, p[1])
    dot.renderOrder = 996
    dot.userData.skipAO = true
    group.add(dot)
  }

  // 起点闭合吸附光环（>= 3 点时高亮提示）
  if (pts.length >= 3) {
    const first = pts[0]!
    const innerR = dotRadius * (draft.snapToStart ? 1.9 : 1.55)
    const outerR = dotRadius * (draft.snapToStart ? 2.85 : 2.2)
    const ringGeo = new THREE.RingGeometry(innerR, outerR, 28)
    ringGeo.rotateX(-Math.PI / 2)
    const ringMat = new THREE.MeshBasicMaterial({
      color: draft.snapToStart ? 0xffe600 : brightColor,
      transparent: true,
      opacity: draft.snapToStart ? 0.95 : 0.45,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    })
    const ring = new THREE.Mesh(ringGeo, ringMat)
    ring.position.set(first[0], baseY + 0.11, first[1])
    ring.renderOrder = 997
    ring.userData.skipAO = true
    group.add(ring)
  }

  // 当前光标实时预览小点
  if (cur && !draft.snapToStart) {
    const curDot = new THREE.Mesh(
      new THREE.SphereGeometry(dotRadius * 0.72, 10, 10),
      new THREE.MeshBasicMaterial({
        color: brightColor,
        transparent: true,
        opacity: 0.72,
        depthTest: false,
        depthWrite: false,
      })
    )
    curDot.position.set(cur[0], baseY + 0.09, cur[1])
    curDot.renderOrder = 995
    curDot.userData.skipAO = true
    group.add(curDot)
  }

  return group
}

/* ---------------- GPU 资源释放 ---------------- */

/** 递归释放区域组或其子树的全部 BufferGeometry、Material 与 CanvasTexture/DataTexture */
export function disposeZoneObject(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (
      obj instanceof THREE.Mesh ||
      obj instanceof THREE.Line ||
      obj instanceof THREE.LineLoop ||
      obj instanceof THREE.LineSegments
    ) {
      obj.geometry.dispose()
      const mat = obj.material
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose())
      else mat.dispose()
    } else if (obj instanceof THREE.Sprite) {
      obj.material.map?.dispose()
      obj.material.dispose()
    }
  })
}
