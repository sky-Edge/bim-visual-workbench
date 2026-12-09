/**
 * 矩阵 ↔ 场景变换的转换。变换手柄和属性面板共用同一套换算，
 * 避免「拖完写回的位置和面板显示不一致」。
 */

import * as THREE from 'three'
import type { Mat4, Quat, Transform, Vec3 } from './contract'

/** 世界矩阵 → 父级局部变换；parentWorld 为空表示对象挂在场景根下 */
export function worldToLocalTransform(world: Mat4, parentWorld?: Mat4 | null): Transform {
  const matrix = new THREE.Matrix4().fromArray(world)
  if (parentWorld) {
    const parent = new THREE.Matrix4().fromArray(parentWorld)
    if (Math.abs(parent.determinant()) < 1e-12) {
      throw new Error('父级变换不可逆，无法换算局部变换')
    }
    matrix.premultiply(parent.invert())
  }

  const position = new THREE.Vector3()
  const quaternion = new THREE.Quaternion()
  const scale = new THREE.Vector3()
  matrix.decompose(position, quaternion, scale)
  quaternion.normalize()

  return {
    position: [position.x, position.y, position.z] as Vec3,
    rotation: [quaternion.x, quaternion.y, quaternion.z, quaternion.w] as Quat,
    scale: [scale.x, scale.y, scale.z] as Vec3,
  }
}

/** 对象当前世界矩阵；用于拖拽结束后把局部变换写回场景 */
export function matrixOfObject(object: THREE.Object3D): Mat4 {
  object.updateMatrix()
  return Array.from(object.matrix.elements) as unknown as Mat4
}

/** 世界增量矩阵左乘原世界矩阵：nextWorld = delta * world */
export function applyWorldDeltaMatrix(world: Mat4, delta: Mat4): Mat4 {
  const mDelta = new THREE.Matrix4().fromArray(delta)
  const mWorld = new THREE.Matrix4().fromArray(world)
  mWorld.premultiply(mDelta)
  return Array.from(mWorld.elements) as unknown as Mat4
}

/** 构造绕世界枢轴点 pivot 的组合增量矩阵：T(pivot + translation) * R(deg, YXZ) * S(scale) * T(-pivot) */
export function composePivotDeltaMatrix(
  pivot: Vec3,
  opts: {
    translation?: Vec3
    rotationEulerDeg?: Vec3
    scale?: Vec3
  }
): Mat4 {
  const tx = opts.translation?.[0] ?? 0
  const ty = opts.translation?.[1] ?? 0
  const tz = opts.translation?.[2] ?? 0
  const rx = ((opts.rotationEulerDeg?.[0] ?? 0) * Math.PI) / 180
  const ry = ((opts.rotationEulerDeg?.[1] ?? 0) * Math.PI) / 180
  const rz = ((opts.rotationEulerDeg?.[2] ?? 0) * Math.PI) / 180
  const sx = opts.scale?.[0] ?? 1
  const sy = opts.scale?.[1] ?? 1
  const sz = opts.scale?.[2] ?? 1

  const toOrigin = new THREE.Matrix4().makeTranslation(-pivot[0], -pivot[1], -pivot[2])
  const scaleMat = new THREE.Matrix4().makeScale(sx, sy, sz)
  const rotMat = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'))
  const backAndMove = new THREE.Matrix4().makeTranslation(pivot[0] + tx, pivot[1] + ty, pivot[2] + tz)

  const out = new THREE.Matrix4()
    .multiply(backAndMove)
    .multiply(rotMat)
    .multiply(scaleMat)
    .multiply(toOrigin)
  return Array.from(out.elements) as unknown as Mat4
}

/** 四元数 → 欧拉角（度，YXZ 顺序，返回 [绕X°, 绕Y°(水平), 绕Z°]） */
export function quatToEulerDeg(q: Quat): Vec3 {
  const euler = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(q[0], q[1], q[2], q[3]), 'YXZ')
  const d = 180 / Math.PI
  return [euler.x * d, euler.y * d, euler.z * d]
}

/** 欧拉角（度，[绕X°, 绕Y°(水平), 绕Z°]，YXZ 顺序）→ 归一化四元数 */
export function eulerDegToQuat(deg: Vec3): Quat {
  const r = Math.PI / 180
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(deg[0] * r, deg[1] * r, deg[2] * r, 'YXZ')).normalize()
  return [q.x, q.y, q.z, q.w]
}
