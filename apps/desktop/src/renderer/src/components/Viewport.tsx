import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { ViewportSurface, type CameraView, type TransformHudState } from '@bimvz/viewport'
import { solveCalibration, validatePolygonXZ } from '@bimvz/geo-oblique'
import { useWorkbench, type ToolId } from '../store'
import {
  addCamera,
  addObliqueZone,
  buildObjectSemanticsMap,
  buildTemporaryRoadFromRing,
  cameraViewOf,
  commitCameraPose,
  commitObjectsWorldDelta,
  commitObjectWorldTransform,
  consumeLastTransformAnimFeedback,
  createHighlightZoneWithMeta,
  createTextIndicator,
  deleteObject,
  deleteObjectsBatch,
  duplicateObjectsBatch,
  findSimilarObjects,
  getFrame,
  getGeometry,
  getObliqueLayers,
  highlightZoneViewOf,
  initialView,
  isolateObjectsBatch,
  patchCameraOf,
  placeObjectsAtWorldPoint,
  recordViewportCameraKeyframe,
  sampledCameraViewOf,
  sceneGridSettings,
  sceneSandtableConfig,
  setObjectsVisibleBatch,
  subscribeObliqueRuntime,
  updateObliqueLayer,
} from '../scene'
import {
  bindSurface,
  exportCurrentImage,
  frameSandtableBoard,
  frameViewportAll,
  frameViewportObjects,
  pickModelPointNdc,
  pickObliquePointNdc,
} from '../viewport-bridge'
import OverviewTourPanel from './OverviewTourPanel'
import HighlightZonePopover from './HighlightZonePopover'
import TextIndicatorPopover from './TextIndicatorPopover'

const DOCK_TOOLS: Array<{ id: ToolId; label: string; key: string; tip?: string }> = [
  { id: 'select', label: '选择', key: 'Q', tip: '点选与旋转视角（Ctrl+点击加选/反选 · Shift+点击减选 · Ctrl+A 全选）' },
  { id: 'move', label: '移动', key: 'W', tip: '自由无级移动（W · 拖手柄任意精准位置 · 按住 Shift 临时吸附 · Esc 取消）' },
  { id: 'rotate', label: '旋转', key: 'E', tip: '平滑旋转（E · 按 X 切换世界/局部轴 · 按住 Shift 按 15° 吸附）' },
  { id: 'scale', label: '缩放', key: 'R', tip: '自由缩放（R · 拖中心白块等比缩放 · 按住 Shift 阶梯吸附）' },
]

/** 常用等效焦段预设（35mm 全画幅等效焦距 → 垂直 FOV） */
const LENS_PRESETS: ReadonlyArray<{ label: string; fov: number; tip: string }> = [
  { label: '24mm', fov: 53, tip: '广角 24mm（FOV 53°）：大跨桥梁与全场鸟瞰更有纵深张力' },
  { label: '35mm', fov: 38, tip: '标准 35mm（FOV 38°）：工程汇报最自然无畸变的默认焦段' },
  { label: '50mm', fov: 27, tip: '中焦 50mm（FOV 27°）：近人眼视角，拍主体结构立体感强' },
  { label: '85mm', fov: 16, tip: '长焦 85mm（FOV 16°）：压缩空间拍局部节点与施工机械特写' },
]

function PlaceIcon(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
      <path d="M8 1.8a4.2 4.2 0 0 1 4.2 4.2c0 3-4.2 7.5-4.2 7.5S3.8 9 3.8 6A4.2 4.2 0 0 1 8 1.8z" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="8" cy="6" r="1.4" fill="currentColor" />
      <path d="M3 14.2h10" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.7" />
    </svg>
  )
}

function CameraQuickIcon(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
      <path d="M2.2 5.2h2.2l1-1.7h5.2l1 1.7h2.2a1 1 0 0 1 1 1v6.2a1 1 0 0 1-1 1H2.2a1 1 0 0 1-1-1V6.2a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
      <circle cx="8" cy="9.2" r="2.3" fill="none" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  )
}

function DockToolIcon({ id }: { id: ToolId }): ReactElement {
  if (id === 'select') {
    return (
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
        <path d="M4 2.2l8.4 6.1-3.6.7 2.2 4.2-1.6.8-2.2-4.2-2.4 2.7z" fill="currentColor" />
      </svg>
    )
  }
  if (id === 'move') {
    return (
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
        <path d="M8 1.8v12.4M1.8 8h12.4" stroke="currentColor" strokeWidth="1.25" />
        <path d="M8 1.5l-2 2.3h4zM8 14.5l2-2.3h-4zM1.5 8l2.3-2v4zM14.5 8l-2.3 2v-4z" fill="currentColor" />
      </svg>
    )
  }
  if (id === 'rotate') {
    return (
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
        <path d="M13 8a5 5 0 1 1-1.7-3.8" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
        <path d="M13.5 1.8v3.4h-3.4z" fill="currentColor" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
      <path d="M3 13V3h10" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
      <rect x="9.3" y="9.3" width="4.4" height="4.4" rx="0.8" fill="none" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  )
}

function ZoneShapeIcon({ shape }: { shape: 'rect' | 'polygon' }): ReactElement {
  if (shape === 'rect') {
    return (
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
        <rect
          x="2.2"
          y="3.2"
          width="11.6"
          height="9.6"
          rx="1.2"
          fill="currentColor"
          fillOpacity="0.18"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeDasharray="2.2 1.4"
        />
        <circle cx="2.5" cy="3.5" r="1.2" fill="currentColor" />
        <circle cx="13.5" cy="12.5" r="1.2" fill="currentColor" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
      <polygon
        points="3,12.5 2.5,5.2 8.4,2.4 13.6,6.4 11.4,13.2"
        fill="currentColor"
        fillOpacity="0.18"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <circle cx="8.4" cy="2.4" r="1.2" fill="currentColor" />
      <circle cx="13.6" cy="6.4" r="1.2" fill="currentColor" />
      <circle cx="3" cy="12.5" r="1.2" fill="currentColor" />
    </svg>
  )
}

function RoadIcon(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
      <path
        d="M2 8h2.5l2-3 2.2 6 2.3-3H14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="2" cy="8" r="1.25" fill="currentColor" />
      <circle cx="14" cy="8" r="1.25" fill="currentColor" />
    </svg>
  )
}

function CalloutIcon(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
      <path
        d="M3 12.5L6.5 5.2H13.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="3" cy="12.5" r="1.45" fill="currentColor" />
      <rect x="7.4" y="2.2" width="6.4" height="4.2" rx="1.1" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeWidth="1.15" />
    </svg>
  )
}

