/**
 * 视口外壳：适配器 + 轨道相机 + 渲染循环。
 *
 * W1 起不再自带演示数据：帧由外部（sceneApi）给，视口只负责画。
 * 预览用轨道相机；出图用帧里带的机位矩阵。
 */

import type {
  CalloutDraftResult,
  CameraView,
  CaptureSize,
  GeometryData,
  Mat4,
  ObliqueLayerRuntimeStatus,
  ResolvedCamera,
  RoadRingResult,
  Vec3,
  ViewportFrame,
  ZoneDraftResult,
  ZoneDrawMode,
  ZoneDrawState,
} from './contract'
import { ThreeRenderAdapter } from './adapter'
import { computePolygonCentroid, isValidZonePolygon, rectPointsFromCorners } from './highlight-zone'
import { OrbitRig } from './orbit-rig'
import type { HardwareAssessment } from './hardware'
import { RENDER_QUALITY_PROFILES, type RenderQualityPreset } from './postprocess'
import { matrixOfObject } from './transform'
import {
  ParticleQualityGovernor,
  QUALITY_PROFILES,
  type ConcreteLookOptions,
  type ParticleQualityTier,
  type PileDisplayOptions,
  type SandtableConfig,
  type SandtableVisualMode,
  type TourFocusOptions,
} from './sandtable'
import * as THREE from 'three'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'

export type TransformTool = 'select' | 'move' | 'rotate' | 'scale'

export type TransformSpace = 'world' | 'local'

export type CadSelectionOp = 'replace' | 'add' | 'subtract' | 'toggle'

/** 拖拽变换句柄期间实时回传的增量读数（用于视口悬浮 HUD） */
export interface TransformHudState {
  tool: TransformTool
  deltaPos: Vec3
  deltaRotDeg: Vec3
  scale: Vec3
  distance: number
  snapActive: boolean
  snapLabel: string
}

export interface ViewportSurfaceOptions {
  /** 每次重绘取一帧；桌面端接 sceneApi.buildFrameState */
  getFrame: (width: number, height: number) => ViewportFrame
  /** 按几何键取几何；返回 null 显示红色线框占位 */
  getGeometry: (key: string) => GeometryData | null
  /** 初始机位；不传则用默认机位并在首帧后按包围球自动取景 */
  initialView?: CameraView
  onPick?: (objectId: string | null, op?: CadSelectionOp) => void
  onFps?: (fps: number) => void
  /** 粒子模式自动画质降级/恢复通知（>= 45 fps 守护） */
  onQualityTierChange?: (tier: ParticleQualityTier) => void
  /** AAA 影视写实模式低端显卡自动回退通知（保障流畅度） */
  onRenderQualityAutoChange?: (quality: RenderQualityPreset) => void
  onHover?: (objectId: string | null) => void
  /** 用户自己转动/缩放视图时触发；程序调用 setCameraView 不触发 */
  onViewChange?: () => void
  /** 拖拽手柄结束：交出对象的世界矩阵，由场景层换算成父级局部变换并写回 */
  onTransformEnd?: (objectId: string, worldMatrix: Mat4) => void
  /** 拖拽 3D 摄像机机身、旋转机身或拖拽焦点球结束：直接写回 Camera 的 position / target */
  onCameraPoseEnd?: (objectId: string, patch: { position?: Vec3; target?: Vec3 }) => void
  /** 多选整体拖拽手柄结束：交出全部目标对象与世界增量矩阵 delta（nextWorld = delta * origWorld） */
  onTransformBatchEnd?: (objectIds: string[], deltaMatrix: Mat4, tool: TransformTool) => void
  /** 拖拽手柄实时读数回调（松手或取消时传 null） */
  onTransformHud?: (hud: TransformHudState | null) => void
  /** 「点哪移哪」落位模式下左键点击地面/模型表面回调 */
  onPlaceAtPoint?: (point: Vec3) => void
  /** 地面矩形框选松手 / 多边形闭合后回调 */
  onZoneCreated?: (result: ZoneDraftResult) => void
  /** 施工便道走线（road 模式）闭合后回调 */
  onRoadRingDrawn?: (result: RoadRingResult) => void
  /** 三维文字指示（callout 模式）点击表面落点后回调 */
  onCalloutCreated?: (result: CalloutDraftResult) => void
  /** 框选绘制模式或草图顶点变化时回调 */
  onZoneDrawStateChange?: (state: ZoneDrawState) => void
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

/** 便道走线草图的预览色（琥珀，区分荧光高亮的青色 #00f5d4） */
const ROAD_DRAFT_COLOR = '#f59e0b'

export class ViewportSurface {
  private readonly canvas: HTMLCanvasElement
  private readonly adapter: ThreeRenderAdapter
  private readonly rig: OrbitRig
  private readonly options: ViewportSurfaceOptions
  private readonly resizeObserver: ResizeObserver
  private readonly controls: TransformControls
  /** 几何键 → 已注册的数据引用，引用变了才重传 */
  private readonly geoRefs = new Map<string, GeometryData | null>()
  private lastRegisteredItemsRef: ViewportFrame['items'] | null = null
  private readonly pendingGeoKeys = new Set<string>()

  private raf = 0
  private dirty = true
  private disposed = false
  private framed = false
  private applyingView = false
  /** 机位模式：预览直接用帧里的相机，跟随关键帧运动 */
  private frameCameraLock = false
  private downX = 0
  private downY = 0

  private transformTool: TransformTool = 'select'
  private transformSpace: TransformSpace = 'world'
  /** 默认 0 = 自由无级移动（任意精准位置）；>0 时按米吸附 */
  private snap = 0
  private shiftHeld = false
  private placeMode = false
  private placePointerDownClient: { x: number; y: number } | null = null
  private selectedIds: string[] = []
  /** 正在拖手柄的对象集合：拖动期间别让帧同步把它们的矩阵覆盖回去 */
  private transformingIds = new Set<string>()
  /** 拖拽期间缓存最近一帧场景数据，避免每像素移动反复 buildFrameState */
  private lastPreviewFrame: ViewportFrame | null = null
  private cachedDragFrame: ViewportFrame | null = null
  private dragCanceled = false
  private readonly _dragDelta = new THREE.Matrix4()
  private readonly _dragNextMat = new THREE.Matrix4()
  private readonly _hudPos = new THREE.Vector3()
  private readonly _hudQuat = new THREE.Quaternion()
  private readonly _hudScale = new THREE.Vector3()
  private readonly _hudEuler = new THREE.Euler(0, 0, 0, 'YXZ')
  /** 单对象拖拽起始快照（用于 Esc 取消回退 + 实时 HUD 增量读数） */
  private singleDragStart: {
    object: THREE.Object3D
    startMatrix: THREE.Matrix4
    startPos: THREE.Vector3
    startQuat: THREE.Quaternion
    startScale: THREE.Vector3
  } | null = null
  /** 多选整体变换虚拟枢轴：挂在 helperRoot，不参与渲染，仅承载 TransformControls */
  private readonly multiPivot = new THREE.Object3D()
  /** 当前挂在 multiPivot 下参与批量/整体变换的实际渲染目标 ID 列表（含整体模型的子网格） */
  private multiTargetIds: string[] = []
  /** 当前挂在 multiPivot 下应写回场景文档的逻辑对象 ID 列表（整体模型仅含父级 groupId） */
  private multiLogicalIds: string[] = []
  /** 多选/整体模型拖拽开始时的快照：枢轴起始逆矩阵 + 逻辑写回 ID + 各渲染目标起始世界矩阵 */
  private multiDragStart: {
    pivotStartPos: THREE.Vector3
    pivotStartInv: THREE.Matrix4
    logicalIds: string[]
    targets: Array<{ id: string; object: THREE.Object3D; startMatrix: THREE.Matrix4; isCameraMarker: boolean }>
  } | null = null
  /** 摄像机焦点虚拟枢轴：点击焦点球后可将 XYZ 移动手柄直接挂在焦点上 */
  private readonly cameraTargetPivot = new THREE.Object3D()
  /** 当前将变换手柄切到「焦点」的摄像机 ID */
  private cameraFocusTargetId: string | null = null
  /** 摄像机机身（移动/旋转）拖拽起始快照 */
  private cameraBodyDragStart: {
    objectId: string
    startPos: Vec3
    startTarget: Vec3
    mode: TransformTool
  } | null = null
  /** 摄像机焦点通过 TransformControls 拖拽起始快照 */
  private cameraTargetDragStart: {
    objectId: string
    startPos: Vec3
    startTarget: Vec3
  } | null = null
  /** 直接用鼠标左键拖拽摄像机焦点球的状态 */
  private cameraFocusDrag: {
    objectId: string
    startPos: Vec3
    startTarget: Vec3
    currentTarget: Vec3
    plane: THREE.Plane
    moved: boolean
    downX: number
    downY: number
    pointerId: number
    op: CadSelectionOp
  } | null = null
  /** TransformControls 的 mouseUp 与 canvas 的 pointerup 谁先到不确定，用时间戳兜底 */
  private gizmoPointerAt = 0

  /** 3D 区域框选绘制交互状态（矩形拖拽 / 多边形逐点圈选） */
  private zoneDrawMode: ZoneDrawMode = 'none'
  private zoneDraftPoints: Array<[number, number]> = []
  private zoneDraftCursor: [number, number] | null = null
  private zoneDraftBaseY = 0
  private zoneRectDragging = false
  private zoneSnapToStart = false
  private zonePointerDownClient: { x: number; y: number } | null = null

  private frames = 0
  private fpsWindowStart = performance.now()
  private lastLoopAt = performance.now()
  private lastAnimTick = 0
  private lastParticleRenderAt = 0
  private lastRealRenderAt = 0
  private realLowFpsAccumMs = 0
  private readonly qualityGovernor = new ParticleQualityGovernor({ targetFps: 45 })
  private flyAnim: {
    startAt: number
    durationMs: number
    from: CameraView
    to: CameraView
  } | null = null

