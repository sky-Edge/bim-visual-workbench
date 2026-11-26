/**
 * 视口侧类型（B 线自有部分）。
 *
 * 场景契约一律从 @bimvz/core-types 取。A 线 W4 后合同已冻结，
 * RenderFrameState 自带 materials + defaultMaterialId，B 侧不再包壳。
 */

import type {
  AtmosphereState,
  Bounds3,
  ColorRGB,
  GeometryData,
  Light,
  Mat4,
  Material,
  RenderFrameState,
  RenderItem,
  ResolvedCamera,
  Vec3,
} from '@bimvz/core-types'

export type {
  AtmosphereState,
  Bounds3,
  ColorRGB,
  GeometryData,
  Light,
  Mat4,
  Material,
  RenderFrameState,
  RenderItem,
  ResolvedCamera,
  Vec3,
}

/** 相机位姿：轨道控制器只维护这几个量，矩阵由适配器算 */
export interface CameraView {
  position: Vec3
  target: Vec3
  fov: number
  near: number
  far: number
  projection: 'perspective' | 'orthographic'
  orthoHeight: number
}

/** 渲染一帧的全部输入：就是 A 线的 RenderFrameState */
export type ViewportFrame = RenderFrameState

export interface CaptureSize {
  width: number
  height: number
  transparent?: boolean
}

/**
 * 渲染适配器。B 线实现，A 线不参与。
 *
 * 与文档契约的差异（ICR-B-001）：renderFrame 去掉 scene 参数，
 * 因为 FrameState 里已经有算好的 items，再传文档只会让两边各读一半。
 */
export interface RenderAdapter {
  attach(canvas: HTMLCanvasElement): void
  renderFrame(state: ViewportFrame): void
  captureFrame(state: ViewportFrame, size: CaptureSize): Promise<ImageBitmap>
  dispose(): void

  /** 以下为 B 线扩展，不属于冻结契约 */
  resize(width: number, height: number, dpr: number): void
  resolveCamera(view: CameraView): ResolvedCamera
  setSelection(objectIds: string[]): void
  pick(nx: number, ny: number): string | null
  setGeometry(key: string, data: GeometryData): void
  stats(): RendererStats
}

export interface RendererStats {
  drawCalls: number
  triangles: number
  geometries: number
  textures: number
}
