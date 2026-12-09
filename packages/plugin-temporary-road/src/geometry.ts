/**
 * 施工便道纯几何构建引擎（XZ 平面，Y 轴向上，单位米）。
 *
 * 硬约束：不依赖 Three.js / WebGL，只产出 @bimvz/core-types 的 GeometryData，
 * 可在 Node 单测与渲染进程中零差别运行，并随 SceneDocument.importedGeometries 完整持久化。
 *
 * 提供两种保真实体几何：
 * 1. extrudeRoadPolygon —— 任意简单多边形（凸/凹/任意顶点数）耳切剖分 + 实体挤出，
 *    轮廓与用户输入顶点 100% 一致，绝不用矩形拼接或外接矩形替代。
 * 2. extrudeRoadRibbon —— 折线路径或闭环中线按宽度连续扫掠，拐角自动斜接（miter）/ 锐角斜切（bevel），
 *    生成一整块无缝、无穿插、无矩形伸出角的连续路面实体。
 */

import { boundsFromPositions, SceneError, type Bounds3, type GeometryData } from '@bimvz/core-types'
import type { Ring2D } from './ring.js'

const EPS = 1e-9
const AREA_EPS = 1e-6
const COLLINEAR_SIN_EPS = 1e-7
const DEFAULT_UV_TILE_M = 6.2
const DEFAULT_MITER_LIMIT = 2.5

type Pt2 = [number, number]

/** 2D 叉积 (b - a) × (c - a)（XZ 平面：>0 表示在数学 (x,z) 坐标系下左转） */
function cross2D(a: Pt2, b: Pt2, c: Pt2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

/** XZ 平面多边形有符号面积 */
export function polygonSignedArea(pts: ReadonlyArray<Pt2>): number {
  const n = pts.length
  if (n < 3) return 0
  let s = 0
  for (let i = 0; i < n; i++) {
    const a = pts[i]!
    const b = pts[(i + 1) % n]!
    s += a[0] * b[1] - b[0] * a[1]
  }
  return s * 0.5
}

/** 校验并拷贝 2D 点列，拒绝 NaN / Infinity */
function validatePoints(points: ReadonlyArray<Pt2>): Pt2[] {
  const out: Pt2[] = []
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
      throw new SceneError('E_INVALID_ARGUMENT', 'point coordinates must be finite', { index: i, point: p })
    }
    out.push([p[0], p[1]])
  }
  return out
}

/** 去除相邻重复点与首尾重合点（保留单份顶点，绝不双删） */
function dedupeRing(points: ReadonlyArray<Pt2>, tol: number): Pt2[] {
  const out: Pt2[] = []
  for (const p of points) {
    const last = out[out.length - 1]
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > tol) {
      out.push(p)
    }
  }
  while (out.length > 2) {
    const a = out[0]!
    const b = out[out.length - 1]!
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol) out.pop()
    else break
  }
  return out
}

/** 判断点 p 是否落在线段 [a, b] 上（含端点） */
function pointOnSegment2D(p: Pt2, a: Pt2, b: Pt2, eps = 1e-8): boolean {
  const minX = Math.min(a[0], b[0]) - eps
  const maxX = Math.max(a[0], b[0]) + eps
  const minZ = Math.min(a[1], b[1]) - eps
  const maxZ = Math.max(a[1], b[1]) + eps
  if (p[0] < minX || p[0] > maxX || p[1] < minZ || p[1] > maxZ) return false
  const len = Math.hypot(b[0] - a[0], b[1] - a[1])
  return Math.abs(cross2D(a, b, p)) <= eps * (len + 1)
}

/** 判断两条非相邻线段 [a, b] 与 [c, d] 是否相交或接触重合 */
function segmentsIntersect2D(a: Pt2, b: Pt2, c: Pt2, d: Pt2): boolean {
  if (
    Math.max(a[0], b[0]) < Math.min(c[0], d[0]) - EPS ||
    Math.max(c[0], d[0]) < Math.min(a[0], b[0]) - EPS ||
    Math.max(a[1], b[1]) < Math.min(c[1], d[1]) - EPS ||
    Math.max(c[1], d[1]) < Math.min(a[1], b[1]) - EPS
  ) {
    return false
  }
  const o1 = cross2D(a, b, c)
  const o2 = cross2D(a, b, d)
  const o3 = cross2D(c, d, a)
  const o4 = cross2D(c, d, b)

  if (((o1 > EPS && o2 < -EPS) || (o1 < -EPS && o2 > EPS)) && ((o3 > EPS && o4 < -EPS) || (o3 < -EPS && o4 > EPS))) {
    return true
  }
  if (pointOnSegment2D(c, a, b) || pointOnSegment2D(d, a, b) || pointOnSegment2D(a, c, d) || pointOnSegment2D(b, c, d)) {
    return true
  }
  return false
}

