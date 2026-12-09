/**
 * 基础数学类型。全部是纯数据（数组 / 数字），可以直接 JSON 序列化。
 * 不用类：场景文档要能整体 stringify 落盘，类实例会在这里栽跟头。
 */

/** 三维向量 [x, y, z]，单位米 */
export type Vec3 = [number, number, number]

/** 四元数 [x, y, z, w]，与 Three.js 的约定一致（B 线直接可用） */
export type Quat = [number, number, number, number]

/** 线性空间颜色 [r, g, b]，各分量 0~1 */
export type ColorRGB = [number, number, number]

/** 轴对齐包围盒 */
export interface Bounds3 {
  min: Vec3
  max: Vec3
}

export const VEC3_ZERO: Vec3 = [0, 0, 0]
export const VEC3_ONE: Vec3 = [1, 1, 1]
export const QUAT_IDENTITY: Quat = [0, 0, 0, 1]
export const COLOR_WHITE: ColorRGB = [1, 1, 1]

/** 欧拉角（角度制）转四元数。顺序为 YXZ，与常见的「先偏航后俯仰」操作习惯一致。 */
export function quatFromEulerDeg(yawDeg: number, pitchDeg: number, rollDeg: number): Quat {
  const hy = (yawDeg * Math.PI) / 360
  const hp = (pitchDeg * Math.PI) / 360
  const hr = (rollDeg * Math.PI) / 360
  const cy = Math.cos(hy)
  const sy = Math.sin(hy)
  const cp = Math.cos(hp)
  const sp = Math.sin(hp)
  const cr = Math.cos(hr)
  const sr = Math.sin(hr)
  // YXZ 顺序合成：q = qy * qx * qz
  const x = sy * cp * sr + cy * sp * cr
  const y = sy * cp * cr - cy * sp * sr
  const z = cy * cp * sr - sy * sp * cr
  const w = cy * cp * cr + sy * sp * sr
  return [x, y, z, w]
}

/** 四元数转欧拉角（角度制），YXZ 顺序 */
export function eulerDegFromQuat(q: Quat): [number, number, number] {
  const [x, y, z, w] = q
  const sinPitch = 2 * (w * x + y * z)
  const pitch = Math.asin(Math.max(-1, Math.min(1, sinPitch)))
  const sinYaw = 2 * (w * y - z * x)
  const cosYaw = 1 - 2 * (x * x + y * y)
  const yaw = Math.atan2(sinYaw, cosYaw)
  const sinRoll = 2 * (w * z + x * y)
  const cosRoll = 1 - 2 * (x * x + z * z)
  const roll = Math.atan2(sinRoll, cosRoll)
  const d = 180 / Math.PI
  return [yaw * d, pitch * d, roll * d]
}

export function vec3Add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

export function vec3Sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

export function vec3Scale(a: Vec3, k: number): Vec3 {
  return [a[0] * k, a[1] * k, a[2] * k]
}

export function emptyBounds(): Bounds3 {
  return { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }
}

export function isEmptyBounds(b: Bounds3): boolean {
  return !(b.max[0] >= b.min[0] && b.max[1] >= b.min[1] && b.max[2] >= b.min[2])
}

/** 用一个点扩张包围盒（就地修改） */
export function boundsExpand(b: Bounds3, p: Vec3): void {
  for (let i = 0; i < 3; i++) {
    if (p[i] < b.min[i]) b.min[i] = p[i]
    if (p[i] > b.max[i]) b.max[i] = p[i]
  }
}

/** 合并两个包围盒（返回新对象） */
export function boundsUnion(a: Bounds3, b: Bounds3): Bounds3 {
  if (isEmptyBounds(a)) return { min: [...b.min] as Vec3, max: [...b.max] as Vec3 }
  if (isEmptyBounds(b)) return { min: [...a.min] as Vec3, max: [...a.max] as Vec3 }
  return {
    min: [Math.min(a.min[0], b.min[0]), Math.min(a.min[1], b.min[1]), Math.min(a.min[2], b.min[2])],
    max: [Math.max(a.max[0], b.max[0]), Math.max(a.max[1], b.max[1]), Math.max(a.max[2], b.max[2])],
  }
}

/** 包围盒尺寸 */
export function boundsSize(b: Bounds3): Vec3 {
  if (isEmptyBounds(b)) return [0, 0, 0]
  return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]
}

/** 包围盒中心 */
export function boundsCenter(b: Bounds3): Vec3 {
  if (isEmptyBounds(b)) return [0, 0, 0]
  return [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2]
}

/** 4×4 矩阵，列主序（与 WebGL / Three.js 一致） */
export type Mat4 = [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
]

export const MAT4_IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

/** 由位移、旋转、缩放合成世界矩阵（列主序） */
export function composeMatrix(p: Vec3, q: Quat, s: Vec3): Mat4 {
  const [x, y, z, w] = q
  const x2 = x + x
  const y2 = y + y
  const z2 = z + z
  const xx = x * x2
  const xy = x * y2
  const xz = x * z2
  const yy = y * y2
  const yz = y * z2
  const zz = z * z2
  const wx = w * x2
  const wy = w * y2
  const wz = w * z2
  return [
    (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
    (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
    (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
    p[0], p[1], p[2], 1,
  ]
}

/** 矩阵相乘 a * b（展开 4×4 标量计算，避免双层循环与隐式下标乘加开销） */
export function mat4Multiply(a: Mat4, b: Mat4): Mat4 {
  const a00 = a[0], a01 = a[4], a02 = a[8], a03 = a[12]
  const a10 = a[1], a11 = a[5], a12 = a[9], a13 = a[13]
  const a20 = a[2], a21 = a[6], a22 = a[10], a23 = a[14]
  const a30 = a[3], a31 = a[7], a32 = a[11], a33 = a[15]

  const b00 = b[0], b01 = b[1], b02 = b[2], b03 = b[3]
  const b10 = b[4], b11 = b[5], b12 = b[6], b13 = b[7]
  const b20 = b[8], b21 = b[9], b22 = b[10], b23 = b[11]
  const b30 = b[12], b31 = b[13], b32 = b[14], b33 = b[15]

  return [
    a00 * b00 + a01 * b01 + a02 * b02 + a03 * b03,
    a10 * b00 + a11 * b01 + a12 * b02 + a13 * b03,
    a20 * b00 + a21 * b01 + a22 * b02 + a23 * b03,
    a30 * b00 + a31 * b01 + a32 * b02 + a33 * b03,
    a00 * b10 + a01 * b11 + a02 * b12 + a03 * b13,
    a10 * b10 + a11 * b11 + a12 * b12 + a13 * b13,
    a20 * b10 + a21 * b11 + a22 * b12 + a23 * b13,
    a30 * b10 + a31 * b11 + a32 * b12 + a33 * b13,
    a00 * b20 + a01 * b21 + a02 * b22 + a03 * b23,
    a10 * b20 + a11 * b21 + a12 * b22 + a13 * b23,
    a20 * b20 + a21 * b21 + a22 * b22 + a23 * b23,
    a30 * b20 + a31 * b21 + a32 * b22 + a33 * b23,
    a00 * b30 + a01 * b31 + a02 * b32 + a03 * b33,
    a10 * b30 + a11 * b31 + a12 * b32 + a13 * b33,
    a20 * b30 + a21 * b31 + a22 * b32 + a23 * b33,
    a30 * b30 + a31 * b31 + a32 * b32 + a33 * b33,
  ]
}

/** 取矩阵的平移分量 */
export function mat4Translation(m: Mat4): Vec3 {
  return [m[12], m[13], m[14]]
}
