import { create } from 'zustand'
import { clampTime, keyframeTimes, stepTime } from '@bimvz/timeline'
import type { AnimationId } from '@bimvz/core-types'
import type { SceneNodeView } from '@bimvz/panels'
import type { AnimationOptionView } from './timeline-model'
import {
  buildNodes,
  buildRootIds,
  cameraViewOf,
  listAnimationOptions,
  primaryCameraObjectOfAnimation,
  resolveWholeModelId,
  resolveWholeModelIds,
  sceneApi,
  sceneCounts,
  sceneMeta,
  setActiveCamera,
  setSceneAnimation,
  setSceneAnnotationScale,
  setSceneAutoKeyframe,
  setSceneClip,
  setSceneHighlightZonesVisible,
  setSceneSelectedIds,
  setSceneTime,
  setSceneTimelineExpanded,
} from './scene'
import type { CalibrationPair, FlattenCutoutMode } from '@bimvz/geo-oblique'
import type {
  ClipPlaneSpec,
  ConcreteLookOptions,
  ParticleQualityTier,
  PileDisplayOptions,
  RenderQualityPreset,
  SandtableVisualMode,
  TransformSpace,
  ZoneDrawMode,
  ZoneDrawState,
} from '@bimvz/viewport'

export type ToolId = 'select' | 'move' | 'rotate' | 'scale'
export type ExportTab = 'image' | 'video' | 'batch' | 'ppt'
export type RightPanelTab = 'inspector' | 'material' | 'atmosphere' | 'oblique'

export interface ObliqueCalibrationSession {
  layerId: string
  stage: 'pick-oblique' | 'pick-model'
  pendingObliquePoint: [number, number, number] | null
  pairs: CalibrationPair[]
}

export interface ObliqueZoneDrawSession {
  layerId: string
  mode: FlattenCutoutMode
  targetY: number
  featherM: number
  pointsXZ: Array<[number, number]>
}

export interface ToastMessage {
  id: number
  text: string
}

interface SceneCounts {
  objects: number
  meshes: number
  cameras: number
  lights: number
  materials: number
  keyframes: number
}

interface WorkbenchState {
  nodes: SceneNodeView[]
  rootIds: string[]
  selectedId: string | null
  /** CAD 风格多选集合（selectedId 始终等于 selectedIds[0] ?? null） */
  selectedIds: string[]
  tool: ToolId
  /** 变换坐标系：world = 世界坐标轴，local = 构件自身局部坐标轴 */
  transformSpace: TransformSpace
  /** 捕捉步长（单位米；0 = 自由无级移动，可落到任意精准位置） */
  snap: number
  /** 点哪移哪（表面精准落位模式） */
  placeMode: boolean
  fps: number
  toast: ToastMessage | null

  sceneName: string
  counts: SceneCounts
  dirty: boolean
  /** 场景数据版本：每次 reload +1，视口据此重绘 */
  revision: number
  /** 当前机位（null = 自由视角） */
  activeCamera: { objectId: string; name: string } | null
  /** 锁定机位实时取景：开启时在机位视角里拖鼠标/滚轮/WASD 直接微调并同步该机位，不再误退出 */
  cameraLockToView: boolean
  /** 16:9 导演取景框（三分构图线 + 安全画幅） */
  viewfinderVisible: boolean
  /** 自由视角的显示投影；不改场景里的 Camera 记录 */
  projection: 'perspective' | 'orthographic'
  /** 标注图层独立开关：关闭后预览与出图都不带标注 */
  annotationsVisible: boolean
  /** 全局标注文字大小倍率（0.4~3.0，默认 1.0） */
  annotationScale: number
  /** 荧光高亮区域总开关（默认开启，预览与出图同步生效） */
  highlightZonesVisible: boolean
  /** 3D 视口内摄像机机身与视锥体的显示开关（出图时始终隐藏） */
  camerasVisible: boolean
  /** C8 实时剖切面（视口与出图同源） */
  clip: ClipPlaneSpec
  /** 区域框选高亮绘制模式与草图状态 */
  zoneDrawMode: ZoneDrawMode
  zoneDrawState: ZoneDrawState
  /** 若由「添加子区」触发绘制，记录目标母区 ID */
  pendingParentZoneId: string | null
  /** 框选完成后弹出的轻量文字/荧光色/高度/母区悬浮编辑条 */
  editingZonePopover: { id: string; anchor?: { x: number; y: number } } | null
  /** 插入三维文字指示后弹出的轻量文字/样式/颜色悬浮编辑条 */
  editingCalloutPopover: { id: string; anchor?: { x: number; y: number } } | null