/** 检测闭合多边形是否存在非相邻边自相交或接触 */
export function polygonHasSelfIntersection(ring: ReadonlyArray<Pt2>): boolean {
  const n = ring.length
  if (n < 4) return false
  for (let i = 0; i < n; i++) {
    const a = ring[i]!
    const b = ring[(i + 1) % n]!
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      const c = ring[j]!
      const d = ring[(j + 1) % n]!
      if (segmentsIntersect2D(a, b, c, d)) return true
    }
  }
  return false
}

/**
 * 清洗闭合多边形点列：
 * 1. 去除相邻重复点与首尾闭合重复点；
 * 2. 迭代去除共线冗余点与 180° 折返毛刺点（每轮裁剪前后均先做单份去重，绝不双删拐角）；
 * 3. 校验至少 3 个顶点、面积非零且无非相邻边自相交。
 */
export function cleanPolygon(points: Ring2D, tol = 1e-6): Ring2D {
  const raw = validatePoints(points)
  let cur = dedupeRing(raw, tol)
  let changed = true
  while (changed && cur.length >= 3) {
    changed = false
    cur = dedupeRing(cur, tol)
    if (cur.length < 3) break
    const nextList: Pt2[] = []
    const n = cur.length
    for (let i = 0; i < n; i++) {
      const prev = cur[(i - 1 + n) % n]!
      const curr = cur[i]!
      const next = cur[(i + 1) % n]!
      const e1x = curr[0] - prev[0]
      const e1z = curr[1] - prev[1]
      const e2x = next[0] - curr[0]
      const e2z = next[1] - curr[1]
      const l1 = Math.hypot(e1x, e1z)
      const l2 = Math.hypot(e2x, e2z)
      if (l1 <= tol || l2 <= tol) {
        changed = true
        continue
      }
      const sinTheta = Math.abs(e1x * e2z - e1z * e2x) / (l1 * l2)
      if (sinTheta < COLLINEAR_SIN_EPS) {
        changed = true
        continue
      }
      nextList.push(curr)
    }
    if (nextList.length !== cur.length) {
      cur = dedupeRing(nextList, tol)
      changed = true
    }
  }

  if (cur.length < 3) {
    throw new SceneError('E_INVALID_ARGUMENT', 'polygon needs at least 3 non-collinear points', {
      count: cur.length,
    })
  }
  if (Math.abs(polygonSignedArea(cur)) < AREA_EPS) {
    throw new SceneError('E_INVALID_ARGUMENT', 'polygon is degenerate (zero area)', {
      count: cur.length,
    })
  }
  if (polygonHasSelfIntersection(cur)) {
    throw new SceneError('E_INVALID_ARGUMENT', 'polygon edges self-intersect', {
      count: cur.length,
    })
  }
  return cur
}

/** 清洗开放折线点列：去相邻重复点与中间共线点，保留首尾端点 */
export function cleanPolyline(points: Ring2D, tol = 1e-6): Ring2D {
  const raw = validatePoints(points)
  const deduped: Pt2[] = []
  for (const p of raw) {
    const last = deduped[deduped.length - 1]
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > tol) {
      deduped.push(p)
    }
  }
  if (deduped.length < 2) {
    throw new SceneError('E_INVALID_ARGUMENT', 'polyline needs at least 2 distinct points', {
      count: deduped.length,
    })
  }
  const out: Pt2[] = [deduped[0]!]
  for (let i = 1; i < deduped.length - 1; i++) {
    const prev = out[out.length - 1]!
    const curr = deduped[i]!
    const next = deduped[i + 1]!
    const e1x = curr[0] - prev[0]
    const e1z = curr[1] - prev[1]
    const e2x = next[0] - curr[0]
    const e2z = next[1] - curr[1]
    const l1 = Math.hypot(e1x, e1z)
    const l2 = Math.hypot(e2x, e2z)
    if (l1 <= tol || l2 <= tol) continue
    const sinTheta = Math.abs(e1x * e2z - e1z * e2x) / (l1 * l2)
    const dot = e1x * e2x + e1z * e2z
    // 严格同向共线点移除；180° 折返点保留（作为折线转折）
    if (sinTheta < COLLINEAR_SIN_EPS && dot > 0) continue
    out.push(curr)
  }
  out.push(deduped[deduped.length - 1]!)
  if (out.length < 2) {
    throw new SceneError('E_INVALID_ARGUMENT', 'polyline needs at least 2 distinct points', {
      count: out.length,
    })
  }
  return out
}

