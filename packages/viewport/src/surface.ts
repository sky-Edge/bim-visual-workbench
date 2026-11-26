/**
 * 视口外壳：适配器 + 轨道相机 + 渲染循环。
 *
 * W1 起不再自带演示数据：帧由外部（sceneApi）给，视口只负责画。
 * 预览用轨道相机；出图用帧里带的机位矩阵。
 */

import type { CameraView, CaptureSize, GeometryData, ViewportFrame, Vec3 } from './contract'
import { ThreeRenderAdapter } from './adapter'
import { OrbitRig } from './orbit-rig'

export interface ViewportSurfaceOptions {
  /** 每次重绘取一帧；桌面端接 sceneApi.buildFrameState */
  getFrame: (width: number, height: number) => ViewportFrame
  /** 按几何键取几何；返回 null 显示红色线框占位 */
  getGeometry: (key: string) => GeometryData | null
  /** 初始机位；不传则用默认机位并在首帧后按包围球自动取景 */
  initialView?: CameraView
  onPick?: (objectId: string | null) => void
  onFps?: (fps: number) => void
  onHover?: (objectId: string | null) => void
  /** 用户自己转动/缩放视图时触发；程序调用 setCameraView 不触发 */
  onViewChange?: () => void
}

const DEFAULT_VIEW: CameraView = {
  position: [70, 45, 70],
  target: [0, 8, 0],
  fov: 38,
  near: 0.5,
  far: 3000,
  projection: 'perspective',
  orthoHeight: 80,
}

export class ViewportSurface {
  private readonly canvas: HTMLCanvasElement
  private readonly adapter: ThreeRenderAdapter
  private readonly rig: OrbitRig
  private readonly options: ViewportSurfaceOptions
  private readonly resizeObserver: ResizeObserver
  /** 几何键 → 已注册的数据引用，引用变了才重传 */
  private readonly geoRefs = new Map<string, GeometryData | null>()

  private raf = 0
  private dirty = true
  private disposed = false
  private framed = false
  private applyingView = false
  /** 机位模式：预览直接用帧里的相机，跟随关键帧运动 */
  private frameCameraLock = false
  private downX = 0
  private downY = 0

  private frames = 0
  private fpsWindowStart = performance.now()

  constructor(canvas: HTMLCanvasElement, options: ViewportSurfaceOptions) {
    this.canvas = canvas
    this.options = options
    this.adapter = new ThreeRenderAdapter()
    this.adapter.attach(canvas)

    this.rig = new OrbitRig(canvas, options.initialView ?? DEFAULT_VIEW, {
      onChange: () => {
        this.requestRender()
        if (!this.applyingView) this.options.onViewChange?.()
      },
    })
    // 外部给了初始机位就不再自动取景
    this.framed = options.initialView !== undefined

    this.resizeObserver = new ResizeObserver(() => this.applyResize())
    this.resizeObserver.observe(canvas)

    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('dblclick', this.onDoubleClick)

    this.applyResize()
  }

  start(): void {
    if (this.raf) return
    const loop = (): void => {
      if (this.disposed) return
      this.raf = requestAnimationFrame(loop)
      if (!this.dirty) return
      this.dirty = false
      this.renderOnce()
    }
    this.raf = requestAnimationFrame(loop)
  }

  dispose(): void {
    this.disposed = true
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.resizeObserver.disconnect()
    this.canvas.removeEventListener('pointerdown', this.onPointerDown)
    this.canvas.removeEventListener('pointerup', this.onPointerUp)
    this.canvas.removeEventListener('dblclick', this.onDoubleClick)
    this.rig.dispose()
    this.adapter.dispose()
  }

  requestRender(): void {
    this.dirty = true
  }

  setSelection(ids: string[]): void {
    this.adapter.setSelection(ids)
    this.requestRender()
  }

  getCameraView(): CameraView {
    return this.rig.getView()
  }

  setCameraView(view: CameraView): void {
    this.applyingView = true
    try {
      this.rig.setView(view)
    } finally {
      this.applyingView = false
    }
    this.requestRender()
  }

