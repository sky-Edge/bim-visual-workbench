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

/** 射线法判断点是否在多边形内（含边上） */
export function pointInPolygon(p: Pt, ring: Pt[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]
    const b = ring[j]
    // 点恰好在边上视为包含
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len2 = dx * dx + dy * dy
    if (len2 > EPS) {
      const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2
      if (t >= -1e-6 && t <= 1 + 1e-6) {
        const px = a.x + t * dx
        const py = a.y + t * dy
        if (Math.hypot(p.x - px, p.y - py) <= 1e-6) return true
      }
    }
    const intersect =
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y + 1e-30) + a.x
    if (intersect) inside = !inside
  }
  return inside
}

/** 对允许重复桥接顶点的合并多边形直接执行耳切（不再调用 cleanRing 去重） */
function triangulateMerged(ring: Pt[]): number[] {
  if (ring.length < 3) return []
  const idx = ring.map((_, i) => i)
  const out: number[] = []
  let guard = 0
  const maxGuard = idx.length * idx.length + 200

  while (idx.length > 3 && guard++ < maxGuard) {
    let clipped = false
    for (let i = 0; i < idx.length; i++) {
      const i0 = idx[(i - 1 + idx.length) % idx.length]
      const i1 = idx[i]
      const i2 = idx[(i + 1) % idx.length]
      const a = ring[i0]
      const b = ring[i1]
      const c = ring[i2]
      if (cross(a, b, c) <= EPS) continue

      let hasInside = false
      for (let j = 0; j < idx.length; j++) {
        const k = idx[j]
        if (k === i0 || k === i1 || k === i2) continue
        const p = ring[k]
        // 桥接处的重合顶点本身不应阻塞合法耳朵
        if (
          (Math.abs(p.x - a.x) < EPS && Math.abs(p.y - a.y) < EPS) ||
          (Math.abs(p.x - b.x) < EPS && Math.abs(p.y - b.y) < EPS) ||
          (Math.abs(p.x - c.x) < EPS && Math.abs(p.y - c.y) < EPS)
        ) {
          continue
        }
        if (pointInTriangle(p, a, b, c)) {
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
    if (!clipped) break
  }
  if (idx.length === 3) out.push(idx[0], idx[1], idx[2])
  return out
}

/** 找到洞的最右侧顶点，向 +X 射线交外环，选取可见桥接顶点并合并入外环 */
function spliceHole(outer: Pt[], holeCW: Pt[]): Pt[] {
  // 1. 洞上 x 最大的顶点 M
  let mIdx = 0
  for (let i = 1; i < holeCW.length; i++) {
    if (holeCW[i].x > holeCW[mIdx].x || (holeCW[i].x === holeCW[mIdx].x && holeCW[i].y > holeCW[mIdx].y)) {
      mIdx = i
    }
  }
  const M = holeCW[mIdx]

  // 2. 向 +X 方向找与外环边最近的交点 I
  let bestX = Infinity
  let edgeEndIdx = -1
  let exactVertexIdx = -1

  for (let i = 0; i < outer.length; i++) {
    const a = outer[i]
    const b = outer[(i + 1) % outer.length]
    // 命中精确顶点
    if (Math.abs(a.y - M.y) < EPS && a.x >= M.x - EPS && a.x < bestX) {
      bestX = a.x
      exactVertexIdx = i
      edgeEndIdx = i
    }
    // 边跨越 M.y（左低右高或反之，只取向右射线的交点）
    if ((a.y <= M.y && b.y > M.y) || (b.y <= M.y && a.y > M.y)) {
      const ix = a.x + ((M.y - a.y) / (b.y - a.y)) * (b.x - a.x)
      if (ix >= M.x - EPS && ix < bestX) {
        bestX = ix
        exactVertexIdx = -1
        edgeEndIdx = a.x >= b.x ? i : (i + 1) % outer.length
      }
    }
  }

  let bridgeOuterIdx = exactVertexIdx >= 0 ? exactVertexIdx : edgeEndIdx
  if (bridgeOuterIdx < 0) {
    // 兜底：选与 M 欧氏距离最近的外环顶点
    let minD = Infinity
    for (let i = 0; i < outer.length; i++) {
      const d = Math.hypot(outer[i].x - M.x, outer[i].y - M.y)
      if (d < minD) {
        minD = d
        bridgeOuterIdx = i
      }
    }
  } else if (exactVertexIdx < 0) {
    // 3. 检查三角形 (M, I, P) 内是否存在更近的反射顶点 R（经典 Eberly 选桥）
    const I: Pt = { x: bestX, y: M.y }
    const P = outer[bridgeOuterIdx]
    let bestAngle = Infinity
    let bestDist = Infinity
    for (let i = 0; i < outer.length; i++) {
      if (i === bridgeOuterIdx) continue
      const r = outer[i]
      if (r.x < M.x - EPS) continue
      if (pointInTriangle(r, M, I, P)) {
        const ang = Math.abs(Math.atan2(r.y - M.y, r.x - M.x))
        const dist = Math.hypot(r.x - M.x, r.y - M.y)
        if (ang < bestAngle - EPS || (Math.abs(ang - bestAngle) <= EPS && dist < bestDist)) {
          bestAngle = ang
          bestDist = dist
          bridgeOuterIdx = i
        }
      }
    }
  }

  // 4. 在 bridgeOuterIdx 处切开并插入顺时针内洞（从 mIdx 绕一圈回 mIdx，再回到 bridgeOuterIdx）
  const rotatedHole: Pt[] = []
  for (let k = 0; k < holeCW.length; k++) {
    rotatedHole.push(holeCW[(mIdx + k) % holeCW.length])
  }
  return [
    ...outer.slice(0, bridgeOuterIdx + 1),
    ...rotatedHole,
    rotatedHole[0],
    outer[bridgeOuterIdx],
    ...outer.slice(bridgeOuterIdx + 1),
  ]
}

/**
 * 带洞多边形三角化：外环逆时针，内洞顺时针，通过桥接消洞后再耳切。
 * 返回合并后的顶点数组与三角面索引（相对于返回的 ring）。
 */
export function triangulateWithHoles(outerInput: Pt[], holesInput: Pt[][]): { ring: Pt[]; indices: number[] } {
  const outerClean = cleanRing(outerInput)
  if (outerClean.length < 3) return { ring: [], indices: [] }
  let merged = signedArea(outerClean) > 0 ? outerClean : [...outerClean].reverse()

  const validHoles: { pts: Pt[]; maxX: number }[] = []
  for (const h of holesInput) {
    const hc = cleanRing(h)
    if (hc.length < 3 || Math.abs(signedArea(hc)) < EPS) continue
    // 内洞统一为顺时针（signedArea < 0）
    const cw = signedArea(hc) < 0 ? hc : [...hc].reverse()
    let maxX = -Infinity
    for (const p of cw) if (p.x > maxX) maxX = p.x
    validHoles.push({ pts: cw, maxX })
  }

  // 从最靠右的内洞开始桥接，保证后续桥接不会穿过已切开的洞
  validHoles.sort((a, b) => b.maxX - a.maxX)
  for (const h of validHoles) {
    merged = spliceHole(merged, h.pts)
  }

  return { ring: merged, indices: triangulateMerged(merged) }
}