/** 归一化多边形绕序为 signedArea > 0（XZ 平面下凸顶点满足 cross2D > 0） */
export function normalizePolygonOrientation(ring: Ring2D): Ring2D {
  const cleaned = cleanPolygon(ring)
  return polygonSignedArea(cleaned) > 0 ? cleaned : [...cleaned].reverse()
}

/** 判断点 p 是否落在三角形 (a, b, c) 内部或边界上（假定 cross2D(a, b, c) > 0） */
function pointInOrOnTriangle(p: Pt2, a: Pt2, b: Pt2, c: Pt2): boolean {
  const d1 = cross2D(a, b, p)
  const d2 = cross2D(b, c, p)
  const d3 = cross2D(c, a, p)
  return d1 >= -EPS && d2 >= -EPS && d3 >= -EPS
}

export interface TriangulationResult {
  /** 清洗并统一绕序（signedArea > 0）后的顶点 */
  ring: Ring2D
  /** 三角面顶点索引三元组，每个三角形均满足 cross2D(a, b, c) > 0 */
  indices: number[]
}

/**
 * 严谨耳切法（Ear-Clipping）二维多边形三角剖分：
 * - 支持任意顶点数、凸多边形、凹多边形（L/U/星形/缺口等）、顺/逆时针自动归一；
 * - 优先切分质量系数最高（避免狭长尖锐退化三角）的耳朵；
 * - 严格过滤任何零面积退化三角形。
 */
export function triangulatePolygonXZ(points: Ring2D): TriangulationResult {
  const ring = normalizePolygonOrientation(points)
  const n = ring.length
  if (n === 3) {
    return { ring, indices: [0, 1, 2] }
  }

  const idx: number[] = Array.from({ length: n }, (_, i) => i)
  const tris: number[] = []
  let guard = 0
  const maxGuard = n * n + 64

  while (idx.length > 3 && guard++ < maxGuard) {
    const m = idx.length
    let bestEarPos = -1
    let bestQuality = -1

    for (let i = 0; i < m; i++) {
      const i0 = idx[(i - 1 + m) % m]!
      const i1 = idx[i]!
      const i2 = idx[(i + 1) % m]!
      const a = ring[i0]!
      const b = ring[i1]!
      const c = ring[i2]!

      const area2 = cross2D(a, b, c)
      if (area2 <= EPS) continue

      let hasInside = false
      for (let j = 0; j < m; j++) {
        const k = idx[j]!
        if (k === i0 || k === i1 || k === i2) continue
        if (pointInOrOnTriangle(ring[k]!, a, b, c)) {
          hasInside = true
          break
        }
      }
      if (hasInside) continue

      const ab2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2
      const bc2 = (c[0] - b[0]) ** 2 + (c[1] - b[1]) ** 2
      const ca2 = (a[0] - c[0]) ** 2 + (a[1] - c[1]) ** 2
      const quality = area2 / (ab2 + bc2 + ca2 + EPS)
      if (quality > bestQuality) {
        bestQuality = quality
        bestEarPos = i
      }
    }

    if (bestEarPos >= 0) {
      const i0 = idx[(bestEarPos - 1 + m) % m]!
      const i1 = idx[bestEarPos]!
      const i2 = idx[(bestEarPos + 1) % m]!
      tris.push(i0, i1, i2)
      idx.splice(bestEarPos, 1)
      continue
    }

    // 兜底：若因浮点边界出现近共线顶点导致严格耳切停滞，移除最小面积近共线顶点再继续
    let removedCollinear = false
    for (let i = 0; i < m; i++) {
      const i0 = idx[(i - 1 + m) % m]!
      const i1 = idx[i]!
      const i2 = idx[(i + 1) % m]!
      if (Math.abs(cross2D(ring[i0]!, ring[i1]!, ring[i2]!)) <= 1e-7) {
        idx.splice(i, 1)
        removedCollinear = true
        break
      }
    }
    if (!removedCollinear) break
  }

  if (idx.length === 3) {
    const i0 = idx[0]!
    const i1 = idx[1]!
    const i2 = idx[2]!
    if (cross2D(ring[i0]!, ring[i1]!, ring[i2]!) > EPS) {
      tris.push(i0, i1, i2)
    } else {
      throw new SceneError('E_INVALID_ARGUMENT', 'failed to triangulate polygon completely (degenerate final triangle)', {
        vertexCount: n,
      })
    }
  }

  const expectedArea = Math.abs(polygonSignedArea(ring))
  let triAreaSum = 0
  for (let t = 0; t < tris.length; t += 3) {
    triAreaSum += cross2D(ring[tris[t]!]!, ring[tris[t + 1]!]!, ring[tris[t + 2]!]!) * 0.5
  }

  if (
    idx.length !== 3 ||
    tris.length === 0 ||
    Math.abs(triAreaSum - expectedArea) > 1e-4 * (expectedArea + 1)
  ) {
    throw new SceneError('E_INVALID_ARGUMENT', 'failed to triangulate polygon completely (possible self-intersection)', {
      vertexCount: n,
      remainingVertices: idx.length,
      triAreaSum,
      expectedArea,
    })
  }

  return { ring, indices: tris }
}