  /** 机位模式开关：开启后预览相机跟随帧采样（支持相机关键帧） */
  setFrameCameraLock(locked: boolean): void {
    if (this.frameCameraLock === locked) return
    this.frameCameraLock = locked
    this.requestRender()
  }

  /** 出图：用帧里的机位，不受预览相机影响 */
  async capture(size: CaptureSize): Promise<ImageBitmap> {
    const w = Math.max(1, Math.round(size.width))
    const h = Math.max(1, Math.round(size.height))
    const frame = this.options.getFrame(w, h)
    this.registerGeometry(frame)
    return this.adapter.captureFrame(
      {
        ...frame,
        width: w,
        height: h,
        quality: 'final',
        transparentBackground: size.transparent === true,
      },
      { width: w, height: h, transparent: size.transparent },
    )
  }

  /** 渲染一帧，主要用于截图前强制刷新 */
  renderNow(): void {
    this.dirty = false
    this.renderOnce()
  }

  /* ---------------- 内部 ---------------- */

  private applyResize(): void {
    if (this.disposed) return
    const w = this.canvas.clientWidth || 1
    const h = this.canvas.clientHeight || 1
    this.adapter.resize(w, h, window.devicePixelRatio)
    this.requestRender()
  }

  /** 几何变了就重传；A 线按对象 id 缓存几何对象，引用稳定 */
  private registerGeometry(frame: ViewportFrame): void {
    for (const item of frame.items) {
      const data = this.options.getGeometry(item.geometryKey)
      if (this.geoRefs.get(item.geometryKey) === data) continue
      this.geoRefs.set(item.geometryKey, data)
      if (data) this.adapter.setGeometry(item.geometryKey, data)
    }
  }

  private buildPreviewFrame(): ViewportFrame {
    const w = this.canvas.clientWidth || 1
    const h = this.canvas.clientHeight || 1
    const frame = this.options.getFrame(w, h)
    this.registerGeometry(frame)
    return {
      ...frame,
      camera: this.frameCameraLock ? frame.camera : this.adapter.resolveCamera(this.rig.getView()),
      width: w,
      height: h,
      quality: 'preview',
      transparentBackground: false,
    }
  }

  private renderOnce(): void {
    const frame = this.buildPreviewFrame()
    this.adapter.renderFrame(frame)

    // 首次拿到几何后自动取景：fixture 是几十米跨的桥，不能默认看原点
    if (!this.framed) {
      const bounds = this.adapter.boundsAll()
      if (bounds) {
        this.framed = true
        // focus 内部按 radius*2.6 拉距离，这里给 0.75 让桥占满视口
        this.rig.focus(bounds.center as Vec3, bounds.radius * 0.75)
        this.requestRender()
      }
    }

    this.frames++
    const now = performance.now()
    if (now - this.fpsWindowStart >= 1000) {
      const fps = (this.frames * 1000) / (now - this.fpsWindowStart)
      this.options.onFps?.(Math.round(fps))
      this.frames = 0
      this.fpsWindowStart = now
    }
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.downX = e.clientX
    this.downY = e.clientY
  }

  private onPointerUp = (e: PointerEvent): void => {
    if (e.button !== 0) return
    const moved = Math.hypot(e.clientX - this.downX, e.clientY - this.downY)
    if (moved > 4) return
    this.options.onPick?.(this.pickAt(e.clientX, e.clientY))
  }

  private onDoubleClick = (e: MouseEvent): void => {
    const id = this.pickAt(e.clientX, e.clientY)
    if (!id) return
    const bounds = this.adapter.boundsOf(id)
    if (bounds) this.rig.focus(bounds.center, bounds.radius)
  }

  private pickAt(clientX: number, clientY: number): string | null {
    const rect = this.canvas.getBoundingClientRect()
    const nx = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1
    const ny = -(((clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1)
    return this.adapter.pick(nx, ny)
  }
}

/** 出图尺寸换算：按 A4 三百点给一套常用尺寸 */
export function captureSizeFor(kind: 'viewport' | 'hd' | 'a4'): 'viewport' | CaptureSize {
  if (kind === 'viewport') return 'viewport'
  if (kind === 'hd') return { width: 1920, height: 1080 }
  return { width: 3508, height: 2480 }
}
