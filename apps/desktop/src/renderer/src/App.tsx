import { useEffect, useMemo, useRef, useState, useCallback, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react'
import type { ComponentKind } from '@bimvz/core-types'
import type { UnitChoice } from '@bimvz/plugin-dwg'
import { AtmospherePanel, InspectorPanel, MaterialPanel, OutlinePanel } from '@bimvz/panels'
import Toolbar from './components/Toolbar'
import Viewport from './components/Viewport'
import TimelineBar from './components/TimelineBar'
import StatusBar from './components/StatusBar'
import Toast from './components/Toast'
import ExportDialog from './components/ExportDialog'
import ModelExportDialog from './components/ModelExportDialog'
import ComponentPicker from './components/ComponentPicker'
import PluginDialog from './components/PluginDialog'
import DrawingImportDialog from './components/DrawingImportDialog'
import ModelImportDialog from './components/ModelImportDialog'
import ElevationDialog from './components/ElevationDialog'
import ObliqueImportDialog from './components/ObliqueImportDialog'
import ObliqueControlPanel from './components/ObliqueControlPanel'
import { useSelectedNode, useWorkbench } from './store'
import {
  addCamera,
  addComponent,
  addLight,
  applyAtmospherePreset,
  applyBatchTransformDelta,
  applyCameraPreset,
  assignMaterialToObject,
  assignMaterialToObjects,
  atmospherePresetViews,
  atmosphereView,
  autoCategorizeSceneObjects,
  cameraDataOf,
  cameraPresetViews,
  createDimensionForBox,
  createHeightDimensionForBox,
  createLeaderForBox,
  createMaterial,
  createTextCalloutForBox,
  defaultMaterialId,
  deleteMaterial,
  deleteObject,
  deleteObjectsBatch,
  duplicateObject,
  duplicateObjectsBatch,
  findAutoSaveCandidate,
  getObliqueLayers,
  highlightZoneCameraFocusOf,
  highlightZoneViewOf,
  isolateObject,
  isolateObjectsBatch,
  LIBRARY_COMPONENTS,
  lightDataOf,
  listMaterialViews,
  materialIdOfObject,
  newScene,
  nudgeSelectedObjects,
  openScene,
  openScenePath,
  patchAtmosphere,
  patchCameraOf,
  patchLightOf,
  patchMaterial,
  patchStructuralOf,
  patchTransform,
  patchTransformRotation,
  pluginHost,
  recoverSceneFromAutoSave,
  renameObject,
  reparentObject,
  saveScene,
  saveSceneAs,
  sceneApi,
  setObjectsLockedBatch,
  setObjectsVisibleBatch,
  showAllObjects,
  structuralDataOf,
  syncStructuralToSamePier,
  textIndicatorViewOf,
  toggleField,
  updateAnnotation,
  updateHighlightZone,
  updateTextIndicator,
  annotationViewOf,
} from './scene'
import { COMMAND_HINTS } from './menuCommands'
import { executeDrawingImport, pickDrawing, type DrawingImportOptions, type DrawingLayerRow, type DrawingSession } from './drawing-import'
import { executeModelImport, parseDroppedModelFile, pickModel, type ModelImportOptions, type ModelSession } from './model-import'
import {
  EQUIPMENT_BLUEPRINTS,
  EQUIPMENT_CATEGORIES,
  insertEquipmentPrefab,
  type EquipmentCategory,
  type EquipmentPrefabId,
} from './equipment-prefabs'
import { resetViewportView, getViewportSurface, frameViewportObjects } from './viewport-bridge'

const LIBRARY_EXTRAS = [
  { id: 'camera', label: '机位' },
  { id: 'light', label: '灯光' },
] as const

const EQUIP_CAT_SHORT: Record<EquipmentCategory, string> = {
  earthmoving: '土方',
  crane: '起重',
  concrete: '混凝土',
  piling: '桩工',
  road: '路面',
  transport: '运输现场',
}

/** 等 React 提交 + 视口重绘两帧，再按新场景包围球取景 */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  })
}