function bboxCenter2D(pts: ReadonlyArray<Pt2>): Pt2 {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const [x, z] of pts) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  return [(minX + maxX) * 0.5, (minZ + maxZ) * 0.5]
}

function polylineLength2D(pts: ReadonlyArray<Pt2>, closed: boolean): number {
  const n = pts.length
  const segs = closed ? n : n - 1
  let total = 0
  for (let i = 0; i < segs; i++) {
    const a = pts[i]!
    const b = pts[(i + 1) % n]!
    total += Math.hypot(b[0] - a[0], b[1] - a[1])
  }
  return total
}

function requirePositive(name: string, v: number): number {
  if (!Number.isFinite(v) || v <= 0) {
    throw new SceneError('E_INVALID_ARGUMENT', `${name} must be positive`, { name, v })
  }
  return v
}

/** 内部：沿一条满足外法线为 (dz/len, 0, -dx/len) 的边追加直立侧面四边形 */
function pushSideWallQuad(
  pos: number[],
  nor: number[],
  uv: number[],
  idx: number[],
  a: Pt2,
  b: Pt2,
  ox: number,
  oz: number,
  thickness: number,
  u0: number,
  u1: number,
  tile: number,
): void {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const len = Math.hypot(dx, dz)
  if (len <= EPS) return

  const nx = dz / len
  const nz = -dx / len
  const vTop = thickness / tile

  const base = pos.length / 3
  // v0: a bottom, v1: b bottom, v2: b top, v3: a top
  pos.push(
    a[0] - ox, 0, a[1] - oz,
    b[0] - ox, 0, b[1] - oz,
    b[0] - ox, thickness, b[1] - oz,
    a[0] - ox, thickness, a[1] - oz,
  )
  nor.push(
    nx, 0, nz,
    nx, 0, nz,
    nx, 0, nz,
    nx, 0, nz,
  )
  uv.push(
    u0, 0,
    u1, 0,
    u1, vTop,
    u0, vTop,
  )
  // 右手系验证：(v2 - v0) × (v1 - v0) = (h*dz, 0, -h*dx) = h * len * (nx, 0, nz) 严格朝外
  idx.push(base, base + 2, base + 1, base, base + 3, base + 2)
}

export interface ExtrudeRoadPolygonOptions {
  /** 路面厚度（米），> 0 */
  thickness: number
  /** UV 纹理平铺周期（米），默认 6.2（与沥青 PBR 世界平铺尺度一致） */
  uvTileMeters?: number
  /** 可选局部原点 [x, z]；缺省取多边形 2D 包围盒中心 */
  origin?: Pt2
}

export interface ExtrudedRoadPolygon {
  geometry: GeometryData
  /** 局部原点 [ox, oz]（配合 transform.position = [ox, baseY, oz] 还原精确世界坐标） */
  origin: Pt2
  /** 清洗并统一绕序后的多边形顶点（世界 XZ） */
  vertices: Ring2D
  /** 顶面面积（平方米） */
  area: number
  /** 多边形周长（米） */
  perimeter: number
}

/**
 * 将任意闭合多边形（凸 / 凹 / 任意顶点数）挤出为实体路面三维网格：
 * - 底面 y = 0（法线 (0, -1, 0)），顶面 y = thickness（法线 (0, +1, 0)）
 * - 每条多边形边生成直立侧面（法线严格朝外）
 * - 顶点位置减去局部原点 origin，保证大坐标工程场景下 Float32 仍保持亚毫米精度
 */
