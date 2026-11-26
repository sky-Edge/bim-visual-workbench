/**
 * GeometryData → Three BufferGeometry。
 *
 * 这是 A 线与 B 线之间唯一的几何交接点：A 线只产纯数据，WebGL 相关的一切都在这里发生。
 * W0 用它把「硬编码立方体」也走一遍同一条链路，证明交接方式可用，而不是直接 new THREE.BoxGeometry。
 */

import * as THREE from 'three'
import type { Bounds3, GeometryData, Mat4, Vec3 } from './contract'

/** 纯数据转 Three 几何。空数组直接抛错，不静默返回空模型 */
export function toBufferGeometry(data: GeometryData): THREE.BufferGeometry {
  if (data.positions.length === 0) {
    throw new Error('几何数据为空：positions 长度为 0')
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3))
  g.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2))
  g.setIndex(new THREE.BufferAttribute(data.indices, 1))
  g.boundingBox = new THREE.Box3(
    new THREE.Vector3(...data.bounds.min),
    new THREE.Vector3(...data.bounds.max)
  )
  g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere())
  return g
}

/** 轴对齐包围盒 */
function boundsOf(positions: Float32Array): Bounds3 {
  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = positions[i + k]
      if (v < min[k]) min[k] = v
      if (v > max[k]) max[k] = v
    }
  }
  return { min, max }
}

/**
 * 长方体。24 个顶点（每个面独立法线，保证硬边），36 个索引。
 * 底面贴地：y 从 0 到 height。
 */
export function makeBoxData(width: number, height: number, depth: number): GeometryData {
  const w = width / 2
  const d = depth / 2
  const h = height

  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  /** 添加一个面：法线 n，两条切线 u / v，面中心 c */
  const face = (
    n: Vec3,
    u: Vec3,
    v: Vec3,
    center: Vec3,
    halfU: number,
    halfV: number
  ): void => {
    const base = positions.length / 3
    const corners: Array<[number, number]> = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]
    for (const [su, sv] of corners) {
      const p: Vec3 = [
        center[0] + u[0] * halfU * su + v[0] * halfV * sv,
        center[1] + u[1] * halfU * su + v[1] * halfV * sv,
        center[2] + u[2] * halfU * su + v[2] * halfV * sv,
      ]
      positions.push(p[0], p[1], p[2])
      normals.push(n[0], n[1], n[2])
      uvs.push((su + 1) / 2, (sv + 1) / 2)
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  const X: Vec3 = [1, 0, 0]
  const Y: Vec3 = [0, 1, 0]
  const Z: Vec3 = [0, 0, 1]

  // 前（+Z）后（-Z）左（-X）右（+X）上（+Y）
  face([0, 0, 1], X, Y, [0, h / 2, d], w, h / 2)
  face([0, 0, -1], [-1, 0, 0], Y, [0, h / 2, -d], w, h / 2)
  face([-1, 0, 0], [0, 0, 1], Y, [-w, h / 2, 0], d, h / 2)
  face([1, 0, 0], [0, 0, -1], Y, [w, h / 2, 0], d, h / 2)
  face([0, 1, 0], X, [0, 0, -1], [0, h, 0], w, d)

  const pos = new Float32Array(positions)
  return {
    positions: pos,
    indices: new Uint32Array(indices),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    bounds: boundsOf(pos),
  }
}

/** 水平面，y = 0，尺寸以米计 */
export function makePlaneData(sizeX: number, sizeZ: number): GeometryData {
  const sx = sizeX / 2
  const sz = sizeZ / 2
  const positions = new Float32Array([
    -sx, 0, -sz,
    sx, 0, -sz,
    sx, 0, sz,
    -sx, 0, sz,
  ])
  const normals = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0])
  const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])
  const indices = new Uint32Array([0, 2, 1, 0, 3, 2])
  return { positions, indices, normals, uvs, bounds: boundsOf(positions) }
}

/** 由位移、四元数、缩放合成列主序世界矩阵 */
export function composeMatrix(
  p: Vec3,
  q: [number, number, number, number],
  s: Vec3
): Mat4 {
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