  constructor(canvas: HTMLCanvasElement, options: ViewportSurfaceOptions) {
    this.canvas = canvas
    this.options = options
    this.adapter = new ThreeRenderAdapter()
    this.adapter.attach(canvas)
    this.adapter.setOnRequestRender(() => this.requestRender())

    this.controls = new TransformControls(this.adapter.getCamera(), canvas)
    this.controls.setMode('translate')
    this.controls.setSpace(this.transformSpace)
    this.controls.setSize(1.05)
    this.applyGizmoSnapping()
    this.controls.enabled = false
    this.controls.getHelper().visible = false
    this.controls.addEventListener('dragging-changed', this.onGizmoDraggingChanged)
    this.controls.addEventListener('objectChange', this.onGizmoObjectChange)
    this.controls.addEventListener('mouseDown', this.onGizmoMouseDown)
    this.controls.addEventListener('mouseUp', this.onGizmoMouseUp)
    this.adapter.attachHelper(this.multiPivot)
    this.adapter.attachHelper(this.cameraTargetPivot)
    this.adapter.attachHelper(this.controls.getHelper())

    this.rig = new OrbitRig(canvas, options.initialView ?? DEFAULT_VIEW, {
      onChange: () => {
        if (!this.applyingView) this.flyAnim = null
        this.requestRender()
        if (!this.applyingView) this.options.onViewChange?.()
      },
      // 仅在真正拖拽手柄/焦点时锁定相机；鼠标仅悬停在手柄上时滚轮缩放与右键/中键平移必须全程可用
      shouldIgnorePointer: (e) => {
        const checkTarget =
          e.type === 'pointerdown' &&
          e.button === 0 &&
          !e.shiftKey &&
          !e.altKey &&
          !e.ctrlKey &&
          !e.metaKey &&
          this.zoneDrawMode === 'none' &&
          !this.placeMode &&
          this.controls.axis === null
        const isOnCameraTarget = checkTarget
          ? this.adapter.pickCameraHandle(...this.clientToNDC(e.clientX, e.clientY))?.part === 'target'
          : false
        return shouldOrbitIgnorePointer(e, {
          dragging: this.controls.dragging,
          transforming: this.transformingIds.size > 0,
          cameraFocusDragging: this.cameraFocusDrag !== null,
          axis: this.controls.axis,
          gizmoPointerAt: this.gizmoPointerAt,
          now: performance.now(),
          zoneDrawMode: this.zoneDrawMode,
          placeMode: this.placeMode,
          isOnCameraTarget,
        })
      },
      pickWorldPoint: (nx, ny) => this.adapter.pickWorldPoint(nx, ny),
    })
    // 外部给了初始机位就不再自动取景
    this.framed = options.initialView !== undefined

    this.resizeObserver = new ResizeObserver(() => this.applyResize())
    this.resizeObserver.observe(canvas)

    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('pointercancel', this.onPointerCancel)
    canvas.addEventListener('dblclick', this.onDoubleClick)
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onWindowKeyDown)
      window.addEventListener('keyup', this.onWindowKeyUp)
    }

