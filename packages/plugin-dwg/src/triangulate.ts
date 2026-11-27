/**
 * 多边形三角化（ear clipping）。
 *
 * 为什么不用扇形切分：工程轮廓大量是 L 形、U 形、带缺口的承台，
 * 扇形切分会切到多边形外面去，挤出后是破面。
 *
 * 复杂度 O(n²)，对几千个顶点的轮廓够用；真出现上万顶点的，先简化再切。
 */

import type { Pt } from './types.js'

const EPS = 1e-9

function cross(o: Pt, a: Pt, b: Pt): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
}

/** 有符号面积，> 0 为逆时针 */
export function signedArea(pts: Pt[]): number {
  let s = 0
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    s += a.x * b.y - b.x * a.y
  }
  return s / 2
}

/** 去掉相邻重复点和共线点，避免退化三角形 */
export function cleanRing(pts: Pt[], tol = 1e-6): Pt[] {
  const out: Pt[] = []
  for (const p of pts) {
    const last = out[out.length - 1]
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < tol) continue
    out.push(p)
  }
  // 首尾重合也去掉一个
  while (out.length > 2) {
    const a = out[0]
    const b = out[out.length - 1]
    if (Math.hypot(a.x - b.x, a.y - b.y) < tol) out.pop()
    else break
  }
  // 共线点：中间那个夹在两端之间就删掉
  const cleaned: Pt[] = []
  for (let i = 0; i < out.length; i++) {
    const prev = out[(i - 1 + out.length) % out.length]
    const cur = out[i]
    const next = out[(i + 1) % out.length]
    if (Math.abs(cross(prev, cur, next)) < tol) continue
    cleaned.push(cur)
  }
  return cleaned.length >= 3 ? cleaned : out
}

function pointInTriangle(p: Pt, a: Pt, b: Pt, c: Pt): boolean {
  const d1 = cross(a, b, p)
  const d2 = cross(b, c, p)
  const d3 = cross(c, a, p)
  const hasNeg = d1 < -EPS || d2 < -EPS || d3 < -EPS
  const hasPos = d1 > EPS || d2 > EPS || d3 > EPS
  return !(hasNeg && hasPos)
}

/**
 * 三角化。返回顶点索引三元组（相对传入数组）。
 * 输入按逆时针；顺时针会自动反转。
 */
export function triangulate(input: Pt[]): number[] {
  const ring = cleanRing(input)
  if (ring.length < 3) return []

  // 统一成逆时针
  let idx = ring.map((_, i) => i)
  if (signedArea(ring) < 0) idx = idx.reverse()

  const out: number[] = []
  let guard = 0
  const maxGuard = idx.length * idx.length + 100

  while (idx.length > 3 && guard++ < maxGuard) {
    let clipped = false
    for (let i = 0; i < idx.length; i++) {
      const i0 = idx[(i - 1 + idx.length) % idx.length]
      const i1 = idx[i]
      const i2 = idx[(i + 1) % idx.length]
      const a = ring[i0]
      const b = ring[i1]
      const c = ring[i2]

      // 凹顶点（叉积 <= 0）不能当耳朵
      if (cross(a, b, c) <= EPS) continue

      // 三角形里不能有别的点
      let hasInside = false
      for (let j = 0; j < idx.length; j++) {
        const k = idx[j]
        if (k === i0 || k === i1 || k === i2) continue
        if (pointInTriangle(ring[k], a, b, c)) {
          hasInside = true
          break
        }
      }
      if (hasInside) continue

      out.push(i0, i1, i2)
      idx.splice(i, 1)
      clipped = true
      break
    }
    if (!clipped) break // 自交或退化，剩下的不再切
  }

  if (idx.length === 3) out.push(idx[0], idx[1], idx[2])
  return out
}