export function extrudeRoadPolygon(ring: Ring2D, opts: ExtrudeRoadPolygonOptions): ExtrudedRoadPolygon {
  const thickness = requirePositive('thickness', opts.thickness)
  const tile = requirePositive('uvTileMeters', opts.uvTileMeters ?? DEFAULT_UV_TILE_M)
  const { ring: poly, indices: tris } = triangulatePolygonXZ(ring)
  const origin = opts.origin ?? bboxCenter2D(poly)
  const [ox, oz] = origin

  const pos: number[] = []
  const nor: number[] = []
  const uv: number[] = []
  const idx: number[] = []

  const n = poly.length

  // 1. 顶面：共享 N 个顶面顶点，法线 (0, +1, 0)
  const topBase = pos.length / 3
  for (let i = 0; i < n; i++) {
    const [x, z] = poly[i]!
    const lx = x - ox
    const lz = z - oz
    pos.push(lx, thickness, lz)
    nor.push(0, 1, 0)
    uv.push(lx / tile, lz / tile)
  }
  // 右手系验证：cross2D(a,b,c) > 0 时 (c - a) × (b - a) = (0, +cross2D, 0) → 朝 +Y
  for (let t = 0; t < tris.length; t += 3) {
    idx.push(topBase + tris[t]!, topBase + tris[t + 2]!, topBase + tris[t + 1]!)
  }

  // 2. 底面：共享 N 个底面顶点，法线 (0, -1, 0)
  const botBase = pos.length / 3
  for (let i = 0; i < n; i++) {
    const [x, z] = poly[i]!
    const lx = x - ox
    const lz = z - oz
    pos.push(lx, 0, lz)
    nor.push(0, -1, 0)
    uv.push(lx / tile, lz / tile)
  }
  // 右手系验证：cross2D(a,b,c) > 0 时 (b - a) × (c - a) = (0, -cross2D, 0) → 朝 -Y
  for (let t = 0; t < tris.length; t += 3) {
    idx.push(botBase + tris[t]!, botBase + tris[t + 1]!, botBase + tris[t + 2]!)
  }

  // 3. 逐边直立侧面：沿 poly 边界正向遍历，每边外法线严格朝外
  let dist = 0
  for (let i = 0; i < n; i++) {
    const a = poly[i]!
    const b = poly[(i + 1) % n]!
    const edgeLen = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (edgeLen <= EPS) continue
    pushSideWallQuad(pos, nor, uv, idx, a, b, ox, oz, thickness, dist / tile, (dist + edgeLen) / tile, tile)
    dist += edgeLen
  }

  const positions = new Float32Array(pos)
  const bounds: Bounds3 = boundsFromPositions(positions)
  const geometry: GeometryData = {
    positions,
    indices: new Uint32Array(idx),
    normals: new Float32Array(nor),
    uvs: new Float32Array(uv),
    bounds,
  }

  return {
    geometry,
    origin,
    vertices: poly,
    area: Math.abs(polygonSignedArea(poly)),
    perimeter: dist,
  }
}

/* ---------------- 连续折线 / 闭环带状道路扫掠（斜接 miter / 锐角斜切 bevel） ---------------- */

export interface ExtrudeRoadRibbonOptions {
  /** 路面宽度（米），> 0 */
  width: number
  /** 路面厚度（米），> 0 */
  thickness: number
  /** 是否首尾闭合为环形便道；默认 false（开放折线） */
  closed?: boolean
  /** 拐角斜接倍率上限（超过则外角自动斜切 bevel，避免锐角尖刺）；默认 2.5 */
  miterLimit?: number
  /** UV 平铺尺度（米），默认 6.2 */
  uvTileMeters?: number
  /** 可选局部原点 [x, z]；缺省取生成轮廓 2D 包围盒中心 */
  origin?: Pt2
}

export interface ExtrudedRoadRibbon {
  geometry: GeometryData
  /** 局部原点 [ox, oz] */
  origin: Pt2
  /** 清洗后的中心线点列 */
  centerline: Ring2D
  /** 左侧边界点列（连续无断缝） */
  leftBoundary: Ring2D
  /** 右侧边界点列（连续无断缝） */
  rightBoundary: Ring2D
  /** 顶面实际面积（平方米） */
  area: number
  /** 中心线总长（米） */
  length: number
  /** 中心线段数 */
  segmentCount: number
}

interface CornerJoin {
  /** 进入该顶点的前一段末端左/右点 */
  inLeft: Pt2
  inRight: Pt2
  /** 离开该顶点的后一段起点左/右点 */
  outLeft: Pt2
  outRight: Pt2
  /** 若外侧发生斜切（bevel），需额外填充一个转角三角面（顺序满足 cross2D > 0） */
  bevelTri?: [Pt2, Pt2, Pt2]
  /** 若外侧发生斜切，外边界上额外的斜切边（按外法线正向排列） */
  bevelSideEdge?: [Pt2, Pt2]
}

interface SegInfo {
  tx: number
  tz: number
  lx: number
  lz: number
  rx: number
  rz: number
  len: number
}

