/**
 * 轮廓挤出：图纸里的闭合多边形 → GeometryData。
 *
 * 坐标映射：图纸 (x, y) → 世界 (x, baseY, -y)。
 * 图纸 y 向上，世界 -z 向前 —— 从上往下看，图纸和模型的方向一致，不会镜像。
 */

import { boundsFromPositions, type Bounds3, type GeometryData } from '@bimvz/core-types'
import { cleanRing, signedArea, triangulate, triangulateWithHoles } from './triangulate.js'
import type { DrawShape, Pt } from './types.js'

export interface ExtrudeOptions {
  /** 挤出高度（米）；负值向下（桩、基坑） */
  height: number
  /** 底面标高（米） */
  baseY?: number
  /** 圆形轮廓的圆周分段，默认 20（取 4 的倍数，包围盒才等于直径） */
  circleSegments?: number
  /**
   * 可选局部原点（图纸 XY）。
   * 传入时几何顶点会减去该原点且底面归零到 y=0，再由 SceneObject.transform 承载位置与横纵坡旋转，
   * 确保对象绕自身中心倾斜、变换手柄也落在构件正中。
   */
  localOrigin?: Pt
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

  // 逆时针整理外环，顺时针整理内洞，保证外壁朝外、内壁朝向洞心
  const ccw = signedArea(ring) > 0 ? ring : [...ring].reverse()
  const holesCW: Pt[][] = []
  if (shape.holes?.length) {
    for (const rawHole of shape.holes) {
      const hClean = cleanRing(rawHole)
      if (hClean.length < 3 || Math.abs(signedArea(hClean)) < 1e-8) continue
      holesCW.push(signedArea(hClean) < 0 ? hClean : [...hClean].reverse())
    }
  }

  const yTop = opts.localOrigin ? h : baseY + h
  const yBot = opts.localOrigin ? 0 : baseY
  const ox = opts.localOrigin?.x ?? 0
  const oy = opts.localOrigin?.y ?? 0

  const pos: number[] = []
  const nor: number[] = []
  const uv: number[] = []
  const idx: number[] = []

  const pushVert = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number => {
    const i = pos.length / 3
    pos.push(x - ox, y, z + oy)
    nor.push(nx, ny, nz)
    uv.push(u, v)
    return i
  }

  // 顶面与底面三角化：有洞时走桥接消洞，无洞走普通耳切
  let capRing: Pt[]
  let tris: number[]
  if (holesCW.length) {
    const res = triangulateWithHoles(ccw, holesCW)
    capRing = res.ring
    tris = res.indices
  } else {
    capRing = ccw
    tris = triangulate(ccw)
  }

  // 顶面：三角化后每个三角形独立顶点（面法线朝上）
  for (let t = 0; t < tris.length; t += 3) {
    const a = capRing[tris[t]]
    const b = capRing[tris[t + 1]]
    const c = capRing[tris[t + 2]]
    // 世界坐标：x, y, -y（图纸 y → 世界 -z）
    const ia = pushVert(a.x, yTop, -a.y, 0, 1, 0, a.x, a.y)
    const ib = pushVert(b.x, yTop, -b.y, 0, 1, 0, b.x, b.y)
    const ic = pushVert(c.x, yTop, -c.y, 0, 1, 0, c.x, c.y)
    // 顶面朝上：图纸逆时针 → 世界坐标里因为 z 取了反，绕序也反了
    idx.push(ia, ic, ib)
  }

  // 底面：法线朝下，绕序相反
  for (let t = 0; t < tris.length; t += 3) {
    const a = capRing[tris[t]]
    const b = capRing[tris[t + 1]]
    const c = capRing[tris[t + 2]]
    const ia = pushVert(a.x, yBot, -a.y, 0, -1, 0, a.x, a.y)
    const ib = pushVert(b.x, yBot, -b.y, 0, -1, 0, b.x, b.y)
    const ic = pushVert(c.x, yBot, -c.y, 0, -1, 0, c.x, c.y)
    idx.push(ia, ib, ic)
  }

  // 侧面：对逆时针外环和顺时针内环套用同一条绕序规则（顺时针环自动翻出朝洞心的内壁法线）
  const pushWalls = (loop: Pt[]): void => {
    const m = loop.length
    for (let i = 0; i < m; i++) {
      const a = loop[i]
      const b = loop[(i + 1) % m]
      const dx = b.x - a.x
      const dz = -(b.y - a.y)
      const len = Math.hypot(dx, dz)
      if (len < 1e-9) continue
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
  }

  pushWalls(ccw)
  for (const hole of holesCW) pushWalls(hole)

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