export default function Viewport(): ReactElement {
  const frameRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const surfaceRef = useRef<ViewportSurface | null>(null)
  const prevViewRef = useRef<CameraView | null>(null)
  const skipInitialQualitySyncRef = useRef(false)
  const [frameSize, setFrameSize] = useState<{ w: number; h: number }>({ w: 960, h: 600 })
  const select = useWorkbench((s) => s.select)
  const setSelectedIds = useWorkbench((s) => s.setSelectedIds)
  const applySelection = useWorkbench((s) => s.applySelection)
  const reload = useWorkbench((s) => s.reload)
  const notify = useWorkbench((s) => s.notify)
  const setFps = useWorkbench((s) => s.setFps)
  const selectedId = useWorkbench((s) => s.selectedId)
  const selectedIds = useWorkbench((s) => s.selectedIds)
  const tool = useWorkbench((s) => s.tool)
  const setTool = useWorkbench((s) => s.setTool)
  const transformSpace = useWorkbench((s) => s.transformSpace)
  const toggleTransformSpace = useWorkbench((s) => s.toggleTransformSpace)
  const snap = useWorkbench((s) => s.snap)
  const cycleSnap = useWorkbench((s) => s.cycleSnap)
  const placeMode = useWorkbench((s) => s.placeMode)
  const setPlaceMode = useWorkbench((s) => s.setPlaceMode)
  const revision = useWorkbench((s) => s.revision)
  const time = useWorkbench((s) => s.time)
  const activeCamera = useWorkbench((s) => s.activeCamera)
  const cameraLockToView = useWorkbench((s) => s.cameraLockToView)
  const setCameraLockToView = useWorkbench((s) => s.setCameraLockToView)
  const viewfinderVisible = useWorkbench((s) => s.viewfinderVisible)
  const toggleViewfinder = useWorkbench((s) => s.toggleViewfinder)
  const openExport = useWorkbench((s) => s.openExport)
  const animationId = useWorkbench((s) => s.animationId)
  const selectAnimation = useWorkbench((s) => s.selectAnimation)
  const seek = useWorkbench((s) => s.seek)
  const playing = useWorkbench((s) => s.playing)
  const setPlaying = useWorkbench((s) => s.setPlaying)
  const projection = useWorkbench((s) => s.projection)
  const setProjection = useWorkbench((s) => s.setProjection)
  const annotationsVisible = useWorkbench((s) => s.annotationsVisible)
  const toggleAnnotations = useWorkbench((s) => s.toggleAnnotations)
  const annotationScale = useWorkbench((s) => s.annotationScale)
  const setAnnotationScale = useWorkbench((s) => s.setAnnotationScale)
  const [annScaleOpen, setAnnScaleOpen] = useState(false)
  const camerasVisible = useWorkbench((s) => s.camerasVisible)
  const toggleCameras = useWorkbench((s) => s.toggleCameras)
  const clip = useWorkbench((s) => s.clip)
  const setClipAxis = useWorkbench((s) => s.setClipAxis)
  const setClipPosition = useWorkbench((s) => s.setClipPosition)
  const flipClip = useWorkbench((s) => s.flipClip)
  const toggleClip = useWorkbench((s) => s.toggleClip)
  const exitCamera = useWorkbench((s) => s.exitCamera)
  const nodes = useWorkbench((s) => s.nodes)
  const visualMode = useWorkbench((s) => s.visualMode)
  const setVisualMode = useWorkbench((s) => s.setVisualMode)
  const renderQuality = useWorkbench((s) => s.renderQuality)
  const setRenderQuality = useWorkbench((s) => s.setRenderQuality)
  const sandtableBase = useWorkbench((s) => s.sandtableBase)
  const setSandtableBase = useWorkbench((s) => s.setSandtableBase)
  const concreteLook = useWorkbench((s) => s.concreteLook)
  const pileDisplay = useWorkbench((s) => s.pileDisplay)
  const tourHologramActive = useWorkbench((s) => s.tourHologramActive)
  const particleQualityTier = useWorkbench((s) => s.particleQualityTier)
  const setParticleQualityTier = useWorkbench((s) => s.setParticleQualityTier)
  const triModePlay = useWorkbench((s) => s.triModePlay)
  const triModeStage = useWorkbench((s) => s.triModeStage)
  const setTriModeStage = useWorkbench((s) => s.setTriModeStage)
  const setTourOpen = useWorkbench((s) => s.setTourOpen)
  const zoneDrawMode = useWorkbench((s) => s.zoneDrawMode)
  const zoneDrawState = useWorkbench((s) => s.zoneDrawState)
  const pendingParentZoneId = useWorkbench((s) => s.pendingParentZoneId)
  const editingZonePopover = useWorkbench((s) => s.editingZonePopover)
  const editingCalloutPopover = useWorkbench((s) => s.editingCalloutPopover)
  const setZoneDrawMode = useWorkbench((s) => s.setZoneDrawMode)
  const startChildZoneDraw = useWorkbench((s) => s.startChildZoneDraw)
  const setZoneDrawState = useWorkbench((s) => s.setZoneDrawState)
  const openZonePopover = useWorkbench((s) => s.openZonePopover)
  const closeZonePopover = useWorkbench((s) => s.closeZonePopover)
  const openCalloutPopover = useWorkbench((s) => s.openCalloutPopover)
  const closeCalloutPopover = useWorkbench((s) => s.closeCalloutPopover)
  const obliqueCalibration = useWorkbench((s) => s.obliqueCalibration)
  const recordObliqueCalibrationObliquePoint = useWorkbench((s) => s.recordObliqueCalibrationObliquePoint)
  const recordObliqueCalibrationModelPoint = useWorkbench((s) => s.recordObliqueCalibrationModelPoint)
  const cancelObliqueCalibration = useWorkbench((s) => s.cancelObliqueCalibration)
  const obliqueZoneDraw = useWorkbench((s) => s.obliqueZoneDraw)
  const appendObliqueZonePoint = useWorkbench((s) => s.appendObliqueZonePoint)
  const undoObliqueZonePoint = useWorkbench((s) => s.undoObliqueZonePoint)
  const cancelObliqueZoneDraw = useWorkbench((s) => s.cancelObliqueZoneDraw)
  const [error, setError] = useState<string | null>(null)
  const [transformHud, setTransformHud] = useState<TransformHudState | null>(null)
  const [quickSnapBusy, setQuickSnapBusy] = useState(false)
  const [liveFov, setLiveFov] = useState<number>(38)
  const camSyncTimerRef = useRef<number>(0)

  useEffect(() => {
    const el = frameRef.current
    if (!el) return
    const sync = (): void => {
      setFrameSize({ w: el.clientWidth || 960, h: el.clientHeight || 600 })
    }
    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const pileObjectIds = useMemo(
    () =>
      new Set(
        nodes
          .filter((n) => n.kind === 'mesh' && (n.componentType === 'pile' || /桩基|桩位|灌注桩|钻孔桩|钢板桩|pile/i.test(n.name)))
          .map((n) => n.id)
      ),
    [nodes]
  )

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    let surface: ViewportSurface | null = null
    try {
      surface = new ViewportSurface(canvas, {
        getFrame,
        getGeometry,
        initialView: initialView(),
        onPick: (id, op = 'replace') => {
          const st = useWorkbench.getState()
          if (st.obliqueCalibration || st.obliqueZoneDraw) return
          if (!id) {
            if (op === 'replace') select(null)
            return
          }
          applySelection([id], op)
        },
        onFps: (fps) => setFps(fps),
        onQualityTierChange: (tier) => {
          setParticleQualityTier(tier)
          if (tier !== 'high') {
            notify(`粒子模式帧率守护触发：已自动切换为「${tier === 'medium' ? '中画质' : '节能'}」档以保障 ≥45 FPS。`)
          }
        },
        onRenderQualityAutoChange: (q) => {
          setRenderQuality(q, false)
          if (q === 'fast') {
            notify('检测到当前显卡负载较高，已自动切换为「流畅」档以保障顺滑操作（可在外观微调中随时切换）。')
          } else {
            notify('检测到当前显卡压力较高，已自动微调为「高画质」以保障流畅帧率（可在外观微调中随时切回 AAA 影视）。')
          }
        },
        onViewChange: () => {
          const st = useWorkbench.getState()
          const curSurface = surfaceRef.current
          if (curSurface) {
            setLiveFov(Math.round(curSurface.getCameraView().fov))
          }
          if (!st.activeCamera) return
          // 锁定机位取景模式：拖鼠标/滚轮/WASD 直接微调并实时写回该机位，绝不误退出！
          if (st.cameraLockToView && !st.playing) {
            const camObjId = st.activeCamera.objectId
            if (camSyncTimerRef.current) window.clearTimeout(camSyncTimerRef.current)
            camSyncTimerRef.current = window.setTimeout(() => {
              const s = surfaceRef.current
              const cur = useWorkbench.getState()
              if (!s || cur.activeCamera?.objectId !== camObjId || !cur.cameraLockToView) return
              const v = s.getCameraView()
              patchCameraOf(camObjId, {
                position: [
                  Math.round(v.position[0] * 1000) / 1000,
                  Math.round(v.position[1] * 1000) / 1000,
                  Math.round(v.position[2] * 1000) / 1000,
                ],
                target: [
                  Math.round(v.target[0] * 1000) / 1000,
                  Math.round(v.target[1] * 1000) / 1000,
                  Math.round(v.target[2] * 1000) / 1000,
                ],
                fov: Math.round(v.fov * 10) / 10,
                projection: v.projection,
                orthoHeight: v.orthoHeight,
              })
            }, 140)
            return
          }
          exitCamera()
        },
        onTransformHud: (hud) => {
          setTransformHud(hud)
        },
        onPlaceAtPoint: (pt) => {
          const st = useWorkbench.getState()
          const ids = st.selectedIds
          if (ids.length === 0) {
            setPlaceMode(false)
            return
          }
          const box = surfaceRef.current?.getWorldBoxOfMany(ids) ?? null
          const n = placeObjectsAtWorldPoint(ids, pt, box)
          setPlaceMode(false)
          reload()
          const animFeedback = consumeLastTransformAnimFeedback()
          if (n > 0) {
            notify(
              animFeedback ??
                `已将 ${n} 个对象精准搬移至 (${pt[0].toFixed(2)}, ${pt[1].toFixed(2)}, ${pt[2].toFixed(2)}) m（Ctrl+Z 可一步撤销）。`
            )
          } else {
            notify('所选对象已锁定或不支持落位移动。')
          }
        },
        onTransformEnd: (objectId, worldMatrix) => {
          if (!commitObjectWorldTransform(objectId, worldMatrix)) {
            notify('对象已锁定或已不存在，变换没有写入。')
          } else {
            reload()
            const animFeedback = consumeLastTransformAnimFeedback()
            if (animFeedback) notify(animFeedback)
          }
        },
        onCameraPoseEnd: (objectId, patch) => {
          if (!commitCameraPose(objectId, patch)) {
            notify('机位已锁定或已不存在，修改没有写入。')
          } else {
            reload()
          }
        },
        onTransformBatchEnd: (objectIds, deltaMatrix, activeTool) => {
          const n = commitObjectsWorldDelta(objectIds, deltaMatrix, activeTool)
          reload()
          const animFeedback = consumeLastTransformAnimFeedback()
          if (n === 0) {
            notify('所选对象已锁定或已不存在，变换没有写入。')
          } else if (animFeedback) {
            notify(animFeedback)
          } else if (objectIds.length > 1) {
            const verb = activeTool === 'rotate' ? '旋转' : activeTool === 'scale' ? '缩放' : '移动'
            notify(`已整体${verb} ${n} 个构件（Ctrl+Z 可一步撤销）。`)
          }
        },
        onZoneCreated: (result) => {
          const pendingParent = useWorkbench.getState().pendingParentZoneId
          const created = createHighlightZoneWithMeta({
            shape: result.shape,
            points: result.points,
            baseY: result.baseY,
            ...(pendingParent ? { parentZoneId: pendingParent } : {}),
          })
          setZoneDrawMode('none')
          select(created.id)
          reload()
          openZonePopover(created.id, result.screenAnchor)
          if (created.parentZoneLabel) {
            notify(`已创建子级高亮区域，隶属母区「${created.parentZoneLabel}」，已启用错层纹理与虚线轮廓区分。`)
          } else if (created.overlapCount > 0) {
            notify(`已创建高亮区域，检测到与 ${created.overlapCount} 个既有区域重叠，已自动错层并分配对比色与纹理。`)
          } else {
            notify('已创建荧光高亮区域，可输入文字标识或调整荧光色、母区归属与光幕高度（Ctrl+Z 可撤销）。')
          }
        },
        onCalloutCreated: (result) => {
          const created = createTextIndicator({ position: result.position })
          setZoneDrawMode('none')
          select(created.id)
          reload()
          openCalloutPopover(created.id, result.screenAnchor)
          notify('已插入三维文字指示，可编辑内容与样式（选中后按 W 可拖拽移动位置，Ctrl+Z 可撤销）。')
        },
        onRoadRingDrawn: (result) => {
          try {
            const r = buildTemporaryRoadFromRing(result.points, result.baseY)
            setZoneDrawMode('none')
            if (r.objects[0]) select(r.objects[0])
            reload()
            notify(
              `已按绘制形状生成施工便道（${r.vertexCount} 边形，面积 ${r.area.toFixed(1)} ㎡，周长 ${r.totalLength.toFixed(1)} m），Ctrl+Z 可撤销。`
            )
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err)
            const hint = /self-intersect/i.test(msg)
              ? '绘制的便道轮廓边线存在自相交（8 字交叉），请避免交叉并重新绘制。'
              : /degenerate|at least 3|non-collinear/i.test(msg)
                ? '绘制的便道轮廓退化或有效顶点不足，请重新绘制闭合多边形。'
                : `生成施工便道失败：${msg}`
            notify(hint)
          }
        },
        onZoneDrawStateChange: (state) => {
          setZoneDrawState(state)
        },
      })
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      setError(`视口启动失败（WebGL2 不可用）。请更新显卡驱动后重开软件。原始信息：${detail}`)
      return
    }

    surfaceRef.current = surface
    bindSurface(surface)

    // 若用户未手动锁定画质档位，按首帧 GPU/CPU 检测结果自动匹配最佳流畅档位
    let savedQuality: string | null = null
    try {
      savedQuality = localStorage.getItem('bimvz/renderQuality')
    } catch {
      savedQuality = null
    }
    if (savedQuality === 'cinematic' || savedQuality === 'high' || savedQuality === 'fast') {
      surface.setRenderQuality(savedQuality)
    } else {
      const hw = surface.getHardwareAssessment()
      const targetQuality = hw?.recommendedQuality ?? 'high'
      surface.setRenderQuality(targetQuality)
      if (targetQuality !== useWorkbench.getState().renderQuality) {
        skipInitialQualitySyncRef.current = true
        setRenderQuality(targetQuality, false)
      }
      if (hw && hw.tier !== 'high') {
        notify(hw.reason)
      }
    }

    surface.start()

    return () => {
      if (camSyncTimerRef.current) window.clearTimeout(camSyncTimerRef.current)
      bindSurface(null)
      surface?.dispose()
      surfaceRef.current = null
    }
  }, [
    select,
    applySelection,
    reload,
    setFps,
    exitCamera,
    notify,
    setRenderQuality,
    setZoneDrawMode,
    setZoneDrawState,
    openZonePopover,
    openCalloutPopover,
  ])

  useEffect(() => {
    surfaceRef.current?.setZoneDrawMode(zoneDrawMode)
  }, [zoneDrawMode])

  useEffect(() => {
    surfaceRef.current?.setSelection(selectedIds)
  }, [selectedIds])

  useEffect(() => {
    surfaceRef.current?.setTransformMode(tool, snap, transformSpace)
  }, [tool, snap, transformSpace, selectedIds])

  useEffect(() => {
    surfaceRef.current?.setPlaceMode(placeMode)
  }, [placeMode])

  useEffect(() => {
    surfaceRef.current?.setProjection(projection)
  }, [projection])

  useEffect(() => {
    surfaceRef.current?.setAnnotationsVisible(annotationsVisible)
  }, [annotationsVisible])

  useEffect(() => {
    surfaceRef.current?.requestRender()
  }, [annotationScale])

  useEffect(() => {
    if (!annScaleOpen) return
    const close = (): void => setAnnScaleOpen(false)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setAnnScaleOpen(false)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [annScaleOpen])

  useEffect(() => {
    surfaceRef.current?.setCamerasVisible(camerasVisible)
  }, [camerasVisible])

  useEffect(() => {
    surfaceRef.current?.setVisualMode(visualMode)
  }, [visualMode])

  useEffect(() => {
    if (skipInitialQualitySyncRef.current) {
      skipInitialQualitySyncRef.current = false
      return
    }
    surfaceRef.current?.setRenderQuality(renderQuality)
  }, [renderQuality])

  useEffect(() => {
    surfaceRef.current?.setSandtableBase(sandtableBase)
  }, [sandtableBase])

  useEffect(() => {
    surfaceRef.current?.setConcreteLook(concreteLook)
  }, [concreteLook])

  useEffect(() => {
    surfaceRef.current?.setPileDisplay(pileDisplay, pileObjectIds)
  }, [pileDisplay, pileObjectIds])

  useEffect(() => {
    const surface = surfaceRef.current
    if (!surface) return
    const grid = sceneGridSettings()
    surface.setGrid(grid.span, grid.divisions)
    surface.setSandtableConfig(sceneSandtableConfig())
    surface.setObjectSemantics(buildObjectSemanticsMap())
    surface.requestRender()
  }, [revision])

  useEffect(() => {
    surfaceRef.current?.requestRender()
  }, [time])

  // 倾斜摄影路径异步授权完成后立即触发视口重绘
  useEffect(() => {
    return subscribeObliqueRuntime(() => {
      surfaceRef.current?.requestRender()
    })
  }, [])

  // 2 点配准与手绘多边形压平/挖洞交互（不阻断左键旋转、右键平移、滚轮缩放）
  useEffect(() => {
    if (!obliqueCalibration && !obliqueZoneDraw) return
    const canvas = canvasRef.current
    if (!canvas) return

    let downX = 0
    let downY = 0
    let downBtn = -1

    const clientToNdc = (clientX: number, clientY: number): [number, number] => {
      const rect = canvas.getBoundingClientRect()
      const w = Math.max(1, rect.width)
      const h = Math.max(1, rect.height)
      const nx = ((clientX - rect.left) / w) * 2 - 1
      const ny = -((clientY - rect.top) / h) * 2 + 1
      return [nx, ny]
    }

    const commitZoneDraw = (): void => {
      const draw = useWorkbench.getState().obliqueZoneDraw
      if (!draw) return
      if (draw.pointsXZ.length < 3) {
        notify('压平/挖洞多边形至少需要 3 个顶点。')
        return
      }
      const validation = validatePolygonXZ(draw.pointsXZ)
      if (!validation.valid) {
        notify(`多边形无效：${validation.errors.join('；')}`)
        return
      }
      const zoneId = `zone-draw-${Date.now().toString(36)}`
      addObliqueZone(draw.layerId, {
        id: zoneId,
        name: draw.mode === 'cutout' ? `手绘挖洞 (${draw.pointsXZ.length}点)` : `手绘压平 (${draw.pointsXZ.length}点)`,
        mode: draw.mode,
        enabled: true,
        ...(draw.mode === 'flatten' ? { targetY: draw.targetY } : {}),
        featherM: draw.featherM,
        polygonXZ: draw.pointsXZ,
      })
      cancelObliqueZoneDraw()
      reload()
      notify(
        `已生成${draw.mode === 'cutout' ? '手绘挖洞' : '手绘压平'}区域（面积约 ${validation.areaM2.toFixed(1)} m²），Ctrl+Z 可撤销。`,
      )
    }

    const onPointerDown = (e: PointerEvent): void => {
      downX = e.clientX
      downY = e.clientY
      downBtn = e.button
    }

    const onPointerUp = (e: PointerEvent): void => {
      if (downBtn !== 0 || e.button !== 0) return
      const moved = Math.hypot(e.clientX - downX, e.clientY - downY)
      if (moved >= 5) return

      const [nx, ny] = clientToNdc(e.clientX, e.clientY)
      const st = useWorkbench.getState()

      if (st.obliqueCalibration) {
        const calib = st.obliqueCalibration
        if (calib.stage === 'pick-oblique') {
          const hit = pickObliquePointNdc(nx, ny)
          if (!hit) {
            notify('未命中倾斜摄影表面，请点击实景三维或正射地面上的清晰特征点。')
            return
          }
          // 仅扣除当前图层的刚体 offset/rotation（保留 S(scale) * p_base），
          // 与 transforms.ts 的 T(offset) * Ry(rot) * S(scale) 严格闭合，任意 scale 下均无缩放错位
          const layer = getObliqueLayers().find((l) => l.id === calib.layerId)
          let basePt: [number, number, number] = hit
          if (layer) {
            const dx = hit[0] - (layer.offsetX || 0)
            const dy = hit[1] - (layer.offsetY || 0)
            const dz = hit[2] - (layer.offsetZ || 0)
            const rad = -((layer.rotationDeg || 0) * Math.PI) / 180
            const cos = Math.cos(rad)
            const sin = Math.sin(rad)
            basePt = [
              dx * cos + dz * sin,
              dy,
              -dx * sin + dz * cos,
            ]
          }
          recordObliqueCalibrationObliquePoint(basePt)
          notify(`已采集第 ${calib.pairs.length + 1} 组倾斜摄影特征点，请点击工程模型上的对应点。`)
        } else {
          const hit = pickModelPointNdc(nx, ny)
          if (!hit) {
            notify('未命中工程模型，请点击桥梁/建筑 BIM 构件上的对应特征点。')
            return
          }
          const nextCount = calib.pairs.length + 1
          recordObliqueCalibrationModelPoint(hit)
          notify(
            `已完成第 ${nextCount} 组点对！${nextCount === 1 ? '可点击「应用配准」纯平移，或继续采集第 2 组实现旋转+平移。' : '点击顶部或右侧「应用配准」即可精确落位。'}`,
          )
        }
        return
      }

      if (st.obliqueZoneDraw) {
        const hit = pickObliquePointNdc(nx, ny) ?? pickModelPointNdc(nx, ny)
        if (!hit) {
          notify('未命中地面或模型，请点击倾斜摄影或工程模型表面添加顶点。')
          return
        }
        appendObliqueZonePoint([Number(hit[0].toFixed(3)), Number(hit[2].toFixed(3))])
      }
    }

    const onDoubleClick = (): void => {
      if (useWorkbench.getState().obliqueZoneDraw) {
        commitZoneDraw()
      }
    }

    const onKeyDown = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return
      }
      const st = useWorkbench.getState()
      if (e.key === 'Escape') {
        if (st.obliqueCalibration) {
          cancelObliqueCalibration()
          notify('已退出图上 2 点配准模式。')
        }
        if (st.obliqueZoneDraw) {
          cancelObliqueZoneDraw()
          notify('已取消手绘压平/挖洞区域。')
        }
        return
      }
      if (st.obliqueZoneDraw) {
        if (e.key === 'Enter') {
          e.preventDefault()
          commitZoneDraw()
        } else if (e.key === 'Backspace') {
          e.preventDefault()
          undoObliqueZonePoint()
        }
      }
    }

    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('dblclick', onDoubleClick)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('dblclick', onDoubleClick)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [
    obliqueCalibration,
    obliqueZoneDraw,
    recordObliqueCalibrationObliquePoint,
    recordObliqueCalibrationModelPoint,
    cancelObliqueCalibration,
    appendObliqueZonePoint,
    undoObliqueZonePoint,
    cancelObliqueZoneDraw,
    reload,
    notify,
  ])

  const calibrationPreview = useMemo(() => {
    if (!obliqueCalibration || obliqueCalibration.pairs.length === 0) return null
    try {
      return solveCalibration(obliqueCalibration.pairs)
    } catch {
      return null
    }
  }, [obliqueCalibration])

  // 三态连播状态机：写实沙盘（5.5s）→ 工程概况含节点全息（17s）→ 粒子特效（6.5s）循环演示
  useEffect(() => {
    if (!triModePlay) return
    let cancelled = false
    let timer = 0

    const runStage = (stage: 'real' | 'overview' | 'particle'): void => {
      if (cancelled) return
      setTriModeStage(stage)
      if (stage === 'real') {
        setTourOpen(false)
        setSandtableBase(true)
        setVisualMode('real', false)
        window.setTimeout(() => {
          if (!cancelled) frameSandtableBoard(880)
        }, 120)
        timer = window.setTimeout(() => runStage('overview'), 5500)
      } else if (stage === 'overview') {
        setSandtableBase(true)
        setVisualMode('real', false)
        setTourOpen(true)
        timer = window.setTimeout(() => runStage('particle'), 17000)
      } else {
        setTourOpen(false)
        setVisualMode('particle', false)
        window.setTimeout(() => {
          if (!cancelled) frameSandtableBoard(920)
        }, 120)
        timer = window.setTimeout(() => runStage('real'), 6500)
      }
    }

    runStage('real')
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [triModePlay, setTriModeStage, setTourOpen, setSandtableBase, setVisualMode])

  const prevCamObjIdRef = useRef<string | null>(null)

  useEffect(() => {
    const surface = surfaceRef.current
    if (!surface) return
    if (activeCamera) {
      const enteringNew = prevCamObjIdRef.current !== activeCamera.objectId
      prevCamObjIdRef.current = activeCamera.objectId
      if (enteringNew) {
        const view = sampledCameraViewOf(activeCamera.objectId) ?? cameraViewOf(activeCamera.objectId)
        if (view) {
          prevViewRef.current = surface.getCameraView()
          surface.setCameraView(view)
          setLiveFov(Math.round(view.fov))
        }
      }
      // 「拖动调机位」开启且未播动画时，交由 OrbitRig 实时操控机位；播放动画或关闭锁定时由帧采样驱动
      surface.setFrameCameraLock(!cameraLockToView || playing)
    } else {
      const lastCamId = prevCamObjIdRef.current
      prevCamObjIdRef.current = null
      surface.setFrameCameraLock(false)
      // 退出机位时无缝留在当前所见画面，不突兀弹回进入前位置
      const handoff = lastCamId && !cameraLockToView ? sampledCameraViewOf(lastCamId) : null
      if (handoff) {
        surface.setCameraView(handoff)
        prevViewRef.current = null
      } else {
        prevViewRef.current = null
      }
    }
  }, [activeCamera, cameraLockToView, playing])

  const handleSaveCurrentAsCamera = (): void => {
    const surface = surfaceRef.current
    if (!surface) return
    const view = surface.getCameraView()
    const createdId = addCamera(view)
    if (!createdId) return
    select(createdId)
    reload()
    notify('已按当前视口画面新建机位（可在右侧直接微调、切入取景或批量出图）。')
  }

  const handleQuickCaptureImage = async (): Promise<void> => {
    if (quickSnapBusy) return
    setQuickSnapBusy(true)
    try {
      const savedPath = await exportCurrentImage('hd', time, animationId)
      notify(`当前画面高清出图完成：${savedPath}`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!/已取消/.test(msg)) notify(`快速出图失败：${msg}`)
    } finally {
      setQuickSnapBusy(false)
    }
  }

  const handleSetLensFov = (fov: number): void => {
    const surface = surfaceRef.current
    if (!surface) return
    const cur = surface.getCameraView()
    surface.setCameraView({ ...cur, fov, projection: 'perspective' })
    setLiveFov(fov)
    if (activeCamera) {
      patchCameraOf(activeCamera.objectId, { fov, projection: 'perspective' })
      reload()
    }
  }

  const handleRecordActiveCameraShot = (): void => {
    const surface = surfaceRef.current
    if (!surface) return
    const curView = surface.getCameraView()
    if (playing) setPlaying(false)
    const res = recordViewportCameraKeyframe(animationId, curView, time, 3.0)
    reload()
    selectAnimation(res.animationId)
    seek(res.recordedTime)
    notify(
      res.keyframeCount === 1
        ? `已拍第 1 个镜头（${res.recordedTime.toFixed(1)}s），调整角度再点「录镜头」即可自动顺延衔接！`
        : `已拍第 ${res.keyframeCount} 个镜头（${res.recordedTime.toFixed(1)}s），点底部 ▶ 即可观看平滑运镜！`
    )
  }

  // 计算 16:9 导演安全取景框尺寸（严格居中适应任意视口宽高比）
  const viewfinderRect = useMemo(() => {
    const padX = 28
    const padY = 56
    const availW = Math.max(120, frameSize.w - padX * 2)
    const availH = Math.max(80, frameSize.h - padY * 2)
    let w = availW
    let h = w * (9 / 16)
    if (h > availH) {
      h = availH
      w = h * (16 / 9)
    }
    const left = Math.round((frameSize.w - w) / 2)
    const top = Math.round((frameSize.h - h) / 2)
    return { left, top, width: Math.round(w), height: Math.round(h) }
  }, [frameSize])

  const showViewfinder = viewfinderVisible || Boolean(activeCamera)

  return (
    <div ref={frameRef} className={`viewport-frame${zoneDrawMode !== 'none' || placeMode ? ' is-zone-drawing' : ''}`}>
      <canvas ref={canvasRef} className="viewport-canvas" />

      {/* 16:9 导演取景安全框 + 三分构图线（进入机位或手动开启取景框时显示，零事件拦截） */}
      {showViewfinder && (
        <div className="vp-viewfinder" aria-hidden>
          <div
            className="vp-vf-frame"
            style={{
              left: viewfinderRect.left,
              top: viewfinderRect.top,
              width: viewfinderRect.width,
              height: viewfinderRect.height,
            }}
          >
            <i className="vp-vf-line is-v1" />
            <i className="vp-vf-line is-v2" />
            <i className="vp-vf-line is-h1" />
            <i className="vp-vf-line is-h2" />
            <span className="vp-vf-corner is-tl" />
            <span className="vp-vf-corner is-tr" />
            <span className="vp-vf-corner is-bl" />
            <span className="vp-vf-corner is-br" />
            <span className="vp-vf-tag">
              16:9 · {activeCamera ? activeCamera.name : '当前视口'} · FOV {liveFov}°
            </span>
          </div>
        </div>
      )}

      {/* 顶部统一非重叠 HUD 行：左状态微标 · 中悬浮工具坞 · 右机位/导演快控，任意窗口宽度零遮挡 */}
      <div className="vp-hud-top">
        <div className="vp-badge">
          <i className="vp-live" />
          {triModePlay
            ? `三态连播 · ${triModeStage === 'overview' ? '工程概况' : triModeStage === 'particle' ? '粒子沙盘' : '写实沙盘'}`
            : tourHologramActive
              ? '节点全息特写（粒子已自动降级）'
              : visualMode === 'particle'
                ? `粒子沙盘 · ${particleQualityTier === 'high' ? '高画质' : particleQualityTier === 'medium' ? '中画质' : '节能 ≥45fps'}`
                : sandtableBase
                  ? '写实沙盘'
                  : '写实预览'}
        </div>

        <div className="vp-dock" role="toolbar" aria-label="三维视口工具">
          <div className="vp-dock-seg">
            {DOCK_TOOLS.map((item) => (
              <button
                key={item.id}
                className={`vp-dock-btn${tool === item.id && !placeMode ? ' is-active' : ''}`}
                onClick={() => setTool(item.id)}
                title={item.tip ?? `${item.label}（${item.key}）`}
              >
                <DockToolIcon id={item.id} />
                <span>{item.label}</span>
              </button>
            ))}
            <button
              className={`vp-dock-btn${placeMode ? ' is-active is-zone-active' : ''}`}
              aria-pressed={placeMode}
              onClick={() => setPlaceMode(!placeMode)}
              title="点哪移哪（G）：大范围搬运神器！点击地面/桥面/倾斜摄影任意点，选中对象底面精准一步落位"
            >
              <PlaceIcon />
              <span>点哪移哪</span>
            </button>
          </div>

          <button
            className={`vp-dock-btn${snap > 0 ? ' is-active' : ''}`}
            onClick={cycleSnap}
            title={
              snap === 0
                ? '当前：自由无级（可拖到任意精准位置）· 点击切换网格吸附（0.05m/0.1m/0.5m/1m）· 拖拽时按住 Shift 可临时吸附'
                : `当前：${snap}m 吸附步长 · 点击切换回「自由无级」或其它步长 · 拖拽时按住 Shift 可临时自由微调`
            }
          >
            <span>{snap === 0 ? '自由' : `${snap}m`}</span>
          </button>

          {tool !== 'select' && (
            <button
              className={`vp-dock-btn${transformSpace === 'local' ? ' is-active' : ''}`}
              onClick={toggleTransformSpace}
              title={`切换坐标轴方向（X）：当前为「${transformSpace === 'world' ? '世界坐标' : '构件自身局部坐标'}」`}
            >
              <span>{transformSpace === 'world' ? '世界轴' : '局部轴'}</span>
            </button>
          )}

          <i className="vp-dock-sep" />

          <button
            className={`vp-dock-btn${clip.enabled ? ' is-active' : ''}`}
            onClick={toggleClip}
            title="实时三轴剖切（预览与出图同步生效）"
          >
            <span>剖切</span>
          </button>

          <button
            className={`vp-dock-btn${annotationsVisible ? ' is-active' : ''}`}
            onClick={toggleAnnotations}
            title="显示或隐藏三维尺寸与文字标注图层"
          >
            <span>标注</span>
          </button>

          <div className="vp-ann-size-anchor" onPointerDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              className={`vp-dock-btn${annScaleOpen || Math.abs(annotationScale - 1) > 0.02 ? ' is-active' : ''}`}
              onClick={() => setAnnScaleOpen((v) => !v)}
              title="调整全局标注文字大小（随视角缩放始终清晰，也可手动放大缩小）"
            >
              <span>字号 {Math.round(annotationScale * 100)}%</span>
            </button>
            {annScaleOpen && (
              <div className="vp-ann-size-pop" role="dialog" aria-label="全局标注文字大小">
                <div className="vp-zone-pop-head">
                  <span className="vp-zone-pop-title">
                    <span>标注文字大小</span>
                    <em className="vp-zone-pop-meta">{Math.round(annotationScale * 100)}%</em>
                  </span>
                  <button
                    type="button"
                    className="vp-zone-pop-close"
                    onClick={() => setAnnScaleOpen(false)}
                    title="关闭"
                    aria-label="关闭"
                  >
                    ×
                  </button>
                </div>
                <div className="vp-zone-slider-wrap">
                  <input
                    className="vp-zone-slider"
                    type="range"
                    min={0.5}
                    max={2.5}
                    step={0.05}
                    value={Math.min(2.5, Math.max(0.5, annotationScale))}
                    onChange={(e) => setAnnotationScale(Number(e.target.value))}
                  />
                  <span className="vp-zone-val">{annotationScale.toFixed(2)}×</span>
                </div>
                <div className="vp-zone-seg is-four">
                  {(
                    [
                      ['75%', 0.75],
                      ['100%', 1.0],
                      ['150%', 1.5],
                      ['200%', 2.0],
                    ] as const
                  ).map(([label, val]) => (
                    <button
                      key={label}
                      type="button"
                      className={`vp-zone-seg-btn${Math.abs(annotationScale - val) < 0.03 ? ' is-active' : ''}`}
                      onClick={() => setAnnotationScale(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="vp-ann-size-tip">随视角远近自动缩放保持清晰，支持单条与全局自由调大小</div>
              </div>
            )}
          </div>

          <i className="vp-dock-sep" />

          <div className="vp-dock-seg" role="group" aria-label="区域高亮与文字指示">
            <button
              className={`vp-dock-btn${zoneDrawMode === 'callout' ? ' is-active is-zone-active' : ''}`}
              aria-pressed={zoneDrawMode === 'callout'}
              onClick={() => setZoneDrawMode(zoneDrawMode === 'callout' ? 'none' : 'callout')}
              title="点击模型、实景地面或沙盘任意位置插入三维文字指示（支持引线/悬浮文字）"
            >
              <CalloutIcon />
              <span>文字指示</span>
            </button>
            <button
              className={`vp-dock-btn${zoneDrawMode === 'rect' ? ' is-active is-zone-active' : ''}`}
              aria-pressed={zoneDrawMode === 'rect'}
              onClick={() => setZoneDrawMode(zoneDrawMode === 'rect' ? 'none' : 'rect')}
              title="在地面左键拖拽矩形，生成子母分层荧光高亮区域（重叠自动错层区分）"
            >
              <ZoneShapeIcon shape="rect" />
              <span>矩形高亮</span>
            </button>
            <button
              className={`vp-dock-btn${zoneDrawMode === 'polygon' ? ' is-active is-zone-active' : ''}`}
              aria-pressed={zoneDrawMode === 'polygon'}
              onClick={() => setZoneDrawMode(zoneDrawMode === 'polygon' ? 'none' : 'polygon')}
              title="在地面逐点点击圈选任意多边形，生成子母分层荧光高亮区域（重叠自动错层区分）"
            >
              <ZoneShapeIcon shape="polygon" />
              <span>多边形高亮</span>
            </button>
            <button
              className={`vp-dock-btn${zoneDrawMode === 'road' ? ' is-active is-zone-active' : ''}`}
              aria-pressed={zoneDrawMode === 'road'}
              onClick={() => setZoneDrawMode(zoneDrawMode === 'road' ? 'none' : 'road')}
              title="在地面逐点点击绘制施工便道轮廓（支持任意凸/凹多边形），按所画形状生成实体便道并入现有模型"
            >
              <RoadIcon />
              <span>便道</span>
            </button>
          </div>

          <i className="vp-dock-sep" />

          <button
            className={`vp-dock-btn${camerasVisible ? ' is-active' : ''}`}
            onClick={toggleCameras}
            title="在三维视口中显示或隐藏摄像机机身、视锥体与观察视线（出图时始终自动隐藏）"
          >
            <span>机位</span>
          </button>

          <button
            className="vp-dock-btn"
            onClick={() => setProjection(projection === 'perspective' ? 'orthographic' : 'perspective')}
            title="切换透视 / 正交投影（F3 / F4）"
          >
            <span>{projection === 'perspective' ? '透视' : '正交'}</span>
          </button>

          <button
            className="vp-dock-btn"
            onClick={() => (sandtableBase || visualMode === 'particle' ? frameSandtableBoard() : frameViewportAll())}
            title="飞镜至沙盘展板全览视角"
          >
            <span>全览</span>
          </button>
        </div>

        {activeCamera ? (
          <div className="vp-camera is-director" onPointerDown={(e) => e.stopPropagation()}>
            <span className="vp-cam-name" title="当前处于机位取景视图">
              {activeCamera.name}
            </span>
            <button
              className={cameraLockToView ? 'is-on' : ''}
              onClick={() => {
                const next = !cameraLockToView
                setCameraLockToView(next)
                notify(
                  next
                    ? '已开启「拖动调机位」：直接旋转、平移、滚轮或右键+WASD 实时调整本机位构图。'
                    : '已关闭「拖动调机位」：拖鼠将退出机位回到自由视角。'
                )
              }}
              title="开启后可在机位内直接旋转/平移/滚轮/右键+WASD 微调镜头并实时保存，不再误退出"
            >
              {cameraLockToView ? '拖动调机位' : '锁定画面'}
            </button>
            <div className="vp-cam-lens" role="group" aria-label="快捷等效焦段">
              {LENS_PRESETS.map((l) => (
                <button
                  key={l.label}
                  className={Math.abs(liveFov - l.fov) <= 4 ? 'is-on' : ''}
                  onClick={() => handleSetLensFov(l.fov)}
                  title={l.tip}
                >
                  {l.label}
                </button>
              ))}
            </div>
            <button onClick={handleRecordActiveCameraShot} title="把当前取景构图录为动画关键帧镜头">
              录镜头
            </button>
            <button onClick={() => openExport('image')} title="以当前机位构图打开出图面板">
              出图
            </button>
            <button onClick={exitCamera} title="退出机位，回到自由视角">
              退出
            </button>
          </div>
        ) : (
          <div className="vp-cam-quick" onPointerDown={(e) => e.stopPropagation()}>
            <button
              className={`vp-cam-quick-btn${viewfinderVisible ? ' is-on' : ''}`}
              onClick={toggleViewfinder}
              title="开启/关闭 16:9 导演三分构图取景框，方便构图后再出图或录镜头"
            >
              取景框
            </button>
            <button
              className="vp-cam-quick-btn"
              onClick={handleSaveCurrentAsCamera}
              title="把当前三维视口看到的画面一键保存为新机位（无需手调相机坐标）"
            >
              存机位
            </button>
            <button
              className="vp-cam-quick-btn is-primary"
              disabled={quickSnapBusy}
              onClick={() => void handleQuickCaptureImage()}
              title="所见即所得：立刻按当前屏幕看到的画面保存一张 1080p 高清渲染图"
            >
              <CameraQuickIcon />
              <span>{quickSnapBusy ? '出图中…' : '拍当前图'}</span>
            </button>
          </div>
        )}
      </div>

      {/* 拖拽移动/旋转/缩放时的实时精确数值悬浮反馈 */}
      {transformHud && (
        <div className="vp-transform-hud" role="status" aria-live="polite">
          {transformHud.tool === 'move' && (
            <>
              <b>移动</b>
              <span>
                ΔX {transformHud.deltaPos[0] >= 0 ? '+' : ''}
                {transformHud.deltaPos[0].toFixed(2)}m
              </span>
              <span>
                ΔY {transformHud.deltaPos[1] >= 0 ? '+' : ''}
                {transformHud.deltaPos[1].toFixed(2)}m
              </span>
              <span>
                ΔZ {transformHud.deltaPos[2] >= 0 ? '+' : ''}
                {transformHud.deltaPos[2].toFixed(2)}m
              </span>
              <em>距离 {transformHud.distance.toFixed(2)}m</em>
            </>
          )}
          {transformHud.tool === 'rotate' && (
            <>
              <b>旋转</b>
              <span>
                X {transformHud.deltaRotDeg[0] >= 0 ? '+' : ''}
                {transformHud.deltaRotDeg[0].toFixed(1)}°
              </span>
              <span>
                Y {transformHud.deltaRotDeg[1] >= 0 ? '+' : ''}
                {transformHud.deltaRotDeg[1].toFixed(1)}°
              </span>
              <span>
                Z {transformHud.deltaRotDeg[2] >= 0 ? '+' : ''}
                {transformHud.deltaRotDeg[2].toFixed(1)}°
              </span>
            </>
          )}
          {transformHud.tool === 'scale' && (
            <>
              <b>缩放</b>
              <span>X {transformHud.scale[0].toFixed(2)}×</span>
              <span>Y {transformHud.scale[1].toFixed(2)}×</span>
              <span>Z {transformHud.scale[2].toFixed(2)}×</span>
            </>
          )}
          <span className="vp-thud-chip">{transformHud.snapLabel}</span>
          <span className="vp-thud-tip">Shift 临时切换吸附 · Esc 取消</span>
        </div>
      )}

      {/* 「点哪移哪」操作引导横幅 */}
      {placeMode && (
        <div className="vp-zone-banner" role="status" aria-live="polite" onPointerDown={(e) => e.stopPropagation()}>
          <span className="vp-zone-banner-dot" aria-hidden />
          <span className="vp-zone-banner-text">
            点哪移哪：左键点击地面、桥面或倾斜摄影任意位置，即可将选中的 {selectedIds.length} 个对象一步精准落位（底面自动贴合）· Esc 退出
          </span>
          <div className="vp-zone-banner-actions">
            <button type="button" className="vp-zone-banner-btn" onClick={() => setPlaceMode(false)}>
              退出
            </button>
          </div>
        </div>
      )}

      {/* 区域框选高亮 / 文字指示绘制操作提示条 */}
      {zoneDrawMode !== 'none' && (
        <div
          className="vp-zone-banner"
          role="status"
          aria-live="polite"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span className="vp-zone-banner-dot" aria-hidden />
          {zoneDrawMode === 'callout' ? (
            <span className="vp-zone-banner-text">
              文字指示：左键点击模型、实景地面或沙盘任意位置插入 · 右键平移 · 滚轮缩放 · Esc 退出
            </span>
          ) : zoneDrawMode === 'rect' ? (
            <span className="vp-zone-banner-text">
              {pendingParentZoneId
                ? `子区绘制（归属母区「${highlightZoneViewOf(pendingParentZoneId)?.label ?? '上级'}」）：`
                : ''}
              左键拖拽地面框选高亮区域 · 右键平移 · 滚轮缩放 · Esc 退出
            </span>
          ) : zoneDrawMode === 'road' ? (
            <span className="vp-zone-banner-text">
              便道绘制：左键逐点绘多边形轮廓（已选 <b>{zoneDrawState.vertexCount}</b> 点）· 双击/回车/点起点闭合 · Backspace 撤点 · Esc 退出
            </span>
          ) : (
            <span className="vp-zone-banner-text">
              {pendingParentZoneId
                ? `子区绘制（归属母区「${highlightZoneViewOf(pendingParentZoneId)?.label ?? '上级'}」）：`
                : ''}
              左键逐点圈选（已选 <b>{zoneDrawState.vertexCount}</b> 点）· 双击/回车/点起点闭合 · Backspace 撤点 · Esc 退出
            </span>
          )}
          <div className="vp-zone-banner-actions">
            {(zoneDrawMode === 'polygon' || zoneDrawMode === 'road') && (
              <>
                <button
                  type="button"
                  className="vp-zone-banner-btn is-primary"
                  disabled={zoneDrawState.vertexCount < 3}
                  onClick={() => surfaceRef.current?.finishPolygonZone()}
                  title="闭合当前多边形并生成（Enter）"
                >
                  完成闭合
                </button>
                <button
                  type="button"
                  className="vp-zone-banner-btn"
                  disabled={zoneDrawState.vertexCount < 1}
                  onClick={() => surfaceRef.current?.undoPolygonVertex()}
                  title="撤销最后一个顶点（Backspace）"
                >
                  撤点
                </button>
              </>
            )}
            <button
              type="button"
              className="vp-zone-banner-btn"
              onClick={() => setZoneDrawMode('none')}
              title="退出当前绘制模式（Esc）"
            >
              退出
            </button>
          </div>
        </div>
      )}

      {/* 框选完成后的轻量悬浮编辑条（文字标识 / 6 预设荧光色 / 母区归属 / 底纹 / 光幕高度） */}
      {editingZonePopover && (
        <HighlightZonePopover
          zoneId={editingZonePopover.id}
          anchor={editingZonePopover.anchor}
          containerWidth={frameSize.w}
          containerHeight={frameSize.h}
          onClose={closeZonePopover}
          onDeleteCancel={(zoneId) => {
            try {
              deleteObject(zoneId)
            } catch {
              /* ignore */
            }
            closeZonePopover()
            select(null)
            reload()
            notify('已删除并取消本次高亮区域框选。')
          }}
          onContinueDraw={(shape) => setZoneDrawMode(shape)}
          onAddChildZone={(parentId, shape) => startChildZoneDraw(parentId, shape)}
        />
      )}

      {/* 插入三维文字指示后的轻量悬浮编辑条 */}
      {editingCalloutPopover && (
        <TextIndicatorPopover
          indicatorId={editingCalloutPopover.id}
          anchor={editingCalloutPopover.anchor}
          containerWidth={frameSize.w}
          containerHeight={frameSize.h}
          onClose={closeCalloutPopover}
          onDeleteCancel={(indicatorId) => {
            try {
              deleteObject(indicatorId)
            } catch {
              /* ignore */
            }
            closeCalloutPopover()
            select(null)
            reload()
            notify('已删除并取消本次文字指示。')
          }}
          onContinueInsert={() => setZoneDrawMode('callout')}
        />
      )}

      {/* CAD 多选快捷操作栏（框选或 Ctrl 多选 ≥2 个构件时浮现） */}
      {selectedIds.length >= 2 && (
        <div className="vp-multi-bar" role="toolbar" aria-label="CAD 多选批量操作">
          <span className="vp-multi-count">已选 {selectedIds.length} 个构件</span>
          <button
            className={`vp-multi-btn${tool === 'move' ? ' is-active' : ''}`}
            onClick={() => setTool(tool === 'move' ? 'select' : 'move')}
            title="整体移动这批构件（W）"
          >
            移动
          </button>
          <button
            className={`vp-multi-btn${tool === 'rotate' ? ' is-active' : ''}`}
            onClick={() => setTool(tool === 'rotate' ? 'select' : 'rotate')}
            title="绕联合中心整体旋转这批构件（E）"
          >
            旋转
          </button>
          <button
            className={`vp-multi-btn${tool === 'scale' ? ' is-active' : ''}`}
            onClick={() => setTool(tool === 'scale' ? 'select' : 'scale')}
            title="绕联合中心整体缩放这批构件（R）"
          >
            缩放
          </button>
          <button
            className="vp-multi-btn"
            onClick={() => {
              const created = duplicateObjectsBatch(selectedIds)
              if (created.length > 0) {
                setSelectedIds(created)
                reload()
                notify(`已批量复制 ${created.length} 个构件（整体偏移 3 m），Ctrl+Z 可一键撤销。`)
              }
            }}
            title="批量复制选中构件（Ctrl+D）"
          >
            复制
          </button>
          <button
            className="vp-multi-btn"
            onClick={() => frameViewportObjects(selectedIds)}
            title="聚焦框选中的全部构件（F）"
          >
            聚焦
          </button>
          <button
            className="vp-multi-btn"
            onClick={() => {
              const lead = selectedId ?? selectedIds[0]
              if (!lead) return
              const sim = findSimilarObjects(lead)
              setSelectedIds(sim)
              notify(`同类全选已命中 ${sim.length} 个同类型/同图层构件。`)
            }}
            title="CAD 同类选择（SELECTSIMILAR）：选中同图层/同类型的全部构件"
          >
            同类全选
          </button>
          <button
            className="vp-multi-btn"
            onClick={() => {
              const n = setObjectsVisibleBatch(selectedIds, false)
              reload()
              notify(n ? `已批量隐藏 ${n} 个构件（Ctrl+Shift+H 全部显示，Ctrl+Z 撤销）。` : '所选构件均已隐藏或锁定。')
            }}
            title="批量隐藏选中构件（H）"
          >
            隐藏
          </button>
          <button
            className="vp-multi-btn"
            onClick={() => {
              const hidden = isolateObjectsBatch(selectedIds)
              reload()
              notify(hidden ? `已隔离这 ${selectedIds.length} 个构件（隐藏其余 ${hidden} 个）。` : '当前仅这些构件可见。')
            }}
            title="仅保留这批选中构件，隐藏其余全部（Alt+H）"
          >
            隔离
          </button>
          <button
            className="vp-multi-btn is-danger"
            onClick={() => {
              if (editingZonePopover && selectedIds.includes(editingZonePopover.id)) {
                closeZonePopover()
              }
              const n = deleteObjectsBatch(selectedIds)
              select(null)
              reload()
              notify(n ? `已批量删除 ${n} 个构件（Ctrl+Z 可一键撤销）。` : '所选构件已锁定无法删除。')
            }}
            title="批量删除选中构件（Delete，支持 Ctrl+Z 撤销）"
          >
            删除
          </button>
          <button className="vp-multi-btn" onClick={() => select(null)} title="清空选区（Esc）">
            取消
          </button>
        </div>
      )}

      <div className="vp-hint">
        {obliqueCalibration
          ? obliqueCalibration.stage === 'pick-oblique'
            ? '2 点配准（第 1 步）：左键点击倾斜摄影上的特征点 · 拖拽可自由旋转视角 · Esc 退出'
            : '2 点配准（第 2 步）：左键点击工程模型上的对应点 · 拖拽可自由旋转视角 · Esc 退出'
          : obliqueZoneDraw
            ? `手绘${obliqueZoneDraw.mode === 'cutout' ? '挖洞' : '压平'}模式：左键逐点点击顶点 · 双击/Enter 闭合 · Backspace 撤点 · Esc 取消`
            : zoneDrawMode === 'rect'
              ? '矩形高亮模式：左键拖拽地面框选 · 右键/中键平移 · 滚轮缩放 · Esc 退出'
              : zoneDrawMode === 'polygon'
                ? '多边形高亮模式：左键逐点圈选 · 双击/回车/点起点闭合 · Backspace 撤点 · 右键平移 · 滚轮缩放 · Esc 退出'
                : zoneDrawMode === 'road'
                  ? '便道绘制模式：左键逐点绘制多边形轮廓 · 双击/回车/点起点闭合 · Backspace 撤点 · 右键平移 · 滚轮缩放 · Esc 退出'
                  : placeMode
                    ? '点哪移哪模式：左键点击任意地面/模型表面精准落位 · 右键平移 · 滚轮缩放 · Esc 退出'
                    : tool !== 'select'
                      ? '拖手柄自由无级变换 · Shift 临时切换吸附 · X 切世界/局部轴 · G 点哪移哪 · 方向键微调 · 右键+WASD/QE 飞行'
                      : '左键旋转 · 右键平移 · 右键+WASD/QE 无人机飞行 · 滚轮缩放 · Ctrl+点击加选 · 双击聚焦'}
      </div>

      {/* 图上 2 点配准顶部中文步骤引导条 */}
      {obliqueCalibration && (
        <div className="vp-obq-banner" role="status" aria-live="polite">
          <div className="vp-obq-banner-text">
            <b>
              图上 2 点配准 ·{' '}
              {obliqueCalibration.stage === 'pick-oblique'
                ? '第 1 步：点击倾斜摄影上的特征点'
                : '第 2 步：点击工程模型对应点'}
            </b>
            <span>
              已采 {obliqueCalibration.pairs.length} 组
              {calibrationPreview
                ? ` · 预计残差 ${calibrationPreview.rmsErrorM.toFixed(2)} m · 旋转 ${calibrationPreview.rotationDeg.toFixed(2)}°`
                : ' · 支持 1 组纯平移或 2~4 组刚体旋转+平移'}
            </span>
          </div>
          <div className="vp-obq-banner-actions">
            {calibrationPreview && (
              <button
                type="button"
                className="dwg-mini is-accent"
                onClick={() => {
                  updateObliqueLayer(obliqueCalibration.layerId, {
                    offsetX: Number(calibrationPreview.offsetX.toFixed(4)),
                    offsetY: Number(calibrationPreview.offsetY.toFixed(4)),
                    offsetZ: Number(calibrationPreview.offsetZ.toFixed(4)),
                    rotationDeg: Number(calibrationPreview.rotationDeg.toFixed(4)),
                  })
                  cancelObliqueCalibration()
                  reload()
                  notify(
                    `2 点配准已应用：旋转 ${calibrationPreview.rotationDeg.toFixed(2)}°，RMS 残差 ${calibrationPreview.rmsErrorM.toFixed(3)} m。`,
                  )
                }}
              >
                应用配准
              </button>
            )}
            <button type="button" className="dwg-mini" onClick={cancelObliqueCalibration}>
              退出 (Esc)
            </button>
          </div>
        </div>
      )}

      {/* 视口手绘压平 / 挖洞多边形引导条 */}
      {obliqueZoneDraw && (
        <div className="vp-obq-banner" role="status" aria-live="polite">
          <div className="vp-obq-banner-text">
            <b>
              视口手绘{obliqueZoneDraw.mode === 'cutout' ? '挖洞' : '压平'}多边形 · 已拾取{' '}
              {obliqueZoneDraw.pointsXZ.length} 个顶点
            </b>
            <span>左键点击倾斜摄影添加顶点，至少 3 点后双击或按 Enter 闭合</span>
          </div>
          <div className="vp-obq-banner-actions">
            <button
              type="button"
              className="dwg-mini"
              disabled={obliqueZoneDraw.pointsXZ.length === 0}
              onClick={undoObliqueZonePoint}
            >
              撤点
            </button>
            <button
              type="button"
              className="dwg-mini is-accent"
              disabled={obliqueZoneDraw.pointsXZ.length < 3}
              onClick={() => {
                const validation = validatePolygonXZ(obliqueZoneDraw.pointsXZ)
                if (!validation.valid) {
                  notify(`多边形无效：${validation.errors.join('；')}`)
                  return
                }
                addObliqueZone(obliqueZoneDraw.layerId, {
                  id: `zone-draw-${Date.now().toString(36)}`,
                  name:
                    obliqueZoneDraw.mode === 'cutout'
                      ? `手绘挖洞 (${obliqueZoneDraw.pointsXZ.length}点)`
                      : `手绘压平 (${obliqueZoneDraw.pointsXZ.length}点)`,
                  mode: obliqueZoneDraw.mode,
                  enabled: true,
                  ...(obliqueZoneDraw.mode === 'flatten' ? { targetY: obliqueZoneDraw.targetY } : {}),
                  featherM: obliqueZoneDraw.featherM,
                  polygonXZ: obliqueZoneDraw.pointsXZ,
                })
                cancelObliqueZoneDraw()
                reload()
                notify(
                  `已生成${obliqueZoneDraw.mode === 'cutout' ? '手绘挖洞' : '手绘压平'}区域（面积约 ${validation.areaM2.toFixed(1)} m²）。`,
                )
              }}
            >
              闭合完成
            </button>
            <button type="button" className="dwg-mini" onClick={cancelObliqueZoneDraw}>
              取消 (Esc)
            </button>
          </div>
        </div>
      )}

      <OverviewTourPanel />

      {clip.enabled && (
        <div className="vp-clip" aria-label="实时剖切控制">
          <span className="vp-clip-title">剖切</span>
          <div className="vp-clip-axes">
            {(['x', 'y', 'z'] as const).map((ax) => (
              <button
                key={ax}
                className={clip.axis === ax ? 'is-active' : ''}
                onClick={() => setClipAxis(ax)}
                title={`沿 ${ax.toUpperCase()} 轴剖切`}
              >
                {ax.toUpperCase()}
              </button>
            ))}
          </div>
          <input
            type="range"
            min={-100}
            max={120}
            step={0.5}
            value={clip.position}
            onChange={(e) => setClipPosition(Number(e.target.value))}
            title="拖动调整剖切位置（米）"
          />
          <span className="vp-clip-val">{clip.position.toFixed(1)} m</span>
          <button onClick={flipClip} title="翻转剖切保留侧">
            {clip.flipped ? '反向' : '正向'}
          </button>
          <button onClick={toggleClip} title="关闭剖切">
            关
          </button>
        </div>
      )}

      {error && (
        <div className="vp-error">
          <div className="vp-error-title">视口初始化失败</div>
          <div className="vp-error-body">{error}</div>
        </div>
      )}
    </div>
  )
}