  /** 时间轴：只存 time，采样在引擎 */
  time: number
  duration: number
  animationId: string | null
  animationName: string
  animationOptions: AnimationOptionView[]
  loop: boolean
  keyframeTimes: number[]
  playing: boolean
  speed: number
  /** 播放带相机轨的动画时自动跟随动画机位（拖鼠即无缝切回自由视角） */
  followCamera: boolean
  /** 剪辑台自动录帧（Auto-Key）：剪辑台展开时拖动 3D 构件松手自动打关键帧 */
  autoKeyframe: boolean

  /** 导出面板：null 表示关闭 */
  exportTab: ExportTab | null
  /** 场景三维模型导出窗口 */
  modelExportOpen: boolean
  /** 参数化构件选择器 / 插件管理面板 */
  componentPickerOpen: boolean
  pluginOpen: boolean

  /** 倾斜摄影 / 实景地面导入向导、右侧面板标签、2 点配准与手绘压平挖洞状态 */
  rightTab: RightPanelTab
  obliqueImportOpen: boolean
  obliqueImportInitialPath: string | null
  activeObliqueLayerId: string | null
  obliqueCalibration: ObliqueCalibrationSession | null
  obliqueZoneDraw: ObliqueZoneDrawSession | null

  /** 写实 / 科技粒子沙盘外观与工程概况导览 */
  visualMode: SandtableVisualMode
  /** AAA 光影材质画质档位：cinematic（AAA 影视）/ high（高画质）/ fast（流畅） */
  renderQuality: RenderQualityPreset
  sandtableBase: boolean
  concreteLook: ConcreteLookOptions
  pileDisplay: PileDisplayOptions
  tourOpen: boolean
  tourHologramActive: boolean
  particleQualityTier: ParticleQualityTier
  /** 三态连播（写实 → 概况 → 粒子） */
  triModePlay: boolean
  triModeStage: 'real' | 'overview' | 'particle' | null
  appearanceOpen: boolean
  /** 侧边栏折叠状态与自由拖拽尺寸（自动持久化，拒绝死板固定大小） */
  leftPanelOpen: boolean
  rightPanelOpen: boolean
  leftPanelWidth: number
  rightPanelWidth: number
  timelineExpanded: boolean
  timelineHeight: number

  select: (id: string | null) => void
  setSelectedIds: (ids: string[]) => void
  applySelection: (hitIds: string[], op: 'replace' | 'add' | 'subtract' | 'toggle') => void
  selectAllMeshes: () => number
  setTool: (tool: ToolId) => void
  setTransformSpace: (space: TransformSpace) => void
  toggleTransformSpace: () => void
  setSnap: (snap: number) => void
  cycleSnap: () => void
  setPlaceMode: (enabled: boolean) => void
  setFps: (fps: number) => void
  setProjection: (projection: 'perspective' | 'orthographic') => void
  toggleAnnotations: () => void
  setAnnotationScale: (scale: number) => void
  toggleHighlightZones: () => void
  toggleCameras: () => void
  setZoneDrawMode: (mode: ZoneDrawMode) => void
  startChildZoneDraw: (parentZoneId: string, shape: 'rect' | 'polygon') => void
  setZoneDrawState: (state: ZoneDrawState) => void
  openZonePopover: (id: string, anchor?: { x: number; y: number }) => void
  closeZonePopover: () => void
  openCalloutPopover: (id: string, anchor?: { x: number; y: number }) => void
  closeCalloutPopover: () => void
  toggleClip: () => void
  setClipAxis: (axis: 'x' | 'y' | 'z') => void
  cycleClipAxis: () => void
  setClipPosition: (position: number) => void
  flipClip: () => void
  toggleVisible: (id: string) => void
  enterCamera: (id: string, opts?: { lockToView?: boolean }) => void
  exitCamera: () => void
  setCameraLockToView: (locked: boolean) => void
  toggleViewfinder: () => void
  undo: () => void
  redo: () => void
  notify: (text: string) => void
  dismissToast: () => void
  reload: () => void