function segInfo(a: Pt2, b: Pt2): SegInfo {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const len = Math.hypot(dx, dz)
  const tx = dx / len
  const tz = dz / len
  // Left = (-tz, tx) 使 cross2D(T, L) = +1；Right = (tz, -tx)
  return { tx, tz, lx: -tz, lz: tx, rx: tz, rz: -tx, len }
}

/** 计算两个相邻路段在顶点 p 处的无缝斜接 / 锐角斜切连接 */
function computeCornerJoin(p: Pt2, prev: SegInfo, next: SegInfo, halfW: number, miterLimit: number): CornerJoin {
  const cross = prev.tx * next.tz - prev.tz * next.tx
  const dot = Math.max(-1, Math.min(1, prev.tx * next.tx + prev.tz * next.tz))

  // 近似直线：直接用前段法线
  if (Math.abs(cross) < 1e-6 && dot > 0) {
    const l: Pt2 = [p[0] + halfW * prev.lx, p[1] + halfW * prev.lz]
    const r: Pt2 = [p[0] + halfW * prev.rx, p[1] + halfW * prev.rz]
    return { inLeft: l, inRight: r, outLeft: l, outRight: r }
  }

  // 计算左法线角平分线
  const blx = prev.lx + next.lx
  const blz = prev.lz + next.lz
  const blLen = Math.hypot(blx, blz)

  // 近似 180° 折返（blLen ≈ 0）：用斜切连接外侧，内侧收于顶点 p
  if (blLen < 1e-6 || dot <= -0.999) {
    const lPrev: Pt2 = [p[0] + halfW * prev.lx, p[1] + halfW * prev.lz]
    const rPrev: Pt2 = [p[0] + halfW * prev.rx, p[1] + halfW * prev.rz]
    const lNext: Pt2 = [p[0] + halfW * next.lx, p[1] + halfW * next.lz]
    const rNext: Pt2 = [p[0] + halfW * next.rx, p[1] + halfW * next.rz]
    return {
      inLeft: lPrev,
      inRight: rPrev,
      outLeft: lNext,
      outRight: rNext,
      bevelTri: cross >= 0 ? [p, rPrev, rNext] : [p, lNext, lPrev],
      bevelSideEdge: cross >= 0 ? [rPrev, rNext] : [lNext, lPrev],
    }
  }

  const mlX = blx / blLen
  const mlZ = blz / blLen
  const cosHalf = Math.max(1e-6, mlX * prev.lx + mlZ * prev.lz)
  const miterLen = halfW / cosHalf

  // 安全内角上限：避免短线段上内角斜接反折
  const sinHalf = Math.sqrt(Math.max(0, 1 - cosHalf * cosHalf))
  const minAdjLen = Math.min(prev.len, next.len)
  const maxInnerBySeg = sinHalf > 1e-6 ? Math.hypot(halfW, minAdjLen * 0.92) : miterLen
  const safeInnerLen = Math.min(miterLen, maxInnerBySeg)

  // 常规转角：内外均采用精确斜接（miter）
  if (miterLen <= miterLimit * halfW) {
    const leftLen = cross > 0 ? safeInnerLen : miterLen
    const rightLen = cross < 0 ? safeInnerLen : miterLen
    const l: Pt2 = [p[0] + leftLen * mlX, p[1] + leftLen * mlZ]
    const r: Pt2 = [p[0] - rightLen * mlX, p[1] - rightLen * mlZ]
    return { inLeft: l, inRight: r, outLeft: l, outRight: r }
  }

  // 锐角转弯：外侧做平切 bevel（无尖刺、无断缝），内侧保持斜接
  if (cross > 0) {
    // 向左转：左侧为内角，右侧为外角
    const lIn: Pt2 = [p[0] + safeInnerLen * mlX, p[1] + safeInnerLen * mlZ]
    const rPrev: Pt2 = [p[0] + halfW * prev.rx, p[1] + halfW * prev.rz]
    const rNext: Pt2 = [p[0] + halfW * next.rx, p[1] + halfW * next.rz]
    return {
      inLeft: lIn,
      inRight: rPrev,
      outLeft: lIn,
      outRight: rNext,
      bevelTri: [lIn, rPrev, rNext],
      bevelSideEdge: [rPrev, rNext],
    }
  } else {
    // 向右转：右侧为内角，左侧为外角
    const rIn: Pt2 = [p[0] - safeInnerLen * mlX, p[1] - safeInnerLen * mlZ]
    const lPrev: Pt2 = [p[0] + halfW * prev.lx, p[1] + halfW * prev.lz]
    const lNext: Pt2 = [p[0] + halfW * next.lx, p[1] + halfW * next.lz]
    return {
      inLeft: lPrev,
      inRight: rIn,
      outLeft: lNext,
      outRight: rIn,
      bevelTri: [rIn, lNext, lPrev],
      bevelSideEdge: [lNext, lPrev],
    }
  }
}

