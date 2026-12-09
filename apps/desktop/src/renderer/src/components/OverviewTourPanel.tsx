/**
 * 工程概况 · 沉浸式分幕导览与可视化编排工作台
 *
 * 以“零门槛、顺手舒心”为核心体验：
 * - 顶部一键切换「演示 / 编排」双态，演示态简洁克制，编排态三步引导所见即所得
 * - 任意一幕均可手动开启/关闭「节点全息投影 + 体积光束」，实时调抬升高度与光色，支持「整墩/整组智能绑定」或按分区快选
 * - 全息与粒子模式严格互斥（开全息自动降粒子，切粒子自动避让全息）
 * - 任意一幕均可手动添加/编辑「临近铁路墩位水平净距一览」或自定义数据明细表，支持选中桥墩一键测算入表、逐行编辑、绑定三维飞镜定位
 * - 键盘快捷键（←/→ 切幕、Space 自动播映、Esc 退出）+ 一键写回 .esscene 工程文件永久保存
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { CameraView } from '@bimvz/viewport'
import { useWorkbench } from '../store'
import {
  cameraViewOf,
  collectMeshIdsForNode,
  listQuickFocusGroups,
  saveOverviewTourToScene,
  sceneApi,
  sceneOverviewTourConfig,
  suggestClearanceRowForNode,
  type SceneOverviewTourPreset,
  type SceneTourChapterSpec,
  type SceneTourTableRowSpec,
  type SceneTourTableSpec,
} from '../scene'
import { getViewportSurface } from '../viewport-bridge'

export interface TourChapter {
  id: string
  section: string
  title: string
  description: string
  /** 聚焦对象 ID 列表（空则聚焦沙盘全览） */
  focusIds: string[]
  /** 场景预设机位 ID */
  cameraId?: string
  /** 本幕是否开启节点全息投影 + 体积光束 */
  hologram?: boolean
  hologramLift?: number
  accentColor?: string
  /** 同步数据明细表（如临近铁路墩位水平净距一览） */
  table?: SceneTourTableSpec
  /** 三态连播时作为精选幕播放 */
  triModeHighlight?: boolean
  /** 用户自定义的本幕专属机位 */
  savedView?: CameraView
}

const HOLO_COLORS = [
  { label: '冰蓝', value: '#38e8ff' },
  { label: '青绿', value: '#2dd4bf' },
  { label: '琥珀金', value: '#fbbf24' },
  { label: '晶白', value: '#e0f2fe' },
] as const

function storageKeyFor(sceneName: string): string {
  return `bimvz/overview-tour/v3/${sceneName || 'default'}`
}

/** 按直接 ID / groupId / 名称模式 / 标签解析出当前场景中对应的网格对象 ID */
function resolveMeshIds(spec: {
  focusIds?: string[]
  focusGroupIds?: string[]
  focusNamePatterns?: string[]
  focusTags?: string[]
}): string[] {
  const doc = sceneApi.getDocument()
  const allObjects = Object.values(doc.objects)
  const out = new Set<string>()

  if (spec.focusIds?.length) {
    for (const id of spec.focusIds) {
      const obj = doc.objects[id as never]
      if (obj?.kind === 'mesh') out.add(id)
    }
  }

  if (spec.focusGroupIds?.length) {
    const childrenByParent = new Map<string, string[]>()
    for (const o of allObjects) {
      if (!o.parentId) continue
      const p = o.parentId as string
      let list = childrenByParent.get(p)
      if (!list) {
        list = []
        childrenByParent.set(p, list)
      }
      list.push(o.id as string)
    }
    const stack = [...spec.focusGroupIds]
    const visited = new Set<string>()
    while (stack.length) {
      const cur = stack.pop()!
      if (visited.has(cur)) continue
      visited.add(cur)
      const obj = doc.objects[cur as never]
      if (obj?.kind === 'mesh') out.add(cur)
      const kids = childrenByParent.get(cur)
      if (kids) stack.push(...kids)
    }
  }

  if (spec.focusNamePatterns?.length) {
    const regs = spec.focusNamePatterns.map((p) => {
      try {
        return new RegExp(p, 'i')
      } catch {
        return null
      }
    }).filter((r): r is RegExp => r !== null)
    for (const o of allObjects) {
      if (o.kind !== 'mesh') continue
      if (regs.some((re) => re.test(o.name))) out.add(o.id as string)
    }
  }

  if (spec.focusTags?.length) {
    const wanted = new Set(spec.focusTags)
    for (const o of allObjects) {
      if (o.kind !== 'mesh' || !o.tags?.length) continue
      if (o.tags.some((t) => wanted.has(t))) out.add(o.id as string)
    }
  }

  return Array.from(out)
}

function cloneTable(table: SceneTourTableSpec | undefined): SceneTourTableSpec | undefined {
  if (!table) return undefined
  return {
    title: table.title,
    note: table.note,
    columns: [...table.columns],
    rows: table.rows.map((r) => ({
      ...r,
      cells: [...r.cells],
      focusIds: r.focusIds ? [...r.focusIds] : undefined,
      focusGroupIds: r.focusGroupIds ? [...r.focusGroupIds] : undefined,
      focusNamePatterns: r.focusNamePatterns ? [...r.focusNamePatterns] : undefined,
      focusTags: r.focusTags ? [...r.focusTags] : undefined,
    })),
  }
}

function buildPresetChapters(presetChapters: readonly SceneTourChapterSpec[]): TourChapter[] {
  return presetChapters.map((spec) => ({
    id: spec.id,
    section: spec.section,
    title: spec.title,
    description: spec.description,
    focusIds: resolveMeshIds(spec),
    cameraId: spec.cameraId,
    hologram: spec.hologram,
    hologramLift: spec.hologramLift,
    accentColor: spec.accentColor,
    table: cloneTable(spec.table),
    triModeHighlight: spec.triModeHighlight,
    savedView: spec.savedView,
  }))
}

