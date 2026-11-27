/**
 * 轮廓挤出：图纸里的闭合多边形 → GeometryData。
 *
 * 坐标映射：图纸 (x, y) → 世界 (x, baseY, -y)。
 * 图纸 y 向上，世界 -z 向前 —— 从上往下看，图纸和模型的方向一致，不会镜像。
 */

import { boundsFromPositions, type Bounds3, type GeometryData } from '@bimvz/core-types'
import { cleanRing, signedArea, triangulate } from './triangulate.js'
import type { DrawShape, Pt } from './types.js'

export interface ExtrudeOptions {
  /** 挤出高度（米）；负值向下（桩、基坑） */
  height: number
  /** 底面标高（米） */
  baseY?: number
  /** 圆形轮廓的圆周分段，默认 20（取 4 的倍数，包围盒才等于直径） */
  circleSegments?: number
}

/** 圆按正多边形近似 */
function circleToRing(center: Pt, r: number, seg: number, y0: number): Pt[] {
  const s = Math.max(8, Math.round(seg / 4) * 4)
  const out: Pt[] = []
  for (let i = 0; i < s; i++) {
    const a = (i / s) * Math.PI * 2
    out.push({ x: center.x + Math.cos(a) * r, y: center.y + Math.sin(a) * r })
  }
  void y0
  return out
}

/**
 * 把一个闭合轮廓挤出成体量。
 * 顶面、底面、侧面全部生成，法线朝外。
 */
export function extrudeShape(shape: DrawShape, opts: ExtrudeOptions): GeometryData | null {
  const baseY = opts.baseY ?? 0
  const h = opts.height
  if (Math.abs(h) < 1e-6) return null

  const ring: Pt[] =
    shape.kind === 'circle' && shape.center && shape.r
      ? circleToRing(shape.center, shape.r, opts.circleSegments ?? 20, baseY)
      : cleanRing(shape.pts)

  if (ring.length < 3) return null
  if (Math.abs(signedArea(ring)) < 1e-8) return null

  // 逆时针整理，保证侧面法线朝外
  const ccw = signedArea(ring) > 0 ? ring : [...ring].reverse()
  const n = ccw.length
  const yTop = baseY + h
  const yBot = baseY

  const pos: number[] = []
  const nor: number[] = []
  const uv: number[] = []
  const idx: number[] = []

  const pushVert = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number => {
    const i = pos.length / 3
    pos.push(x, y, z)
    nor.push(nx, ny, nz)
    uv.push(u, v)
    return i
  }

  // 顶面：三角化后每个三角形独立顶点（面法线朝上）
  const tris = triangulate(ccw)
  for (let t = 0; t < tris.length; t += 3) {
    const a = ccw[tris[t]]
    const b = ccw[tris[t + 1]]
    const c = ccw[tris[t + 2]]
    // 世界坐标：x, y, -y（图纸 y → 世界 -z）
    const ia = pushVert(a.x, yTop, -a.y, 0, 1, 0, a.x, a.y)
    const ib = pushVert(b.x, yTop, -b.y, 0, 1, 0, b.x, b.y)
    const ic = pushVert(c.x, yTop, -c.y, 0, 1, 0, c.x, c.y)
    // 顶面朝上：图纸逆时针 → 世界坐标里因为 z 取了反，绕序也反了
    idx.push(ia, ic, ib)
  }

  // 底面：法线朝下，绕序相反
  for (let t = 0; t < tris.length; t += 3) {
    const a = ccw[tris[t]]
    const b = ccw[tris[t + 1]]
    const c = ccw[tris[t + 2]]
    const ia = pushVert(a.x, yBot, -a.y, 0, -1, 0, a.x, a.y)
    const ib = pushVert(b.x, yBot, -b.y, 0, -1, 0, b.x, b.y)
    const ic = pushVert(c.x, yBot, -c.y, 0, -1, 0, c.x, c.y)
    idx.push(ia, ib, ic)
  }

  // 侧面：每条边一个四边形
  for (let i = 0; i < n; i++) {
    const a = ccw[i]
    const b = ccw[(i + 1) % n]
    const dx = b.x - a.x
    const dz = -(b.y - a.y)
    const len = Math.hypot(dx, dz)
    if (len < 1e-9) continue
    // 外法线：沿边方向左转 90°（在 XZ 平面上，逆时针环的外侧是右手边）
    const nx = dz / len
    const nz = -dx / len
    const v = h >= 0 ? 1 : -1
    const ia = pushVert(a.x, yBot, -a.y, nx * v, 0, nz * v, 0, 0)
    const ib = pushVert(b.x, yBot, -b.y, nx * v, 0, nz * v, 1, 0)
    const ic = pushVert(b.x, yTop, -b.y, nx * v, 0, nz * v, 1, 1)
    const id = pushVert(a.x, yTop, -a.y, nx * v, 0, nz * v, 0, 1)
    if (h >= 0) idx.push(ia, ib, ic, ia, ic, id)
    else idx.push(ia, ic, ib, ia, id, ic)
  }

  if (!pos.length) return null

  const positions = new Float32Array(pos)
  const bounds: Bounds3 = boundsFromPositions(positions)
  return {
    positions,
    indices: new Uint32Array(idx),
    normals: new Float32Array(nor),
    uvs: new Float32Array(uv),
    bounds,
  }
}