  setTime: (time: number) => void
  seek: (time: number) => void
  togglePlay: () => void
  setPlaying: (playing: boolean) => void
  setSpeed: (speed: number) => void
  setFollowCamera: (follow: boolean) => void
  stepFrames: (direction: 1 | -1, fps?: number) => void
  selectAnimation: (id: string) => void
  openExport: (tab: ExportTab) => void
  closeExport: () => void
  setModelExportOpen: (open: boolean) => void
  setComponentPickerOpen: (open: boolean) => void
  setPluginOpen: (open: boolean) => void
  setRightTab: (tab: RightPanelTab) => void
  openObliqueImport: (initialPath?: string | null) => void
  closeObliqueImport: () => void
  setActiveObliqueLayerId: (id: string | null) => void
  startObliqueCalibration: (layerId: string) => void
  recordObliqueCalibrationObliquePoint: (pt: [number, number, number]) => void
  recordObliqueCalibrationModelPoint: (pt: [number, number, number]) => void
  removeObliqueCalibrationPair: (index: number) => void
  cancelObliqueCalibration: () => void
  startObliqueZoneDraw: (session: Omit<ObliqueZoneDrawSession, 'pointsXZ'>) => void
  appendObliqueZonePoint: (ptXZ: [number, number]) => void
  undoObliqueZonePoint: () => void
  cancelObliqueZoneDraw: () => void
  setVisualMode: (mode: SandtableVisualMode, persist?: boolean) => void
  setRenderQuality: (quality: RenderQualityPreset, persist?: boolean) => void
  setSandtableBase: (show: boolean) => void
  setConcreteLook: (patch: Partial<ConcreteLookOptions>) => void
  resetConcreteLook: () => void
  setPileDisplay: (patch: Partial<PileDisplayOptions>) => void
  setTourOpen: (open: boolean) => void
  setTourHologramActive: (active: boolean) => void
  setParticleQualityTier: (tier: ParticleQualityTier) => void
  setTriModePlay: (play: boolean) => void
  setTriModeStage: (stage: 'real' | 'overview' | 'particle' | null) => void
  setAppearanceOpen: (open: boolean) => void
  toggleLeftPanel: () => void
  toggleRightPanel: () => void
  toggleImmersive: () => void
  setLeftPanelWidth: (width: number) => void
  setRightPanelWidth: (width: number) => void
  setTimelineExpanded: (expanded: boolean) => void
  toggleTimelineExpanded: () => void
  setTimelineHeight: (height: number) => void
  setAutoKeyframe: (enabled: boolean) => void
  toggleAutoKeyframe: () => void
}

let toastSeq = 1

function readTimeline(preferredId?: string | null): {
  id: string | null
  name: string
  duration: number
  loop: boolean
  marks: number[]
  options: AnimationOptionView[]
} {
  const options = listAnimationOptions()
  const anim = (preferredId ? sceneApi.getAnimation(preferredId as AnimationId) : null) ?? sceneApi.listAnimations()[0]
  if (!anim) {
    return { id: null, name: '未创建动画', duration: 10, loop: false, marks: [], options }
  }
  return {
    id: anim.id as string,
    name: anim.name,
    duration: anim.duration,
    loop: anim.loop,
    marks: keyframeTimes(anim.keyframes),
    options,
  }
}

const initialTimeline = readTimeline()
setSceneAnimation(initialTimeline.id)
setSceneTime(0)

const initialNodes = buildNodes()

const initialSelectedId = initialNodes.find((n) => n.componentType === 'boxGirder')?.id ?? null
setSceneSelectedIds(initialSelectedId ? [initialSelectedId] : [])
setSceneHighlightZonesVisible(true)

const initialAnnotationScale = (() => {
  try {
    const v = Number(localStorage.getItem('bimvz/annotationScale'))
    return Number.isFinite(v) && v >= 0.4 && v <= 3.0 ? v : 1.0
  } catch {
    return 1.0
  }
})()
setSceneAnnotationScale(initialAnnotationScale)

/**
 * 状态源：UI 状态 + 场景视图快照。
 * 场景本身归 sceneApi，这里只存给 React 看的只读快照。
 */