/** 内部：向网格追加一个水平三角形（顶面朝 +Y、底面朝 -Y），自动保证 cross2D > 0 绕序 */
function pushCapTrianglePair(
  pos: number[],
  nor: number[],
  uv: number[],
  idx: number[],
  p0: Pt2,
  p1: Pt2,
  p2: Pt2,
  ox: number,
  oz: number,
  thickness: number,
  tile: number,
): number {
  let a = p0
  let b = p1
  let c = p2
  let area2 = cross2D(a, b, c)
  if (Math.abs(area2) <= EPS) return 0
  if (area2 < 0) {
    const tmp = b
    b = c
    c = tmp
    area2 = -area2
  }

  // 顶面 (0, +1, 0)，索引 (a, c, b)
  const topBase = pos.length / 3
  for (const pt of [a, b, c]) {
    const lx = pt[0] - ox
    const lz = pt[1] - oz
    pos.push(lx, thickness, lz)
    nor.push(0, 1, 0)
    uv.push(lx / tile, lz / tile)
  }
  idx.push(topBase, topBase + 2, topBase + 1)

  // 底面 (0, -1, 0)，索引 (a, b, c)
  const botBase = pos.length / 3
  for (const pt of [a, b, c]) {
    const lx = pt[0] - ox
    const lz = pt[1] - oz
    pos.push(lx, 0, lz)
    nor.push(0, -1, 0)
    uv.push(lx / tile, lz / tile)
  }
  idx.push(botBase, botBase + 1, botBase + 2)

  return area2 * 0.5
}

/**
 * 沿折线（或闭环）中心线按宽度生成连续无缝的三维路面实体：
 * - 拐角使用精确斜接（miter）与锐角斜切（bevel），绝不拼独立矩形块；
 * - 顶面、底面、左右侧壁、起止端面全部闭合且法线严格朝外。
 */
