/**
 * C8 标注与剖切几何计算：不依赖 Three、DOM，场景层与视口层都可复用。
 */

import type { ClipPlaneSpec, Vec3 } from './contract'

export interface DimensionSpec {
  from: Vec3
  to: Vec3
  length: number
  axis: 'x' | 'y' | 'z'
}

export interface LeaderSpec {
  from: Vec3
  to: Vec3
}

/** 取世界包围盒最长水平边，生成一条略微外移的线性尺寸线。 */
export function dimensionForBox(
  box: { min: Vec3; max: Vec3 },
  offset = 0.9
): DimensionSpec | null {
  const dx = box.max[0] - box.min[0]
  const dz = box.max[2] - box.min[2]
  const axis: 'x' | 'z' = dx >= dz ? 'x' : 'z'
  const length = axis === 'x' ? dx : dz
  if (!Number.isFinite(length) || length < 1e-4) return null
  const centerX = (box.min[0] + box.max[0]) / 2
  const centerZ = (box.min[2] + box.max[2]) / 2
  const from: Vec3 =
    axis === 'x'
      ? [box.min[0], box.min[1] - offset, centerZ]
      : [centerX, box.min[1] - offset, box.min[2]]
  const to: Vec3 =
    axis === 'x'
      ? [box.max[0], box.min[1] - offset, centerZ]
      : [centerX, box.min[1] - offset, box.max[2]]
  return { from, to, length, axis }
}

/** 取世界包围盒高度（Y 方向），在侧边外移生成竖向净高尺寸线。 */
export function heightDimensionForBox(
  box: { min: Vec3; max: Vec3 },
  offset = 0.9
): DimensionSpec | null {
  const dy = box.max[1] - box.min[1]
  if (!Number.isFinite(dy) || dy < 1e-4) return null
  const centerZ = (box.min[2] + box.max[2]) / 2
  const x = box.max[0] + offset
  return {
    from: [x, box.min[1], centerZ],
    to: [x, box.max[1], centerZ],
    length: dy,
    axis: 'y',
  }
}

/** 从包围盒顶面中心斜向右上方引出引线标注的起止点。 */
export function leaderForBox(
  box: { min: Vec3; max: Vec3 },
  rise = 2.4,
  run = 2.4
): LeaderSpec {
  const cx = (box.min[0] + box.max[0]) / 2
  const cy = box.max[1]
  const cz = (box.min[2] + box.max[2]) / 2
  return {
    from: [cx, cy, cz],
    to: [cx + run, cy + rise, cz],
  }
}

/** 取包围盒顶面中心偏上的文字/编号标注落点。 */
export function calloutPointForBox(
  box: { min: Vec3; max: Vec3 },
  lift = 1.2
): Vec3 {
  return [(box.min[0] + box.max[0]) / 2, box.max[1] + lift, (box.min[2] + box.max[2]) / 2]
}

/** 将 ClipPlaneSpec 转换为 Three.js 裁剪平面方程 normal·p + constant >= 0 的系数 */
export function clipPlaneEquation(clip: ClipPlaneSpec): { normal: Vec3; constant: number } {
  const sign = clip.flipped ? 1 : -1
  if (clip.axis === 'x') return { normal: [sign, 0, 0], constant: -sign * clip.position }
  if (clip.axis === 'y') return { normal: [0, sign, 0], constant: -sign * clip.position }
  return { normal: [0, 0, sign], constant: -sign * clip.position }
}