export const useWorkbench = create<WorkbenchState>((set, get) => ({
  nodes: initialNodes,
  rootIds: buildRootIds(),
  selectedId: initialSelectedId,
  selectedIds: initialSelectedId ? [initialSelectedId] : [],
  tool: 'select',
  transformSpace: 'world',
  snap: 0,
  placeMode: false,
  fps: 0,
  toast: null,

  sceneName: sceneMeta.name,
  counts: sceneCounts(),
  dirty: sceneApi.isDirty(),
  revision: 0,
  activeCamera: null,
  cameraLockToView: false,
  viewfinderVisible: false,
  projection: 'perspective',
  annotationsVisible: true,
  annotationScale: initialAnnotationScale,
  highlightZonesVisible: true,
  camerasVisible: true,
  clip: { enabled: false, axis: 'y', position: 6, flipped: false },
  zoneDrawMode: 'none',
  zoneDrawState: { mode: 'none', vertexCount: 0, drawing: false },
  pendingParentZoneId: null,
  editingZonePopover: null,
  editingCalloutPopover: null,

  time: 0,
  duration: initialTimeline.duration,
  animationId: initialTimeline.id,
  animationName: initialTimeline.name,
  animationOptions: initialTimeline.options,
  loop: initialTimeline.loop,
  keyframeTimes: initialTimeline.marks,
  playing: false,
  speed: 1,
  followCamera: true,
  autoKeyframe: true,

  exportTab: null,
  modelExportOpen: false,
  componentPickerOpen: false,
  pluginOpen: false,

  rightTab: 'inspector',
  obliqueImportOpen: false,
  obliqueImportInitialPath: null,
  activeObliqueLayerId: null,
  obliqueCalibration: null,
  obliqueZoneDraw: null,

  visualMode: (() => {
    try {
      return localStorage.getItem('bimvz/visualMode') === 'particle' ? 'particle' : 'real'
    } catch {
      return 'real'
    }
  })(),
  renderQuality: (() => {
    try {
      const saved = localStorage.getItem('bimvz/renderQuality')
      if (saved === 'high' || saved === 'fast' || saved === 'cinematic') return saved
      // 首次启动默认先用稳健「高画质」，视口挂载后立即按真实显卡检测结果自动落位（低配→流畅 / 独显→AAA 影视）
      return 'high'
    } catch {
      return 'high'
    }
  })(),
  sandtableBase: true,
  concreteLook: { enabled: false, tint: '#bdbbb6', brightness: 1 },
  pileDisplay: { mode: 'real', maxLength: 8 },
  tourOpen: false,
  tourHologramActive: false,
  particleQualityTier: 'high',
  triModePlay: false,
  triModeStage: null,
  appearanceOpen: false,
  leftPanelOpen: true,
  rightPanelOpen: true,
  leftPanelWidth: (() => {
    try {
      const v = Number(localStorage.getItem('bimvz/leftPanelWidth'))
      return Number.isFinite(v) && v >= 180 && v <= 480 ? v : 248
    } catch {
      return 248
    }
  })(),
  rightPanelWidth: (() => {
    try {
      const v = Number(localStorage.getItem('bimvz/rightPanelWidth'))
      return Number.isFinite(v) && v >= 220 && v <= 480 ? v : 292
    } catch {
      return 292
    }
  })(),
  timelineExpanded: false,
  timelineHeight: (() => {
    try {
      const v = Number(localStorage.getItem('bimvz/timelineHeight'))
      return Number.isFinite(v) && v >= 180 && v <= 600 ? v : 300
    } catch {
      return 300
    }
  })(),

  select: (id) => {
    const resolved = resolveWholeModelId(id)
    const next = resolved ? [resolved] : []
    setSceneSelectedIds(next)
    set({ selectedId: resolved, selectedIds: next })
  },
  setSelectedIds: (ids) => {
    const uniq = resolveWholeModelIds(ids)
    setSceneSelectedIds(uniq)
    set({ selectedIds: uniq, selectedId: uniq[0] ?? null })
  },
  applySelection: (hitIds, op) =>
    set((s) => {
      const normalizedHits = resolveWholeModelIds(hitIds)
      const cur = s.selectedIds
      let next: string[]
      if (op === 'replace') {
        next = normalizedHits
      } else if (op === 'add') {
        next = Array.from(new Set([...cur, ...normalizedHits]))
      } else if (op === 'subtract') {
        const drop = new Set(normalizedHits)
        next = cur.filter((id) => !drop.has(id))
      } else {
        // toggle（Ctrl+单击）
        const setCur = new Set(cur)
        for (const id of normalizedHits) {
          if (setCur.has(id)) setCur.delete(id)
          else setCur.add(id)
        }
        next = Array.from(setCur)
      }
      setSceneSelectedIds(next)
      return { selectedIds: next, selectedId: next[0] ?? null }
    }),
  selectAllMeshes: () => {
    const ids = get()
      .nodes.filter((n) => (n.kind === 'mesh' || n.isWholeModel) && n.visible)
      .map((n) => n.id)
    setSceneSelectedIds(ids)
    set({ selectedIds: ids, selectedId: ids[0] ?? null })
    return ids.length
  },
  setTool: (tool) => {
    if (tool !== 'select') {
      const ids = get().selectedIds
      const idSet = new Set(ids)
      const selectedNodes = get().nodes.filter((n) => idSet.has(n.id))
      const hasTransformable = selectedNodes.some(
        (n) =>
          n.kind === 'mesh' ||
          n.isWholeModel ||
          (tool === 'move' && (n.kind === 'camera' || n.isTextIndicator))
      )
      if (!hasTransformable) {
        get().notify('先在场景或大纲里选中构件/整体模型（或选中机位/文字指示用移动 W 拖放位置）。')
      }
    }
    set((s) =>
      s.zoneDrawMode !== 'none' || s.placeMode
        ? {
            tool,
            placeMode: false,
            zoneDrawMode: 'none',
            zoneDrawState: { mode: 'none', vertexCount: 0, drawing: false },
            pendingParentZoneId: null,
          }
        : { tool }
    )
  },
  setTransformSpace: (space) => set({ transformSpace: space }),
  toggleTransformSpace: () => set((s) => ({ transformSpace: s.transformSpace === 'world' ? 'local' : 'world' })),
  setSnap: (snap) => set({ snap: Number.isFinite(snap) && snap > 0 ? snap : 0 }),
  cycleSnap: () =>
    set((s) => ({
      snap: s.snap === 0 ? 0.05 : s.snap === 0.05 ? 0.1 : s.snap === 0.1 ? 0.5 : s.snap === 0.5 ? 1 : 0,
    })),
  setPlaceMode: (enabled) => {
    if (enabled) {
      const ids = get().selectedIds
      if (ids.length === 0) {
        get().notify('先在场景或大纲里选中要移动的构件/设备/机位，再开启「点哪移哪」。')
        return
      }
      set({
        placeMode: true,
        zoneDrawMode: 'none',
        zoneDrawState: { mode: 'none', vertexCount: 0, drawing: false },
        pendingParentZoneId: null,
      })
      return
    }
    set({ placeMode: false })
  },
  setFps: (fps) => set({ fps }),
  setProjection: (projection) => set({ projection }),
  toggleAnnotations: () => set((s) => ({ annotationsVisible: !s.annotationsVisible, revision: s.revision + 1 })),
  setAnnotationScale: (scale) => {
    const clamped = Math.round(Math.max(0.4, Math.min(3.0, Number.isFinite(scale) ? scale : 1.0)) * 100) / 100
    setSceneAnnotationScale(clamped)
    try {
      localStorage.setItem('bimvz/annotationScale', String(clamped))
    } catch {
      /* ignore */
    }
    set((s) => ({ annotationScale: clamped, revision: s.revision + 1 }))
  },
  toggleHighlightZones: () =>
    set((s) => {
      const next = !s.highlightZonesVisible
      setSceneHighlightZonesVisible(next)
      return { highlightZonesVisible: next, revision: s.revision + 1 }
    }),
  toggleCameras: () => set((s) => ({ camerasVisible: !s.camerasVisible, revision: s.revision + 1 })),
  setZoneDrawMode: (mode) =>
    set((s) => ({
      zoneDrawMode: mode,
      zoneDrawState: { mode, vertexCount: 0, drawing: false },
      ...(mode === 'none'
        ? { pendingParentZoneId: null }
        : { editingZonePopover: null, editingCalloutPopover: null, tool: 'select' as ToolId }),
      // 荧光高亮绘制时自动开启高亮图层；文字指示绘制时自动开启标注图层
      ...(mode === 'rect' || mode === 'polygon'
        ? !s.highlightZonesVisible
          ? (() => {
              setSceneHighlightZonesVisible(true)
              return { highlightZonesVisible: true, revision: s.revision + 1 }
            })()
          : {}
        : mode === 'callout' && !s.annotationsVisible
          ? { annotationsVisible: true, revision: s.revision + 1 }
          : {}),
    })),
  startChildZoneDraw: (parentZoneId, shape) =>
    set((s) => ({
      zoneDrawMode: shape,
      zoneDrawState: { mode: shape, vertexCount: 0, drawing: false },
      pendingParentZoneId: parentZoneId,
      editingZonePopover: null,
      editingCalloutPopover: null,
      tool: 'select' as ToolId,
      ...(!s.highlightZonesVisible
        ? (() => {
            setSceneHighlightZonesVisible(true)
            return { highlightZonesVisible: true, revision: s.revision + 1 }
          })()
        : {}),
    })),
  setZoneDrawState: (state) =>
    set((s) => ({
      zoneDrawState: state,
      zoneDrawMode: state.mode,
      ...(state.mode !== 'none' && (s.editingZonePopover || s.editingCalloutPopover)
        ? { editingZonePopover: null, editingCalloutPopover: null }
        : {}),
    })),
  openZonePopover: (id, anchor) => set({ editingZonePopover: { id, anchor }, editingCalloutPopover: null }),
  closeZonePopover: () => set({ editingZonePopover: null }),
  openCalloutPopover: (id, anchor) => set({ editingCalloutPopover: { id, anchor }, editingZonePopover: null }),
  closeCalloutPopover: () => set({ editingCalloutPopover: null }),
  toggleClip: () =>
    set((s) => {
      const next: ClipPlaneSpec = { ...s.clip, enabled: !s.clip.enabled }
      setSceneClip(next)
      return { clip: next, revision: s.revision + 1 }
    }),
  setClipAxis: (axis) =>
    set((s) => {
      const next: ClipPlaneSpec = { ...s.clip, axis, enabled: true }
      setSceneClip(next)
      return { clip: next, revision: s.revision + 1 }
    }),
  cycleClipAxis: () =>
    set((s) => {
      const axis = s.clip.axis === 'x' ? 'y' : s.clip.axis === 'y' ? 'z' : 'x'
      const next: ClipPlaneSpec = { ...s.clip, axis, enabled: true }
      setSceneClip(next)
      return { clip: next, revision: s.revision + 1 }
    }),
  setClipPosition: (position) =>
    set((s) => {
      const next: ClipPlaneSpec = { ...s.clip, position }
      setSceneClip(next)
      return { clip: next, revision: s.revision + 1 }
    }),
  flipClip: () =>
    set((s) => {
      const next: ClipPlaneSpec = { ...s.clip, flipped: !s.clip.flipped }
      setSceneClip(next)
      return { clip: next, revision: s.revision + 1 }
    }),

  toggleVisible: (id) => {
    const obj = sceneApi.getObject(id as never)
    if (!obj) return
    sceneApi.updateObject(id as never, { visible: !obj.visible })
    set((s) => ({ revision: s.revision + 1 }))
  },

  enterCamera: (id, opts) => {
    if (!cameraViewOf(id)) return
    const obj = sceneApi.getObject(id as never)
    setActiveCamera(id)
    // 手动进入机位默认开启「拖动调机位」（不再碰鼠标就弹退）；动画跟拍传入 lockToView: false
    const lockToView = opts?.lockToView ?? true
    set((s) => ({
      activeCamera: { objectId: id, name: obj?.name ?? '机位' },
      cameraLockToView: lockToView,
      revision: s.revision + 1,
    }))
  },

  exitCamera: () => {
    setActiveCamera(null)
    set((s) => ({ activeCamera: null, cameraLockToView: false, revision: s.revision + 1 }))
  },

  setCameraLockToView: (locked) => set({ cameraLockToView: locked }),

  toggleViewfinder: () => set((s) => ({ viewfinderVisible: !s.viewfinderVisible })),

  undo: () => {
    if (!sceneApi.canUndo()) return
    sceneApi.undo()
    set((s) => ({ revision: s.revision + 1 }))
  },

  redo: () => {
    if (!sceneApi.canRedo()) return
    sceneApi.redo()
    set((s) => ({ revision: s.revision + 1 }))
  },

  setTime: (time) => {
    const t = clampTime(time, get().duration)
    setSceneTime(t)
    set({ time: t })
  },

  seek: (time) => {
    const t = clampTime(time, get().duration)
    setSceneTime(t)
    set({ time: t, playing: false })
  },

  togglePlay: () => {
    const s = get()
    if (s.playing) {
      set({ playing: false })
      return
    }
    const lastKfTime = s.keyframeTimes.length > 0 ? s.keyframeTimes[s.keyframeTimes.length - 1]! : 0
    const atTail =
      (!s.loop && s.time >= s.duration - 0.05) ||
      (s.keyframeTimes.length >= 2 && lastKfTime > 0 && s.time >= lastKfTime - 0.05)
    const start = atTail ? 0 : s.time
    setSceneTime(start)
    // 若动画带有相机轨道且开启「跟随镜头」，开播自动切入动画机位，用户点 ▶ 立刻看到镜头动起来！
    if (s.followCamera && s.animationId) {
      const camObjId = primaryCameraObjectOfAnimation(s.animationId)
      if (camObjId && s.activeCamera?.objectId !== camObjId) {
        s.enterCamera(camObjId, { lockToView: false })
      } else if (camObjId && s.cameraLockToView) {
        set({ cameraLockToView: false })
      }
    }
    set({ playing: true, time: start })
  },

  setPlaying: (playing) => set({ playing }),

  setSpeed: (speed) => set({ speed }),

  setFollowCamera: (follow) => set({ followCamera: follow }),

  stepFrames: (direction, fps = 30) => {
    const t = stepTime(get().time, direction, fps, get().duration)
    setSceneTime(t)
    set({ time: t, playing: false })
  },

  selectAnimation: (id) => {
    const anim = sceneApi.getAnimation(id as AnimationId)
    if (!anim) return
    const prev = get()
    const switching = prev.animationId !== id
    const t = switching ? 0 : clampTime(prev.time, anim.duration)
    // 切换不同动画时若仍锁在上一条动画的机位里，自动释放避免镜头错位
    let nextActiveCamera = prev.activeCamera
    if (switching && prev.activeCamera) {
      const prevAnimCam = primaryCameraObjectOfAnimation(prev.animationId)
      const nextAnimCam = primaryCameraObjectOfAnimation(id)
      if (prevAnimCam && prev.activeCamera.objectId === prevAnimCam && prevAnimCam !== nextAnimCam) {
        setActiveCamera(null)
        nextActiveCamera = null
      }
    }
    setSceneAnimation(id)
    setSceneTime(t)
    set((s) => ({
      animationId: id,
      animationName: anim.name,
      duration: anim.duration,
      loop: anim.loop,
      keyframeTimes: keyframeTimes(anim.keyframes),
      time: t,
      playing: false,
      activeCamera: nextActiveCamera,
      revision: s.revision + 1,
    }))
  },

  openExport: (tab) => set({ exportTab: tab, playing: false }),
  closeExport: () => set({ exportTab: null }),
  setModelExportOpen: (open) => set((s) => ({ modelExportOpen: open, playing: open ? false : s.playing })),
  setComponentPickerOpen: (open) => set({ componentPickerOpen: open }),
  setPluginOpen: (open) => set({ pluginOpen: open }),
  setVisualMode: (mode, persist = true) => {
    if (persist) {
      try {
        localStorage.setItem('bimvz/visualMode', mode)
      } catch {
        /* ignore */
      }
    }
    set((s) => ({
      visualMode: mode,
      // 全息与粒子严格互斥：切到粒子模式自动清全息状态
      tourHologramActive: mode === 'particle' ? false : s.tourHologramActive,
      particleQualityTier: mode === 'particle' ? s.particleQualityTier : 'high',
    }))
  },
  setRenderQuality: (quality, persist = true) => {
    if (persist) {
      try {
        localStorage.setItem('bimvz/renderQuality', quality)
      } catch {
        /* ignore */
      }
    }
    set({ renderQuality: quality })
  },
  setSandtableBase: (show) => set({ sandtableBase: show }),
  setConcreteLook: (patch) => set((s) => ({ concreteLook: { ...s.concreteLook, ...patch } })),
  resetConcreteLook: () => set({ concreteLook: { enabled: false, tint: '#bdbbb6', brightness: 1 } }),
  setPileDisplay: (patch) => set((s) => ({ pileDisplay: { ...s.pileDisplay, ...patch } })),
  setTourOpen: (open) =>
    set((s) => {
      if (open === s.tourOpen) return s
      if (open) {
        return {
          tourOpen: true,
          leftPanelOpen: false,
          rightPanelOpen: false,
        }
      }
      return {
        tourOpen: false,
        tourHologramActive: false,
        leftPanelOpen: true,
        rightPanelOpen: true,
      }
    }),
  setTourHologramActive: (active) => set({ tourHologramActive: active }),
  setParticleQualityTier: (tier) => set({ particleQualityTier: tier }),
  setTriModePlay: (play) =>
    set((s) => ({
      triModePlay: play,
      triModeStage: play ? (s.triModeStage ?? 'real') : null,
    })),
  setTriModeStage: (stage) => set({ triModeStage: stage }),
  setAppearanceOpen: (open) => set({ appearanceOpen: open }),
  toggleLeftPanel: () => set((s) => ({ leftPanelOpen: !s.leftPanelOpen })),
  toggleRightPanel: () => set((s) => ({ rightPanelOpen: !s.rightPanelOpen })),
  toggleImmersive: () =>
    set((s) => {
      const anyOpen = s.leftPanelOpen || s.rightPanelOpen
      return { leftPanelOpen: !anyOpen, rightPanelOpen: !anyOpen }
    }),
  setLeftPanelWidth: (width) => {
    const clamped = Math.round(Math.max(180, Math.min(480, width)))
    try {
      localStorage.setItem('bimvz/leftPanelWidth', String(clamped))
    } catch {
      /* ignore */
    }
    set({ leftPanelWidth: clamped })
  },
  setRightPanelWidth: (width) => {
    const clamped = Math.round(Math.max(220, Math.min(480, width)))
    try {
      localStorage.setItem('bimvz/rightPanelWidth', String(clamped))
    } catch {
      /* ignore */
    }
    set({ rightPanelWidth: clamped })
  },
  setTimelineExpanded: (expanded) => {
    setSceneTimelineExpanded(expanded)
    set({ timelineExpanded: expanded })
  },
  toggleTimelineExpanded: () =>
    set((s) => {
      const next = !s.timelineExpanded
      setSceneTimelineExpanded(next)
      return { timelineExpanded: next }
    }),
  setAutoKeyframe: (enabled) => {
    setSceneAutoKeyframe(enabled)
    set({ autoKeyframe: enabled })
  },
  toggleAutoKeyframe: () =>
    set((s) => {
      const next = !s.autoKeyframe
      setSceneAutoKeyframe(next)
      return { autoKeyframe: next }
    }),
  setTimelineHeight: (height) => {
    const clamped = Math.round(Math.max(180, Math.min(600, height)))
    try {
      localStorage.setItem('bimvz/timelineHeight', String(clamped))
    } catch {
      /* ignore */
    }
    set({ timelineHeight: clamped })
  },

  notify: (text) => set({ toast: { id: toastSeq++, text } }),
  dismissToast: () => set({ toast: null }),

  setRightTab: (tab) =>
    set((s) => ({
      rightTab: tab,
      rightPanelOpen: tab === 'oblique' ? true : s.rightPanelOpen,
    })),
  openObliqueImport: (initialPath = null) =>
    set({
      obliqueImportOpen: true,
      obliqueImportInitialPath: initialPath ?? null,
    }),
  closeObliqueImport: () =>
    set({
      obliqueImportOpen: false,
      obliqueImportInitialPath: null,
    }),
  setActiveObliqueLayerId: (id) => set({ activeObliqueLayerId: id }),

  startObliqueCalibration: (layerId) =>
    set({
      obliqueZoneDraw: null,
      zoneDrawMode: 'none',
      obliqueCalibration: {
        layerId,
        stage: 'pick-oblique',
        pendingObliquePoint: null,
        pairs: [],
      },
    }),
  recordObliqueCalibrationObliquePoint: (pt) =>
    set((s) => {
      if (!s.obliqueCalibration) return s
      return {
        obliqueCalibration: {
          ...s.obliqueCalibration,
          stage: 'pick-model',
          pendingObliquePoint: pt,
        },
      }
    }),
  recordObliqueCalibrationModelPoint: (pt) =>
    set((s) => {
      if (!s.obliqueCalibration || !s.obliqueCalibration.pendingObliquePoint) return s
      return {
        obliqueCalibration: {
          ...s.obliqueCalibration,
          stage: 'pick-oblique',
          pendingObliquePoint: null,
          pairs: [
            ...s.obliqueCalibration.pairs,
            {
              obliquePoint: s.obliqueCalibration.pendingObliquePoint,
              modelPoint: pt,
            },
          ],
        },
      }
    }),
  removeObliqueCalibrationPair: (index) =>
    set((s) => {
      if (!s.obliqueCalibration) return s
      return {
        obliqueCalibration: {
          ...s.obliqueCalibration,
          pairs: s.obliqueCalibration.pairs.filter((_, i) => i !== index),
        },
      }
    }),
  cancelObliqueCalibration: () => set({ obliqueCalibration: null }),

  startObliqueZoneDraw: (session) =>
    set({
      obliqueCalibration: null,
      zoneDrawMode: 'none',
      obliqueZoneDraw: {
        ...session,
        pointsXZ: [],
      },
    }),
  appendObliqueZonePoint: (ptXZ) =>
    set((s) => {
      if (!s.obliqueZoneDraw) return s
      return {
        obliqueZoneDraw: {
          ...s.obliqueZoneDraw,
          pointsXZ: [...s.obliqueZoneDraw.pointsXZ, ptXZ],
        },
      }
    }),
  undoObliqueZonePoint: () =>
    set((s) => {
      if (!s.obliqueZoneDraw) return s
      return {
        obliqueZoneDraw: {
          ...s.obliqueZoneDraw,
          pointsXZ: s.obliqueZoneDraw.pointsXZ.slice(0, -1),
        },
      }
    }),
  cancelObliqueZoneDraw: () => set({ obliqueZoneDraw: null }),

  reload: () => {
    const meta = readTimeline(get().animationId)
    setSceneAnimation(meta.id)
    const t = clampTime(get().time, meta.duration)
    setSceneTime(t)
    set((s) => {
      const nodes = buildNodes()
      const validSet = new Set(nodes.map((n) => n.id))
      const selectedIds = s.selectedIds.filter((id) => validSet.has(id))
      const selectedId =
        s.selectedId && validSet.has(s.selectedId) ? s.selectedId : selectedIds[0] ?? null
      const finalSelectedIds = selectedIds.length > 0 ? selectedIds : selectedId ? [selectedId] : []
      setSceneSelectedIds(finalSelectedIds)
      const activeCamera =
        s.activeCamera && nodes.some((n) => n.id === s.activeCamera?.objectId) ? s.activeCamera : null
      const editingZonePopover =
        s.editingZonePopover && validSet.has(s.editingZonePopover.id) ? s.editingZonePopover : null
      return {
        nodes,
        rootIds: buildRootIds(),
        selectedId,
        selectedIds: finalSelectedIds,
        activeCamera,
        editingZonePopover,
        counts: sceneCounts(),
        dirty: sceneApi.isDirty(),
        sceneName: sceneApi.getDocument().meta.name,
        revision: s.revision + 1,
        duration: meta.duration,
        animationId: meta.id,
        animationName: meta.name,
        animationOptions: meta.options,
        loop: meta.loop,
        keyframeTimes: meta.marks,
        time: t,
      }
    })
  },
}))

/** 当前选中的节点，不存在则为 null */
export function useSelectedNode(): SceneNodeView | null {
  return useWorkbench((s) => (s.selectedId ? s.nodes.find((n) => n.id === s.selectedId) ?? null : null))
}
