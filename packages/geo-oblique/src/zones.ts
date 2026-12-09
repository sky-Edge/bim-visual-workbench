import type { FlattenCutoutMode, FlattenCutoutZone, Vec2 } from './types'

const EPS = 1e-9

export interface CreateAutoBoxZoneOptions {
  id?: string
  name?: string
  enabled?: boolean
  featherM?: number
}

export interface PolygonValidationResult {
  valid: boolean
  /** 多边形面积（平方米，非负） */
  areaM2: number
  /** 是否存在边自相交 */
  selfIntersects: boolean
  /** 错误信息列表（valid=true 时为空） */
  errors: string[]
}

/**
 * 根据现有 BIM/CAD 模型水平包围盒一键生成带边距的挖洞/压平多边形区域（场景局部 XZ 坐标）。
 */
export function createAutoBoxZone(
  boundsMinXZ: Vec2,
  boundsMaxXZ: Vec2,
  marginM: number,
  mode: FlattenCutoutMode,
  targetY?: number,
  options?: CreateAutoBoxZoneOptions,
): FlattenCutoutZone {
  if (
    !Number.isFinite(boundsMinXZ[0]) ||
    !Number.isFinite(boundsMinXZ[1]) ||
    !Number.isFinite(boundsMaxXZ[0]) ||
    !Number.isFinite(boundsMaxXZ[1]) ||
    !Number.isFinite(marginM)
  ) {
    throw new Error('createAutoBoxZone 参数包含非法数值（NaN/Infinity）')
  }

  const rawMinX = Math.min(boundsMinXZ[0], boundsMaxXZ[0])
  const rawMaxX = Math.max(boundsMinXZ[0], boundsMaxXZ[0])
  const rawMinZ = Math.min(boundsMinXZ[1], boundsMaxXZ[1])
  const rawMaxZ = Math.max(boundsMinXZ[1], boundsMaxXZ[1])

  const minX = rawMinX - marginM
  const maxX = rawMaxX + marginM
  const minZ = rawMinZ - marginM
  const maxZ = rawMaxZ + marginM

  if (maxX <= minX + EPS || maxZ <= minZ + EPS) {
    throw new Error('外扩边距后的区域尺寸无效（宽或高 <= 0）')
  }

  const polygonXZ: Vec2[] = [
    [minX, minZ],
    [maxX, minZ],
    [maxX, maxZ],
    [minX, maxZ],
  ]

  const defaultName = mode === 'cutout' ? '自动模型范围挖洞' : '自动模型范围压平'
  const id = options?.id ?? `zone-${mode}-${Math.round(minX)}_${Math.round(minZ)}`

  return {
    id,
    name: options?.name ?? defaultName,
    mode,
    enabled: options?.enabled ?? true,
    targetY: mode === 'flatten' ? (targetY ?? 0) : targetY,
    featherM: options?.featherM ?? 0,
    polygonXZ,
  }
}

/** 计算点到线段 AB 的最短距离（XZ 平面） */
function pointToSegmentDistXZ(px: number, pz: number, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const lenSq = dx * dx + dz * dz
  if (lenSq < EPS * EPS) {
    return Math.hypot(px - a[0], pz - a[1])
  }
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / lenSq))
  const projX = a[0] + t * dx
  const projZ = a[1] + t * dz
  return Math.hypot(px - projX, pz - projZ)
}

/**
 * 判断点 (x, z) 是否位于 XZ 平面多边形内部或边界上（射线法 + 边界容差）。
 */
export function pointInPolygonXZ(
  x: number,
  z: number,
  polygonXZ: readonly Vec2[],
): boolean {
  const n = polygonXZ.length
  if (n < 3 || !Number.isFinite(x) || !Number.isFinite(z)) {
    return false
  }

  // 先判边界命中
  for (let i = 0, j = n - 1; i < n; j = i++) {
    if (pointToSegmentDistXZ(x, z, polygonXZ[j], polygonXZ[i]) <= EPS) {
      return true
    }
  }

  // 奇偶射线法
  let inside = false
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygonXZ[i][0]
    const zi = polygonXZ[i][1]
    const xj = polygonXZ[j][0]
    const zj = polygonXZ[j][1]

    const intersect =
      (zi > z) !== (zj > z) &&
      x < ((xj - xi) * (z - zi)) / (zj - zi) + xi
    if (intersect) {
      inside = !inside
    }
  }

  return inside
}

/** 计算点 (x, z) 到多边形边界的最短距离（米，用于边缘羽化计算） */
export function distanceToPolygonEdgeXZ(
  x: number,
  z: number,
  polygonXZ: readonly Vec2[],
): number {
  const n = polygonXZ.length
  if (n === 0) return Infinity
  if (n === 1) return Math.hypot(x - polygonXZ[0][0], z - polygonXZ[0][1])

  let minDist = Infinity
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const d = pointToSegmentDistXZ(x, z, polygonXZ[j], polygonXZ[i])
    if (d < minDist) minDist = d
  }
  return minDist
}

