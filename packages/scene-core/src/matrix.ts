/**
 * 相机矩阵。列主序，与 WebGL / Three.js 一致，B 线拿过去直接能用。
 * 只做渲染需要的那三个：视图、透视、正交。
 */

import type { Mat4, Vec3 } from '@bimvz/core-types'

const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]

/** 视图矩阵（世界 → 相机） */
export function lookAtView(eye: Vec3, target: Vec3, up: Vec3 = [0, 1, 0]): Mat4 {
  const f = norm(sub(target, eye))
  // 正对天顶或天底时 up 与视线共线，换一个参考轴，否则叉积为零向量
  const u0 = Math.abs(dot(f, norm(up))) > 0.999 ? ([0, 0, 1] as Vec3) : up
  const s = norm(cross(f, u0))
  const u = cross(s, f)
  return [
    s[0], u[0], -f[0], 0,
    s[1], u[1], -f[1], 0,
    s[2], u[2], -f[2], 0,
    -dot(s, eye), -dot(u, eye), dot(f, eye), 1,
  ]
}

/** 透视投影矩阵 */
export function perspective(fovDeg: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan((Math.max(1, Math.min(170, fovDeg)) * Math.PI) / 360)
  const nf = 1 / (near - far)
  return [
    f / Math.max(0.0001, aspect), 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]
}

/** 正交投影矩阵，按视口高度定标 */
export function orthographic(height: number, aspect: number, near: number, far: number): Mat4 {
  const h = Math.max(0.001, height) / 2
  const w = h * Math.max(0.0001, aspect)
  const nf = 1 / (far - near)
  return [
    1 / w, 0, 0, 0,
    0, 1 / h, 0, 0,
    0, 0, -2 * nf, 0,
    0, 0, -(far + near) * nf, 1,
  ]
}