function buildFallbackChapters(
  sceneName: string,
  nodes: readonly { id: string; name: string; kind: string; parentId: string | null; isWholeModel?: boolean }[]
): TourChapter[] {
  const meshCount = nodes.filter((n) => n.kind === 'mesh' || n.isWholeModel).length
  const chapters: TourChapter[] = [
    {
      id: 'overview-all',
      section: '（一）工程总体概况',
      title: sceneName || '三维工程总览',
      description: `当前场景共包含 ${meshCount} 个实体构件。点击右上角「编排」可随时新增分幕、开启节点全息投影或添加净距数据表。`,
      focusIds: [],
      triModeHighlight: true,
    },
  ]

  const topGroups = nodes.filter((n) => n.kind === 'group' && !n.parentId && !n.isWholeModel)
  const targetGroups =
    topGroups.length === 1
      ? nodes.filter((n) => n.kind === 'group' && n.parentId === topGroups[0]!.id && !n.isWholeModel)
      : topGroups

  for (const g of targetGroups.slice(0, 6)) {
    const ids = resolveMeshIds({ focusGroupIds: [g.id] })
    if (!ids.length) continue
    chapters.push({
      id: `grp-${g.id}`,
      section: '（二）结构分区',
      title: g.name,
      description: `本幕聚焦「${g.name}」（共 ${ids.length} 个实体构件），可一键开启全息投影或添加数据明细表。`,
      focusIds: ids.slice(0, 120),
    })
  }
  return chapters
}

function createTableTemplate(kind: 'clearance' | 'params' | 'blank'): SceneTourTableSpec {
  if (kind === 'clearance') {
    return {
      title: '临近铁路墩位水平净距一览',
      note: '在三维视图中点选任意桥墩后，点击上方「测算当前墩入表」即可自动填充净距并绑定飞镜定位。',
      columns: ['墩号', '邻近线路', '部位', '中心距', '路基边净距'],
      rows: [],
    }
  }
  if (kind === 'params') {
    return {
      title: '重点结构工程参数表',
      note: '点击任意编号可平滑飞镜并高亮对应结构，支持随时增删行或绑定三维构件。',
      columns: ['编号', '结构形式', '标高 / 尺寸', '备注'],
      rows: [
        {
          id: `row-${Date.now().toString(36)}`,
          label: '节点 1',
          cells: ['预应力混凝土', '待填写', '可绑定三维构件'],
        },
      ],
    }
  }
  return {
    title: '自定义工程明细表',
    note: '支持自定义表名、行列内容与三维定位绑定。',
    columns: ['项目', '数值', '说明'],
    rows: [
      {
        id: `row-${Date.now().toString(36)}`,
        label: '条目 1',
        cells: ['—', '点击单元格直接修改'],
      },
    ],
  }
}