/** 计算 XZ 平面多边形有符号面积（鞋带公式） */
export function polygonSignedAreaXZ(polygonXZ: readonly Vec2[]): number {
  const n = polygonXZ.length
  if (n < 3) return 0
  let sum = 0
  for (let i = 0, j = n - 1; i < n; j = i++) {
    sum += polygonXZ[j][0] * polygonXZ[i][1] - polygonXZ[i][0] * polygonXZ[j][1]
  }
  return sum * 0.5
}

/** 计算多边形 XZ 外包围盒 [minX, minZ, maxX, maxZ] */
export function getPolygonBoundsXZ(
  polygonXZ: readonly Vec2[],
): [number, number, number, number] | null {
  if (polygonXZ.length === 0) return null
  let minX = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxZ = -Infinity
  for (const [x, z] of polygonXZ) {
    if (x < minX) minX = x
    if (z < minZ) minZ = z
    if (x > maxX) maxX = x
    if (z > maxZ) maxZ = z
  }
  return [minX, minZ, maxX, maxZ]
}

function cross2d(o: Vec2, a: Vec2, b: Vec2): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
}

function onSegment(a: Vec2, b: Vec2, p: Vec2): boolean {
  return (
    p[0] >= Math.min(a[0], b[0]) - EPS &&
    p[0] <= Math.max(a[0], b[0]) + EPS &&
    p[1] >= Math.min(a[1], b[1]) - EPS &&
    p[1] <= Math.max(a[1], b[1]) + EPS
  )
}

function segmentsIntersect(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): boolean {
  const d1 = cross2d(b1, b2, a1)
  const d2 = cross2d(b1, b2, a2)
  const d3 = cross2d(a1, a2, b1)
  const d4 = cross2d(a1, a2, b2)

  if (((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) &&
      ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))) {
    return true
  }
  if (Math.abs(d1) <= EPS && onSegment(b1, b2, a1)) return true
  if (Math.abs(d2) <= EPS && onSegment(b1, b2, a2)) return true
  if (Math.abs(d3) <= EPS && onSegment(a1, a2, b1)) return true
  if (Math.abs(d4) <= EPS && onSegment(a1, a2, b2)) return true
  return false
}

/**
 * 校验压平/挖洞多边形是否合法（顶点数、有限数值、无退化重合边、面积 > 0、无自相交）。
 */
export function validatePolygonXZ(polygonXZ: readonly Vec2[]): PolygonValidationResult {
  const errors: string[] = []

  if (!Array.isArray(polygonXZ) || polygonXZ.length < 3) {
    return {
      valid: false,
      areaM2: 0,
      selfIntersects: false,
      errors: ['多边形至少需要 3 个顶点'],
    }
  }

  for (let i = 0; i < polygonXZ.length; i++) {
    const pt = polygonXZ[i]
    if (!Array.isArray(pt) || pt.length < 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) {
      errors.push(`第 ${i + 1} 个顶点坐标无效`)
    }
  }
  if (errors.length > 0) {
    return { valid: false, areaM2: 0, selfIntersects: false, errors }
  }

  // 若末点与首点完全重合，去重后再校验边
  const pts: Vec2[] = [...polygonXZ]
  if (
    pts.length > 3 &&
    Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= EPS
  ) {
    pts.pop()
  }

  const n = pts.length
  if (n < 3) {
    return {
      valid: false,
      areaM2: 0,
      selfIntersects: false,
      errors: ['去重闭合点后顶点少于 3 个'],
    }
  }

  for (let i = 0; i < n; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % n]
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= EPS) {
      errors.push(`第 ${i + 1} 条边存在相邻重复顶点`)
    }
  }

  const areaM2 = Math.abs(polygonSignedAreaXZ(pts))
  if (areaM2 <= 1e-6) {
    errors.push('多边形面积近似为 0（顶点共线或退化）')
  }

  // 检查非相邻边是否自相交
  let selfIntersects = false
  for (let i = 0; i < n && !selfIntersects; i++) {
    const a1 = pts[i]
    const a2 = pts[(i + 1) % n]
    for (let j = i + 2; j < n; j++) {
      // 首边与末边共享首顶点，跳过
      if (i === 0 && j === n - 1) continue
      const b1 = pts[j]
      const b2 = pts[(j + 1) % n]
      if (segmentsIntersect(a1, a2, b1, b2)) {
        selfIntersects = true
        errors.push('多边形边界存在自相交，请调整顶点顺序')
        break
      }
    }
  }

  return {
    valid: errors.length === 0,
    areaM2,
    selfIntersects,
    errors,
  }
}