export default function App(): ReactElement {
  const nodes = useWorkbench((s) => s.nodes)
  const rootIds = useWorkbench((s) => s.rootIds)
  const selectedId = useWorkbench((s) => s.selectedId)
  const selectedIds = useWorkbench((s) => s.selectedIds)
  const select = useWorkbench((s) => s.select)
  const setSelectedIds = useWorkbench((s) => s.setSelectedIds)
  const applySelection = useWorkbench((s) => s.applySelection)
  const selectAllMeshes = useWorkbench((s) => s.selectAllMeshes)
  const toggleVisible = useWorkbench((s) => s.toggleVisible)
  const notify = useWorkbench((s) => s.notify)
  const tool = useWorkbench((s) => s.tool)
  const setTool = useWorkbench((s) => s.setTool)
  const placeMode = useWorkbench((s) => s.placeMode)
  const setPlaceMode = useWorkbench((s) => s.setPlaceMode)
  const toggleTransformSpace = useWorkbench((s) => s.toggleTransformSpace)
  const reload = useWorkbench((s) => s.reload)
  const enterCamera = useWorkbench((s) => s.enterCamera)
  const exitCamera = useWorkbench((s) => s.exitCamera)
  const undo = useWorkbench((s) => s.undo)
  const redo = useWorkbench((s) => s.redo)
  const setTime = useWorkbench((s) => s.setTime)
  const setProjection = useWorkbench((s) => s.setProjection)
  const toggleClip = useWorkbench((s) => s.toggleClip)
  const cycleClipAxis = useWorkbench((s) => s.cycleClipAxis)
  const componentPickerOpen = useWorkbench((s) => s.componentPickerOpen)
  const setComponentPickerOpen = useWorkbench((s) => s.setComponentPickerOpen)
  const pluginOpen = useWorkbench((s) => s.pluginOpen)
  const setPluginOpen = useWorkbench((s) => s.setPluginOpen)
  const activeCamera = useWorkbench((s) => s.activeCamera)
  const togglePlay = useWorkbench((s) => s.togglePlay)
  const stepFrames = useWorkbench((s) => s.stepFrames)
  const recoveryChecked = useRef(false)
  /** 图纸翻模时暂停 410 次 object:created 的逐个 reload，结束后只 reload 一次 */
  const drawingImportBusy = useRef(false)
  const openExport = useWorkbench((s) => s.openExport)
  const setModelExportOpen = useWorkbench((s) => s.setModelExportOpen)
  const selected = useSelectedNode()
  const nodesById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])
  const selectedNodes = useMemo(() => {
    if (selectedIds.length === 0) return []
    return selectedIds.map((id) => nodesById.get(id)).filter((n): n is (typeof nodes)[number] => Boolean(n))
  }, [nodesById, selectedIds])
  const revision = useWorkbench((s) => s.revision)
  const visualMode = useWorkbench((s) => s.visualMode)
  const leftPanelOpen = useWorkbench((s) => s.leftPanelOpen)
  const rightPanelOpen = useWorkbench((s) => s.rightPanelOpen)
  const leftPanelWidth = useWorkbench((s) => s.leftPanelWidth)
  const rightPanelWidth = useWorkbench((s) => s.rightPanelWidth)
  const setLeftPanelWidth = useWorkbench((s) => s.setLeftPanelWidth)
  const setRightPanelWidth = useWorkbench((s) => s.setRightPanelWidth)
  const timelineExpanded = useWorkbench((s) => s.timelineExpanded)
  const toggleImmersive = useWorkbench((s) => s.toggleImmersive)
  const zoneDrawMode = useWorkbench((s) => s.zoneDrawMode)
  const zoneDrawState = useWorkbench((s) => s.zoneDrawState)
  const editingZonePopover = useWorkbench((s) => s.editingZonePopover)
  const closeZonePopover = useWorkbench((s) => s.closeZonePopover)
  const editingCalloutPopover = useWorkbench((s) => s.editingCalloutPopover)
  const closeCalloutPopover = useWorkbench((s) => s.closeCalloutPopover)
  const setZoneDrawMode = useWorkbench((s) => s.setZoneDrawMode)
  const startChildZoneDraw = useWorkbench((s) => s.startChildZoneDraw)
  const rightTab = useWorkbench((s) => s.rightTab)
  const setRightTab = useWorkbench((s) => s.setRightTab)
  const obliqueImportOpen = useWorkbench((s) => s.obliqueImportOpen)
  const obliqueImportInitialPath = useWorkbench((s) => s.obliqueImportInitialPath)
  const openObliqueImport = useWorkbench((s) => s.openObliqueImport)
  const closeObliqueImport = useWorkbench((s) => s.closeObliqueImport)

  const [winWidth, setWinWidth] = useState<number>(() => (typeof window !== 'undefined' ? window.innerWidth : 1440))
  const [resizingSide, setResizingSide] = useState<'left' | 'right' | null>(null)
  const [equipQuery, setEquipQuery] = useState('')
  const [equipCategory, setEquipCategory] = useState<'all' | EquipmentCategory>('all')

  const filteredEquipment = useMemo(() => {
    const q = equipQuery.trim().toLowerCase()
    return EQUIPMENT_BLUEPRINTS.filter((bp) => {
      if (equipCategory !== 'all' && bp.category !== equipCategory) return false
      if (!q) return true
      return (
        bp.label.toLowerCase().includes(q) ||
        bp.id.toLowerCase().includes(q) ||
        bp.spec.toLowerCase().includes(q) ||
        bp.categoryLabel.toLowerCase().includes(q) ||
        bp.description.toLowerCase().includes(q)
      )
    })
  }, [equipQuery, equipCategory])

  useEffect(() => {
    const onResize = (): void => setWinWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // 根据窗口实际宽度安全限幅左右侧栏，保证中间 3D 视口始终拥有充足可视与操作空间
  const maxSideBudget = Math.max(360, winWidth - 360)
  const rawLeft = leftPanelOpen ? leftPanelWidth : 0
  const rawRight = rightPanelOpen ? rightPanelWidth : 0
  const sideSum = rawLeft + rawRight
  const sideScale = sideSum > maxSideBudget && sideSum > 0 ? maxSideBudget / sideSum : 1
  const effLeftW = leftPanelOpen ? Math.max(168, Math.round(rawLeft * sideScale)) : 0
  const effRightW = rightPanelOpen ? Math.max(196, Math.round(rawRight * sideScale)) : 0

  const startSideResize = useCallback(
    (side: 'left' | 'right', e: ReactPointerEvent<HTMLDivElement>): void => {
      if (e.button !== 0) return
      e.preventDefault()
      const startX = e.clientX
      const startW = side === 'left' ? leftPanelWidth : rightPanelWidth
      setResizingSide(side)
      const onMove = (ev: PointerEvent): void => {
        const dx = ev.clientX - startX
        if (side === 'left') setLeftPanelWidth(startW + dx)
        else setRightPanelWidth(startW - dx)
      }
      const onUp = (): void => {
        setResizingSide(null)
        window.removeEventListener('pointermove', onMove)
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp, { once: true })
    },
    [leftPanelWidth, rightPanelWidth, setLeftPanelWidth, setRightPanelWidth],
  )

  const [leftTab, setLeftTab] = useState<'outline' | 'library'>('outline')
  const [drawingSession, setDrawingSession] = useState<DrawingSession | null>(null)
  const [modelSession, setModelSession] = useState<ModelSession | null>(null)
  const [dragOverModel, setDragOverModel] = useState(false)
  const obliqueLayerCount = useMemo(() => {
    void revision
    return getObliqueLayers().length
  }, [revision])
  const [elevationDialogOpen, setElevationDialogOpen] = useState(false)
  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(() => defaultMaterialId())
  const materials = useMemo(() => listMaterialViews(), [revision])
  const effectiveMaterialId = materials.some((m) => m.id === selectedMaterialId) ? selectedMaterialId : materials[0]?.id ?? null
  const selectedMaterial = materials.find((m) => m.id === effectiveMaterialId) ?? null
  const selectedCamera = useMemo(() => (selectedId ? cameraDataOf(selectedId) : null), [selectedId, revision])
  const selectedLight = useMemo(() => (selectedId ? lightDataOf(selectedId) : null), [selectedId, revision])
  const selectedStructural = useMemo(() => (selectedId ? structuralDataOf(selectedId) : null), [selectedId, revision])
  const selectedHighlightZone = useMemo(
    () => (selectedId ? highlightZoneViewOf(selectedId) : null),
    [selectedId, revision]
  )
  const selectedTextIndicator = useMemo(
    () => (selectedId ? textIndicatorViewOf(selectedId) : null),
    [selectedId, revision]
  )
  const selectedAnnotation = useMemo(
    () => (selectedId ? annotationViewOf(selectedId) : null),
    [selectedId, revision]
  )
  const cameraPresets = useMemo(() => cameraPresetViews(), [])
  const atmosphere = useMemo(() => atmosphereView(), [revision])
  const atmospherePresets = useMemo(() => atmospherePresetViews(), [])

  /** 打开导出面板；具体的离屏渲染、编码在 ExportDialog 里执行 */
  const runExport = (tab: 'image' | 'video' | 'batch' | 'ppt' = 'image'): void => {
    openExport(tab)
  }

  /** 主进程只选文件并读字节，解析留在渲染进程 */
  const openDrawingImport = useCallback((): void => {
    void (async () => {
      try {
        notify('正在读取 CAD 图纸…')
        const session = await pickDrawing()
        if (!session) {
          notify('已取消图纸导入。')
          return
        }
        setDrawingSession(session)
        notify(`已解析「${session.fileName}」：${session.raw.layers.length} 个图层，${session.raw.entityCount} 个实体。`)
      } catch (e) {
        notify(`图纸读取失败：${(e as Error).message}`)
      }
    })()
  }, [notify])

  /** 一次事务翻模；成功后 reload → 精准框选新翻模构件 → 选中首个结果/编组 → toast */
  const commitDrawingImport = useCallback(
    async (unit: UnitChoice, rows: DrawingLayerRow[], options: DrawingImportOptions): Promise<void> => {
      if (!drawingSession) throw new Error('图纸会话已失效，请重新导入')
      drawingImportBusy.current = true
      try {
        const execution = executeDrawingImport(drawingSession.raw, unit, rows, options)
        if (!execution.objects.length) {
          throw new Error('没有生成任何构件：检查图层勾选、类型和单位')
        }

        reload()
        select(execution.objects[0] ?? execution.groupId ?? null)
        await nextPaint()
        frameViewportObjects(execution.objects)

        const chained = execution.chainedTotal ? `（含散线串接 ${execution.chainedTotal} 个）` : ''
        const piers = execution.pierGroupCount ? `，按墩分为 ${execution.pierGroupCount} 组` : ''
        const datum = execution.datumOffset !== 0 ? `，已按基准 ${execution.datumOffset.toFixed(2)} m 归零` : ''
        const skipped = execution.result.skipped ? `，${execution.result.skipped} 个退化轮廓跳过` : ''
        const issues = execution.result.issues.length ? `，${execution.result.issues.length} 条提示` : ''
        notify(
          `已从「${drawingSession.fileName}」翻出 ${execution.objects.length} 个构件${chained}${piers}${datum}（${execution.result.ms} ms）${skipped}${issues}；Ctrl+Z 可整批撤销。`
        )
        setDrawingSession(null)
      } finally {
        drawingImportBusy.current = false
      }
    },
    [drawingSession, reload, select, notify]
  )

  /** 打开通用三维模型（GLB/GLTF/OBJ/STL/FBX/PLY） */
  const openModelImport = useCallback((): void => {
    void (async () => {
      try {
        notify('正在读取三维模型…')
        const session = await pickModel()
        if (!session) {
          notify('已取消模型导入。')
          return
        }
        setModelSession(session)
        notify(
          `已解析「${session.fileName}」：${session.parsed.parts.length} 个子构件，${session.parsed.totalTriangles.toLocaleString()} 面。`
        )
      } catch (e) {
        notify(`模型读取失败：${(e as Error).message}`)
      }
    })()
  }, [notify])

  /** 一次事务写入三维模型；成功后刷新大纲并自动推近聚焦 */
  const commitModelImport = useCallback(
    async (options: ModelImportOptions): Promise<void> => {
      if (!modelSession) throw new Error('模型会话已失效，请重新导入')
      drawingImportBusy.current = true
      try {
        const execution = executeModelImport(modelSession.parsed, options)
        reload()
        select(execution.groupId ?? execution.objects[0] ?? null)
        await nextPaint()
        frameViewportObjects(execution.objects)
        notify(
          `已导入「${modelSession.fileName}」：${execution.objects.length} 个网格 · ${execution.triangles.toLocaleString()} 面 · ${execution.materialCount} 个材质；Ctrl+Z 可整批撤销。`
        )
        setModelSession(null)
      } finally {
        drawingImportBusy.current = false
      }
    },
    [modelSession, reload, select, notify]
  )

  // 选对象时，材质页自动跟随该对象当前材质
  useEffect(() => {
    if (!selectedId) return
    const mid = materialIdOfObject(selectedId)
    if (mid) setSelectedMaterialId(mid)
  }, [selectedId])

  const insertLibrary = (kind: ComponentKind, params: Record<string, number>, label: string): void => {
    try {
      const id = addComponent(kind, params, label)
      select(id)
      notify(`已新建「${label}」（严格贴地标高 0），Ctrl+Z 可撤销。`)
    } catch (e) {
      notify(`新建失败：${(e as Error).message}`)
    }
  }

  const insertEquipment = (prefabId: EquipmentPrefabId): void => {
    try {
      const res = insertEquipmentPrefab(prefabId)
      reload()
      select(res.groupId)
      void nextPaint().then(() => frameViewportObjects([res.groupId]))
      const shortSpec = res.blueprint.spec.split('·')[0]?.trim() || res.blueprint.spec
      notify(`已放入整机「${res.blueprint.label}」（${shortSpec}），已组合为整体模型，可直接整体移动/旋转/缩放（Ctrl+Z 可撤销）。`)
    } catch (e) {
      notify(`插入设备失败：${(e as Error).message}`)
    }
  }

  const insertCamera = (): void => {
    try {
      const curView = getViewportSurface()?.getCameraView() ?? null
      const id = addCamera(curView)
      if (!id) return
      select(id)
      setRightTab('inspector')
      notify('已按当前视口所见画面新建机位；双击大纲即可进入并直接拖动微调构图。')
    } catch (e) {
      notify(`新建机位失败：${(e as Error).message}`)
    }
  }

  const insertLight = (): void => {
    try {
      const id = addLight()
      if (!id) return
      select(id)
      setRightTab('inspector')
      notify('已新建平行光，类型/颜色/强度在右侧灯光参数里改。')
    } catch (e) {
      notify(`新建灯光失败：${(e as Error).message}`)
    }
  }

  const duplicateSelected = useCallback((): void => {
    const curIds = useWorkbench.getState().selectedIds
    if (curIds.length > 1) {
      try {
        const created = duplicateObjectsBatch(curIds)
        if (!created.length) {
          notify('所选对象无法复制。')
          return
        }
        setSelectedIds(created)
        reload()
        notify(`已批量复制 ${created.length} 个对象（整体偏移 3 m），Ctrl+Z 可一键撤销。`)
      } catch (e) {
        notify(`批量复制失败：${(e as Error).message}`)
      }
      return
    }
    const curId = curIds[0] ?? useWorkbench.getState().selectedId
    if (!curId) return
    const curNode = useWorkbench.getState().nodes.find((n) => n.id === curId)
    try {
      const id = duplicateObject(curId)
      if (!id) return
      select(id)
      notify(`已复制「${curNode?.name ?? '对象'}」→ 新对象，整体偏移 3 m。`)
    } catch (e) {
      notify(`复制失败：${(e as Error).message}`)
    }
  }, [notify, reload, select, setSelectedIds])

  const focusHighlightZone = useCallback((id: string): boolean => {
    const focus = highlightZoneCameraFocusOf(id)
    const surface = getViewportSurface()
    if (!focus || !surface) return false
    const cur = surface.getCameraView()
    const dx = cur.position[0] - cur.target[0]
    const dy = cur.position[1] - cur.target[1]
    const dz = cur.position[2] - cur.target[2]
    const len = Math.hypot(dx, dy, dz)
    const dir: [number, number, number] =
      len > 1e-3 ? [dx / len, Math.max(0.28, dy / len), dz / len] : [0.64, 0.54, 0.55]
    const dirLen = Math.hypot(dir[0], dir[1], dir[2]) || 1
    const dist = Math.max(18, focus.radius * 2.5)
    surface.flyToCameraView(
      {
        ...cur,
        target: focus.center,
        position: [
          focus.center[0] + (dir[0] / dirLen) * dist,
          focus.center[1] + (dir[1] / dirLen) * dist,
          focus.center[2] + (dir[2] / dirLen) * dist,
        ],
        orthoHeight: cur.projection === 'orthographic' ? Math.max(12, focus.radius * 2.6) : cur.orthoHeight,
      },
      520
    )
    return true
  }, [])

  const deleteSelected = useCallback((): void => {
    const st = useWorkbench.getState()
    const curIds = st.selectedIds
    if (curIds.length > 1) {
      try {
        if (st.editingZonePopover && curIds.includes(st.editingZonePopover.id)) {
          closeZonePopover()
        }
        if (st.editingCalloutPopover && curIds.includes(st.editingCalloutPopover.id)) {
          closeCalloutPopover()
        }
        const n = deleteObjectsBatch(curIds)
        select(null)
        reload()
        notify(n ? `已批量删除 ${n} 个对象，Ctrl+Z 可一键撤销。` : '所选对象已锁定无法删除。')
      } catch (e) {
        notify(`批量删除失败：${(e as Error).message}`)
      }
      return
    }
    const curId = curIds[0] ?? st.selectedId
    if (!curId) return
    const curNode = st.nodes.find((n) => n.id === curId)
    try {
      if (st.editingZonePopover?.id === curId) {
        closeZonePopover()
      }
      if (st.editingCalloutPopover?.id === curId) {
        closeCalloutPopover()
      }
      deleteObject(curId)
      select(null)
      notify(`已删除「${curNode?.name ?? '对象'}」，Ctrl+Z 可撤销。`)
    } catch (e) {
      notify(`删除失败：${(e as Error).message}`)
    }
  }, [closeZonePopover, notify, reload, select])

  const handleReparent = (id: string, parentId: string | null): void => {
    try {
      reparentObject(id, parentId)
      const objName = nodesById.get(id)?.name ?? '对象'
      const parentName = parentId ? nodesById.get(parentId)?.name : null
      notify(parentName ? `已把「${objName}」挂到「${parentName}」下。` : `已把「${objName}」移到根级。`)
    } catch (e) {
      notify(`改父子失败：${(e as Error).message}`)
    }
  }

  const handleAutoGroupScene = useCallback((): void => {
    try {
      const res = autoCategorizeSceneObjects()
      if (res.movedCount === 0) {
        notify('根目录暂无散落对象需要归组，可切换「自动归类」视图总览全场景专业分类。')
        return
      }
      reload()
      notify(
        `大纲自动归类完成：已将 ${res.movedCount} 个散落对象整理到 ${res.groupCount} 个专业编组（Ctrl+Z 可一键撤销）。`
      )
    } catch (e) {
      notify(`自动归类失败：${(e as Error).message}`)
    }
  }, [notify, reload])

  const createNewMaterial = (): void => {
    const name = `材质${materials.length + 1}`
    const id = createMaterial(name)
    setSelectedMaterialId(id)
    setRightTab('material')
    notify(`已新建「${name}」，可改颜色后指定给对象。`)
  }

  const removeMaterial = (id: string): void => {
    const mat = materials.find((m) => m.id === id)
    if (!mat) return
    deleteMaterial(id)
    setSelectedMaterialId(defaultMaterialId())
    notify(`已删除材质「${mat.name}」，原来用它的网格回到新的默认材质。`)
  }

  const handlePatchCamera = (patch: Parameters<typeof patchCameraOf>[1]): void => {
    if (!selectedId) return
    patchCameraOf(selectedId, patch)
  }

  const handleCameraPreset = (presetId: string): void => {
    if (!selectedId) return
    const preset = cameraPresets.find((p) => p.id === presetId)
    applyCameraPreset(selectedId, presetId)
    if (preset) notify(`机位预设「${preset.label}」已应用，按当前场景包围盒重新取景。`)
  }

  const handlePatchLight = (patch: Parameters<typeof patchLightOf>[1]): void => {
    if (!selectedId) return
    patchLightOf(selectedId, patch)
  }

  const handleAtmospherePreset = (id: string): void => {
    const preset = atmospherePresets.find((p) => p.id === id)
    applyAtmospherePreset(id)
    if (preset) notify(`氛围已切换到「${preset.label}」。`)
  }

  // 场景事件 → 界面快照刷新（写操作一律走 sceneApi，界面只读；微任务合并同 tick 内批量事务事件，避免 500 次重复 reload）
  useEffect(() => {
    let reloadQueued = false
    let disposed = false
    const handler = (): void => {
      if (drawingImportBusy.current || reloadQueued) return
      reloadQueued = true
      queueMicrotask(() => {
        reloadQueued = false
        if (!disposed && !drawingImportBusy.current) reload()
      })
    }
    const offs = [
      sceneApi.on('object:created', handler),
      sceneApi.on('object:updated', handler),
      sceneApi.on('object:deleted', handler),
      sceneApi.on('object:reparented', handler),
      sceneApi.on('material:changed', handler),
      sceneApi.on('camera:changed', handler),
      sceneApi.on('light:changed', handler),
      sceneApi.on('document:loaded', handler),
      sceneApi.on('document:dirty', handler),
    ]
    return () => {
      disposed = true
      offs.forEach((off) => off())
    }
  }, [reload])

  // 挂载时强制拉一次最新快照（防止开发期 HMR 留下旧节点）
  useEffect(() => {
    reload()
  }, [reload])

  // 启动时检查命令行/双击关联传入的 .esscene 文件，或上次崩溃留下的 .autosave；只在第一次挂载跑一次
  useEffect(() => {
    if (recoveryChecked.current) return
    recoveryChecked.current = true
    let canceled = false
    void (async () => {
      try {
        const launchScenePath = await window.bimvz.consumePendingSceneFile?.()
        if (launchScenePath && !canceled) {
          await openScenePath(launchScenePath)
          if (canceled) return
          select(null)
          exitCamera()
          setTime(0)
          setProjection('perspective')
          resetViewportView()
          reload()
          notify(`已打开：${launchScenePath.split(/[\\/]/).pop() ?? launchScenePath}`)
          return
        }
      } catch (e) {
        if (!canceled) {
          notify(`打开启动场景失败：${(e as Error).message}`)
        }
        return
      }

      const candidate = await findAutoSaveCandidate()
      if (!candidate || canceled) return
      const choice = await window.bimvz.recoverSceneDialog(candidate.path)
      if (choice === 'recover') {
        try {
          await recoverSceneFromAutoSave(candidate.path)
          if (canceled) return
          select(null)
          exitCamera()
          setTime(0)
          setProjection('perspective')
          resetViewportView()
          notify(`已从自动保存恢复「${candidate.path.split(/[\\/]/).pop() ?? candidate.path}」，记得再保存一次。`)
        } catch (e) {
          notify(`自动保存恢复失败：${(e as Error).message}`)
        }
      } else if (choice === 'open') {
        try {
          await openScenePath(candidate.path)
          if (canceled) return
          select(null)
          exitCamera()
          setTime(0)
          setProjection('perspective')
          resetViewportView()
          notify(`已打开原文件「${candidate.path.split(/[\\/]/).pop() ?? candidate.path}」。`)
        } catch (e) {
          notify(`打开原文件失败：${(e as Error).message}`)
        }
      }
    })()
    return () => {
      canceled = true
    }
  }, [select, exitCamera, setTime, setProjection, reload, notify])

  // 已打开工作台时，在资源管理器双击其他 .esscene 文件直接切换打开
  useEffect(() => {
    const bridge = window.bimvz
    if (!bridge?.onOpenSceneFile) return
    const off = bridge.onOpenSceneFile((filePath: string) => {
      void (async () => {
        if (sceneApi.isDirty()) {
          const ok = await bridge.confirmDiscard()
          if (!ok) return
        }
        await openScenePath(filePath)
        select(null)
        exitCamera()
        setTime(0)
        setProjection('perspective')
        resetViewportView()
        reload()
        notify(`已打开：${filePath.split(/[\\/]/).pop() ?? filePath}`)
      })().catch((e: Error) => notify(`打开失败：${e.message}`))
    })
    return off
  }, [select, exitCamera, setTime, setProjection, reload, notify])

  // 主进程菜单 → 渲染进程
  useEffect(() => {
    const bridge = window.bimvz
    if (!bridge) return
    const off = bridge.onMenuCommand((id: string) => {
      if (id === 'scene.new') {
        void newScene()
          .then((ok) => {
            if (!ok) return
            select(null)
            exitCamera()
            setTime(0)
            setProjection('perspective')
            resetViewportView()
            reload()
            notify('已新建空场景。')
          })
          .catch((e: Error) => notify(`新建失败：${e.message}`))
        return
      }
      if (id === 'scene.open') {
        void openScene()
          .then((path) => {
            if (!path) return
            select(null)
            exitCamera()
            setTime(0)
            setProjection('perspective')
            resetViewportView()
            reload()
            notify(`已打开：${path.split(/[\\/]/).pop() ?? path}`)
          })
          .catch((e: Error) => notify(`打开失败：${e.message}`))
        return
      }
      if (id === 'scene.save') {
        void saveScene()
          .then((path) => {
            if (path) notify(`已保存：${path.split(/[\\/]/).pop() ?? path}`)
          })
          .catch((e: Error) => notify(`保存失败：${e.message}`))
        return
      }
      if (id === 'scene.saveAs') {
        void saveSceneAs()
          .then((path) => {
            if (path) notify(`已另存为：${path.split(/[\\/]/).pop() ?? path}`)
          })
          .catch((e: Error) => notify(`另存为失败：${e.message}`))
        return
      }
      if (id === 'file.importModel') {
        openModelImport()
        return
      }
      if (id === 'file.importDrawing') {
        openDrawingImport()
        return
      }
      if (id === 'file.importOblique') {
        openObliqueImport(null)
        return
      }
      if (id === 'file.exportModel') {
        setModelExportOpen(true)
        return
      }
      if (id === 'app.registerEssSceneAssociation') {
        void bridge
          .registerEssSceneAssociation()
          .then((res) => {
            if (res.ok) {
              notify('已将 .esscene 文件后缀绑定到 BIM 可视化工作台，资源管理器双击即可直接打开。')
            } else {
              notify(`绑定失败：${res.error ?? '未知错误'}`)
            }
          })
          .catch((e: Error) => notify(`绑定失败：${e.message}`))
        return
      }
      if (id === 'view.persp') {
        exitCamera()
        setProjection('perspective')
        notify('已切到透视视图。')
        return
      }
      if (id === 'view.ortho') {
        exitCamera()
        setProjection('orthographic')
        notify('已切到正交视图，取景高度按当前视距换算。')
        return
      }
      if (id === 'view.showAll') {
        const count = showAllObjects()
        notify(count ? `已显示 ${count} 个被隐藏的对象，可用 Ctrl+Z 撤销。` : '所有对象都已显示。')
        return
      }
      if (id === 'view.focusSelected') {
        const curIds = useWorkbench.getState().selectedIds
        if (!curIds.length) {
          frameViewportObjects([])
          notify('未选中对象，已框选全场。')
          return
        }
        if (curIds.length === 1 && focusHighlightZone(curIds[0]!)) {
          return
        }
        frameViewportObjects(curIds)
        return
      }
      if (id === 'view.hideSelected') {
        const curIds = useWorkbench.getState().selectedIds
        if (!curIds.length) {
          notify('先选中对象再隐藏。')
          return
        }
        if (curIds.length > 1) {
          const n = setObjectsVisibleBatch(curIds, false)
          reload()
          notify(n ? `已批量隐藏 ${n} 个对象，Ctrl+Shift+H 全部显示，Ctrl+Z 可撤销。` : '所选对象已隐藏或锁定。')
          return
        }
        toggleVisible(curIds[0]!)
        notify('已切换选中对象可见性，Ctrl+Z 可撤销。')
        return
      }
      if (id === 'view.isolate') {
        const curIds = useWorkbench.getState().selectedIds
        if (!curIds.length) {
          notify('先选中对象再隔离。')
          return
        }
        if (curIds.length > 1) {
          const hidden = isolateObjectsBatch(curIds)
          reload()
          notify(
            hidden
              ? `已隔离 ${curIds.length} 个选中对象（隐藏其余 ${hidden} 个网格），Ctrl+Shift+H 全部显示。`
              : '当前仅这些对象可见。'
          )
          return
        }
        const hidden = isolateObject(curIds[0]!)
        notify(hidden ? `已隔离选中对象（隐藏其余 ${hidden} 个网格），Ctrl+Shift+H 全部显示。` : '当前只有该对象可见。')
        return
      }
      if (id === 'view.toggleClip') {
        toggleClip()
        return
      }
      if (id === 'view.cycleClipAxis') {
        cycleClipAxis()
        return
      }
      if (id === 'edit.deselect') {
        select(null)
        return
      }
      if (id === 'edit.undo') {
        undo()
        return
      }
      if (id === 'edit.redo') {
        redo()
        return
      }
      if (id === 'edit.delete') {
        deleteSelected()
        return
      }
      if (id === 'edit.adjustElevation') {
        if (!selectedId) {
          notify('先在大纲或视口里选中一个对象、墩位组或翻模总组，再调整标高。')
          return
        }
        setElevationDialogOpen(true)
        return
      }
      if (id === 'insert.component') {
        setComponentPickerOpen(true)
        return
      }
      if (id === 'insert.camera') {
        insertCamera()
        return
      }
      if (id === 'insert.sun') {
        insertLight()
        return
      }
      if (id === 'insert.dimension') {
        if (!selectedId) {
          notify('先选中一个网格对象，再插入尺寸标注。')
          return
        }
        const surface = getViewportSurface()
        const box = surface?.getObjectBox(selectedId) ?? null
        const result = createDimensionForBox(selectedId, box)
        if (!result) {
          notify('当前选中对象不是网格，或包围盒为空，无法生成尺寸标注。')
          return
        }
        reload()
        select(result.annotationId)
        notify(`已插入线性尺寸 ${result.length.toFixed(2)} m，标注图层可单独开关。`)
        return
      }
      if (id === 'insert.heightDimension') {
        if (!selectedId) {
          notify('先选中一个网格对象，再插入净高标注。')
          return
        }
        const box = getViewportSurface()?.getObjectBox(selectedId) ?? null
        const result = createHeightDimensionForBox(selectedId, box)
        if (!result) {
          notify('当前选中对象不是网格，或高度为空，无法生成净高标注。')
          return
        }
        reload()
        select(result.annotationId)
        notify(`已插入净高标注 H=${result.length.toFixed(2)} m。`)
        return
      }
      if (id === 'insert.leader') {
        if (!selectedId) {
          setZoneDrawMode('callout')
          notify('已进入三维文字指示模式：点击模型或地面任意位置插入文字指示。')
          return
        }
        const box = getViewportSurface()?.getObjectBox(selectedId) ?? null
        const aid = createLeaderForBox(selectedId, box)
        if (!aid) {
          setZoneDrawMode('callout')
          notify('已进入三维文字指示模式：点击模型或地面任意位置插入文字指示。')
          return
        }
        reload()
        select(aid)
        notify('已插入引线标注，标注图层可单独开关。')
        return
      }
      if (id === 'insert.textCallout') {
        if (!selectedId) {
          setZoneDrawMode('callout')
          notify('已进入三维文字指示模式：点击模型或地面任意位置插入文字指示。')
          return
        }
        const box = getViewportSurface()?.getObjectBox(selectedId) ?? null
        const aid = createTextCalloutForBox(selectedId, box)
        if (!aid) {
          setZoneDrawMode('callout')
          notify('已进入三维文字指示模式：点击模型或地面任意位置插入文字指示。')
          return
        }
        reload()
        select(aid)
        notify('已插入编号文字标注。')
        return
      }
      if (id === 'render.image') {
        runExport('image')
        return
      }
      if (id === 'render.video') {
        runExport('video')
        return
      }
      if (id === 'render.batch') {
        runExport('batch')
        return
      }
      if (id === 'render.pptx') {
        runExport('ppt')
        return
      }
      if (id === 'plugin.manage') {
        setPluginOpen(true)
        return
      }
      if (id === 'plugin.refresh') {
        setPluginOpen(true)
        notify(`插件列表已刷新：${pluginHost.list().length} 个已装载。`)
        return
      }
      if (id === 'help.keys') {
        notify('快捷键：Q 选择 · Ctrl+点击加选 / Shift+点击减选 · Ctrl+A 全选 · W/E/R 移动/旋转/缩放 · F 聚焦选中 · H 隐藏 · Alt+H 隔离 · Ctrl+Shift+H 全部显示 · Esc 取消 · Ctrl+Z/Y 撤销重做 · 空格播放')
        return
      }
      if (id === 'help.about') {
        bridge
          .getAppInfo()
          .then((info) => notify(`${info.name} v${info.version} · Electron ${info.electron} · 场景内核与相机灯光氛围已接线`))
          .catch(() => notify('读取版本失败：检查 src/preload/index.ts 是否被主进程加载。'))
        return
      }
      notify(COMMAND_HINTS[id] ?? `命令 ${id} 还没接线，先在界面上手动操作。`)
    })
    return off
  }, [select, notify, undo, redo, runExport, setModelExportOpen, deleteSelected, insertCamera, insertLight, exitCamera, reload, setTime, setProjection, selectedId, openDrawingImport, openModelImport, openObliqueImport, toggleVisible, toggleClip, cycleClipAxis])

  // 键盘：只接当前真能生效的两个键，其余给提示
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented) return
      const target = e.target
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        return
      }
      if (e.key === 'Escape') {
        if (placeMode) {
          setPlaceMode(false)
          return
        }
        if (editingZonePopover) {
          closeZonePopover()
          return
        }
        if (editingCalloutPopover) {
          closeCalloutPopover()
          return
        }
        if (zoneDrawMode !== 'none') {
          getViewportSurface()?.cancelZoneDraw()
          return
        }
        if (activeCamera) exitCamera()
        else select(null)
        return
      }
      if (e.key === 'Enter' && (zoneDrawMode === 'polygon' || zoneDrawMode === 'road') && zoneDrawState.vertexCount >= 3) {
        e.preventDefault()
        getViewportSurface()?.finishPolygonZone()
        return
      }
      if (e.key === 'Backspace' && (zoneDrawMode === 'polygon' || zoneDrawMode === 'road')) {
        e.preventDefault()
        if (zoneDrawState.vertexCount > 0) {
          getViewportSurface()?.undoPolygonVertex()
        }
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        redo()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        const count = selectAllMeshes()
        notify(count ? `已全选 ${count} 个可见构件（Esc 取消）。` : '当前没有可选的可见构件。')
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        duplicateSelected()
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        deleteSelected()
        return
      }
      if (e.key === ' ') {
        if (target instanceof HTMLButtonElement) return
        e.preventDefault()
        togglePlay()
        return
      }
      // 移动工具下方向键 / PageUp / PageDown 支持按当前视角方向精确微调（默认 0.1m，Shift=1m，Alt=0.01m）
      if (
        tool === 'move' &&
        selectedIds.length > 0 &&
        !e.ctrlKey &&
        !e.metaKey &&
        (e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight' ||
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'PageUp' ||
          e.key === 'PageDown')
      ) {
        e.preventDefault()
        const step = e.shiftKey ? 1 : e.altKey ? 0.01 : 0.1
        let dx = 0
        let dy = 0
        let dz = 0
        if (e.key === 'PageUp') {
          dy = step
        } else if (e.key === 'PageDown') {
          dy = -step
        } else {
          const v = getViewportSurface()?.getCameraView()
          let fx = 0
          let fz = -1
          if (v) {
            const rawFx = v.target[0] - v.position[0]
            const rawFz = v.target[2] - v.position[2]
            const len = Math.hypot(rawFx, rawFz)
            if (len > 1e-4) {
              fx = rawFx / len
              fz = rawFz / len
            }
          }
          // 屏幕右方向 = forward × up = (-fz, fx)
          const rx = -fz
          const rz = fx
          if (e.key === 'ArrowUp') {
            dx = fx * step
            dz = fz * step
          } else if (e.key === 'ArrowDown') {
            dx = -fx * step
            dz = -fz * step
          } else if (e.key === 'ArrowRight') {
            dx = rx * step
            dz = rz * step
          } else if (e.key === 'ArrowLeft') {
            dx = -rx * step
            dz = -rz * step
          }
        }
        const moved = nudgeSelectedObjects(selectedIds, [dx, dy, dz])
        if (moved > 0) reload()
        return
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        stepFrames(e.key === 'ArrowRight' ? 1 : -1, e.shiftKey ? 3 : 30)
        return
      }
      const k = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === 'h') {
        e.preventDefault()
        const count = showAllObjects()
        notify(count ? `已显示 ${count} 个被隐藏的对象。` : '所有对象都已显示。')
        return
      }
      if (e.altKey && k === 'h') {
        e.preventDefault()
        if (selectedIds.length > 1) {
          const hidden = isolateObjectsBatch(selectedIds)
          reload()
          notify(hidden ? `已隔离 ${selectedIds.length} 个选中对象（隐藏其余 ${hidden} 个网格）。` : '当前仅这些对象可见。')
        } else if (selectedId) {
          const hidden = isolateObject(selectedId)
          notify(hidden ? `已隔离选中对象（隐藏其余 ${hidden} 个网格）。` : '当前只有该对象可见。')
        }
        return
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === 'Tab') {
          e.preventDefault()
          toggleImmersive()
          return
        }
        if (k === 'f') {
          e.preventDefault()
          if (selectedIds.length === 1 && selectedId && focusHighlightZone(selectedId)) {
            return
          }
          frameViewportObjects(selectedIds.length > 0 ? selectedIds : [])
          return
        }
        if (k === 'h') {
          if (selectedIds.length > 1) {
            e.preventDefault()
            const n = setObjectsVisibleBatch(selectedIds, false)
            reload()
            notify(n ? `已批量隐藏 ${n} 个构件（Ctrl+Shift+H 全部显示）。` : '选中对象已隐藏或锁定。')
          } else if (selectedId) {
            e.preventDefault()
            toggleVisible(selectedId)
          }
          return
        }
        if (k === 'q') {
          setTool('select')
          return
        }
        if (k === 'w' || k === 'e' || k === 'r') {
          e.preventDefault()
          setTool(k === 'w' ? 'move' : k === 'e' ? 'rotate' : 'scale')
          return
        }
        if (k === 'g') {
          e.preventDefault()
          setPlaceMode(!placeMode)
          return
        }
        if (k === 'x' && tool !== 'select') {
          e.preventDefault()
          toggleTransformSpace()
          return
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    select,
    selectAllMeshes,
    tool,
    setTool,
    placeMode,
    setPlaceMode,
    toggleTransformSpace,
    notify,
    undo,
    redo,
    reload,
    activeCamera,
    togglePlay,
    stepFrames,
    duplicateSelected,
    deleteSelected,
    selectedId,
    selectedIds,
    toggleVisible,
    toggleImmersive,
    zoneDrawMode,
    zoneDrawState.vertexCount,
    editingZonePopover,
    closeZonePopover,
    editingCalloutPopover,
    closeCalloutPopover,
    setZoneDrawMode,
    focusHighlightZone,
  ])

  const appStyle = {
    '--left-w': `${effLeftW}px`,
    '--right-w': `${effRightW}px`,
  } as CSSProperties

  return (
    <div
      className={`app${visualMode === 'particle' ? ' is-particle-theme' : ''}${leftPanelOpen ? '' : ' is-left-closed'}${rightPanelOpen ? '' : ' is-right-closed'}${timelineExpanded ? ' is-timeline-open' : ''}${resizingSide ? ' is-resizing' : ''}`}
      style={appStyle}
      onDragOver={(e) => {
        if (e.dataTransfer?.types.includes('Files')) {
          e.preventDefault()
          if (!dragOverModel) setDragOverModel(true)
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOverModel(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragOverModel(false)
        const file = e.dataTransfer?.files?.[0]
        if (!file) return
        const droppedPath = window.bimvz.oblique.getPathForFile(file)
        const lowerName = file.name.toLowerCase()
        const isLikelyDirectory = file.type === '' && !/\.[a-z0-9]{2,6}$/i.test(file.name)
        const isObliqueFile =
          lowerName === 'tileset.json' ||
          lowerName === 'metadata.xml' ||
          lowerName.endsWith('.tif') ||
          lowerName.endsWith('.tiff')
        if (droppedPath && (isLikelyDirectory || isObliqueFile)) {
          openObliqueImport(droppedPath)
          return
        }
        void (async () => {
          try {
            const session = await parseDroppedModelFile(file)
            if (!session) {
              if (droppedPath) {
                openObliqueImport(droppedPath)
                return
              }
              notify('支持直接拖入大疆倾斜摄影目录 / tileset.json / .tif 或 GLB/OBJ/STL/FBX 三维模型；DWG/DXF 请点「CAD 翻模」。')
              return
            }
            setModelSession(session)
            notify(`已解析拖入模型「${session.fileName}」：${session.parsed.parts.length} 个子构件。`)
          } catch (err) {
            notify(`模型解析失败：${(err as Error).message}`)
          }
        })()
      }}
    >
      <Toolbar
        onImportModel={openModelImport}
        onImportDrawing={openDrawingImport}
        onImportOblique={() => openObliqueImport(null)}
      />

      <aside className="col-left" aria-hidden={!leftPanelOpen}>
        <div className="side-seg-bar">
          <div className="side-seg">
            <button
              className={`side-seg-btn${leftTab === 'outline' ? ' is-active' : ''}`}
              onClick={() => setLeftTab('outline')}
            >
              场景大纲 <em>{nodes.length}</em>
            </button>
            <button
              className={`side-seg-btn${leftTab === 'library' ? ' is-active' : ''}`}
              onClick={() => setLeftTab('library')}
            >
              构件库
            </button>
          </div>
        </div>

        {leftTab === 'outline' ? (
          <section className="panel panel-outline">
            <OutlinePanel
              nodes={nodes}
              rootIds={rootIds}
              selectedId={selectedId}
              selectedIds={selectedIds}
              onSelect={select}
              onSelectWithOp={applySelection}
              onToggleVisible={toggleVisible}
              onBatchToggleVisible={(ids, visible) => {
                const count = setObjectsVisibleBatch(ids, visible)
                if (count > 0) reload()
              }}
              onReparent={handleReparent}
              onAutoGroupScene={handleAutoGroupScene}
              onActivate={(id) => {
                const node = nodesById.get(id)
                if (node?.kind === 'camera') {
                  enterCamera(id)
                  notify(`进入机位：${node.name}。转动视角或按 Esc 退出。`)
                  return
                }
                if (focusHighlightZone(id)) {
                  notify(`已聚焦荧光高亮区域「${node?.name ?? '高亮区域'}」。`)
                  return
                }
                if (node && (node.kind === 'mesh' || node.isWholeModel)) {
                  frameViewportObjects([id])
                }
              }}
            />
          </section>
        ) : (
          <section className="panel panel-library-full">
            <div className="lib-hero-actions">
              <button
                className="lib-hero-card is-primary"
                onClick={openModelImport}
                title="导入 GLB / GLTF / OBJ / STL / FBX / PLY 三维模型"
              >
                <b>导入三维模型</b>
                <span>GLB · OBJ · STL · FBX · PLY</span>
              </button>
              <button
                className="lib-hero-card"
                onClick={openDrawingImport}
                title="导入 DWG / DXF 图纸并参数化翻模"
              >
                <b>CAD 图纸翻模</b>
                <span>DWG · DXF 自动聚墩变标高</span>
              </button>
            </div>

            <div className="lib-section-label">
              <span>施工机械与现场</span>
              <span className="lib-section-count">
                {filteredEquipment.length}/{EQUIPMENT_BLUEPRINTS.length}
              </span>
            </div>

            <div className="lib-equip-browser">
              <div className="lib-equip-search">
                <input
                  value={equipQuery}
                  placeholder="搜索机械名、规格或类别…"
                  onChange={(e) => setEquipQuery(e.target.value)}
                  aria-label="搜索施工机械"
                />
                {equipQuery && (
                  <button
                    type="button"
                    className="lib-equip-search-clear"
                    onClick={() => setEquipQuery('')}
                    title="清空搜索"
                  >
                    ×
                  </button>
                )}
              </div>

              <div className="lib-equip-cats" role="tablist" aria-label="机械分类筛选">
                <button
                  type="button"
                  role="tab"
                  aria-selected={equipCategory === 'all'}
                  className={`lib-equip-cat${equipCategory === 'all' ? ' is-active' : ''}`}
                  onClick={() => setEquipCategory('all')}
                  title={`全部施工机械（共 ${EQUIPMENT_BLUEPRINTS.length} 种）`}
                >
                  全部({EQUIPMENT_BLUEPRINTS.length})
                </button>
                {EQUIPMENT_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={equipCategory === cat.id}
                    className={`lib-equip-cat${equipCategory === cat.id ? ' is-active' : ''}`}
                    onClick={() => setEquipCategory(cat.id)}
                    title={`${cat.label}：${cat.description}`}
                  >
                    {EQUIP_CAT_SHORT[cat.id]}
                  </button>
                ))}
              </div>

              {filteredEquipment.length > 0 ? (
                <div className="lib-equip-grid">
                  {filteredEquipment.map((bp) => (
                    <button
                      key={bp.id}
                      type="button"
                      className="lib-equip-card"
                      onClick={() => insertEquipment(bp.id)}
                      title={`${bp.label}（${bp.categoryLabel} · ${bp.spec}）\n${bp.description}`}
                    >
                      <span className="lib-equip-card-top">
                        <i
                          className="lib-equip-dot"
                          style={{ backgroundColor: bp.accentColor }}
                          aria-hidden="true"
                        />
                        <span className="lib-equip-name">{bp.label}</span>
                      </span>
                      <span className="lib-equip-spec">{bp.spec}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="lib-equip-empty">
                  <span>未找到匹配机械</span>
                  <button
                    type="button"
                    className="lib-more-link"
                    onClick={() => {
                      setEquipQuery('')
                      setEquipCategory('all')
                    }}
                  >
                    重置筛选
                  </button>
                </div>
              )}
            </div>

            <div className="lib-section-label">
              <span>常用桥梁与工程构件</span>
              <button className="lib-more-link" onClick={() => setComponentPickerOpen(true)}>
                全量构件库 →
              </button>
            </div>
            <div className="lib-grid">
              {LIBRARY_COMPONENTS.map((item) => (
                <button
                  key={item.kind}
                  className="lib-chip"
                  onClick={() => insertLibrary(item.kind, item.params, item.label)}
                  title={`${item.label}：${Object.entries(item.params)
                    .map(([k, v]) => `${k}=${v}`)
                    .join(' · ')}`}
                >
                  {item.label}
                </button>
              ))}
              {LIBRARY_EXTRAS.map((item) => (
                <button
                  key={item.id}
                  className="lib-chip is-extra"
                  onClick={() => (item.id === 'camera' ? insertCamera() : insertLight())}
                  title={item.id === 'camera' ? '新建机位，参数在右侧属性面板改' : '新建平行光，可再切换灯光类型'}
                >
                  + {item.label}
                </button>
              ))}
            </div>
            <div className="lib-note">支持直接把三维模型文件拖进窗口导入；所有新增与编辑均支持 Ctrl+Z 撤销。</div>
          </section>
        )}
        {leftPanelOpen && (
          <div
            className={`panel-resizer is-left${resizingSide === 'left' ? ' is-dragging' : ''}`}
            onPointerDown={(e) => startSideResize('left', e)}
            onDoubleClick={() => setLeftPanelWidth(248)}
            title="左右拖动自由调整左侧栏宽度（双击恢复默认）"
          />
        )}
      </aside>

      <div className="col-center">
        <Viewport />
      </div>

      <aside className="panel col-right" aria-hidden={!rightPanelOpen}>
        {rightPanelOpen && (
          <div
            className={`panel-resizer is-right${resizingSide === 'right' ? ' is-dragging' : ''}`}
            onPointerDown={(e) => startSideResize('right', e)}
            onDoubleClick={() => setRightPanelWidth(292)}
            title="左右拖动自由调整右侧栏宽度（双击恢复默认）"
          />
        )}
        <div className="side-seg-bar">
          <div className="side-seg is-four">
            <button
              className={`side-seg-btn${rightTab === 'inspector' ? ' is-active' : ''}`}
              onClick={() => setRightTab('inspector')}
            >
              属性
            </button>
            <button
              className={`side-seg-btn${rightTab === 'material' ? ' is-active' : ''}`}
              onClick={() => setRightTab('material')}
            >
              材质{materials.length ? <em>{materials.length}</em> : null}
            </button>
            <button
              className={`side-seg-btn${rightTab === 'atmosphere' ? ' is-active' : ''}`}
              onClick={() => setRightTab('atmosphere')}
            >
              环境
            </button>
            <button
              className={`side-seg-btn${rightTab === 'oblique' ? ' is-active' : ''}`}
              onClick={() => setRightTab('oblique')}
              title="大疆倾斜摄影 / 正射实景地面图层、2 点配准与压平挖洞控制"
            >
              实景{obliqueLayerCount ? <em>{obliqueLayerCount}</em> : null}
            </button>
          </div>
        </div>
        <div className="panel-scroll">
          {rightTab === 'inspector' ? (
            <InspectorPanel
              node={selected}
              selectedNodes={selectedNodes}
              onRename={(name) => selected && renameObject(selected.id, name)}
              onPatchTransform={(field, axis, value) => selected && patchTransform(selected.id, field, axis, value)}
              onPatchRotation={(axis, deg) => selected && patchTransformRotation(selected.id, axis, deg)}
              onBatchTransform={(delta) => {
                const curIds = useWorkbench.getState().selectedIds
                const n = applyBatchTransformDelta(curIds, delta)
                reload()
                notify(n ? `已对 ${n} 个对象应用批量变换，Ctrl+Z 可一步撤销。` : '所选对象已锁定，未应用变换。')
              }}
              onBatchVisible={(visible) => {
                const curIds = useWorkbench.getState().selectedIds
                const n = setObjectsVisibleBatch(curIds, visible)
                reload()
                notify(n ? `已批量${visible ? '显示' : '隐藏'} ${n} 个对象，Ctrl+Z 可撤销。` : '所选对象状态无变化或已锁定。')
              }}
              onBatchLocked={(locked) => {
                const curIds = useWorkbench.getState().selectedIds
                const n = setObjectsLockedBatch(curIds, locked)
                reload()
                notify(n ? `已批量${locked ? '锁定' : '解锁'} ${n} 个对象，Ctrl+Z 可撤销。` : '所选对象状态无变化或所在图层已锁定。')
              }}
              onOpenElevation={() => setElevationDialogOpen(true)}
              onToggle={(field) => selected && toggleField(selected.id, field)}
              onDuplicate={duplicateSelected}
              onDelete={deleteSelected}
              camera={selectedCamera}
              light={selectedLight}
              cameraPresets={cameraPresets}
              onPatchCamera={handlePatchCamera}
              onApplyCameraPreset={handleCameraPreset}
              onMatchCurrentView={() => {
                if (!selected || selected.kind !== 'camera') return
                const surface = getViewportSurface()
                if (!surface) return
                const v = surface.getCameraView()
                handlePatchCamera({
                  position: v.position,
                  target: v.target,
                  fov: v.fov,
                  projection: v.projection,
                  orthoHeight: v.orthoHeight,
                })
                notify(`已将当前自由视角同步写入「${selected.name}」。`)
              }}
              onEnterCamera={() => {
                if (!selected || selected.kind !== 'camera') return
                enterCamera(selected.id)
                notify(`已进入「${selected.name}」镜头视角，转动视角或按 Esc 退出。`)
              }}
              onPatchLight={handlePatchLight}
              structural={selectedStructural}
              onPatchStructural={(patch) => selected && patchStructuralOf(selected.id, patch)}
              onSyncStructuralToPier={() => {
                if (!selected) return
                const n = syncStructuralToSamePier(selected.id)
                if (n > 0) notify(`已将当前标高与坡度同步给本墩其余 ${n} 个同类构件，Ctrl+Z 可撤销。`)
              }}
              highlightZone={selectedHighlightZone}
              onPatchHighlightZone={(patch) => {
                if (!selectedId) return
                updateHighlightZone(selectedId, patch)
                reload()
              }}
              onAddChildZone={(parentZoneId, shape) => startChildZoneDraw(parentZoneId, shape)}
              onSelectZone={(zoneId) => select(zoneId)}
              textIndicator={selectedTextIndicator}
              onPatchTextIndicator={(patch) => {
                if (!selectedId) return
                updateTextIndicator(selectedId, patch)
                reload()
              }}
              annotation={selectedAnnotation}
              onPatchAnnotation={(patch) => {
                if (!selectedId) return
                updateAnnotation(selectedId, patch)
                reload()
              }}
            />
          ) : rightTab === 'material' ? (
            <MaterialPanel
              materials={materials}
              selectedMaterialId={effectiveMaterialId}
              selectedObjectName={
                selectedIds.length > 1 ? `已选 ${selectedIds.length} 个对象` : (selected?.name ?? null)
              }
              onSelectMaterial={setSelectedMaterialId}
              onPatchMaterial={patchMaterial}
              onAssignToSelected={() => {
                const curIds = useWorkbench.getState().selectedIds
                if (!curIds.length || !effectiveMaterialId) return
                if (curIds.length > 1) {
                  const n = assignMaterialToObjects(curIds, effectiveMaterialId)
                  reload()
                  notify(
                    n
                      ? `已将「${selectedMaterial?.name ?? '材质'}」批量指定给 ${n} 个网格构件，Ctrl+Z 可撤销。`
                      : '所选对象中没有可修改材质的未锁定网格。'
                  )
                  return
                }
                if (!selected) return
                assignMaterialToObject(selected.id, effectiveMaterialId)
                notify(`已将「${selectedMaterial?.name ?? '材质'}」指定给「${selected.name}」。`)
              }}
              onCreateMaterial={createNewMaterial}
              onDeleteMaterial={removeMaterial}
              canDeleteMaterial
            />
          ) : rightTab === 'atmosphere' ? (
            <AtmospherePanel
              atmosphere={atmosphere}
              presets={atmospherePresets}
              onApplyPreset={handleAtmospherePreset}
              onPatch={patchAtmosphere}
            />
          ) : (
            <ObliqueControlPanel />
          )}
        </div>
      </aside>

      <TimelineBar />
      <StatusBar />
      {componentPickerOpen && (
        <ComponentPicker
          onClose={() => setComponentPickerOpen(false)}
          onPick={(item) => {
            insertLibrary(item.kind, item.params, item.label)
            setComponentPickerOpen(false)
          }}
          onPickEquipment={(bp) => {
            insertEquipment(bp.id)
            setComponentPickerOpen(false)
          }}
        />
      )}
      {pluginOpen && <PluginDialog onClose={() => setPluginOpen(false)} />}
      {drawingSession && (
        <DrawingImportDialog
          fileName={drawingSession.fileName}
          raw={drawingSession.raw}
          onClose={() => setDrawingSession(null)}
          onImport={commitDrawingImport}
        />
      )}
      {modelSession && (
        <ModelImportDialog
          fileName={modelSession.fileName}
          parsed={modelSession.parsed}
          onClose={() => setModelSession(null)}
          onImport={commitModelImport}
        />
      )}
      {obliqueImportOpen && (
        <ObliqueImportDialog
          initialPath={obliqueImportInitialPath}
          onClose={closeObliqueImport}
        />
      )}
      {dragOverModel && (
        <div className="mdl-drop-overlay" onClick={() => setDragOverModel(false)}>
          <div className="mdl-drop-box">
            <b>松开鼠标导入倾斜摄影或三维模型</b>
            <span>支持大疆成果目录 / tileset.json / GeoTIFF (.tif) 或 GLB / OBJ / STL / FBX</span>
          </div>
        </div>
      )}
      {elevationDialogOpen && selected && (
        <ElevationDialog
          node={selected}
          selectedNodes={selectedNodes}
          onClose={() => setElevationDialogOpen(false)}
          onApplied={(count, summary) => {
            reload()
            notify(count ? `已更新 ${count} 个对象的标高（${summary}），Ctrl+Z 可撤销。` : '目标对象已锁定，未做修改。')
          }}
        />
      )}
      <ExportDialog />
      <ModelExportDialog />
      <Toast />
    </div>
  )
}