export default function OverviewTourPanel(): ReactElement | null {
  const tourOpen = useWorkbench((s) => s.tourOpen)
  const setTourOpen = useWorkbench((s) => s.setTourOpen)
  const sceneName = useWorkbench((s) => s.sceneName)
  const revision = useWorkbench((s) => s.revision)
  const reload = useWorkbench((s) => s.reload)
  const nodes = useWorkbench((s) => s.nodes)
  const selectedId = useWorkbench((s) => s.selectedId)
  const select = useWorkbench((s) => s.select)
  const visualMode = useWorkbench((s) => s.visualMode)
  const setVisualMode = useWorkbench((s) => s.setVisualMode)
  const setTourHologramActive = useWorkbench((s) => s.setTourHologramActive)
  const annotationsVisible = useWorkbench((s) => s.annotationsVisible)
  const toggleAnnotations = useWorkbench((s) => s.toggleAnnotations)
  const leftPanelOpen = useWorkbench((s) => s.leftPanelOpen)
  const toggleLeftPanel = useWorkbench((s) => s.toggleLeftPanel)
  const triModePlay = useWorkbench((s) => s.triModePlay)
  const triModeStage = useWorkbench((s) => s.triModeStage)
  const notify = useWorkbench((s) => s.notify)

  const [programTitle, setProgramTitle] = useState('工程概况 · 交互式分幕导览')
  const [chapters, setChapters] = useState<TourChapter[]>([])
  const [index, setIndex] = useState(0)
  const [mode, setMode] = useState<'present' | 'edit'>('present')
  const [autoPlay, setAutoPlay] = useState(false)
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null)
  const [tableCollapsed, setTableCollapsed] = useState(false)
  const [tableEditing, setTableEditing] = useState(false)
  const [quickGroupId, setQuickGroupId] = useState('')
  const [unsavedToScene, setUnsavedToScene] = useState(false)

  /** 避免保存写回场景引发 revision+1 时反复重载导致当前编辑焦点跳回第 1 幕 */
  const skipNextReloadRef = useRef(false)
  const prevChapterIdRef = useRef<string | null>(null)

  const key = useMemo(() => storageKeyFor(sceneName), [sceneName])
  const selectedNode = useMemo(
    () => (selectedId ? nodes.find((n) => n.id === selectedId) ?? null : null),
    [selectedId, nodes]
  )
  const quickGroups = useMemo(() => (tourOpen ? listQuickFocusGroups() : []), [tourOpen, revision])

  const loadDefaultChapters = useCallback((): { title: string; list: TourChapter[] } => {
    const preset = sceneOverviewTourConfig()
    const title = preset?.programTitle || `${sceneName || '工程项目'} · 概况导览`
    const list = preset?.chapters.length
      ? buildPresetChapters(preset.chapters)
      : buildFallbackChapters(sceneName, nodes)
    return { title, list }
  }, [sceneName, nodes])

  // 打开导览或切换场景时初始化章节，完整保留用户的自定义全息、净距表与视角
  useEffect(() => {
    if (!tourOpen) return
    if (skipNextReloadRef.current) {
      skipNextReloadRef.current = false
      return
    }
    const { title, list: baseChapters } = loadDefaultChapters()
    setProgramTitle(title)

    let loaded = baseChapters
    try {
      const raw = localStorage.getItem(key)
      if (raw) {
        const parsed = JSON.parse(raw) as TourChapter[]
        if (Array.isArray(parsed) && parsed.length > 0) {
          // 过滤出当前场景仍存在的有效 ID；预设章节若本地未覆写 focusIds 则回退到预设解析
          const baseById = new Map(baseChapters.map((b) => [b.id, b]))
          loaded = parsed.map((item) => {
            const base = baseById.get(item.id)
            const validFocus = Array.isArray(item.focusIds)
              ? resolveMeshIds({ focusIds: item.focusIds })
              : base?.focusIds ?? []
            return {
              id: item.id,
              section: item.section || base?.section || '工程概况',
              title: item.title || base?.title || '未命名幕',
              description: item.description ?? base?.description ?? '',
              focusIds: validFocus.length > 0 ? validFocus : item.focusIds?.length === 0 ? [] : base?.focusIds ?? [],
              cameraId: item.cameraId ?? base?.cameraId,
              hologram: item.hologram ?? base?.hologram,
              hologramLift: item.hologramLift ?? base?.hologramLift,
              accentColor: item.accentColor ?? base?.accentColor,
              table: item.table !== undefined ? cloneTable(item.table) : cloneTable(base?.table),
              triModeHighlight: item.triModeHighlight ?? base?.triModeHighlight,
              savedView: item.savedView ?? base?.savedView,
            }
          })
        }
      }
    } catch {
      /* ignore */
    }
    setChapters(loaded)
    setIndex(0)
    setMode('present')
    setTableEditing(false)
    setSelectedRowId(null)
    setTableCollapsed(false)
    setUnsavedToScene(false)
    prevChapterIdRef.current = null
  }, [tourOpen, key, revision]) // eslint-disable-line react-hooks/exhaustive-deps

  // 关闭导览时清理 3D 焦点高亮与全息叠加层
  useEffect(() => {
    if (tourOpen) return
    const surface = getViewportSurface()
    surface?.setTourFocus(null)
    setTourHologramActive(false)
    setAutoPlay(false)
    setSelectedRowId(null)
    setTableEditing(false)
    prevChapterIdRef.current = null
  }, [tourOpen, setTourHologramActive])

  const persist = useCallback(
    (next: TourChapter[], markDirty = true): void => {
      setChapters(next)
      if (markDirty) setUnsavedToScene(true)
      try {
        localStorage.setItem(key, JSON.stringify(next))
      } catch {
        /* ignore */
      }
    },
    [key]
  )

  const current = chapters[index] ?? null

  /** 仅同步 3D 高亮与全息投影（不强行抢镜头——拖动抬升滑条/改光色时镜头保持不动！） */
  const syncChapterVisualOnly = useCallback(
    (ch: TourChapter | null, allowAutoDowngrade = true): void => {
      const surface = getViewportSurface()
      if (!ch || !surface) return
      const wantHolo = Boolean(ch.hologram && ch.focusIds.length > 0)
      if (ch.focusIds.length > 0) {
        const downgraded = surface.setTourFocus({
          focusIds: ch.focusIds,
          hologram: wantHolo && (allowAutoDowngrade || visualMode !== 'particle'),
          hologramLift: ch.hologramLift,
          accentColor: ch.accentColor,
        })
        if (downgraded) {
          setVisualMode('real', false)
          notify(`已开启「${ch.title}」节点全息投影，粒子模式已自动降级为写实。`)
        }
        setTourHologramActive(wantHolo && (allowAutoDowngrade || visualMode !== 'particle'))
      } else {
        surface.setTourFocus(null)
        setTourHologramActive(false)
      }
    },
    [visualMode, setVisualMode, setTourHologramActive, notify]
  )

  /** 飞镜到本幕视角（切幕或点击「返回本幕全景」时调用） */
  const flyToChapterCamera = useCallback(
    (ch: TourChapter | null): void => {
      const surface = getViewportSurface()
      if (!ch || !surface) return
      if (ch.savedView) {
        surface.flyToCameraView(ch.savedView, 680)
      } else if (ch.cameraId) {
        const camView = cameraViewOf(`obj-${ch.cameraId}`) ?? cameraViewOf(ch.cameraId)
        if (camView) {
          surface.flyToCameraView(camView, 720)
          return
        }
        if (ch.focusIds.length > 0) surface.frameObjects(ch.focusIds, ch.hologram ? 1.08 : 0.88)
        else surface.frameSandtableBoard(720)
      } else if (ch.focusIds.length > 0) {
        surface.frameObjects(ch.focusIds, ch.hologram ? 1.08 : 0.88)
        if (ch.focusIds.length === 1) select(ch.focusIds[0]!)
      } else {
        surface.frameSandtableBoard(720)
      }
    },
    [select]
  )

  // 切幕时同时刷新视觉与平滑飞镜；同幕内微调全息高度/光色/聚焦时只刷新 3D 效果，不抢镜头！
  useEffect(() => {
    if (!tourOpen || !current) return
    const switchedChapter = prevChapterIdRef.current !== current.id
    if (switchedChapter) {
      prevChapterIdRef.current = current.id
      setSelectedRowId(null)
      syncChapterVisualOnly(current, true)
      flyToChapterCamera(current)
    } else if (!selectedRowId) {
      syncChapterVisualOnly(current, true)
    }
  }, [
    tourOpen,
    current?.id,
    current?.hologram,
    current?.hologramLift,
    current?.accentColor,
    current?.focusIds.length,
    current?.focusIds[0],
  ]) // eslint-disable-line react-hooks/exhaustive-deps

  // 用户在导览中主动点顶部「粒子沙盘」时，与全息严格互斥（清除全息、保留普通高亮）
  useEffect(() => {
    if (!tourOpen || !current) return
    if (visualMode === 'particle' && current.hologram) {
      const surface = getViewportSurface()
      surface?.setTourFocus(
        current.focusIds.length > 0
          ? { focusIds: current.focusIds, hologram: false, accentColor: '#38bdf8' }
          : null
      )
      setTourHologramActive(false)
    }
  }, [visualMode, tourOpen, current, setTourHologramActive])

  // 键盘快捷键：←/→ 切幕、空格启停自动播映、Esc 退回演示或关闭（输入框内不拦截）
  useEffect(() => {
    if (!tourOpen || chapters.length === 0) return
    const onKeyDown = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        setAutoPlay(false)
        setIndex((i) => (i + 1) % chapters.length)
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setAutoPlay(false)
        setIndex((i) => (i - 1 + chapters.length) % chapters.length)
      } else if (e.key === ' ' && mode === 'present' && !triModePlay) {
        e.preventDefault()
        setAutoPlay((v) => !v)
      } else if (e.key === 'Escape') {
        if (tableEditing) setTableEditing(false)
        else if (mode === 'edit') setMode('present')
        else setTourOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [tourOpen, chapters.length, mode, tableEditing, triModePlay, setTourOpen])

  // 手动自动播映（编排时自动暂停不打扰编辑）
  useEffect(() => {
    if (!tourOpen || !autoPlay || mode === 'edit' || triModePlay || chapters.length <= 1) return
    const timer = window.setInterval(() => {
      setIndex((i) => (i + 1) % chapters.length)
    }, 4800)
    return () => window.clearInterval(timer)
  }, [tourOpen, autoPlay, mode, triModePlay, chapters.length])

  // 三态连播「概况」阶段协同
  useEffect(() => {
    if (!tourOpen || !triModePlay || triModeStage !== 'overview' || chapters.length === 0) return
    setMode('present')
    const highlightIndices = chapters
      .map((ch, idx) => (ch.triModeHighlight || ch.hologram ? idx : -1))
      .filter((idx) => idx >= 0)
    const sequence = highlightIndices.length > 0 ? highlightIndices : chapters.slice(0, 4).map((_, i) => i)
    let cursor = 0
    setIndex(sequence[0]!)
    if (sequence.length <= 1) return
    const timer = window.setInterval(() => {
      cursor = (cursor + 1) % sequence.length
      setIndex(sequence[cursor]!)
    }, 4100)
    return () => window.clearInterval(timer)
  }, [tourOpen, triModePlay, triModeStage, chapters])

  const patchCurrent = useCallback(
    (updater: (ch: TourChapter) => TourChapter): void => {
      const next = chapters.map((ch, i) => (i === index ? updater(ch) : ch))
      persist(next)
    },
    [chapters, index, persist]
  )

  if (!tourOpen || !current) return null

  /* ---------------- 聚焦构件 & 全息投影操作 ---------------- */

  const bindSelectedToChapter = (scope: 'self' | 'parentGroup', append = false): void => {
    if (!selectedId) {
      notify('请先在三维模型或左侧大纲里点选任意桥墩、箱梁或构件。')
      return
    }
    const { label, meshIds } = collectMeshIdsForNode(selectedId, scope)
    if (!meshIds.length) {
      notify('当前选中项不含三维实体网格，请点选桥墩、箱梁或铁路构件。')
      return
    }
    patchCurrent((ch) => {
      const merged = append ? Array.from(new Set([...ch.focusIds, ...meshIds])) : meshIds
      return { ...ch, focusIds: merged }
    })
    notify(
      append
        ? `已追加「${label}」（+${meshIds.length} 个构件）到本幕聚焦。`
        : `已将「${label}」（${meshIds.length} 个构件）设为本幕聚焦。`
    )
  }

  const bindQuickGroup = (): void => {
    if (!quickGroupId) {
      notify('请先从下拉框选择一个结构分区。')
      return
    }
    const { label, meshIds } = collectMeshIdsForNode(quickGroupId, 'self')
    if (!meshIds.length) return
    patchCurrent((ch) => ({ ...ch, focusIds: meshIds }))
    notify(`已一键绑定「${label}」（${meshIds.length} 个构件）。`)
  }

  const toggleCurrentHologram = (enable: boolean): void => {
    if (!enable) {
      patchCurrent((ch) => ({ ...ch, hologram: false }))
      notify(`已关闭「${current.title}」的全息投影。`)
      return
    }
    // 顺手体验：若本幕还没绑焦点，但用户刚好在三维里选了构件，自动智能整墩/整组绑定并开全息！
    if (current.focusIds.length === 0) {
      if (selectedId) {
        const { label, meshIds } = collectMeshIdsForNode(selectedId, 'parentGroup')
        if (meshIds.length > 0) {
          patchCurrent((ch) => ({
            ...ch,
            focusIds: meshIds,
            hologram: true,
            hologramLift: ch.hologramLift ?? 24,
            accentColor: ch.accentColor ?? '#38e8ff',
          }))
          notify(`已自动绑定「${label}」并开启本幕全息投影！`)
          return
        }
      }
      setMode('edit')
      notify('请先在三维视图中点选一个桥墩/箱梁（或从下方下拉选一个结构分区），即可一键开启全息投影。')
      return
    }
    patchCurrent((ch) => ({
      ...ch,
      hologram: true,
      hologramLift: ch.hologramLift ?? 24,
      accentColor: ch.accentColor ?? '#38e8ff',
    }))
  }

  /* ---------------- 数据明细表 / 临近铁路净距表操作 ---------------- */

  const addTableToChapter = (kind: 'clearance' | 'params' | 'blank'): void => {
    const tpl = createTableTemplate(kind)
    // 如果建净距表且刚好选中了桥墩，直接贴心预填第一行！
    if (kind === 'clearance' && selectedId) {
      const sug = suggestClearanceRowForNode(selectedId)
      if (sug) {
        tpl.rows.push({
          id: `row-${Date.now().toString(36)}`,
          label: sug.label,
          cells: [sug.railName, sug.partType, sug.centerDist, sug.bedEdgeDist],
          focusIds: sug.focusIds,
        })
      }
    }
    patchCurrent((ch) => ({ ...ch, table: tpl }))
    setTableCollapsed(false)
    setTableEditing(true)
    notify(`已为本幕添加「${tpl.title}」，可直接增行、改值或绑定三维桥墩。`)
  }

  const removeTableFromChapter = (): void => {
    patchCurrent((ch) => {
      const { table: _omit, ...rest } = ch
      void _omit
      return rest
    })
    setTableEditing(false)
    setSelectedRowId(null)
    notify('已移除本幕数据明细表。')
  }

  const patchTable = (updater: (t: SceneTourTableSpec) => SceneTourTableSpec): void => {
    patchCurrent((ch) => {
      if (!ch.table) return ch
      return { ...ch, table: updater(ch.table) }
    })
  }

  const addBlankRow = (): void => {
    if (!current.table) return
    const extraCols = Math.max(0, current.table.columns.length - 1)
    const row: SceneTourTableRowSpec = {
      id: `row-${Date.now().toString(36)}`,
      label: `新增项 ${current.table.rows.length + 1}`,
      cells: Array.from({ length: extraCols }, () => '待填'),
    }
    patchTable((t) => ({ ...t, rows: [...t.rows, row] }))
    setTableCollapsed(false)
    setTableEditing(true)
  }

  const addMeasuredPierRow = (): void => {
    if (!current.table) return
    if (!selectedId) {
      notify('请先在三维模型上点选任意一座桥墩（墩柱或承台），再点击此按钮自动测算入表。')
      return
    }
    const sug = suggestClearanceRowForNode(selectedId)
    if (!sug) return
    const extraCols = Math.max(0, current.table.columns.length - 1)
    const defaultCells = [sug.railName, sug.partType, sug.centerDist, sug.bedEdgeDist]
    const cells = Array.from({ length: extraCols }, (_, ci) => defaultCells[ci] ?? '—')
    const row: SceneTourTableRowSpec = {
      id: `row-${Date.now().toString(36)}`,
      label: sug.label,
      cells,
      focusIds: sug.focusIds,
    }
    patchTable((t) => ({ ...t, rows: [...t.rows, row] }))
    setTableCollapsed(false)
    notify(`已自动测算「${sug.label}」并加入明细表（中心距 ${sug.centerDist} · 路基边净距 ${sug.bedEdgeDist}），已自动绑定三维定位。`)
  }

  const bindSelectedToRow = (rowId: string): void => {
    if (!selectedId) {
      notify('请先在三维模型里点选要绑定的桥墩或构件。')
      return
    }
    const { label, meshIds } = collectMeshIdsForNode(selectedId, 'parentGroup')
    if (!meshIds.length) return
    patchTable((t) => ({
      ...t,
      rows: t.rows.map((r) =>
        r.id === rowId
          ? { ...r, focusIds: meshIds, focusGroupIds: undefined, focusNamePatterns: undefined, focusTags: undefined }
          : r
      ),
    }))
    notify(`已将该行定位绑定至「${label}」（${meshIds.length} 个构件）。`)
  }

  const focusTableRow = (row: SceneTourTableRowSpec): void => {
    const surface = getViewportSurface()
    if (!surface) return
    setAutoPlay(false)
    setSelectedRowId(row.id)
    const ids = resolveMeshIds(row)
    if (ids.length > 0) {
      surface.setTourFocus({ focusIds: ids, hologram: false, accentColor: '#fbbf24' })
      setTourHologramActive(false)
      surface.frameObjects(ids, 0.9)
      select(ids[0]!)
    } else {
      notify(`「${row.label}」尚未绑定三维构件：点表格右上角「编辑」→ 选中桥墩后点「绑定位」即可。`)
    }
  }

  const returnToChapterView = (): void => {
    setSelectedRowId(null)
    syncChapterVisualOnly(current, true)
    flyToChapterCamera(current)
  }

  /* ---------------- 章节管理、视角锁存与写回工程文件 ---------------- */

  const saveCurrentView = (): void => {
    const surface = getViewportSurface()
    if (!surface) return
    const view = surface.getCameraView()
    patchCurrent((ch) => ({ ...ch, savedView: view }))
    notify(`已锁定「${current.title}」的专属汇报视角。`)
  }

  const resetCurrentView = (): void => {
    patchCurrent((ch) => {
      const { savedView: _omit, ...rest } = ch
      void _omit
      return rest
    })
    const { savedView: _omit, ...rest } = current
    void _omit
    flyToChapterCamera(rest)
    notify(`已恢复「${current.title}」的默认自动取景。`)
  }

  const addChapterFromNow = (): void => {
    const surface = getViewportSurface()
    const savedView = surface ? surface.getCameraView() : undefined
    const autoBound = selectedId ? collectMeshIdsForNode(selectedId, 'parentGroup') : { label: '', meshIds: [] }
    const created: TourChapter = {
      id: `ch-${Date.now().toString(36)}`,
      section: current.section || '自定义汇报',
      title: autoBound.label ? `${autoBound.label} · 节点汇报` : `第 ${chapters.length + 1} 幕 · 节点说明`,
      description: autoBound.label
        ? `聚焦讲解「${autoBound.label}」的结构特点与空间关系，可一键开启本幕全息投影或添加数据明细表。`
        : '已自动锁存当前三维镜头，可直接编辑文案、绑定构件开启全息或添加净距明细表。',
      focusIds: autoBound.meshIds,
      savedView,
    }
    const next = [...chapters, created]
    persist(next)
    setIndex(next.length - 1)
    setAutoPlay(false)
    setMode('edit')
    notify(`已新增「${created.title}」并进入编排态。`)
  }

  const moveChapter = (delta: -1 | 1): void => {
    const target = index + delta
    if (target < 0 || target >= chapters.length) return
    const next = [...chapters]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved!)
    persist(next)
    setIndex(target)
  }

  const removeCurrentChapter = (): void => {
    if (chapters.length <= 1) return
    const next = chapters.filter((_, i) => i !== index)
    persist(next)
    setIndex(Math.min(index, next.length - 1))
    notify('已删除该幕。')
  }

  const saveAllToSceneDocument = (): void => {
    const preset: SceneOverviewTourPreset = {
      programTitle,
      chapters: chapters.map((ch) => ({
        id: ch.id,
        section: ch.section,
        title: ch.title,
        description: ch.description,
        cameraId: ch.cameraId,
        focusIds: ch.focusIds,
        hologram: ch.hologram,
        hologramLift: ch.hologramLift,
        accentColor: ch.accentColor,
        table: cloneTable(ch.table),
        triModeHighlight: ch.triModeHighlight,
        savedView: ch.savedView,
      })),
    }
    skipNextReloadRef.current = true
    if (saveOverviewTourToScene(preset)) {
      reload()
      setUnsavedToScene(false)
      notify('已将全部分幕、全息投影与净距表写回当前场景，按 Ctrl+S 即可永久保存到 .esscene 文件！')
    } else {
      skipNextReloadRef.current = false
      notify('写回场景失败：当前场景为空。')
    }
  }

  const resetToScenePreset = (): void => {
    try {
      localStorage.removeItem(key)
    } catch {
      /* ignore */
    }
    const { title, list } = loadDefaultChapters()
    setProgramTitle(title)
    setChapters(list)
    setIndex(0)
    setTableEditing(false)
    setUnsavedToScene(false)
    prevChapterIdRef.current = null
    notify('已恢复当前工程文件内置的默认概况剧本。')
  }

  const extraColCount = current.table ? Math.max(0, current.table.columns.length - 1) : 0

  return (
    <div className={`vp-tour-dock${current.table && !tableCollapsed ? ' has-table' : ''}${mode === 'edit' ? ' is-editing' : ''}`}>
      {/* 左侧停靠：同步交互式数据明细表（如临近铁路墩位水平净距一览），演示/编排均可直接增改行 */}
      {current.table && (
        <section className="vp-tour-table-card" aria-label={current.table.title}>
          <div className="vp-tour-table-head">
            <div className="vp-tour-table-titlewrap">
              {tableEditing ? (
                <input
                  className="vp-tour-inline-title"
                  value={current.table.title}
                  onChange={(e) => patchTable((t) => ({ ...t, title: e.target.value }))}
                  placeholder="输入明细表标题…"
                />
              ) : (
                <h4>{current.table.title}</h4>
              )}
              <span>{current.table.rows.length} 条记录</span>
            </div>
            <div className="vp-tour-table-ops">
              {selectedRowId && !tableEditing && (
                <button className="vp-tour-mini is-accent" onClick={returnToChapterView}>
                  返回全景
                </button>
              )}
              <button
                className="vp-tour-mini is-primary"
                onClick={addMeasuredPierRow}
                title="先在三维中点选任意桥墩，点击此按钮自动测算净距并加入表格"
              >
                + 测算选中墩
              </button>
              <button
                className="vp-tour-mini"
                onClick={addBlankRow}
                title="手动新增一条自定义记录"
              >
                + 加一行
              </button>
              <button
                className={`vp-tour-mini${tableEditing ? ' is-on' : ''}`}
                onClick={() => {
                  setTableCollapsed(false)
                  setTableEditing((v) => !v)
                }}
                title={tableEditing ? '完成表格编辑' : '编辑表格行列、数值与三维定位绑定'}
              >
                {tableEditing ? '完成' : '编辑'}
              </button>
              <button
                className="vp-tour-mini"
                onClick={() => setTableCollapsed((v) => !v)}
                title={tableCollapsed ? '展开表格' : '收起表格'}
              >
                {tableCollapsed ? '展开' : '收起'}
              </button>
            </div>
          </div>

          {!tableCollapsed && (
            <>
              {tableEditing && (
                <div className="vp-tour-table-toolbar">
                  <span>
                    {selectedNode ? `当前三维已选：${selectedNode.name}` : '提示：点击三维任意桥墩，可点「+ 测算选中墩」或行内「绑定位」'}
                  </span>
                  <div className="vp-tour-table-toolbar-btns">
                    <button
                      className="vp-tour-mini"
                      onClick={() =>
                        patchTable((t) => ({
                          ...t,
                          columns: [...t.columns, `列${t.columns.length + 1}`],
                          rows: t.rows.map((r) => ({ ...r, cells: [...r.cells, '—'] })),
                        }))
                      }
                    >
                      + 加一列
                    </button>
                    <button className="vp-tour-mini is-danger" onClick={removeTableFromChapter}>
                      移除此表
                    </button>
                  </div>
                </div>
              )}

              <div className="vp-tour-table-scroll">
                <table className="vp-tour-grid">
                  <thead>
                    <tr>
                      {current.table.columns.map((col, ci) => (
                        <th key={ci}>
                          {tableEditing ? (
                            <input
                              className="vp-tour-cell-input is-head"
                              value={col}
                              onChange={(e) =>
                                patchTable((t) => ({
                                  ...t,
                                  columns: t.columns.map((c, idx) => (idx === ci ? e.target.value : c)),
                                }))
                              }
                            />
                          ) : (
                            col
                          )}
                        </th>
                      ))}
                      {tableEditing && <th className="vp-tour-act-col">定位 / 操作</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {current.table.rows.length === 0 ? (
                      <tr>
                        <td colSpan={current.table.columns.length + (tableEditing ? 1 : 0)} className="vp-tour-empty-td">
                          暂无数据：点选三维桥墩后点「+ 测算选中墩」，或点「+ 加一行」手动填写
                        </td>
                      </tr>
                    ) : (
                      current.table.rows.map((row) => {
                        const active = selectedRowId === row.id
                        const hasBinding =
                          Boolean(row.focusIds?.length) ||
                          Boolean(row.focusGroupIds?.length) ||
                          Boolean(row.focusNamePatterns?.length) ||
                          Boolean(row.focusTags?.length)
                        return (
                          <tr key={row.id} data-selected={active ? 'true' : undefined}>
                            <td>
                              {tableEditing ? (
                                <input
                                  className="vp-tour-cell-input is-label"
                                  value={row.label}
                                  onChange={(e) =>
                                    patchTable((t) => ({
                                      ...t,
                                      rows: t.rows.map((r) => (r.id === row.id ? { ...r, label: e.target.value } : r)),
                                    }))
                                  }
                                />
                              ) : (
                                <button
                                  type="button"
                                  className="vp-tour-row-link"
                                  onClick={() => focusTableRow(row)}
                                  title={`点击飞镜高亮定位：${row.label}`}
                                >
                                  {row.label}
                                </button>
                              )}
                            </td>
                            {Array.from({ length: extraColCount }, (_, ci) => (
                              <td key={ci}>
                                {tableEditing ? (
                                  <input
                                    className="vp-tour-cell-input"
                                    value={row.cells[ci] ?? ''}
                                    onChange={(e) =>
                                      patchTable((t) => ({
                                        ...t,
                                        rows: t.rows.map((r) => {
                                          if (r.id !== row.id) return r
                                          const nextCells = Array.from({ length: extraColCount }, (__, k) =>
                                            k === ci ? e.target.value : r.cells[k] ?? ''
                                          )
                                          return { ...r, cells: nextCells }
                                        }),
                                      }))
                                    }
                                  />
                                ) : (
                                  row.cells[ci] ?? '—'
                                )}
                              </td>
                            ))}
                            {tableEditing && (
                              <td className="vp-tour-act-col">
                                <button
                                  className={`vp-tour-mini${hasBinding ? ' is-accent' : ''}`}
                                  onClick={() => bindSelectedToRow(row.id)}
                                  title="把当前三维选中的桥墩/构件绑定到此行"
                                >
                                  {hasBinding ? '重绑' : '绑定位'}
                                </button>
                                <button
                                  className="vp-tour-mini"
                                  onClick={() => focusTableRow(row)}
                                  title="立即飞镜预览该行定位效果"
                                >
                                  看
                                </button>
                                <button
                                  className="vp-tour-mini is-danger"
                                  onClick={() =>
                                    patchTable((t) => ({
                                      ...t,
                                      rows: t.rows.filter((r) => r.id !== row.id),
                                    }))
                                  }
                                  title="删除此行"
                                >
                                  ×
                                </button>
                              </td>
                            )}
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {tableEditing ? (
                <div className="vp-tour-note-edit">
                  <input
                    value={current.table.note ?? ''}
                    onChange={(e) => patchTable((t) => ({ ...t, note: e.target.value }))}
                    placeholder="表底补充说明（选填）…"
                  />
                </div>
              ) : (
                current.table.note && <p className="vp-tour-table-note">{current.table.note}</p>
              )}
            </>
          )}
        </section>
      )}

      {/* 右侧主卡片：工程概况导览与三步编排 */}
      <section className="vp-tour-card" aria-label="工程概况分幕导览">
        <div className="vp-tour-head">
          <div className="vp-tour-mode-seg" role="tablist" aria-label="导览模式">
            <button
              className={mode === 'present' ? 'is-active' : ''}
              onClick={() => setMode('present')}
              title="清爽沉浸汇报演示视角"
            >
              演示
            </button>
            <button
              className={mode === 'edit' ? 'is-active' : ''}
              onClick={() => {
                setAutoPlay(false)
                setMode('edit')
              }}
              title="配置本幕标题、视角、全息投影与净距明细表"
            >
              编排
            </button>
          </div>

          <div className="vp-tour-head-ops">
            <button
              className={`vp-tour-mini${leftPanelOpen ? ' is-on' : ''}`}
              onClick={toggleLeftPanel}
              title={leftPanelOpen ? '收起左侧场景大纲' : '展开左侧大纲方便挑选构件'}
            >
              大纲
            </button>
            {mode === 'present' && (
              <button
                className={`vp-tour-mini${autoPlay ? ' is-on' : ''}`}
                onClick={() => setAutoPlay((v) => !v)}
                disabled={chapters.length <= 1 || triModePlay}
                title="自动平滑飞镜巡览（空格键）"
              >
                {autoPlay ? '暂停' : '播映'}
              </button>
            )}
            <button
              className="vp-tour-mini is-primary"
              onClick={addChapterFromNow}
              title="以当前视角与选中构件快速新增一幕"
            >
              + 加一幕
            </button>
            <button className="vp-tour-close" onClick={() => setTourOpen(false)} title="关闭工程概况（Esc）">
              ×
            </button>
          </div>
        </div>

        {/* 可视化幕次胶囊步进条：一眼看全进度、全息幕(✨)与数据表幕(📋)，点一下直达 */}
        <div className="vp-tour-stepper" role="tablist" aria-label="快速切换分幕">
          {chapters.map((ch, i) => (
            <button
              key={ch.id}
              className={`vp-tour-step${i === index ? ' is-active' : ''}${ch.hologram ? ' is-holo' : ''}`}
              onClick={() => {
                setAutoPlay(false)
                setIndex(i)
              }}
              title={`${i + 1}. ${ch.title}${ch.hologram ? '（含全息投影）' : ''}${ch.table ? '（含明细表）' : ''}`}
            >
              <span>{i + 1}</span>
              {ch.hologram && <i className="vp-step-tag" aria-label="全息">✦</i>}
              {ch.table && <i className="vp-step-tag is-tbl" aria-label="表格">▤</i>}
            </button>
          ))}
        </div>

        {/* ==================== 演示态：干净、大字、顺手 ==================== */}
        {mode === 'present' ? (
          <>
            <div className="vp-tour-kicker-row">
              <span className="vp-tour-section">{current.section}</span>
              <em>
                第 {index + 1} / {chapters.length} 幕
              </em>
            </div>

            <div className="vp-tour-body">
              <h3 className="vp-tour-title">{current.title}</h3>
              <p className="vp-tour-desc">{current.description || '点击右上角「编排」可填写本幕解说词。'}</p>
            </div>

            {/* 直观的全息 & 明细表快捷操作条（无需翻找菜单！） */}
            <div className="vp-tour-quick-bar">
              {current.hologram ? (
                <div className="vp-tour-holo-pill">
                  <i />
                  <span>
                    {visualMode === 'particle'
                      ? '粒子态下全息已自动避让'
                      : `节点全息已开启 · 抬升 ${current.hologramLift ?? 24}m`}
                  </span>
                  <button className="vp-tour-mini" onClick={() => setMode('edit')}>
                    微调
                  </button>
                  <button className="vp-tour-mini" onClick={() => toggleCurrentHologram(false)}>
                    关闭
                  </button>
                </div>
              ) : (
                <button
                  className="vp-tour-quick-btn"
                  onClick={() => toggleCurrentHologram(true)}
                  title="为当前幕开启节点全息悬浮投影 + 体积光束（与粒子模式自动互斥）"
                >
                  ✦ 本幕加全息
                </button>
              )}

              {!current.table && (
                <button
                  className="vp-tour-quick-btn"
                  onClick={() => addTableToChapter('clearance')}
                  title="为当前幕添加「临近铁路墩位水平净距一览」交互表"
                >
                  ▤ 加净距表
                </button>
              )}

              <label className="vp-tour-check" title="一键显隐三维墩号高程标注">
                <input type="checkbox" checked={annotationsVisible} onChange={toggleAnnotations} />
                <span>3D标注</span>
              </label>
            </div>

            <div className="vp-tour-present-nav">
              <button
                className="vp-tour-big-nav"
                onClick={() => {
                  setAutoPlay(false)
                  setIndex((i) => (i - 1 + chapters.length) % chapters.length)
                }}
                disabled={chapters.length <= 1}
              >
                ← 上一幕
              </button>
              <button
                className="vp-tour-big-nav is-primary"
                onClick={() => {
                  setAutoPlay(false)
                  setIndex((i) => (i + 1) % chapters.length)
                }}
                disabled={chapters.length <= 1}
              >
                下一幕 →
              </button>
            </div>

            <div className="vp-tour-shortcut-hint">
              <span>← / → 切幕 · 空格 播映 · Esc 退出</span>
              {unsavedToScene && (
                <button className="vp-tour-save-link" onClick={saveAllToSceneDocument}>
                  写入场景文件
                </button>
              )}
            </div>
          </>
        ) : (
          /* ==================== 编排态：三步直观配置，改完即看效果 ==================== */
          <div className="vp-tour-editor-scroll">
            {/* 幕次顺序与工程写回 */}
            <div className="vp-tour-order-bar">
              <div className="vp-tour-order-left">
                <button className="vp-tour-mini" onClick={() => moveChapter(-1)} disabled={index === 0}>
                  ↑ 上移
                </button>
                <button className="vp-tour-mini" onClick={() => moveChapter(1)} disabled={index === chapters.length - 1}>
                  ↓ 下移
                </button>
                <button
                  className="vp-tour-mini is-danger"
                  onClick={removeCurrentChapter}
                  disabled={chapters.length <= 1}
                >
                  删本幕
                </button>
              </div>
              <div className="vp-tour-order-right">
                <button className="vp-tour-mini" onClick={resetToScenePreset} title="恢复场景自带默认剧本">
                  重置默认
                </button>
                <button
                  className={`vp-tour-mini${unsavedToScene ? ' is-primary' : ' is-accent'}`}
                  onClick={saveAllToSceneDocument}
                  title="把全部修改（含全息与净距表）写入当前 .esscene 文档"
                >
                  写回工程
                </button>
              </div>
            </div>

            {/* 第 1 步：标题、解说与镜头 */}
            <div className="vp-tour-step-box">
              <div className="vp-tour-step-head">
                <b>1. 标题文案与专属镜头</b>
                <div className="vp-tour-step-ops">
                  <button
                    className={`vp-tour-mini${current.savedView ? ' is-accent' : ' is-primary'}`}
                    onClick={saveCurrentView}
                    title="旋转好三维画面后点此锁存本幕机位"
                  >
                    {current.savedView ? '更新镜头' : '锁存当前镜头'}
                  </button>
                  {current.savedView && (
                    <button className="vp-tour-mini" onClick={resetCurrentView}>
                      恢复自动
                    </button>
                  )}
                </div>
              </div>
              <div className="vp-tour-form-grid">
                <input
                  value={current.section}
                  onChange={(e) => patchCurrent((ch) => ({ ...ch, section: e.target.value }))}
                  placeholder="章节分类（如：（二）节点全息特写）"
                />
                <input
                  value={current.title}
                  onChange={(e) => patchCurrent((ch) => ({ ...ch, title: e.target.value }))}
                  placeholder="本幕标题"
                />
                <textarea
                  rows={3}
                  value={current.description}
                  onChange={(e) => patchCurrent((ch) => ({ ...ch, description: e.target.value }))}
                  placeholder="汇报解说文案…"
                />
              </div>
            </div>

            {/* 第 2 步：聚焦构件与本幕全息投影 */}
            <div className="vp-tour-step-box">
              <div className="vp-tour-step-head">
                <b>2. 聚焦构件与全息投影</b>
                <span className="vp-tour-count-pill">
                  {current.focusIds.length > 0 ? `已绑 ${current.focusIds.length} 个构件` : '全景（未绑焦点）'}
                </span>
              </div>

              <div className="vp-tour-pick-tip">
                {selectedNode
                  ? `三维当前已选：「${selectedNode.name}」`
                  : '在三维里点选任意桥墩/箱梁，或从下方分区快选：'}
              </div>

              <div className="vp-tour-bind-row">
                <button
                  className="vp-tour-mini is-primary"
                  onClick={() => bindSelectedToChapter('parentGroup', false)}
                  title="自动识别当前选中构件所在的整座桥墩或整联并一键绑定"
                >
                  绑定整墩/整组
                </button>
                <button
                  className="vp-tour-mini"
                  onClick={() => bindSelectedToChapter('self', false)}
                  title="只绑定当前选中的单个构件"
                >
                  仅绑单个
                </button>
                <button
                  className="vp-tour-mini"
                  onClick={() => bindSelectedToChapter('parentGroup', true)}
                  title="保留现有焦点，再把新选的桥墩/构件追加进来"
                >
                  + 追加
                </button>
                {current.focusIds.length > 0 && (
                  <button
                    className="vp-tour-mini"
                    onClick={() => patchCurrent((ch) => ({ ...ch, focusIds: [], hologram: false }))}
                  >
                    清空
                  </button>
                )}
              </div>

              {quickGroups.length > 0 && (
                <div className="vp-tour-quick-group">
                  <select value={quickGroupId} onChange={(e) => setQuickGroupId(e.target.value)}>
                    <option value="">或按结构分区一键快选…</option>
                    {quickGroups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}（{g.meshCount} 构件）
                      </option>
                    ))}
                  </select>
                  <button className="vp-tour-mini" onClick={bindQuickGroup} disabled={!quickGroupId}>
                    绑定
                  </button>
                </div>
              )}

              {/* 本幕全息投影实时开关与参数 */}
              <div className={`vp-tour-holo-panel${current.hologram ? ' is-on' : ''}`}>
                <label className="vp-tour-holo-switch">
                  <input
                    type="checkbox"
                    checked={Boolean(current.hologram)}
                    onChange={(e) => toggleCurrentHologram(e.target.checked)}
                  />
                  <span>✦ 开启本幕全息投影 + 体积光束</span>
                </label>

                {current.hologram && (
                  <div className="vp-tour-holo-controls">
                    <label className="vp-tour-slider-row">
                      <span>悬浮抬升高度</span>
                      <input
                        type="range"
                        min={8}
                        max={48}
                        step={1}
                        value={current.hologramLift ?? 24}
                        onChange={(e) =>
                          patchCurrent((ch) => ({ ...ch, hologramLift: Number(e.target.value) }))
                        }
                      />
                      <em>{current.hologramLift ?? 24} m</em>
                    </label>
                    <div className="vp-tour-color-row">
                      <span>全息光色</span>
                      <div className="vp-tour-swatches">
                        {HOLO_COLORS.map((c) => (
                          <button
                            key={c.value}
                            type="button"
                            className={`vp-tour-swatch${(current.accentColor ?? '#38e8ff') === c.value ? ' is-active' : ''}`}
                            style={{ background: c.value }}
                            title={c.label}
                            onClick={() => patchCurrent((ch) => ({ ...ch, accentColor: c.value }))}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 第 3 步：同步数据明细表（含临近铁路墩位水平净距一览一键模板） */}
            <div className="vp-tour-step-box">
              <div className="vp-tour-step-head">
                <b>3. 同步数据明细表（净距 / 参数）</b>
                {current.table && (
                  <button
                    className={`vp-tour-mini${tableEditing ? ' is-on' : ' is-accent'}`}
                    onClick={() => {
                      setTableCollapsed(false)
                      setTableEditing((v) => !v)
                    }}
                  >
                    {tableEditing ? '完成表编辑' : '在左侧改表'}
                  </button>
                )}
              </div>

              {current.table ? (
                <div className="vp-tour-table-summary">
                  <span>
                    已挂载「{current.table.title}」（{current.table.rows.length} 行）
                  </span>
                  <div className="vp-tour-bind-row">
                    <button className="vp-tour-mini is-primary" onClick={addMeasuredPierRow}>
                      + 测算当前墩入表
                    </button>
                    <button className="vp-tour-mini" onClick={addBlankRow}>
                      + 手动加行
                    </button>
                    <button className="vp-tour-mini is-danger" onClick={removeTableFromChapter}>
                      移除此表
                    </button>
                  </div>
                </div>
              ) : (
                <div className="vp-tour-tpl-grid">
                  <button className="vp-tour-tpl-btn" onClick={() => addTableToChapter('clearance')}>
                    <b>+ 临近铁路墩位净距表</b>
                    <span>自动测算中心距与路基边净距</span>
                  </button>
                  <button className="vp-tour-tpl-btn" onClick={() => addTableToChapter('params')}>
                    <b>+ 结构参数表</b>
                    <span>墩台标高、跨径与工艺备注</span>
                  </button>
                  <button className="vp-tour-tpl-btn" onClick={() => addTableToChapter('blank')}>
                    <b>+ 空白自定义表</b>
                    <span>自由改列名、增删行与三维绑定</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