    this.applyResize()
  }

  start(): void {
    if (this.raf) return
    const loop = (): void => {
      if (this.disposed) return
      this.raf = requestAnimationFrame(loop)
      const now = performance.now()
      const loopDtSec = Math.min(0.08, Math.max(0.001, (now - this.lastLoopAt) / 1000))
      this.lastLoopAt = now
      const hidden = typeof document !== 'undefined' && document.hidden
      let isIdleAmbientFrame = false
      if (!hidden && this.rig.isFlyActive()) {
        this.rig.stepFly(loopDtSec)
        this.dirty = true
      }
      if (this.flyAnim) {
        const tRaw = Math.min(1, (now - this.flyAnim.startAt) / Math.max(1, this.flyAnim.durationMs))
        // easeOutCubic 平滑飞镜
        const t = 1 - Math.pow(1 - tRaw, 3)
        const a = this.flyAnim.from
        const b = this.flyAnim.to
        const lerp = (x: number, y: number): number => x + (y - x) * t
        this.applyingView = true
        try {
          this.rig.setView({
            position: [lerp(a.position[0], b.position[0]), lerp(a.position[1], b.position[1]), lerp(a.position[2], b.position[2])],
            target: [lerp(a.target[0], b.target[0]), lerp(a.target[1], b.target[1]), lerp(a.target[2], b.target[2])],
            fov: lerp(a.fov, b.fov),
            near: lerp(a.near, b.near),
            far: lerp(a.far, b.far),
            projection: b.projection,
            orthoHeight: lerp(a.orthoHeight, b.orthoHeight),
          })
        } finally {
          this.applyingView = false
        }
        this.dirty = true
        if (tRaw >= 1) this.flyAnim = null
      } else if (!this.dirty && !hidden && this.adapter.hasActiveObliqueStreaming()) {
        // 倾斜摄影 3D Tiles 正在流式下载/解析瓦片，持续按需驱动直至收敛
        this.dirty = true
      } else if (!this.dirty && !hidden && this.adapter.needsContinuousAnimation()) {
        if (this.adapter.getVisualMode() === 'particle') {
          // 粒子模式以 60fps 为目标驱动（低档 48~50fps 节流）
          const minTickMs = this.qualityGovernor.getTier() === 'low' ? 19 : 14
          if (now - this.lastAnimTick >= minTickMs) {
            this.lastAnimTick = now
            this.dirty = true
          }
        } else {
          // 写实模式水面/云层环境动效按画质档位节流：流畅档 idleAmbientTickMs=0（静置零 GPU 占用）
          const idleTickMs = RENDER_QUALITY_PROFILES[this.adapter.getRenderQuality()].idleAmbientTickMs
          if (idleTickMs > 0 && now - this.lastAnimTick >= idleTickMs) {
            this.lastAnimTick = now
            this.dirty = true
            isIdleAmbientFrame = true
          }
        }
      }
      if (!this.dirty) return
      this.dirty = false
      const renderStart = performance.now()
      this.renderOnce()
      const renderCostMs = performance.now() - renderStart
      if (this.adapter.getVisualMode() === 'particle') {
        this.lastRealRenderAt = 0
        this.realLowFpsAccumMs = 0
        if (this.lastParticleRenderAt > 0) {
          const dt = now - this.lastParticleRenderAt
          if (this.qualityGovernor.sampleFrame(dt)) {
            const nextTier = this.qualityGovernor.getTier()
            this.adapter.setParticleQualityTier(nextTier)
            this.applyAdaptiveResize()
            this.options.onQualityTierChange?.(nextTier)
          }
        }
        this.lastParticleRenderAt = now
      } else {
        this.lastParticleRenderAt = 0
        // 写实模式两级帧率护航（AAA 影视 → 高画质 → 流畅）：
        // 仅在交互/动画帧按帧间隔判定，或单帧同步耗时本身超时，避免把静置水面节流误判为卡顿
        const curQuality = this.adapter.getRenderQuality()
        if (curQuality === 'cinematic' || curQuality === 'high') {
          const dt = !isIdleAmbientFrame && this.lastRealRenderAt > 0 ? now - this.lastRealRenderAt : 0
          const isSlow =
            curQuality === 'cinematic'
              ? (dt > 29 && dt < 250) || renderCostMs > 26
              : (dt > 38 && dt < 300) || renderCostMs > 34
          const thresholdMs = curQuality === 'cinematic' ? 2000 : 2500
          if (isSlow) {
            this.realLowFpsAccumMs += dt > 0 ? dt : Math.max(renderCostMs, 40)
            if (this.realLowFpsAccumMs >= thresholdMs) {
              this.realLowFpsAccumMs = 0
              const nextQuality: RenderQualityPreset = curQuality === 'cinematic' ? 'high' : 'fast'
              this.adapter.setRenderQuality(nextQuality)
              this.applyAdaptiveResize()
              this.options.onRenderQualityAutoChange?.(nextQuality)
            }
          } else if (!isIdleAmbientFrame && dt > 0 && dt <= 24 && renderCostMs <= 16) {
            this.realLowFpsAccumMs = Math.max(0, this.realLowFpsAccumMs - dt)
          }
        }
        this.lastRealRenderAt = isIdleAmbientFrame ? 0 : now
      }
    }
    this.raf = requestAnimationFrame(loop)
  }

  dispose(): void {
    this.disposed = true
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.resizeObserver.disconnect()
    this.canvas.removeEventListener('pointerdown', this.onPointerDown)
    this.canvas.removeEventListener('pointermove', this.onPointerMove)
    this.canvas.removeEventListener('pointerup', this.onPointerUp)
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel)
    this.canvas.removeEventListener('dblclick', this.onDoubleClick)
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onWindowKeyDown)
      window.removeEventListener('keyup', this.onWindowKeyUp)
    }
    this.canvas.style.cursor = ''
    this.controls.removeEventListener('dragging-changed', this.onGizmoDraggingChanged)
    this.controls.removeEventListener('objectChange', this.onGizmoObjectChange)
    this.controls.removeEventListener('mouseDown', this.onGizmoMouseDown)
    this.controls.removeEventListener('mouseUp', this.onGizmoMouseUp)
    this.adapter.detachHelper(this.multiPivot)
    this.adapter.detachHelper(this.cameraTargetPivot)
    this.adapter.detachHelper(this.controls.getHelper())
    this.controls.dispose()
    this.rig.dispose()
    this.adapter.dispose()
  }

  requestRender(): void {
    this.dirty = true
  }

  setSelection(ids: string[]): void {
    this.selectedIds = [...ids]
    if (this.cameraFocusTargetId && !ids.includes(this.cameraFocusTargetId)) {
      this.cameraFocusTargetId = null
    }
    this.adapter.setSelection(ids)
    this.syncGizmo()
    this.requestRender()
  }

  /**
   * 切换变换工具。select 不显示手柄；单选直接挂在对象上，多选挂在联合包围盒中心的虚拟枢轴上整体变换。
   * snap <= 0 表示自由无级移动/旋转/缩放（任意精确位置）；>0 时按步长吸附。
   */
  setTransformMode(tool: TransformTool, snap: number, space?: TransformSpace): void {
    this.transformTool = tool
    this.snap = Number.isFinite(snap) && snap > 0 ? snap : 0
    if (space) {
      this.transformSpace = space
      this.controls.setSpace(space)
    }
    this.applyGizmoSnapping()
    this.syncGizmo()
    this.requestRender()
  }

  /** 切换变换坐标系（world = 世界坐标轴 / local = 构件自身局部坐标轴） */
  setTransformSpace(space: TransformSpace): void {
    if (this.transformSpace === space) return
    this.transformSpace = space
    this.controls.setSpace(space)
    this.requestRender()
  }

  /** 开启/关闭「点哪移哪」表面落位模式：左键点击任意地面/模型/倾斜摄影点即可把选中对象精准搬到该处 */
  setPlaceMode(enabled: boolean): void {
    if (this.placeMode === enabled) return
    this.placeMode = enabled
    this.placePointerDownClient = null
    if (!enabled) {
      this.adapter.setDraftCallout(null)
    }
    this.canvas.style.cursor = enabled || this.zoneDrawMode !== 'none' ? 'crosshair' : ''
    this.syncGizmo()
    this.requestRender()
  }

  /** 按给定输出尺寸解析任意 CameraView（供所见即所得出图/出片使用） */
  resolveCameraForSize(view: CameraView, width: number, height: number): ResolvedCamera {
    return this.adapter.resolveCamera(view, width, height)
  }

  /** 指定对象集合的联合世界包围盒（供「点哪移哪」底面贴合落位） */
  getWorldBoxOfMany(objectIds: readonly string[]): { min: Vec3; max: Vec3; center: Vec3 } | null {
    return this.adapter.getWorldBoxOfMany(objectIds)
  }

  private effectiveSnap(): { trans: number | null; rotRad: number | null; scale: number | null; label: string } {
    // 自由模式（snap=0）下按住 Shift 临时开启便捷吸附；吸附模式下按住 Shift 临时切换为自由无级微调
    const useSnap = this.snap > 0 ? !this.shiftHeld : this.shiftHeld
    if (!useSnap) {
      return { trans: null, rotRad: null, scale: null, label: '自由' }
    }
    const step = this.snap > 0 ? this.snap : 0.5
    const rotDeg = this.snap > 0 ? 5 : 15
    return {
      trans: step,
      rotRad: THREE.MathUtils.degToRad(rotDeg),
      scale: 0.05,
      label: this.transformTool === 'rotate' ? `${rotDeg}° 吸附` : this.transformTool === 'scale' ? '0.05× 吸附' : `${step}m 吸附`,
    }
  }

  private applyGizmoSnapping(): void {
    const eff = this.effectiveSnap()
    this.controls.setTranslationSnap(eff.trans)
    this.controls.setRotationSnap(eff.rotRad)
    this.controls.setScaleSnap(eff.scale)
  }

  private onWindowKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Shift' && !this.shiftHeld) {
      this.shiftHeld = true
      this.applyGizmoSnapping()
      if (this.transformingIds.size > 0) this.emitTransformHud()
    } else if (e.key === 'Escape' && (this.transformingIds.size > 0 || this.cameraFocusDrag !== null)) {
      // 拖拽手柄或焦点期间按 Esc：立即撤销本次拖拽回退到起始位姿
      e.preventDefault()
      if (this.cameraFocusDrag) {
        this.cancelCameraFocusDrag()
      } else {
        this.cancelActiveGizmoDrag()
      }
    }
  }

  private onWindowKeyUp = (e: KeyboardEvent): void => {
    if (e.key === 'Shift' && this.shiftHeld) {
      this.shiftHeld = false
      this.applyGizmoSnapping()
      if (this.transformingIds.size > 0) this.emitTransformHud()
    }
  }

  private cancelActiveGizmoDrag(): void {
    this.dragCanceled = true
    if (this.multiDragStart) {
      for (const t of this.multiDragStart.targets) {
        if (t.object instanceof THREE.Mesh) {
          t.object.matrix.copy(t.startMatrix)
          t.object.matrix.decompose(t.object.position, t.object.quaternion, t.object.scale)
          t.object.matrixWorld.copy(t.startMatrix)
          t.object.matrixWorldNeedsUpdate = false
        } else if (t.isCameraMarker) {
          t.object.position.set(t.startMatrix.elements[12], t.startMatrix.elements[13], t.startMatrix.elements[14])
          t.object.updateMatrix()
          t.object.updateMatrixWorld(true)
        }
      }
      this.resetMultiPivotPose([
        this.multiDragStart.pivotStartPos.x,
        this.multiDragStart.pivotStartPos.y,
        this.multiDragStart.pivotStartPos.z,
      ])
    } else if (this.cameraTargetDragStart) {
      const d = this.cameraTargetDragStart
      this.cameraTargetPivot.position.set(d.startTarget[0], d.startTarget[1], d.startTarget[2])
      this.cameraTargetPivot.updateMatrix()
      this.cameraTargetPivot.updateMatrixWorld(true)
      this.adapter.previewCameraMarkerPose(d.objectId, d.startPos, d.startTarget)
    } else if (this.cameraBodyDragStart) {
      const d = this.cameraBodyDragStart
      this.adapter.previewCameraMarkerPose(d.objectId, d.startPos, d.startTarget)
    } else if (this.singleDragStart) {
      const s = this.singleDragStart
      s.object.position.copy(s.startPos)
      s.object.quaternion.copy(s.startQuat)
      s.object.scale.copy(s.startScale)
      s.object.matrix.copy(s.startMatrix)
      s.object.updateMatrixWorld(true)
    }
    this.options.onTransformHud?.(null)
    this.controls.reset()
    this.requestRender()
  }

  private emitTransformHud(): void {
    if (!this.options.onTransformHud) return
    const eff = this.effectiveSnap()
    let dx = 0
    let dy = 0
    let dz = 0
    let rx = 0
    let ry = 0
    let rz = 0
    let sx = 1
    let sy = 1
    let sz = 1

    if (this.controls.object === this.cameraTargetPivot && this.cameraTargetDragStart) {
      dx = this.cameraTargetPivot.position.x - this.cameraTargetDragStart.startTarget[0]
      dy = this.cameraTargetPivot.position.y - this.cameraTargetDragStart.startTarget[1]
      dz = this.cameraTargetPivot.position.z - this.cameraTargetDragStart.startTarget[2]
    } else if (this.controls.object === this.multiPivot && this.multiDragStart) {
      this.multiPivot.updateMatrix()
      this.multiPivot.updateMatrixWorld(true)
      this._dragDelta.multiplyMatrices(this.multiPivot.matrixWorld, this.multiDragStart.pivotStartInv)
      this._dragDelta.decompose(this._hudPos, this._hudQuat, this._hudScale)
      dx = this.multiPivot.position.x - this.multiDragStart.pivotStartPos.x
      dy = this.multiPivot.position.y - this.multiDragStart.pivotStartPos.y
      dz = this.multiPivot.position.z - this.multiDragStart.pivotStartPos.z
      this._hudEuler.setFromQuaternion(this._hudQuat, 'YXZ')
      const r2d = 180 / Math.PI
      rx = this._hudEuler.x * r2d
      ry = this._hudEuler.y * r2d
      rz = this._hudEuler.z * r2d
      sx = this._hudScale.x
      sy = this._hudScale.y
      sz = this._hudScale.z
    } else if (this.singleDragStart) {
      const obj = this.singleDragStart.object
      dx = obj.position.x - this.singleDragStart.startPos.x
      dy = obj.position.y - this.singleDragStart.startPos.y
      dz = obj.position.z - this.singleDragStart.startPos.z
      this._hudQuat.copy(this.singleDragStart.startQuat).invert().premultiply(obj.quaternion)
      this._hudEuler.setFromQuaternion(this._hudQuat, 'YXZ')
      const r2d = 180 / Math.PI
      rx = this._hudEuler.x * r2d
      ry = this._hudEuler.y * r2d
      rz = this._hudEuler.z * r2d
      sx = Math.abs(this.singleDragStart.startScale.x) > 1e-6 ? obj.scale.x / this.singleDragStart.startScale.x : 1
      sy = Math.abs(this.singleDragStart.startScale.y) > 1e-6 ? obj.scale.y / this.singleDragStart.startScale.y : 1
      sz = Math.abs(this.singleDragStart.startScale.z) > 1e-6 ? obj.scale.z / this.singleDragStart.startScale.z : 1
    } else {
      return
    }

    this.options.onTransformHud({
      tool: this.transformTool,
      deltaPos: [dx, dy, dz],
      deltaRotDeg: [rx, ry, rz],
      scale: [sx, sy, sz],
      distance: Math.hypot(dx, dy, dz),
      snapActive: eff.trans !== null,
      snapLabel: eff.label,
    })
  }

  /** 当前手柄状态，调试与验收用；不参与业务 */
  getTransformState(): {
    tool: TransformTool
    snap: number
    objectId: string | null
    objectIds: string[]
    dragging: boolean
  } {
    const object = this.controls.object
    const isMulti = object === this.multiPivot && this.multiTargetIds.length > 0
    const isCamTarget = object === this.cameraTargetPivot && this.cameraFocusTargetId !== null
    const logicalIds = isMulti ? (this.multiLogicalIds.length > 0 ? this.multiLogicalIds : this.multiTargetIds) : []
    const id = isMulti
      ? (logicalIds[0] ?? null)
      : isCamTarget
        ? this.cameraFocusTargetId
        : object && typeof object.userData.objectId === 'string'
          ? object.userData.objectId
          : null
    return {
      tool: this.transformTool,
      snap: this.snap,
      objectId: id,
      objectIds: isMulti ? [...logicalIds] : id ? [id] : [],
      dragging: this.transformingIds.size > 0 || this.controls.dragging,
    }
  }

  /** 世界点投影到 CSS 像素，手柄拖拽自动化验收用 */
  projectPoint(point: Vec3): { x: number; y: number } {
    this.renderNow()
    const rect = this.canvas.getBoundingClientRect()
    const p = new THREE.Vector3(...point).project(this.adapter.getCamera())
    return {
      x: rect.left + ((p.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - p.y) / 2) * rect.height,
    }
  }

  getCameraView(): CameraView {
    return this.rig.getView()
  }

  /** 标注图层独立开关：关闭后预览和出图都不带标注 */
  setAnnotationsVisible(visible: boolean): void {
    this.adapter.setAnnotationsVisible(visible)
    this.requestRender()
  }

  /** 3D 视口内摄像机标示（机身/视锥/视线）独立开关 */
  setCamerasVisible(visible: boolean): void {
    this.adapter.setCamerasVisible(visible)
    this.requestRender()
  }

  /* ---------------- 区域框选绘制 ---------------- */

  /** 切换区域框选模式（'none' | 'rect' | 'polygon' | 'road'） */
  setZoneDrawMode(mode: ZoneDrawMode): void {
    this.zoneDrawMode = mode
    this.clearZoneDraft()
    this.canvas.style.cursor = mode === 'none' ? '' : 'crosshair'
    this.syncGizmo()
    this.emitZoneDrawState()
    this.requestRender()
  }

  getZoneDrawMode(): ZoneDrawMode {
    return this.zoneDrawMode
  }

  /** 是否处于逐点圈选类模式（荧光多边形 或 便道走线），两者共用同一套地面拾取 */
  private isPolygonMode(): boolean {
    return this.zoneDrawMode === 'polygon' || this.zoneDrawMode === 'road'
  }

  /** 当前场景/沙盘地面标高（无沙盘时为 0） */
  getGroundY(): number {
    return this.adapter.getGroundY()
  }

  /** 闭合当前多边形草图：>= 3 点且非退化时触发 onZoneCreated（荧光高亮）或 onRoadRingDrawn（便道） */
  finishPolygonZone(): boolean {
    if (!this.isPolygonMode() || this.zoneDraftPoints.length < 3) return false
    if (!isValidZonePolygon(this.zoneDraftPoints)) return false
    const points = this.zoneDraftPoints.map((p): [number, number] => [p[0], p[1]])
    const baseY = this.zoneDraftBaseY
    const [cx, cz] = computePolygonCentroid(points)
    const screenAnchor = this.adapter.projectWorldToScreen([cx, baseY, cz]) ?? undefined
    this.clearZoneDraft()
    this.emitZoneDrawState()
    this.requestRender()
    if (this.zoneDrawMode === 'road') {
      this.options.onRoadRingDrawn?.({ points, baseY })
    } else {
      this.options.onZoneCreated?.({ shape: 'polygon', points, baseY, screenAnchor })
    }
    return true
  }

  /** 多边形绘制时撤销上一个顶点 */
  undoPolygonVertex(): void {
    if (!this.isPolygonMode() || this.zoneDraftPoints.length === 0) return
    this.zoneDraftPoints.pop()
    this.zoneSnapToStart = false
    this.syncZoneDraft()
    this.emitZoneDrawState()
    this.requestRender()
  }

  /** 取消当前绘制草图；若当前无草图则退出框选模式回到 'none' */
  cancelZoneDraw(): void {
    if (this.zoneDraftPoints.length > 0 || this.zoneRectDragging) {
      this.clearZoneDraft()
      this.emitZoneDrawState()
      this.requestRender()
      return
    }
    if (this.zoneDrawMode !== 'none') {
      this.setZoneDrawMode('none')
    }
  }

  /** 当前对象世界包围盒；尺寸标注按最长边生成 */
  getObjectBox(objectId: string): { min: Vec3; max: Vec3 } | null {
    this.renderNow()
    return this.adapter.getObjectBox(objectId)
  }

  /** 同步场景网格设置（总跨度米、分段数） */
  setGrid(span: number, divisions: number): void {
    this.adapter.setGrid(span, divisions)
    this.requestRender()
  }

  /** 切换 AAA 画面品质档位（cinematic = AAA 影视 / high = 高画质 / fast = 流畅） */
  setRenderQuality(quality: RenderQualityPreset): void {
    this.realLowFpsAccumMs = 0
    this.lastRealRenderAt = 0
    this.adapter.setRenderQuality(quality)
    this.applyAdaptiveResize()
    this.requestRender()
  }

  getRenderQuality(): RenderQualityPreset {
    return this.adapter.getRenderQuality()
  }

  /** 当前运行环境的 GPU/CPU 硬件档位检测结论 */
  getHardwareAssessment(): HardwareAssessment | null {
    return this.adapter.getHardwareAssessment()
  }

  /** 写实 / 科技粒子沙盘一键切换 */
  setVisualMode(mode: SandtableVisualMode): void {
    this.adapter.setVisualMode(mode)
    this.lastParticleRenderAt = 0
    if (mode === 'particle') {
      this.qualityGovernor.reset('high')
      this.adapter.setParticleQualityTier('high')
      this.options.onQualityTierChange?.('high')
    }
    this.applyAdaptiveResize()
    this.requestRender()
  }

  /** 写实模式下是否叠加立体地质沙盘底座 */
  setSandtableBase(show: boolean): void {
    this.adapter.setSandtableBase(show)
    this.requestRender()
  }

  /** 沙盘标高 / 薄裙边 / 深度标尺配置 */
  setSandtableConfig(config: SandtableConfig): void {
    this.adapter.setSandtableConfig(config)
    this.requestRender()
  }

  /** 工程概况焦点高亮与节点全息绑定（开全息时若处于粒子模式会自动降级并返回 true） */
  setTourFocus(opts: TourFocusOptions | null): boolean {
    const downgraded = this.adapter.setTourFocus(opts)
    if (downgraded) {
      this.lastParticleRenderAt = 0
      this.applyAdaptiveResize()
    }
    this.requestRender()
    return downgraded
  }

  /** 同步对象语义信息（供粒子分层提取主梁/铁路/墩台/桩基） */
  setObjectSemantics(
    map: ReadonlyMap<string, { name?: string; layerId?: string; tags?: readonly string[] }>
  ): void {
    this.adapter.setObjectSemantics(map)
    this.requestRender()
  }

  /** 获取当前粒子模式画质档位（high / medium / low） */
  getParticleQualityTier(): ParticleQualityTier {
    return this.adapter.getParticleQualityTier()
  }

  /** 飞行到沙盘展板鸟瞰全览机位 */
  frameSandtableBoard(durationMs = 760): boolean {
    this.renderNow()
    const pose = this.adapter.computeSandtableBoardView()
    if (!pose) return this.frameAll(0.75)
    const cur = this.rig.getView()
    this.framed = true
    this.flyToCameraView(
      {
        ...cur,
        projection: 'perspective',
        position: pose.position,
        target: pose.target,
      },
      durationMs
    )
    return true
  }

  /** 全局混凝土色调与亮度微调（仅视口外观，不改工程数据） */
  setConcreteLook(opts: ConcreteLookOptions): void {
    this.adapter.setConcreteLook(opts)
    this.requestRender()
  }

  /** 桩基真实长度 / 示意上限切换 */
  setPileDisplay(opts: PileDisplayOptions, pileIds?: ReadonlySet<string>): void {
    this.adapter.setPileDisplay(opts, pileIds)
    this.requestRender()
  }

  /** 平滑飞行到目标视角（工程概况分幕导览用） */
  flyToCameraView(target: CameraView, durationMs = 680): void {
    this.flyAnim = {
      startAt: performance.now(),
      durationMs: Math.max(80, durationMs),
      from: this.rig.getView(),
      to: target,
    }
    this.requestRender()
  }

  /**
   * 按指定对象集合的联合包围球取景（如翻模新生成的构件或当前选中对象）。
   * 若集合为空或不含网格，返回 false。
   */
  frameObjects(objectIds: readonly string[], scale = 0.8): boolean {
    if (!objectIds.length) return false
    this.renderNow()
    const bounds = this.adapter.boundsOfMany(objectIds)
    if (!bounds) return false
    this.framed = true
    this.rig.focus(bounds.center as Vec3, bounds.radius * scale)
    this.requestRender()
    return true
  }

  /** 仅对倾斜摄影 / 正射地面层做射线拾取（供图上 2 点配准） */
  pickObliquePoint(nx: number, ny: number): [number, number, number] | null {
    return this.adapter.pickObliquePoint(nx, ny)
  }

  /** 仅对工程模型做射线拾取，不含倾斜摄影地面层（供图上 2 点配准） */
  pickModelPoint(nx: number, ny: number): [number, number, number] | null {
    return this.adapter.pickModelPoint(nx, ny)
  }

  /** 获取所有倾斜摄影图层的运行时加载状态、瓦片数与局部包围盒 */
  getObliqueLayerStatuses(): ObliqueLayerRuntimeStatus[] {
    return this.adapter.getObliqueLayerStatuses()
  }

  /** 获取当前视口内所有可见实景三维网格（供场景模型导出合并） */
  getObliqueExportMeshes() {
    return this.adapter.getObliqueExportMeshes()
  }

  /** 一键飞镜聚焦到指定倾斜摄影图层范围 */
  focusObliqueLayer(layerId: string): boolean {
    this.renderNow()
    const bounds = this.adapter.getObliqueLayerBounds(layerId)
    if (!bounds) return false
    this.framed = true
    this.rig.focus(bounds.center, bounds.radius * 0.75)
    this.requestRender()
    return true
  }

  /**
   * 按当前场景全部网格的包围球重新取景。
   * 图纸翻模后调用；返回 false 表示场景里还没有可框选的网格。
   */
  frameAll(scale = 0.75): boolean {
    this.renderNow()
    const bounds = this.adapter.boundsAll()
    if (!bounds) return false
    this.framed = true
    this.rig.focus(bounds.center as Vec3, bounds.radius * scale)
    this.requestRender()
    return true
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

  /**
   * 切换自由视角的显示投影，不改场景数据。
   * 正交高度按当前视距与视场角换算，保证切换前后取景范围不跳。
   */
  setProjection(projection: 'perspective' | 'orthographic'): CameraView {
    const view = this.rig.getView()
    if (view.projection === projection) return view
    const distance = Math.hypot(
      view.position[0] - view.target[0],
      view.position[1] - view.target[1],
      view.position[2] - view.target[2]
    )
    const orthoHeight =
      projection === 'orthographic'
        ? Math.max(1, 2 * distance * Math.tan((view.fov * Math.PI) / 360))
        : view.orthoHeight
    this.setCameraView({ ...view, projection, orthoHeight })
    return this.rig.getView()
  }

  /** 机位模式开关：开启后预览相机跟随帧采样（支持相机关键帧） */
  setFrameCameraLock(locked: boolean): void {
    if (this.frameCameraLock === locked) return
    this.frameCameraLock = locked
    this.requestRender()
  }

  /* ---------------- 变换手柄 ---------------- */

  private isGizmoBusy(): boolean {
    return (
      this.controls.dragging ||
      this.controls.axis !== null ||
      this.transformingIds.size > 0 ||
      performance.now() - this.gizmoPointerAt < 60
    )
  }

  /** 计算多选目标的联合包围盒中心作为整体移动/旋转/缩放枢轴 */
  private computeMultiPivotCenter(targetIds: readonly string[]): Vec3 | null {
    const bounds = this.adapter.boundsOfMany(targetIds)
    if (bounds) return bounds.center
    let sx = 0
    let sy = 0
    let sz = 0
    let count = 0
    const pos = new THREE.Vector3()
    for (const id of targetIds) {
      const obj = this.adapter.getTransformTarget(id)
      if (!obj) continue
      obj.updateMatrixWorld(true)
      pos.setFromMatrixPosition(obj.matrixWorld)
      sx += pos.x
      sy += pos.y
      sz += pos.z
      count++
    }
    return count > 0 ? [sx / count, sy / count, sz / count] : null
  }

  private resetMultiPivotPose(center: Vec3): void {
    this.multiPivot.position.set(center[0], center[1], center[2])
    this.multiPivot.quaternion.identity()
    this.multiPivot.scale.set(1, 1, 1)
    this.multiPivot.updateMatrix()
    this.multiPivot.updateMatrixWorld(true)
  }

  /** 计算当前 multiPivot 的枢轴位置：单选整体模型取底面中心贴地枢轴，多选取联合包围盒中心 */
  private computeActiveMultiPivotCenter(): Vec3 | null {
    if (this.multiLogicalIds.length === 1 && this.adapter.isCompositeGroup(this.multiLogicalIds[0]!)) {
      const groundPivot = this.adapter.getCompositePivot(this.multiLogicalIds[0]!)
      if (groundPivot) return groundPivot
    }
    return this.computeMultiPivotCenter(this.multiTargetIds)
  }

  private syncGizmo(): void {
    if (this.transformingIds.size > 0) return
    if (this.zoneDrawMode !== 'none' || this.placeMode || this.transformTool === 'select' || this.selectedIds.length === 0) {
      this.detachGizmo()
      return
    }

    const hasComposite = this.selectedIds.some((id) => this.adapter.isCompositeGroup(id))
    const mode = this.transformTool === 'move' ? 'translate' : this.transformTool === 'rotate' ? 'rotate' : 'scale'

    // 单选普通对象（网格 / 机位 / 文字指示）：直接挂在对象本身（保持原有局部原点习惯）
    if (!hasComposite && this.selectedIds.length === 1) {
      const id = this.selectedIds[0]!
      const target = this.adapter.getTransformTarget(id)
      if (!target) {
        this.detachGizmo()
        return
      }
      if (target.userData.isAnnotationMarker && this.transformTool !== 'move') {
        this.detachGizmo()
        return
      }
      if (target.userData.isCameraMarker) {
        if (this.transformTool === 'scale') {
          this.detachGizmo()
          return
        }
        if (this.transformTool === 'move' && this.cameraFocusTargetId === id) {
          const pose = this.adapter.getCameraMarkerPose(id)
          if (!pose) {
            this.detachGizmo()
            return
          }
          this.multiTargetIds = []
          this.multiLogicalIds = []
          this.cameraTargetPivot.position.set(pose.target[0], pose.target[1], pose.target[2])
          this.cameraTargetPivot.quaternion.identity()
          this.cameraTargetPivot.scale.set(1, 1, 1)
          this.cameraTargetPivot.updateMatrix()
          this.cameraTargetPivot.updateMatrixWorld(true)
          if (this.controls.object !== this.cameraTargetPivot) {
            this.detachGizmo()
            this.controls.attach(this.cameraTargetPivot)
          }
          this.controls.setMode('translate')
          this.controls.setSpace(this.transformSpace)
          this.applyGizmoSnapping()
          this.controls.enabled = true
          this.controls.getHelper().visible = true
          return
        }
      }
      this.multiTargetIds = []
      this.multiLogicalIds = []
      if (this.controls.object !== target) {
        this.detachGizmo()
        if (target instanceof THREE.Mesh) {
          // 帧里的矩阵是世界矩阵；objectRoot 无变换，直接分解到 mesh 的 position/quaternion/scale
          target.matrix.decompose(target.position, target.quaternion, target.scale)
        }
        target.matrixAutoUpdate = true
        target.updateMatrixWorld(true)
        this.controls.attach(target)
      }
      this.controls.setMode(mode)
      this.controls.setSpace(this.transformSpace)
      this.applyGizmoSnapping()
      this.controls.enabled = true
      this.controls.getHelper().visible = true
      return
    }

    // 整体模型（单选或多选）或普通多选：展开为实际渲染子目标，同时保留逻辑写回 ID，通过虚拟枢轴实现整体刚体移动/旋转/缩放
    const renderTargetSet = new Set<string>()
    const logicalIds: string[] = []
    for (const id of this.selectedIds) {
      if (this.adapter.isCompositeGroup(id)) {
        const members = this.adapter.getCompositeMemberIds(id)
        if (members.length === 0) continue
        logicalIds.push(id)
        for (const mid of members) renderTargetSet.add(mid)
        continue
      }
      const target = this.adapter.getTransformTarget(id)
      if (!target) continue
      const isMoveOnlyMarker = Boolean(target.userData.isCameraMarker || target.userData.isAnnotationMarker)
      if (isMoveOnlyMarker && this.transformTool !== 'move') continue
      logicalIds.push(id)
      renderTargetSet.add(id)
    }

    const targetIds = Array.from(renderTargetSet)
    if (targetIds.length === 0 || logicalIds.length === 0) {
      this.detachGizmo()
      return
    }

    // 多选过滤掉不支持的对象后如果只剩单个普通对象，退回单对象模式
    if (!hasComposite && logicalIds.length === 1 && targetIds.length === 1) {
      const target = this.adapter.getTransformTarget(targetIds[0]!)
      if (!target) {
        this.detachGizmo()
        return
      }
      this.multiTargetIds = []
      this.multiLogicalIds = []
      if (this.controls.object !== target) {
        this.detachGizmo()
        if (target instanceof THREE.Mesh) {
          target.matrix.decompose(target.position, target.quaternion, target.scale)
        }
        target.matrixAutoUpdate = true
        target.updateMatrixWorld(true)
        this.controls.attach(target)
      }
      this.controls.setMode(mode)
      this.controls.setSpace(this.transformSpace)
      this.applyGizmoSnapping()
      this.controls.enabled = true
      this.controls.getHelper().visible = true
      return
    }

    this.multiTargetIds = targetIds
    this.multiLogicalIds = logicalIds
    const center = this.computeActiveMultiPivotCenter()
    if (!center) {
      this.detachGizmo()
      return
    }
    this.resetMultiPivotPose(center)
    if (this.controls.object !== this.multiPivot) {
      this.detachGizmo()
      this.multiTargetIds = targetIds
      this.multiLogicalIds = logicalIds
      this.resetMultiPivotPose(center)
      this.controls.attach(this.multiPivot)
    }
    this.controls.setMode(mode)
    this.controls.setSpace(this.transformSpace)
    this.applyGizmoSnapping()
    this.controls.enabled = true
    this.controls.getHelper().visible = true
  }

  private detachGizmo(): void {
    const object = this.controls.object
    if (object instanceof THREE.Mesh) object.matrixAutoUpdate = false
    this.controls.detach()
    this.controls.enabled = false
    this.controls.getHelper().visible = false
    this.transformingIds.clear()
    this.multiTargetIds = []
    this.multiLogicalIds = []
    this.multiDragStart = null
    this.cameraBodyDragStart = null
    this.cameraTargetDragStart = null
  }

  private onGizmoDraggingChanged = (event: { value: unknown }): void => {
    this.gizmoPointerAt = performance.now()
    const object = this.controls.object

    // 多选整体拖拽模式
    if (object === this.multiPivot && this.multiTargetIds.length > 0) {
      if (event.value === true) {
        this.dragCanceled = false
        this.cachedDragFrame = this.lastPreviewFrame
        this.multiPivot.updateMatrix()
        this.multiPivot.updateMatrixWorld(true)
        const pivotStartInv = this.multiPivot.matrixWorld.clone().invert()
        const pivotStartPos = this.multiPivot.position.clone()
        const targets: Array<{ id: string; object: THREE.Object3D; startMatrix: THREE.Matrix4; isCameraMarker: boolean }> = []
        this.transformingIds.clear()
        for (const id of this.multiTargetIds) {
          const obj = this.adapter.getTransformTarget(id)
          if (!obj) continue
          obj.updateMatrixWorld(true)
          const startMatrix = obj instanceof THREE.Mesh ? obj.matrix.clone() : obj.matrixWorld.clone()
          targets.push({
            id,
            object: obj,
            startMatrix,
            isCameraMarker: Boolean(obj.userData.isCameraMarker),
          })
          this.transformingIds.add(id)
        }
        this.multiDragStart =
          targets.length > 0
            ? {
                pivotStartPos,
                pivotStartInv,
                logicalIds: this.multiLogicalIds.length > 0 ? [...this.multiLogicalIds] : targets.map((t) => t.id),
                targets,
              }
            : null
        this.emitTransformHud()
        return
      }

      const drag = this.multiDragStart
      const canceled = this.dragCanceled
      try {
        if (!canceled && drag && drag.targets.length > 0) {
          this.multiPivot.updateMatrix()
          this.multiPivot.updateMatrixWorld(true)
          this._dragDelta.multiplyMatrices(this.multiPivot.matrixWorld, drag.pivotStartInv)
          const deltaArr = Array.from(this._dragDelta.elements) as unknown as Mat4
          const ids = drag.logicalIds
          if (this.options.onTransformBatchEnd) {
            this.options.onTransformBatchEnd(ids, deltaArr, this.transformTool)
          } else if (this.options.onTransformEnd) {
            for (const t of drag.targets) {
              this._dragNextMat.multiplyMatrices(this._dragDelta, t.startMatrix)
              this.options.onTransformEnd(t.id, Array.from(this._dragNextMat.elements) as unknown as Mat4)
            }
          }
        }
      } finally {
        this.dragCanceled = false
        this.cachedDragFrame = null
        this.multiDragStart = null
        this.transformingIds.clear()
        this.options.onTransformHud?.(null)
        const nextCenter = this.computeActiveMultiPivotCenter()
        if (nextCenter) this.resetMultiPivotPose(nextCenter)
        this.requestRender()
      }
      return
    }

    // 摄像机焦点通过 TransformControls 拖拽模式
    if (object === this.cameraTargetPivot && this.cameraFocusTargetId) {
      if (event.value === true) {
        const pose = this.adapter.getCameraMarkerPose(this.cameraFocusTargetId)
        if (!pose) return
        this.dragCanceled = false
        this.cachedDragFrame = this.lastPreviewFrame
        this.transformingIds.clear()
        this.transformingIds.add(this.cameraFocusTargetId)
        this.cameraTargetDragStart = {
          objectId: this.cameraFocusTargetId,
          startPos: pose.position,
          startTarget: pose.target,
        }
        this.emitTransformHud()
        return
      }
      const drag = this.cameraTargetDragStart
      const canceled = this.dragCanceled
      try {
        if (!canceled && drag) {
          const nextTarget = clampMinDistance(
            drag.startPos,
            [
              this.cameraTargetPivot.position.x,
              this.cameraTargetPivot.position.y,
              this.cameraTargetPivot.position.z,
            ],
            0.1
          )
          this.adapter.previewCameraMarkerPose(drag.objectId, drag.startPos, nextTarget)
          this.options.onCameraPoseEnd?.(drag.objectId, { target: nextTarget })
        }
      } finally {
        this.dragCanceled = false
        this.cachedDragFrame = null
        this.cameraTargetDragStart = null
        this.transformingIds.clear()
        this.options.onTransformHud?.(null)
        this.requestRender()
      }
      return
    }

    // 单选拖拽模式（兼容普通网格、3D 摄像机标示与三维文字指示）
    const isSingleTarget =
      object !== undefined &&
      typeof object.userData.objectId === 'string' &&
      (object instanceof THREE.Mesh ||
        Boolean(object.userData.isCameraMarker) ||
        Boolean(object.userData.isAnnotationMarker))

    if (event.value === true) {
      if (isSingleTarget && object) {
        this.dragCanceled = false
        this.cachedDragFrame = this.lastPreviewFrame
        const id = object.userData.objectId as string
        this.transformingIds.clear()
        this.transformingIds.add(id)
        object.matrixAutoUpdate = true
        object.updateMatrix()
        this.singleDragStart = {
          object,
          startMatrix: object.matrix.clone(),
          startPos: object.position.clone(),
          startQuat: object.quaternion.clone(),
          startScale: object.scale.clone(),
        }
        if (object.userData.isCameraMarker) {
          const pose = this.adapter.getCameraMarkerPose(id)
          if (pose) {
            this.cameraBodyDragStart = {
              objectId: id,
              startPos: pose.position,
              startTarget: pose.target,
              mode: this.transformTool,
            }
          }
        }
        this.emitTransformHud()
      }
      return
    }

    const id = this.transformingIds.size === 1 ? Array.from(this.transformingIds)[0] : null
    const bodyDrag = this.cameraBodyDragStart
    const canceled = this.dragCanceled
    try {
      if (!canceled && id && isSingleTarget && object) {
        if (bodyDrag && bodyDrag.objectId === id) {
          if (bodyDrag.mode === 'rotate') {
            const nextTarget = this.adapter.getCameraMarkerWorldTarget(id)
            if (nextTarget) {
              const clampedTarget = clampMinDistance(bodyDrag.startPos, nextTarget, 0.1)
              this.adapter.previewCameraMarkerPose(id, bodyDrag.startPos, clampedTarget)
              if (this.options.onCameraPoseEnd) {
                this.options.onCameraPoseEnd(id, { target: clampedTarget })
              }
            }
          } else {
            const nextPos = clampMinDistance(
              bodyDrag.startTarget,
              [object.position.x, object.position.y, object.position.z],
              0.1
            )
            this.adapter.previewCameraMarkerPose(id, nextPos, bodyDrag.startTarget)
            if (this.options.onCameraPoseEnd) {
              this.options.onCameraPoseEnd(id, { position: nextPos })
            } else {
              object.updateMatrix()
              this.options.onTransformEnd?.(id, matrixOfObject(object))
            }
          }
        } else {
          object.updateMatrix()
          this.options.onTransformEnd?.(id, matrixOfObject(object))
        }
      }
    } finally {
      if (object instanceof THREE.Mesh) object.matrixAutoUpdate = false
      this.dragCanceled = false
      this.cachedDragFrame = null
      this.singleDragStart = null
      this.cameraBodyDragStart = null
      this.transformingIds.clear()
      this.options.onTransformHud?.(null)
      this.requestRender()
    }
  }

  private onGizmoObjectChange = (): void => {
    const object = this.controls.object
    if (object === this.cameraTargetPivot && this.cameraTargetDragStart) {
      const nextTarget = clampMinDistance(
        this.cameraTargetDragStart.startPos,
        [
          this.cameraTargetPivot.position.x,
          this.cameraTargetPivot.position.y,
          this.cameraTargetPivot.position.z,
        ],
        0.1
      )
      this.cameraTargetPivot.position.set(nextTarget[0], nextTarget[1], nextTarget[2])
      this.adapter.previewCameraMarkerPose(
        this.cameraTargetDragStart.objectId,
        this.cameraTargetDragStart.startPos,
        nextTarget
      )
      this.emitTransformHud()
      this.requestRender()
      return
    }
    if (object === this.multiPivot && this.multiDragStart) {
      this.multiPivot.updateMatrix()
      this.multiPivot.updateMatrixWorld(true)
      this._dragDelta.multiplyMatrices(this.multiPivot.matrixWorld, this.multiDragStart.pivotStartInv)
      for (const t of this.multiDragStart.targets) {
        this._dragNextMat.multiplyMatrices(this._dragDelta, t.startMatrix)
        if (t.object instanceof THREE.Mesh) {
          t.object.matrix.copy(this._dragNextMat)
          t.object.matrix.decompose(t.object.position, t.object.quaternion, t.object.scale)
          t.object.matrixWorld.copy(this._dragNextMat)
          t.object.matrixWorldNeedsUpdate = false
        } else if (t.isCameraMarker) {
          t.object.position.set(this._dragNextMat.elements[12], this._dragNextMat.elements[13], this._dragNextMat.elements[14])
          t.object.updateMatrix()
          t.object.updateMatrixWorld(true)
        }
      }
      this.emitTransformHud()
      this.requestRender()
      return
    }
    if (this.cameraBodyDragStart && this.cameraBodyDragStart.mode === 'move' && object) {
      const nextPos = clampMinDistance(
        this.cameraBodyDragStart.startTarget,
        [object.position.x, object.position.y, object.position.z],
        0.1
      )
      object.position.set(nextPos[0], nextPos[1], nextPos[2])
      this.adapter.previewCameraMarkerPose(
        this.cameraBodyDragStart.objectId,
        nextPos,
        this.cameraBodyDragStart.startTarget
      )
    }
    if (object instanceof THREE.Mesh && this.transformingIds.size > 0) object.updateMatrix()
    if (this.transformingIds.size > 0) this.emitTransformHud()
    this.requestRender()
  }

  private onGizmoMouseDown = (): void => {
    this.gizmoPointerAt = performance.now()
  }

  private onGizmoMouseUp = (): void => {
    this.gizmoPointerAt = performance.now()
  }

  /**
   * 撤销/打开场景后，mesh.matrix 已换成文档里的新值，但 mesh 的 position/quaternion/scale
   * 还是上一次拖拽留下的。手柄读的是三元组，所以每帧不拖拽时从矩阵回填一次。
   */
  private refreshGizmoTransform(): void {
    if (this.transformingIds.size > 0) return
    if (this.zoneDrawMode === 'none' && this.transformTool !== 'select' && this.selectedIds.length > 0 && !this.controls.object) {
      this.syncGizmo()
      return
    }
    const object = this.controls.object
    if (!object) return
    if (object === this.multiPivot) {
      const center = this.computeActiveMultiPivotCenter()
      if (center) this.resetMultiPivotPose(center)
      return
    }
    if (object === this.cameraTargetPivot && this.cameraFocusTargetId) {
      const pose = this.adapter.getCameraMarkerPose(this.cameraFocusTargetId)
      if (pose) {
        this.cameraTargetPivot.position.set(pose.target[0], pose.target[1], pose.target[2])
        this.cameraTargetPivot.quaternion.identity()
        this.cameraTargetPivot.scale.set(1, 1, 1)
        this.cameraTargetPivot.updateMatrix()
        this.cameraTargetPivot.updateMatrixWorld(true)
      }
      return
    }
    if (object.userData.isCameraMarker && typeof object.userData.objectId === 'string') {
      const pose = this.adapter.getCameraMarkerPose(object.userData.objectId)
      if (pose) {
        object.position.set(pose.position[0], pose.position[1], pose.position[2])
        object.quaternion.identity()
        object.updateMatrix()
        object.updateMatrixWorld(true)
      }
      return
    }
    if (object instanceof THREE.Mesh) {
      object.matrix.decompose(object.position, object.quaternion, object.scale)
      object.updateMatrixWorld(true)
    }
  }

  /** 出图：默认用当前帧与当前机位；传 frame 可导出任意机位/时间，不改预览状态 */
  async capture(size: CaptureSize, frame?: ViewportFrame): Promise<ImageBitmap> {
    const w = Math.max(1, Math.round(size.width))
    const h = Math.max(1, Math.round(size.height))
    const source = frame ?? this.options.getFrame(w, h)
    const exportFrame: ViewportFrame = {
      ...source,
      width: w,
      height: h,
      quality: 'final',
      transparentBackground: size.transparent === true,
    }
    this.registerGeometry(exportFrame)
    try {
      return await this.adapter.captureFrame(exportFrame, { ...size, width: w, height: h })
    } finally {
      // 出图期间隐藏了选中高亮（ignoreSelection=true），fast 档无持续动画帧，结束时需主动触发一次预览刷新恢复选中态
      this.requestRender()
    }
  }

  /** 渲染一帧，主要用于截图前强制刷新 */
  renderNow(): void {
    this.dirty = false
    this.renderOnce()
  }

  /* ---------------- 内部 ---------------- */

  private applyResize(): void {
    this.applyAdaptiveResize()
  }

  private applyAdaptiveResize(): void {
    if (this.disposed) return
    const w = this.canvas.clientWidth || 1
    const h = this.canvas.clientHeight || 1
    const nativeDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
    const dpr =
      this.adapter.getVisualMode() === 'particle'
        ? Math.min(nativeDpr, QUALITY_PROFILES[this.qualityGovernor.getTier()].maxDpr)
        : Math.min(nativeDpr, RENDER_QUALITY_PROFILES[this.adapter.getRenderQuality()].maxDpr)
    this.adapter.resize(w, h, dpr)
    this.requestRender()
  }

  /** 几何变了就重传；A 线按对象 id 缓存几何对象，引用稳定且帧列表未变时 O(1) 跳过 */
  private registerGeometry(frame: ViewportFrame): void {
    const items = frame.items
    if (items === this.lastRegisteredItemsRef) {
      if (this.pendingGeoKeys.size === 0) return
      for (const key of this.pendingGeoKeys) {
        const data = this.options.getGeometry(key)
        if (data) {
          this.geoRefs.set(key, data)
          this.adapter.setGeometry(key, data)
          this.pendingGeoKeys.delete(key)
        }
      }
      return
    }
    this.lastRegisteredItemsRef = items
    this.pendingGeoKeys.clear()
    for (let i = 0; i < items.length; i++) {
      const key = items[i]!.geometryKey
      const data = this.options.getGeometry(key)
      if (!data) this.pendingGeoKeys.add(key)
      if (this.geoRefs.get(key) === data) continue
      this.geoRefs.set(key, data)
      if (data) this.adapter.setGeometry(key, data)
    }
  }

  private buildPreviewFrame(): ViewportFrame {
    const w = this.canvas.clientWidth || 1
    const h = this.canvas.clientHeight || 1
    // 拖拽手柄期间场景文档尚未落盘，直接复用拖拽前的帧快照，省去每帧 buildFrameState 开销
    const frame =
      this.transformingIds.size > 0 && this.cachedDragFrame
        ? this.cachedDragFrame
        : this.options.getFrame(w, h)
    if (this.transformingIds.size === 0) {
      this.lastPreviewFrame = frame
      this.registerGeometry(frame)
    }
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
    this.adapter.renderFrame(frame, this.transformingIds.size > 0 ? this.transformingIds : null)
    this.controls.camera = this.adapter.getCamera()
    this.refreshGizmoTransform()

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

  private clearZoneDraft(): void {
    this.zoneDraftPoints = []
    this.zoneDraftCursor = null
    this.zoneRectDragging = false
    this.zoneSnapToStart = false
    this.zonePointerDownClient = null
    this.adapter.setDraftZone(null)
  }

  private syncZoneDraft(): void {
    if (this.zoneDrawMode === 'none') {
      this.adapter.setDraftZone(null)
      return
    }
    if (this.zoneDrawMode === 'rect') {
      if (!this.zoneRectDragging || this.zoneDraftPoints.length === 0 || !this.zoneDraftCursor) {
        this.adapter.setDraftZone(null)
        return
      }
      this.adapter.setDraftZone({
        mode: 'rect',
        points: this.zoneDraftPoints,
        cursor: this.zoneDraftCursor,
        baseY: this.zoneDraftBaseY,
      })
      return
    }
    if (this.zoneDraftPoints.length === 0 && !this.zoneDraftCursor) {
      this.adapter.setDraftZone(null)
      return
    }
    this.adapter.setDraftZone({
      mode: 'polygon',
      points: this.zoneDraftPoints,
      cursor: this.zoneDraftCursor,
      baseY: this.zoneDraftPoints.length > 0 ? this.zoneDraftBaseY : this.getGroundY(),
      snapToStart: this.zoneSnapToStart,
      // 便道走线用琥珀色 + 显示走线总长，区别于荧光高亮的青色/面积
      ...(this.zoneDrawMode === 'road' ? { color: ROAD_DRAFT_COLOR, showLength: true } : {}),
    })
  }

  private emitZoneDrawState(): void {
    const drawing =
      this.zoneDrawMode === 'rect'
        ? this.zoneRectDragging
        : this.isPolygonMode()
          ? this.zoneDraftPoints.length > 0
          : false
    const vertexCount =
      this.zoneDrawMode === 'rect'
        ? this.zoneRectDragging
          ? 2
          : 0
        : this.isPolygonMode()
          ? this.zoneDraftPoints.length
          : 0
    this.options.onZoneDrawStateChange?.({
      mode: this.zoneDrawMode,
      vertexCount,
      drawing,
    })
  }

  private isNearPolygonStart(clientX: number, clientY: number): boolean {
    if (!this.isPolygonMode() || this.zoneDraftPoints.length < 3) return false
    const first = this.zoneDraftPoints[0]!
    const firstScreen = this.adapter.projectWorldToScreen([first[0], this.zoneDraftBaseY, first[1]])
    if (!firstScreen) return false
    const rect = this.canvas.getBoundingClientRect()
    const localX = clientX - rect.left
    const localY = clientY - rect.top
    return Math.hypot(firstScreen.x - localX, firstScreen.y - localY) <= 14
  }

  private isNearLastPolygonVertex(clientX: number, clientY: number): boolean {
    if (!this.isPolygonMode() || this.zoneDraftPoints.length === 0) return false
    const last = this.zoneDraftPoints[this.zoneDraftPoints.length - 1]!
    const lastScreen = this.adapter.projectWorldToScreen([last[0], this.zoneDraftBaseY, last[1]])
    if (!lastScreen) return false
    const rect = this.canvas.getBoundingClientRect()
    const localX = clientX - rect.left
    const localY = clientY - rect.top
    return Math.hypot(lastScreen.x - localX, lastScreen.y - localY) <= 6
  }

  private clientToNDC(clientX: number, clientY: number): [number, number] {
    const rect = this.canvas.getBoundingClientRect()
    const nx = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1
    const ny = -(((clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1)
    return [nx, ny]
  }

  private pickTargetOnDragPlane(nx: number, ny: number, plane: THREE.Plane): Vec3 | null {
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(nx, ny), this.adapter.getCamera())
    const out = new THREE.Vector3()
    if (!ray.ray.intersectPlane(plane, out)) return null
    return [out.x, out.y, out.z]
  }

  private cancelCameraFocusDrag(): void {
    const drag = this.cameraFocusDrag
    if (!drag) return
    if (this.canvas.hasPointerCapture(drag.pointerId)) {
      this.canvas.releasePointerCapture(drag.pointerId)
    }
    this.adapter.previewCameraMarkerPose(drag.objectId, drag.startPos, drag.startTarget)
    this.cameraFocusDrag = null
    this.cachedDragFrame = null
    this.transformingIds.clear()
    this.options.onTransformHud?.(null)
    this.canvas.style.cursor = ''
    this.requestRender()
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.downX = e.clientX
    this.downY = e.clientY

    if (this.placeMode && this.zoneDrawMode === 'none') {
      if (e.button === 0 && !e.shiftKey && !e.altKey) {
        this.placePointerDownClient = { x: e.clientX, y: e.clientY }
      }
      return
    }

    if (this.zoneDrawMode === 'none') {
      if (
        e.button === 0 &&
        !e.shiftKey &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !this.controls.dragging &&
        this.controls.axis === null &&
        this.transformingIds.size === 0
      ) {
        const [nx, ny] = this.clientToNDC(e.clientX, e.clientY)
        const camHit = this.adapter.pickCameraHandle(nx, ny)
        if (camHit?.part === 'target') {
          const pose = this.adapter.getCameraMarkerPose(camHit.objectId)
          if (pose) {
            const camDir = this.adapter.getCamera().getWorldDirection(new THREE.Vector3())
            const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(
              camDir,
              new THREE.Vector3(pose.target[0], pose.target[1], pose.target[2])
            )
            this.cameraFocusDrag = {
              objectId: camHit.objectId,
              startPos: pose.position,
              startTarget: pose.target,
              currentTarget: pose.target,
              plane,
              moved: false,
              downX: e.clientX,
              downY: e.clientY,
              pointerId: e.pointerId,
              op: 'replace',
            }
          }
        }
      }
      return
    }
    if (e.button !== 0 || e.shiftKey || e.altKey) return

    if (this.zoneDrawMode === 'rect') {
      const [nx, ny] = this.clientToNDC(e.clientX, e.clientY)
      const baseY = this.getGroundY()
      const pt = this.adapter.pickGroundPoint(nx, ny, baseY)
      if (!pt) return
      this.zoneDraftBaseY = baseY
      this.zoneDraftPoints = [pt]
      this.zoneDraftCursor = pt
      this.zoneRectDragging = true
      this.zoneSnapToStart = false
      try {
        this.canvas.setPointerCapture(e.pointerId)
      } catch {
        /* ignore */
      }
      this.syncZoneDraft()
      this.emitZoneDrawState()
      this.requestRender()
      return
    }

    if (this.zoneDrawMode === 'callout') {
      this.zonePointerDownClient = { x: e.clientX, y: e.clientY }
      return
    }

    if (this.isPolygonMode()) {
      this.zonePointerDownClient = { x: e.clientX, y: e.clientY }
    }
  }

  private onPointerMove = (e: PointerEvent): void => {
    if (this.cameraFocusDrag) {
      const drag = this.cameraFocusDrag
      if (!drag.moved && Math.hypot(e.clientX - drag.downX, e.clientY - drag.downY) > 4) {
        drag.moved = true
        this.canvas.style.cursor = 'grabbing'
        this.cachedDragFrame = this.lastPreviewFrame
        this.transformingIds.clear()
        this.transformingIds.add(drag.objectId)
        try {
          this.canvas.setPointerCapture(drag.pointerId)
        } catch {
          /* ignore */
        }
      }
      if (!drag.moved) return
      const [nx, ny] = this.clientToNDC(e.clientX, e.clientY)
      const hit = this.adapter.pickWorldPoint(nx, ny) ?? this.pickTargetOnDragPlane(nx, ny, drag.plane)
      if (!hit) return
      const nextTarget = clampMinDistance(drag.startPos, hit, 0.1)
      drag.currentTarget = nextTarget
      this.adapter.previewCameraMarkerPose(drag.objectId, drag.startPos, nextTarget)
      const dx = nextTarget[0] - drag.startTarget[0]
      const dy = nextTarget[1] - drag.startTarget[1]
      const dz = nextTarget[2] - drag.startTarget[2]
      this.options.onTransformHud?.({
        tool: 'move',
        deltaPos: [dx, dy, dz],
        deltaRotDeg: [0, 0, 0],
        scale: [1, 1, 1],
        distance: Math.hypot(dx, dy, dz),
        snapActive: false,
        snapLabel: '焦点落位',
      })
      this.requestRender()
      return
    }
    if (this.placeMode && this.zoneDrawMode === 'none') {
      const [nx, ny] = this.clientToNDC(e.clientX, e.clientY)
      const pt = this.adapter.pickWorldPoint(nx, ny)
      this.adapter.setDraftCallout(pt)
      this.requestRender()
      return
    }
    if (this.zoneDrawMode === 'none') {
      if (!this.controls.dragging && this.transformingIds.size === 0 && this.controls.axis === null) {
        const [nx, ny] = this.clientToNDC(e.clientX, e.clientY)
        const camHit = this.adapter.pickCameraHandle(nx, ny)
        const hoveredId = camHit?.part === 'target' ? camHit.objectId : null
        const changed = this.adapter.setHoveredCameraTarget(hoveredId)
        this.canvas.style.cursor = hoveredId ? 'grab' : ''
        if (changed) this.requestRender()
      } else {
        if (this.adapter.setHoveredCameraTarget(null)) this.requestRender()
        if (!this.controls.dragging) this.canvas.style.cursor = ''
      }
      return
    }
    const [nx, ny] = this.clientToNDC(e.clientX, e.clientY)

    if (this.zoneDrawMode === 'callout') {
      const pt = this.adapter.pickWorldPoint(nx, ny)
      this.adapter.setDraftCallout(pt)
      this.requestRender()
      return
    }

    if (this.zoneDrawMode === 'rect') {
      if (!this.zoneRectDragging) return
      const pt = this.adapter.pickGroundPoint(nx, ny, this.zoneDraftBaseY)
      if (!pt) return
      this.zoneDraftCursor = pt
      this.syncZoneDraft()
      this.requestRender()
      return
    }

    if (this.isPolygonMode()) {
      const baseY = this.zoneDraftPoints.length > 0 ? this.zoneDraftBaseY : this.getGroundY()
      this.zoneDraftCursor = this.adapter.pickGroundPoint(nx, ny, baseY)
      this.zoneSnapToStart = this.isNearPolygonStart(e.clientX, e.clientY)
      this.syncZoneDraft()
      this.requestRender()
    }
  }

  private onPointerUp = (e: PointerEvent): void => {
    if (this.placeMode && this.zoneDrawMode === 'none') {
      const down = this.placePointerDownClient
      this.placePointerDownClient = null
      if (e.button !== 0 || !down || e.shiftKey || e.altKey) return
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return
      const [nx, ny] = this.clientToNDC(e.clientX, e.clientY)
      const pt = this.adapter.pickWorldPoint(nx, ny)
      if (!pt) return
      this.adapter.setDraftCallout(null)
      this.requestRender()
      this.options.onPlaceAtPoint?.(pt)
      return
    }
    if (this.zoneDrawMode !== 'none') {
      if (e.button !== 0) return

      if (this.zoneDrawMode === 'callout') {
        const down = this.zonePointerDownClient
        this.zonePointerDownClient = null
        if (!down || e.shiftKey || e.altKey) return
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return
        const [nx, ny] = this.clientToNDC(e.clientX, e.clientY)
        const pt = this.adapter.pickWorldPoint(nx, ny)
        if (!pt) return
        const screenAnchor = this.adapter.projectWorldToScreen(pt) ?? undefined
        this.adapter.setDraftCallout(null)
        this.requestRender()
        this.options.onCalloutCreated?.({ position: pt, screenAnchor })
        return
      }

      if (this.zoneDrawMode === 'rect') {
        if (!this.zoneRectDragging) return
        if (this.canvas.hasPointerCapture(e.pointerId)) {
          this.canvas.releasePointerCapture(e.pointerId)
        }
        const [nx, ny] = this.clientToNDC(e.clientX, e.clientY)
        const endPt = this.adapter.pickGroundPoint(nx, ny, this.zoneDraftBaseY) ?? this.zoneDraftCursor
        const startPt = this.zoneDraftPoints[0]
        const baseY = this.zoneDraftBaseY
        this.clearZoneDraft()
        this.emitZoneDrawState()
        this.requestRender()

        if (startPt && endPt) {
          const width = Math.abs(endPt[0] - startPt[0])
          const depth = Math.abs(endPt[1] - startPt[1])
          if (width >= 0.3 && depth >= 0.3) {
            const points = rectPointsFromCorners(startPt, endPt)
            const [cx, cz] = computePolygonCentroid(points)
            const screenAnchor = this.adapter.projectWorldToScreen([cx, baseY, cz]) ?? undefined
            this.options.onZoneCreated?.({
              shape: 'rect',
              points,
              baseY,
              screenAnchor,
            })
          }
        }
        return
      }

      if (this.isPolygonMode()) {
        const down = this.zonePointerDownClient
        this.zonePointerDownClient = null
        if (!down || e.shiftKey || e.altKey) return
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return

        // >= 3 点且落在起点 14px 吸附环内时单击直接闭合
        if (this.isNearPolygonStart(e.clientX, e.clientY)) {
          this.finishPolygonZone()
          return
        }

        const [nx, ny] = this.clientToNDC(e.clientX, e.clientY)
        if (this.zoneDraftPoints.length === 0) {
          this.zoneDraftBaseY = this.getGroundY()
        }
        const pt = this.adapter.pickGroundPoint(nx, ny, this.zoneDraftBaseY)
        if (!pt) return
        const prev = this.zoneDraftPoints[this.zoneDraftPoints.length - 1]
        // 过滤双击闭合前第二次抬手产生的重复落点（兼顾近景世界距离与远景屏幕像素手抖）
        if (
          prev &&
          (Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) < 0.12 || this.isNearLastPolygonVertex(e.clientX, e.clientY))
        ) {
          return
        }

        this.zoneDraftPoints.push(pt)
        this.zoneDraftCursor = pt
        this.zoneSnapToStart = false
        this.syncZoneDraft()
        this.emitZoneDrawState()
        this.requestRender()
        return
      }
      return
    }

    if (this.cameraFocusDrag && e.button === 0) {
      const drag = this.cameraFocusDrag
      this.cameraFocusDrag = null
      if (this.canvas.hasPointerCapture(drag.pointerId)) {
        this.canvas.releasePointerCapture(drag.pointerId)
      }
      this.cachedDragFrame = null
      this.transformingIds.clear()
      this.options.onTransformHud?.(null)
      this.canvas.style.cursor = 'grab'
      if (drag.moved) {
        this.cameraFocusTargetId = drag.objectId
        this.options.onCameraPoseEnd?.(drag.objectId, { target: drag.currentTarget })
        if (!this.selectedIds.includes(drag.objectId)) {
          this.options.onPick?.(drag.objectId, drag.op)
        }
        this.syncGizmo()
        this.requestRender()
      } else {
        this.cameraFocusTargetId = drag.objectId
        this.options.onPick?.(drag.objectId, drag.op)
        this.syncGizmo()
        this.requestRender()
      }
      return
    }

    if (e.button !== 0) return
    // 单击点选（支持 Ctrl 加选/反选、Shift 减选）
    if (this.isGizmoBusy()) return
    const moved = Math.hypot(e.clientX - this.downX, e.clientY - this.downY)
    if (moved > 4) return
    const op: CadSelectionOp = e.shiftKey ? 'subtract' : e.ctrlKey || e.metaKey ? 'toggle' : 'replace'
    const [nx, ny] = this.clientToNDC(e.clientX, e.clientY)
    const camHit = this.adapter.pickCameraHandle(nx, ny)
    if (camHit && op === 'replace') {
      this.cameraFocusTargetId = camHit.part === 'target' ? camHit.objectId : null
    }
    this.options.onPick?.(this.adapter.pick(nx, ny), op)
    if (camHit && op === 'replace') {
      this.syncGizmo()
      this.requestRender()
    }
  }

  private onPointerCancel = (e: PointerEvent): void => {
    if (this.cameraFocusDrag) {
      this.cancelCameraFocusDrag()
    }
    this.zonePointerDownClient = null
    if (!this.zoneRectDragging) return
    if (this.canvas.hasPointerCapture(e.pointerId)) {
      this.canvas.releasePointerCapture(e.pointerId)
    }
    this.clearZoneDraft()
    this.emitZoneDrawState()
    this.requestRender()
  }

  private onDoubleClick = (e: MouseEvent): void => {
    if (this.zoneDrawMode !== 'none') {
      if (this.isPolygonMode()) {
        this.finishPolygonZone()
      }
      return
    }
    if (this.isGizmoBusy()) return
    const id = this.pickAt(e.clientX, e.clientY)
    if (!id) return
    const bounds = this.adapter.boundsOf(id)
    if (bounds) this.rig.focus(bounds.center, bounds.radius)
  }

  private pickAt(clientX: number, clientY: number): string | null {
    const [nx, ny] = this.clientToNDC(clientX, clientY)
    return this.adapter.pick(nx, ny)
  }
}

export interface GizmoPointerFilterState {
  dragging: boolean
  transforming: boolean
  cameraFocusDragging: boolean
  axis: string | null
  gizmoPointerAt: number
  now: number
  zoneDrawMode: ZoneDrawMode
  placeMode: boolean
  isOnCameraTarget?: boolean
}

export function shouldOrbitIgnorePointer(
  e: { type: string; button?: number; shiftKey?: boolean; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean },
  state: GizmoPointerFilterState
): boolean {
  if (state.dragging || state.transforming || state.cameraFocusDragging) {
    return true
  }
  if (e.type === 'wheel') return false
  const btn = e.button ?? 0
  if ((state.axis !== null || state.now - state.gizmoPointerAt < 60) && btn === 0) {
    return true
  }
  if (
    e.type === 'pointerdown' &&
    btn === 0 &&
    !e.shiftKey &&
    !e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    state.zoneDrawMode === 'none' &&
    !state.placeMode &&
    state.axis === null &&
    state.isOnCameraTarget
  ) {
    return true
  }
  if (state.zoneDrawMode !== 'none' || state.placeMode) {
    return btn === 0 && !e.shiftKey && !e.altKey
  }
  return false
}

/** 出图尺寸换算：按 A4 三百点给一套常用尺寸 */
export function captureSizeFor(kind: 'viewport' | 'hd' | 'a4'): 'viewport' | CaptureSize {
  if (kind === 'viewport') return 'viewport'
  if (kind === 'hd') return { width: 1920, height: 1080 }
  return { width: 3508, height: 2480 }
}

function clampMinDistance(anchor: Vec3, point: Vec3, minDist: number): Vec3 {
  const dx = point[0] - anchor[0]
  const dy = point[1] - anchor[1]
  const dz = point[2] - anchor[2]
  const dist = Math.hypot(dx, dy, dz)
  if (dist >= minDist) return point
  if (dist < 1e-6) return [anchor[0], anchor[1], anchor[2] + minDist]
  const scale = minDist / dist
  return [anchor[0] + dx * scale, anchor[1] + dy * scale, anchor[2] + dz * scale]
}