export function extrudeRoadRibbon(path: Ring2D, opts: ExtrudeRoadRibbonOptions): ExtrudedRoadRibbon {
  const width = requirePositive('width', opts.width)
  const thickness = requirePositive('thickness', opts.thickness)
  const closed = opts.closed ?? false
  const miterLimit = Math.max(1.0, opts.miterLimit ?? DEFAULT_MITER_LIMIT)
  const tile = requirePositive('uvTileMeters', opts.uvTileMeters ?? DEFAULT_UV_TILE_M)
  const halfW = width * 0.5

  const pts = closed ? cleanPolygon(path) : cleanPolyline(path)
  const n = pts.length
  const segCount = closed ? n : n - 1
  const segs: SegInfo[] = []
  for (let i = 0; i < segCount; i++) {
    segs.push(segInfo(pts[i]!, pts[(i + 1) % n]!))
  }

  // 计算每个顶点的连接点
  const joins: CornerJoin[] = new Array(n)
  for (let i = 0; i < n; i++) {
    if (!closed && i === 0) {
      const s = segs[0]!
      const l: Pt2 = [pts[0]![0] + halfW * s.lx, pts[0]![1] + halfW * s.lz]
      const r: Pt2 = [pts[0]![0] + halfW * s.rx, pts[0]![1] + halfW * s.rz]
      joins[0] = { inLeft: l, inRight: r, outLeft: l, outRight: r }
    } else if (!closed && i === n - 1) {
      const s = segs[segCount - 1]!
      const l: Pt2 = [pts[n - 1]![0] + halfW * s.lx, pts[n - 1]![1] + halfW * s.lz]
      const r: Pt2 = [pts[n - 1]![0] + halfW * s.rx, pts[n - 1]![1] + halfW * s.rz]
      joins[n - 1] = { inLeft: l, inRight: r, outLeft: l, outRight: r }
    } else {
      const prevSeg = segs[(i - 1 + segCount) % segCount]!
      const nextSeg = segs[i % segCount]!
      joins[i] = computeCornerJoin(pts[i]!, prevSeg, nextSeg, halfW, miterLimit)
    }
  }

  // 收集左右边界点列用于原点计算和结果输出
  const leftBoundary: Ring2D = []
  const rightBoundary: Ring2D = []
  for (let i = 0; i < n; i++) {
    const j = joins[i]!
    leftBoundary.push(j.inLeft)
    if (Math.hypot(j.outLeft[0] - j.inLeft[0], j.outLeft[1] - j.inLeft[1]) > EPS) {
      leftBoundary.push(j.outLeft)
    }
    rightBoundary.push(j.inRight)
    if (Math.hypot(j.outRight[0] - j.inRight[0], j.outRight[1] - j.inRight[1]) > EPS) {
      rightBoundary.push(j.outRight)
    }
  }

  const origin = opts.origin ?? bboxCenter2D([...leftBoundary, ...rightBoundary])
  const [ox, oz] = origin

  const pos: number[] = []
  const nor: number[] = []
  const uv: number[] = []
  const idx: number[] = []

  let totalArea = 0
  let rightDist = 0
  let leftDist = 0

  // 1. 逐段生成连续顶面/底面四边形与左右侧壁
  for (let i = 0; i < segCount; i++) {
    const jStart = joins[i]!
    const jEnd = joins[(i + 1) % n]!
    const la = jStart.outLeft
    const ra = jStart.outRight
    const lb = jEnd.inLeft
    const rb = jEnd.inRight

    // 顶面 + 底面（每个路段拆两个三角形）
    totalArea += pushCapTrianglePair(pos, nor, uv, idx, ra, rb, lb, ox, oz, thickness, tile)
    totalArea += pushCapTrianglePair(pos, nor, uv, idx, ra, lb, la, ox, oz, thickness, tile)

    // 右侧壁：正向 ra -> rb，外法线指向 +R
    const rLen = Math.hypot(rb[0] - ra[0], rb[1] - ra[1])
    if (rLen > EPS) {
      pushSideWallQuad(pos, nor, uv, idx, ra, rb, ox, oz, thickness, rightDist / tile, (rightDist + rLen) / tile, tile)
      rightDist += rLen
    }

    // 左侧壁：反向 lb -> la，外法线指向 +L
    const lLen = Math.hypot(la[0] - lb[0], la[1] - lb[1])
    if (lLen > EPS) {
      pushSideWallQuad(pos, nor, uv, idx, lb, la, ox, oz, thickness, leftDist / tile, (leftDist + lLen) / tile, tile)
      leftDist += lLen
    }
  }

  // 2. 锐角转弯斜切（bevel）顶/底三角与斜切侧壁
  for (let i = 0; i < n; i++) {
    const j = joins[i]!
    if (j.bevelTri) {
      totalArea += pushCapTrianglePair(
        pos,
        nor,
        uv,
        idx,
        j.bevelTri[0],
        j.bevelTri[1],
        j.bevelTri[2],
        ox,
        oz,
        thickness,
        tile,
      )
    }
    if (j.bevelSideEdge) {
      const [a, b] = j.bevelSideEdge
      const eLen = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (eLen > EPS) {
        pushSideWallQuad(pos, nor, uv, idx, a, b, ox, oz, thickness, 0, eLen / tile, tile)
      }
    }
  }

  // 3. 开放折线起止端面封闭（保证实体完全密闭）
  if (!closed) {
    const startJoin = joins[0]!
    const endJoin = joins[n - 1]!
    // 起点端面：从 inLeft -> inRight（对于 T=(1,0), L=(0,1), R=(0,-1)，dx=0, dz=-W → (dz,-dx)=(-W,0) = -T 严格朝外）
    const startW = Math.hypot(startJoin.inRight[0] - startJoin.inLeft[0], startJoin.inRight[1] - startJoin.inLeft[1])
    if (startW > EPS) {
      pushSideWallQuad(
        pos,
        nor,
        uv,
        idx,
        startJoin.inLeft,
        startJoin.inRight,
        ox,
        oz,
        thickness,
        0,
        startW / tile,
        tile,
      )
    }
    // 终点端面：从 inRight -> inLeft（对于 T=(1,0), R=(0,-1), L=(0,1)，dx=0, dz=+W → (dz,-dx)=(+W,0) = +T 严格朝外）
    const endW = Math.hypot(endJoin.inLeft[0] - endJoin.inRight[0], endJoin.inLeft[1] - endJoin.inRight[1])
    if (endW > EPS) {
      pushSideWallQuad(
        pos,
        nor,
        uv,
        idx,
        endJoin.inRight,
        endJoin.inLeft,
        ox,
        oz,
        thickness,
        0,
        endW / tile,
        tile,
      )
    }
  }

  const positions = new Float32Array(pos)
  const bounds: Bounds3 = boundsFromPositions(positions)
  const geometry: GeometryData = {
    positions,
    indices: new Uint32Array(idx),
    normals: new Float32Array(nor),
    uvs: new Float32Array(uv),
    bounds,
  }

  return {
    geometry,
    origin,
    centerline: pts,
    leftBoundary,
    rightBoundary,
    area: totalArea,
    length: polylineLength2D(pts, closed),
    segmentCount: segCount,
  }
}
