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

export const DEFAULT_ANNOTATION_SIZE = 0.48

export interface AdaptiveLabelScaleInput {
  labelWorldPos: Vec3
  cameraPos: Vec3
  cameraForward: Vec3
  projection: 'perspective' | 'orthographic'
  fovDeg: number
  orthoHeight: number
  cameraZoom?: number
  /** 单条标注的基础字号（默认 0.48，合法范围 0.15~3.0） */
  baseSize?: number
  /** 全局标注字号倍率（默认 1.0，范围 0.4~3.0） */
  globalScale?: number
}

/** 计算标注所在深度处的视口可见世界高度（米），兼容透视与正交相机。 */
export function computeViewHeightAtLabel(input: Omit<AdaptiveLabelScaleInput, 'baseSize' | 'globalScale'>): number {
  const zoom = Math.max(0.01, Number.isFinite(input.cameraZoom) ? input.cameraZoom! : 1)
  if (input.projection === 'orthographic') {
    const h = Number.isFinite(input.orthoHeight) ? Math.max(0.1, input.orthoHeight) : 60
    return h / zoom
  }
  const dx = input.labelWorldPos[0] - input.cameraPos[0]
  const dy = input.labelWorldPos[1] - input.cameraPos[1]
  const dz = input.labelWorldPos[2] - input.cameraPos[2]
  const forwardDepth =
    dx * input.cameraForward[0] + dy * input.cameraForward[1] + dz * input.cameraForward[2]
  const euclidDist = Math.hypot(dx, dy, dz)
  const depth = forwardDepth > 0.25 ? forwardDepth : Math.max(0.25, euclidDist)
  const safeFov = Number.isFinite(input.fovDeg) ? Math.max(5, Math.min(140, input.fovDeg)) : 38
  const fovRad = (safeFov * Math.PI) / 180
  return (2 * depth * Math.tan(fovRad * 0.5)) / zoom
}

/**
 * 计算随视角动态缩放的标注标牌世界高度（米）：
 * 无论拉远看全线还是拉近看细部，均保持屏幕上的可读比例与用户自定义字号。
 */
export function computeAdaptiveLabelWorldHeight(input: AdaptiveLabelScaleInput): number {
  const viewH = computeViewHeightAtLabel(input)
  const baseSize = Number.isFinite(input.baseSize)
    ? Math.max(0.15, Math.min(3.5, input.baseSize!))
    : DEFAULT_ANNOTATION_SIZE
  const globalScale = Number.isFinite(input.globalScale)
    ? Math.max(0.4, Math.min(3.0, input.globalScale!))
    : 1.0
  const rawFraction = 0.042 * (baseSize / DEFAULT_ANNOTATION_SIZE) * globalScale
  const fraction = Math.max(0.012, Math.min(0.28, rawFraction))
  return Math.max(0.02, viewH * fraction)
}

/** 计算区域高亮顶部悬浮文字牌的视距自适应高度（远景保证清晰可见，近景避免遮满屏幕）。 */
export function computeAdaptiveZoneLabelHeight(
  viewHeightWorld: number,
  baseScaleY: number,
  globalScale = 1.0
): number {
  const safeScale = Number.isFinite(globalScale) ? Math.max(0.4, Math.min(3.0, globalScale)) : 1.0
  const safeBase = Number.isFinite(baseScaleY) ? Math.max(0.5, baseScaleY) : 3.0
  const minH = viewHeightWorld * 0.028 * safeScale
  const maxH = viewHeightWorld * 0.095 * safeScale
  return Math.max(0.05, Math.min(maxH, Math.max(minH, safeBase * safeScale)))
}
