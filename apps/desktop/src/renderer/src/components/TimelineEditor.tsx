import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type WheelEvent as ReactWheelEvent,
} from 'react'
import type { Easing } from '@bimvz/core-types'
import {
  buildCameraClips,
  buildObjectMotionTracks,
  buildStage4DClips,
  CAMERA_MOVE_PRESETS,
  computeRulerStep,
  formatClock,
  OBJECT_ACTION_PRESETS,
  ratioToTime,
  snapTime,
  SPEED_CURVE_PRESETS,
  timePercent,
  type CameraClip,
  type CameraMovePresetId,
  type ObjectActionPresetId,
  type ObjectMotionTrack,
  type Stage4DClip,
} from '@bimvz/timeline'
import {
  addObjectReturnKeyframe,
  addTimelineMarker,
  appendCameraMovePreset,
  applyBatchStaggeredAppear,
  applyObjectActionPreset,
  changeAnimationDuration,
  clearObjectAnimationTrack,
  deleteAnimationById,
  deleteCameraClip,
  deleteObjectKeyframeGroup,
  deleteTimelineMarker,
  duplicateCameraClip,
  insertCameraFreezeAt,
  moveObjectKeyframeGroup,
  moveObjectMotionSegment,
  overwriteCameraClipEndpoint,
  patchAnimation,
  recordSelectedObjectKeyframe,
  renameCameraClip,
  retimeObjectVisibilitySpan,
  retimeStage4DBoundary,
  reverseCameraClip,
  setCameraClipCurve,
  setObjectSegmentCurve,
  setObjectVisibilityAt,
  setSceneTimelineExpanded,
  splitCameraClipAt,
  trimCameraClipDuration,
  updateTimelineMarker,
} from '../scene'
import {
  EASING_LABEL,
  type TimelineAnimationView,
  type TimelineMarkerView,
} from '../timeline-model'
import { getViewportSurface } from '../viewport-bridge'
import { useWorkbench } from '../store'
import { StudioIcon, type StudioIconName } from './StudioIcons'

const MOVE_PRESET_ICON: Record<CameraMovePresetId, StudioIconName> = {
  pushIn: 'pushIn',
  pullOut: 'pullOut',
  orbitLeft: 'orbitLeft',
  orbitRight: 'orbitRight',
  craneUp: 'craneUp',
  freeze: 'freeze',
}

const ACTION_PRESET_ICON: Record<ObjectActionPresetId, StudioIconName> = {
  hoistDrop: 'craneUp',
  slideIn: 'slideIn',
  riseUp: 'riseUp',
  spinWork: 'orbitRight',
  appearAt: 'eye',
  disappearOut: 'eyeOff',
  blinkFocus: 'sparkles',
  explodeOut: 'explode',
}

interface Props {
  view: TimelineAnimationView
  onClose: () => void
  onRecordCamera: () => void
  onRecordObject: () => void
  onPreviewRange?: (startTime: number, endTime: number) => void
}

type EditorSelection =
  | { kind: 'cameraClip'; clipIndex: number }
  | { kind: 'objectTrack'; targetId: string; time?: number }
  | { kind: 'stage4d'; stageIndex: number }
  | { kind: 'marker'; markerId: string }
  | null

type DragState =
  | {
      kind: 'trimCamera'
      clip: CameraClip
      ripple: boolean
      previewEnd: number
      snappedTarget: number | null
    }
  | {
      kind: 'moveObjectKey'
      targetId: string
      oldTime: number
      previewTime: number
      snappedTarget: number | null
    }
  | {
      kind: 'moveObjectSeg'
      targetId: string
      oldStart: number
      oldEnd: number
      grabOffsetSec: number
      previewStart: number
      snappedTarget: number | null
    }
  | {
      kind: 'trimObjectVis'
      targetId: string
      edge: 'left' | 'right'
      oldStart: number
      oldEnd: number
      previewStart: number
      previewEnd: number
      snappedTarget: number | null
    }
  | {
      kind: 'retimeStage4D'
      stageIndex: number
      prevBoundary: number
      oldBoundary: number
      nextBoundary: number
      previewBoundary: number
      snappedTarget: number | null
    }
  | {
      kind: 'scrub'
      snappedTarget: number | null
    }

function curveShortLabel(easing: string): string {
  return SPEED_CURVE_PRESETS.find((c) => c.id === easing)?.shortLabel ?? EASING_LABEL[easing as Easing] ?? '柔和'
}

function isTrackVisibleAtTime(tr: ObjectMotionTrack, t: number): boolean {
  if (tr.visibleSpans.length === 0) return false
  return tr.visibleSpans.some((sp) => t >= sp.startTime - 0.015 && t <= sp.endTime + 0.015)
}

export default function TimelineEditor({
  view,
  onClose,
  onRecordCamera,
  onRecordObject,
  onPreviewRange,
}: Props): ReactElement {
  const time = useWorkbench((s) => s.time)
  const playing = useWorkbench((s) => s.playing)
  const selectedId = useWorkbench((s) => s.selectedId)
  const selectedIds = useWorkbench((s) => s.selectedIds)
  const nodes = useWorkbench((s) => s.nodes)
  const activeCamera = useWorkbench((s) => s.activeCamera)
  const followCamera = useWorkbench((s) => s.followCamera)
  const autoKeyframe = useWorkbench((s) => s.autoKeyframe)
  const seek = useWorkbench((s) => s.seek)
  const select = useWorkbench((s) => s.select)
  const togglePlay = useWorkbench((s) => s.togglePlay)
  const setPlaying = useWorkbench((s) => s.setPlaying)
  const setFollowCamera = useWorkbench((s) => s.setFollowCamera)
  const toggleAutoKeyframe = useWorkbench((s) => s.toggleAutoKeyframe)
  const enterCamera = useWorkbench((s) => s.enterCamera)
  const exitCamera = useWorkbench((s) => s.exitCamera)
  const selectAnimation = useWorkbench((s) => s.selectAnimation)
  const reload = useWorkbench((s) => s.reload)
  const notify = useWorkbench((s) => s.notify)

  const [selection, setSelection] = useState<EditorSelection>(null)
  const [snapEnabled, setSnapEnabled] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [moveMenuPos, setMoveMenuPos] = useState<{ left: number; bottom: number } | null>(null)
  const [actionMenuPos, setActionMenuPos] = useState<{ left: number; bottom: number } | null>(null)
  const [curvePopup, setCurvePopup] = useState<{ clipIndex: number; left: number; bottom: number } | null>(null)
  const [inspectorW, setInspectorW] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem('bimvz/ccInspectorW'))
      return Number.isFinite(v) && v >= 220 && v <= 460 ? v : 284
    } catch {
      return 284
    }
  })
  const [resizingInsp, setResizingInsp] = useState(false)
  const [nameDraft, setNameDraft] = useState(view.name)
  const [durationDraft, setDurationDraft] = useState(view.duration.toFixed(1))
  const [drag, setDrag] = useState<DragState | null>(null)

  // 确保无论以何种方式挂载剪辑台，引擎底层都知道正在进行剪辑（配合自动K帧消除回弹）
  useEffect(() => {
    setSceneTimelineExpanded(true)
    return () => setSceneTimelineExpanded(false)
  }, [])

  const startInspectorResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>): void => {
      if (e.button !== 0) return
      e.preventDefault()
      const startX = e.clientX
      const startW = inspectorW
      setResizingInsp(true)
      const onMove = (ev: PointerEvent): void => {
        const next = Math.round(Math.max(220, Math.min(460, startW - (ev.clientX - startX))))
        setInspectorW(next)
        try {
          localStorage.setItem('bimvz/ccInspectorW', String(next))
        } catch {
          /* ignore */
        }
      }
      const onUp = (): void => {
        setResizingInsp(false)
        window.removeEventListener('pointermove', onMove)
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp, { once: true })
    },
    [inspectorW],
  )

  const lanesWrapRef = useRef<HTMLDivElement | null>(null)
  const scrollAreaRef = useRef<HTMLDivElement | null>(null)
  const prevAnimIdRef = useRef(view.id)

  const selectedNode = selectedId ? nodes.find((n) => n.id === selectedId) ?? null : null
  const animatableSelectedIds = useMemo(
    () =>
      selectedIds.filter((id) => {
        const n = nodes.find((x) => x.id === id)
        return Boolean(n && n.kind !== 'camera' && n.kind !== 'annotation')
      }),
    [selectedIds, nodes],
  )

  // 实时投影为剪映式多轨模型（含：镜头主轨 + 构件动作与在场显隐轨 + 4D 施工阶段轨）
  const cameraClips = useMemo(
    () => buildCameraClips(view.keyframes, view.markers, view.duration),
    [view.keyframes, view.markers, view.duration],
  )
  const objectTracks = useMemo(
    () =>
      buildObjectMotionTracks(view.keyframes, {
        duration: view.duration,
        pinnedTargetIds: animatableSelectedIds,
      }),
    [view.keyframes, view.duration, animatableSelectedIds],
  )
  const stage4DClips = useMemo(
    () => buildStage4DClips(view.keyframes, view.markers, view.duration),
    [view.keyframes, view.markers, view.duration],
  )

  const mainCameraId = cameraClips[0]?.cameraId ?? null
  const previewingCam = mainCameraId ? activeCamera?.objectId === mainCameraId : false

  // 磁吸候选时间点
  const snapCandidates = useMemo(() => {
    const set = new Set<number>([0, view.duration, time])
    for (const c of cameraClips) {
      set.add(c.startTime)
      set.add(c.endTime)
    }
    for (const tr of objectTracks) {
      for (const kt of tr.keyTimes) set.add(kt)
      for (const sp of tr.visibleSpans) {
        set.add(sp.startTime)
        set.add(sp.endTime)
      }
    }
    for (const s of stage4DClips) {
      set.add(s.startTime)
      set.add(s.endTime)
    }
    for (const m of view.markers) set.add(m.time)
    const step = computeRulerStep(view.duration, zoom).major
    for (let t = 0; t <= view.duration + 1e-4; t += step) set.add(Math.round(t * 100) / 100)
    return [...set]
  }, [cameraClips, objectTracks, stage4DClips, view.markers, view.duration, time, zoom])

  const selectedCameraClip: CameraClip | null =
    selection?.kind === 'cameraClip' ? cameraClips[selection.clipIndex] ?? null : null
  const selectedObjectTrack: ObjectMotionTrack | null =
    selection?.kind === 'objectTrack' ? objectTracks.find((t) => t.targetId === selection.targetId) ?? null : null
  const selectedStage4D: Stage4DClip | null =
    selection?.kind === 'stage4d' ? stage4DClips[selection.stageIndex] ?? null : null
  const selectedMarker: TimelineMarkerView | null =
    selection?.kind === 'marker' ? view.markers.find((m) => m.id === selection.markerId) ?? null : null

  const selectedKeyTime: number | null = useMemo(() => {
    if (selection?.kind !== 'objectTrack' || !selectedObjectTrack) return null
    if (selection.time !== undefined) return selection.time
    return selectedObjectTrack.keyTimes[0] ?? null
  }, [selection, selectedObjectTrack])

  // 当前播放头正处于哪个镜头片段内（供「✂ 分割」快捷判断）
  const clipUnderPlayhead = useMemo(
    () =>
      cameraClips.find(
        (c) => !c.isSingleKeyPlaceholder && time > c.startTime + 0.14 && time < c.endTime - 0.14,
      ) ?? null,
    [cameraClips, time],
  )

  const rulerTicks = useMemo(() => {
    const { major, minor } = computeRulerStep(view.duration, zoom)
    const out: Array<{ t: number; isMajor: boolean }> = []
    const steps = Math.ceil(view.duration / minor)
    for (let i = 0; i <= steps; i++) {
      const t = Math.round(i * minor * 1000) / 1000
      if (t > view.duration + 1e-4) break
      const isMajor = Math.abs(t % major) < 1e-3 || Math.abs(t - view.duration) < 1e-3
      out.push({ t, isMajor })
    }
    return out
  }, [view.duration, zoom])

  useEffect(() => {
    setNameDraft(view.name)
    setDurationDraft(view.duration.toFixed(1))
  }, [view.name, view.duration])

  useEffect(() => {
    if (prevAnimIdRef.current !== view.id) {
      prevAnimIdRef.current = view.id
      setSelection(null)
      setCurvePopup(null)
      setMoveMenuPos(null)
      setActionMenuPos(null)
      setZoom(1)
    }
  }, [view.id])

  // 点外部关闭浮层菜单
  useEffect(() => {
    if (!moveMenuPos && !actionMenuPos && !curvePopup) return
    const close = (): void => {
      setMoveMenuPos(null)
      setActionMenuPos(null)
      setCurvePopup(null)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [moveMenuPos, actionMenuPos, curvePopup])

  const seekWithCamFollow = useCallback(
    (targetTime: number) => {
      if (followCamera && mainCameraId && activeCamera?.objectId !== mainCameraId) {
        enterCamera(mainCameraId, { lockToView: false })
      }
      seek(targetTime)
    },
    [followCamera, mainCameraId, activeCamera, enterCamera, seek],
  )

  const clientXToTime = useCallback(
    (clientX: number, allowExtend = false): number => {
      const el = lanesWrapRef.current
      if (!el) return time
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0) return time
      const ratio = (clientX - rect.left) / rect.width
      if (allowExtend) {
        return Math.max(0, ratio * view.duration)
      }
      return ratioToTime(ratio, view.duration)
    },
    [time, view.duration],
  )

  const snapThresholdSec = useCallback((): number => {
    const el = lanesWrapRef.current
    const width = el?.getBoundingClientRect().width || 600
    return (8 / Math.max(120, width)) * view.duration
  }, [view.duration])

  // 全局拖拽驱动（镜头边界 / 构件关键点 / 构件整段平移 / 构件在场显隐边沿 / 4D 阶段交界 / 播放头）
  useEffect(() => {
    if (!drag) return
    const onMove = (e: PointerEvent): void => {
      const thresh = snapThresholdSec()
      if (drag.kind === 'scrub') {
        const raw = clientXToTime(e.clientX, false)
        const snapped = snapTime(
          raw,
          snapCandidates.filter((c) => Math.abs(c - time) > 1e-4),
          thresh,
          snapEnabled && !e.altKey,
        )
        setDrag({ kind: 'scrub', snappedTarget: snapped.snapTarget })
        seekWithCamFollow(snapped.time)
        return
      }
      if (drag.kind === 'trimCamera') {
        const raw = clientXToTime(e.clientX, drag.ripple)
        const minEnd = drag.clip.startTime + 0.3
        const filtered = snapCandidates.filter(
          (c) => Math.abs(c - drag.clip.endTime) > 0.02 && c >= minEnd,
        )
        const snapped = snapTime(Math.max(minEnd, raw), filtered, thresh, snapEnabled && !e.altKey)
        setDrag((prev) =>
          prev && prev.kind === 'trimCamera'
            ? { ...prev, previewEnd: Math.max(minEnd, snapped.time), snappedTarget: snapped.snapTarget }
            : prev,
        )
        return
      }
      if (drag.kind === 'moveObjectKey') {
        const raw = clientXToTime(e.clientX, false)
        const filtered = snapCandidates.filter((c) => Math.abs(c - drag.oldTime) > 0.02)
        const snapped = snapTime(raw, filtered, thresh, snapEnabled && !e.altKey)
        setDrag((prev) =>
          prev && prev.kind === 'moveObjectKey'
            ? { ...prev, previewTime: snapped.time, snappedTarget: snapped.snapTarget }
            : prev,
        )
        seek(snapped.time)
        return
      }
      if (drag.kind === 'moveObjectSeg') {
        const segDur = Math.max(0.1, drag.oldEnd - drag.oldStart)
        const rawStart = clientXToTime(e.clientX, false) - drag.grabOffsetSec
        const clampedStart = Math.max(0, Math.min(Math.max(0, view.duration - segDur), rawStart))
        const filtered = snapCandidates.filter(
          (c) => Math.abs(c - drag.oldStart) > 0.02 && Math.abs(c - drag.oldEnd) > 0.02,
        )
        const snapped = snapTime(clampedStart, filtered, thresh, snapEnabled && !e.altKey)
        const finalStart = Math.max(0, Math.min(Math.max(0, view.duration - segDur), snapped.time))
        setDrag((prev) =>
          prev && prev.kind === 'moveObjectSeg'
            ? { ...prev, previewStart: finalStart, snappedTarget: snapped.snapTarget }
            : prev,
        )
        seek(finalStart)
        return
      }
      if (drag.kind === 'trimObjectVis') {
        const raw = clientXToTime(e.clientX, false)
        const minGap = 0.25
        if (drag.edge === 'left') {
          const maxLeft = Math.max(0, drag.oldEnd - minGap)
          const clamped = Math.max(0, Math.min(maxLeft, raw))
          const filtered = snapCandidates.filter((c) => Math.abs(c - drag.oldStart) > 0.02 && c <= maxLeft)
          const snapped = snapTime(clamped, filtered, thresh, snapEnabled && !e.altKey)
          const finalS = Math.max(0, Math.min(maxLeft, snapped.time))
          setDrag((prev) =>
            prev && prev.kind === 'trimObjectVis'
              ? { ...prev, previewStart: finalS, snappedTarget: snapped.snapTarget }
              : prev,
          )
          seek(finalS)
        } else {
          const minRight = Math.min(view.duration, drag.oldStart + minGap)
          const clamped = Math.max(minRight, Math.min(view.duration, raw))
          const filtered = snapCandidates.filter((c) => Math.abs(c - drag.oldEnd) > 0.02 && c >= minRight)
          const snapped = snapTime(clamped, filtered, thresh, snapEnabled && !e.altKey)
          const finalE = Math.max(minRight, Math.min(view.duration, snapped.time))
          setDrag((prev) =>
            prev && prev.kind === 'trimObjectVis'
              ? { ...prev, previewEnd: finalE, snappedTarget: snapped.snapTarget }
              : prev,
          )
          seek(finalE)
        }
        return
      }
      if (drag.kind === 'retimeStage4D') {
        const raw = clientXToTime(e.clientX, false)
        const clamped = Math.max(drag.prevBoundary + 0.4, Math.min(drag.nextBoundary - 0.4, raw))
        const filtered = snapCandidates.filter((c) => Math.abs(c - drag.oldBoundary) > 0.02)
        const snapped = snapTime(clamped, filtered, thresh, snapEnabled && !e.altKey)
        const finalB = Math.max(drag.prevBoundary + 0.4, Math.min(drag.nextBoundary - 0.4, snapped.time))
        setDrag((prev) =>
          prev && prev.kind === 'retimeStage4D'
            ? { ...prev, previewBoundary: finalB, snappedTarget: snapped.snapTarget }
            : prev,
        )
        seek(finalB)
      }
    }

    const onUp = (): void => {
      setDrag((current) => {
        if (!current) return null
        if (current.kind === 'trimCamera') {
          const applied = trimCameraClipDuration(
            view.id,
            current.clip.cameraId,
            current.clip.startTime,
            current.clip.endTime,
            current.previewEnd,
            current.ripple,
          )
          if (applied !== null) {
            reload()
            const newDur = Math.max(0.3, applied - current.clip.startTime)
            notify(
              current.ripple
                ? `已将「${current.clip.label}」调整为 ${newDur.toFixed(1)}s（后续片段已磁吸顺延）`
                : `已微调边界至 ${formatClock(applied)}`,
            )
          }
        } else if (current.kind === 'moveObjectKey') {
          if (Math.abs(current.previewTime - current.oldTime) > 0.02) {
            moveObjectKeyframeGroup(view.id, current.targetId, current.oldTime, current.previewTime)
            reload()
            setSelection({ kind: 'objectTrack', targetId: current.targetId, time: current.previewTime })
            notify(`构件关键点已移至 ${formatClock(current.previewTime)}`)
          }
        } else if (current.kind === 'moveObjectSeg') {
          if (Math.abs(current.previewStart - current.oldStart) > 0.02) {
            const ok = moveObjectMotionSegment(
              view.id,
              current.targetId,
              current.oldStart,
              current.oldEnd,
              current.previewStart,
            )
            if (ok) {
              reload()
              setSelection({ kind: 'objectTrack', targetId: current.targetId, time: current.previewStart })
              notify(`构件动作已平移至 ${formatClock(current.previewStart)} 开始`)
            }
          }
        } else if (current.kind === 'trimObjectVis') {
          if (
            Math.abs(current.previewStart - current.oldStart) > 0.02 ||
            Math.abs(current.previewEnd - current.oldEnd) > 0.02
          ) {
            const ok = retimeObjectVisibilitySpan(
              view.id,
              current.targetId,
              current.oldStart,
              current.oldEnd,
              current.previewStart,
              current.previewEnd,
            )
            if (ok) {
              reload()
              setSelection({ kind: 'objectTrack', targetId: current.targetId })
              notify(
                `构件显示区间已设为 ${formatClock(current.previewStart)} 出现 → ${formatClock(current.previewEnd)} 消失`,
              )
            }
          }
        } else if (current.kind === 'retimeStage4D') {
          if (Math.abs(current.previewBoundary - current.oldBoundary) > 0.03) {
            retimeStage4DBoundary(
              view.id,
              current.prevBoundary,
              current.oldBoundary,
              current.previewBoundary,
              current.nextBoundary,
            )
            reload()
            notify(`4D 施工阶段交界已调至 ${formatClock(current.previewBoundary)}`)
          }
        }
        return null
      })
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp, { once: true })
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [
    drag !== null, // eslint-disable-line react-hooks/exhaustive-deps
    clientXToTime,
    snapThresholdSec,
    snapCandidates,
    snapEnabled,
    time,
    view.id,
    view.duration,
    seek,
    seekWithCamFollow,
    reload,
    notify,
  ])

  /* ---------------- 核心剪辑操作 ---------------- */

  const handleSplit = useCallback((): void => {
    if (!mainCameraId) {
      notify('先点「拍入镜头」或「运镜动作」生成镜头片段后再分割。')
      return
    }
    if (!clipUnderPlayhead) {
      notify('把白色播放头移到任意镜头片段中间，再点「分割」（快捷键 Ctrl+B）。')
      return
    }
    if (playing) setPlaying(false)
    const ok = splitCameraClipAt(view.id, mainCameraId, time)
    if (ok) {
      reload()
      notify(`已在 ${formatClock(time)} 处分割镜头！现在可以单独修改前后两段的时长、视角或曲线。`)
    }
  }, [mainCameraId, clipUnderPlayhead, playing, setPlaying, view.id, time, reload, notify])

  const handleFreeze = useCallback(
    (holdSec = 2.0): void => {
      if (!mainCameraId) {
        const surface = getViewportSurface()
        if (!surface) return
        const res = appendCameraMovePreset(view.id, surface.getCameraView(), 'freeze', holdSec)
        reload()
        selectAnimation(res.animationId)
        seekWithCamFollow(res.startTime)
        notify(`已用当前视角创建 ${holdSec}s 定格镜头。`)
        return
      }
      if (playing) setPlaying(false)
      const endT = insertCameraFreezeAt(view.id, mainCameraId, time, holdSec)
      if (endT !== null) {
        reload()
        seekWithCamFollow(time)
        notify(`已在 ${formatClock(time)} 插入 ${holdSec.toFixed(1)}s「定格解说」（后续镜头已自动顺延）。`)
      }
    },
    [mainCameraId, playing, setPlaying, view.id, time, reload, selectAnimation, seekWithCamFollow, notify],
  )

  const handleDuplicateSelected = useCallback((): void => {
    if (!selectedCameraClip || selectedCameraClip.isSingleKeyPlaceholder) {
      notify('先在镜头主轨里点选一个镜头片段，再点「复制」。')
      return
    }
    if (playing) setPlaying(false)
    const nextEnd = duplicateCameraClip(
      view.id,
      selectedCameraClip.cameraId,
      selectedCameraClip.startTime,
      selectedCameraClip.endTime,
    )
    if (nextEnd !== null) {
      reload()
      setSelection({ kind: 'cameraClip', clipIndex: selectedCameraClip.index + 1 })
      notify(`已复制「${selectedCameraClip.label}」并磁吸顺延后续片段。`)
    }
  }, [selectedCameraClip, playing, setPlaying, view.id, reload, notify])

  const handleDeleteSelected = useCallback((): void => {
    if (!selection) {
      notify('先在轨道上点击选中一个镜头片段、构件关键点或标记，再点删除。')
      return
    }
    if (playing) setPlaying(false)
    if (selection.kind === 'cameraClip' && selectedCameraClip) {
      deleteCameraClip(
        view.id,
        selectedCameraClip.cameraId,
        selectedCameraClip.startTime,
        selectedCameraClip.endTime,
        Boolean(selectedCameraClip.isSingleKeyPlaceholder),
        true,
      )
      setSelection(null)
      reload()
      notify(`已删除「${selectedCameraClip.label}」并自动磁吸补位（Ctrl+Z 可撤销）。`)
      return
    }
    if (selection.kind === 'objectTrack') {
      if (selection.time !== undefined) {
        deleteObjectKeyframeGroup(view.id, selection.targetId, selection.time)
        setSelection({ kind: 'objectTrack', targetId: selection.targetId })
        reload()
        notify('已删除该构件动作关键点（Ctrl+Z 可撤销）。')
      } else {
        clearObjectAnimationTrack(view.id, selection.targetId)
        setSelection(null)
        reload()
        notify('已清空该构件的全部动作与显隐动画（Ctrl+Z 可撤销）。')
      }
      return
    }
    if (selection.kind === 'marker' && selectedMarker) {
      deleteTimelineMarker(view.id, selectedMarker.id)
      setSelection(null)
      reload()
      notify('已删除章节标记。')
    }
  }, [selection, playing, setPlaying, selectedCameraClip, selectedMarker, view.id, reload, notify])

  const handleAppendMovePreset = (moveKind: CameraMovePresetId): void => {
    const surface = getViewportSurface()
    if (!surface) return
    if (playing) setPlaying(false)
    setMoveMenuPos(null)
    const res = appendCameraMovePreset(view.id, surface.getCameraView(), moveKind)
    reload()
    selectAnimation(res.animationId)
    setFollowCamera(true)
    enterCamera(res.cameraObjectId, { lockToView: false })
    const newIndex = Math.max(0, cameraClips.length)
    setSelection({ kind: 'cameraClip', clipIndex: newIndex })
    if (onPreviewRange) {
      onPreviewRange(res.startTime, res.endTime)
    } else {
      seek(res.startTime)
      setPlaying(true)
    }
    notify(`已追加「${res.label}」运镜片段（${(res.endTime - res.startTime).toFixed(1)}s）并自动预览！`)
  }

  /** 目标构件 ID 解析：优先用 3D 当前多选，若未选则回退到轨道里选中的构件 */
  const resolveActionTargetIds = useCallback((): string[] => {
    if (animatableSelectedIds.length > 0) return animatableSelectedIds
    if (selection?.kind === 'objectTrack') return [selection.targetId]
    return []
  }, [animatableSelectedIds, selection])

  const handleVisibilityAction = useCallback(
    (mode: 'appear' | 'disappear' | 'always', explicitTargetIds?: string[]): void => {
      const targets = explicitTargetIds && explicitTargetIds.length > 0 ? explicitTargetIds : resolveActionTargetIds()
      if (targets.length === 0) {
        notify('请先在 3D 视口或大纲里点击选中要控制「出现/消失」的构件！')
        return
      }
      if (playing) setPlaying(false)
      const res = setObjectVisibilityAt(view.id, targets, time, mode)
      if (!res) {
        notify('所选对象暂不支持显隐动画（摄像机/标注请使用图层开关）。')
        return
      }
      reload()
      selectAnimation(res.animationId)
      if (res.targetIds[0]) {
        setSelection({ kind: 'objectTrack', targetId: res.targetIds[0] })
      }
      const msg =
        mode === 'appear'
          ? `已设置 ${res.targetIds.length} 个构件在 ${formatClock(res.recordedTime)} 现身登场（此前自动隐藏）！`
          : mode === 'disappear'
            ? `已设置 ${res.targetIds.length} 个构件在 ${formatClock(res.recordedTime)} 退场消失！`
            : `已恢复所选构件全程显示。`
      notify(msg)
    },
    [resolveActionTargetIds, playing, setPlaying, view.id, time, reload, selectAnimation, notify],
  )

  const handleApplyObjectPreset = useCallback(
    (presetId: ObjectActionPresetId, explicitTargetIds?: string[]): void => {
      const targets = explicitTargetIds && explicitTargetIds.length > 0 ? explicitTargetIds : resolveActionTargetIds()
      if (targets.length === 0) {
        notify('请先在 3D 视口或大纲里选中 1 个或多个构件（或机械整机），再点一键动作特技！')
        return
      }
      if (playing) setPlaying(false)
      setActionMenuPos(null)
      const res = applyObjectActionPreset(view.id, targets, presetId, time)
      if (!res) {
        notify('当前选中的对象锁定或不支持该动作，请先解锁后再试。')
        return
      }
      reload()
      selectAnimation(res.animationId)
      if (res.targetIds[0]) {
        setSelection({ kind: 'objectTrack', targetId: res.targetIds[0], time: res.endTime })
      }
      if (presetId !== 'appearAt' && presetId !== 'disappearOut' && onPreviewRange) {
        onPreviewRange(res.startTime, res.endTime)
      } else {
        seek(res.startTime)
      }
      notify(`已为 ${res.targetIds.length} 个构件生成「${res.label}」动画（${formatClock(res.startTime)}–${formatClock(res.endTime)}）！`)
    },
    [resolveActionTargetIds, playing, setPlaying, view.id, time, reload, selectAnimation, onPreviewRange, seek, notify],
  )

  const handleBatchStaggered = useCallback((): void => {
    const targets = resolveActionTargetIds()
    if (targets.length < 2) {
      notify('按住 Ctrl 在 3D 视口多选 2 个及以上构件，即可一键「按顺序依次显现」！')
      return
    }
    if (playing) setPlaying(false)
    setActionMenuPos(null)
    const res = applyBatchStaggeredAppear(view.id, targets, Math.max(0.2, time), 3.0)
    if (!res) return
    reload()
    selectAnimation(res.animationId)
    onPreviewRange?.(0, res.endTime)
    notify(`已按里程顺序为 ${res.count} 个构件生成 3 秒依次显现动画并自动预览！`)
  }, [resolveActionTargetIds, playing, setPlaying, view.id, time, reload, selectAnimation, onPreviewRange, notify])

  const handleAddMarker = (): void => {
    const id = addTimelineMarker(view.id, time)
    if (!id) return
    reload()
    setSelection({ kind: 'marker', markerId: id })
    notify(`已在 ${formatClock(time)} 添加章节标记。`)
  }

  const handleDrawerKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    const target = e.target
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement
    ) {
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
      e.preventDefault()
      e.stopPropagation()
      handleSplit()
      return
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selection) {
      e.preventDefault()
      e.stopPropagation()
      handleDeleteSelected()
    }
  }

  const handleWheelZoom = (e: ReactWheelEvent<HTMLDivElement>): void => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    const delta = e.deltaY < 0 ? 0.35 : -0.35
    setZoom((z) => Math.max(1, Math.min(6, Math.round((z + delta) * 100) / 100)))
  }

  const commitName = (): void => {
    const trimmed = nameDraft.trim()
    if (!trimmed || trimmed === view.name) {
      setNameDraft(view.name)
      return
    }
    patchAnimation(view.id, { name: trimmed })
    reload()
  }

  const commitDuration = (): void => {
    const next = Number(durationDraft)
    if (!Number.isFinite(next) || next < 1) {
      setDurationDraft(view.duration.toFixed(1))
      return
    }
    changeAnimationDuration(view.id, next)
    reload()
    notify(`动画总时长已改为 ${next.toFixed(1)}s`)
  }

  const activeSnapGuide =
    drag && 'snappedTarget' in drag && drag.snappedTarget !== null ? drag.snappedTarget : null

  const hasSelectedInTracks = useMemo(
    () => Boolean(selectedNode && objectTracks.some((t) => t.targetId === selectedNode.id)),
    [selectedNode, objectTracks],
  )

  return (
    <div
      className="tl-drawer cc-studio"
      role="region"
      aria-label="巨婴级零门槛智能剪辑台"
      tabIndex={-1}
      onKeyDown={handleDrawerKeyDown}
    >
      {/* 顶部工具条：直观分组（自动K帧 + 构件运动显隐 + 镜头运镜 + 播放缩放） */}
      <div className="cc-toolbar">
        <div className="cc-tool-left">
          <div className="cc-brand">
            <span className="cc-brand-dot" />
            <input
              className="tl-anim-name-input"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
              title="点击重命名动画方案"
            />
          </div>

          <button
            className={`cc-tool-btn cc-autokey-btn${autoKeyframe ? ' is-autokey' : ''}`}
            onClick={() => {
              const next = !autoKeyframe
              toggleAutoKeyframe()
              notify(
                next
                  ? '已开启「自动K帧」：拖时间线再拖动 3D 构件，松手直接生成运动且绝不回弹！'
                  : '已暂停自动K帧（已有动画关键点的构件拖动仍会直接更新当前时刻，不会回弹）',
              )
            }}
            title="开启时：拖到任意时间点再拖动 3D 构件移动/旋转/缩放，松手即刻打帧，绝不回弹！"
          >
            <i className="cc-rec-dot" />
            <span>{autoKeyframe ? '自动K帧中' : '自动K帧关'}</span>
          </button>

          <span className="cc-sep" />

          {/* 构件动作 & 出现消失一指禅区 */}
          <button
            className="cc-tool-btn"
            onClick={onRecordObject}
            disabled={animatableSelectedIds.length === 0 && !selectedNode}
            title={
              selectedNode
                ? `把「${selectedNode.name}」此刻姿态记录在 ${formatClock(time)}`
                : '先在 3D 视口选中构件，再点击记录姿态'
            }
          >
            <StudioIcon name="cube" />
            <span>录姿态</span>
          </button>

          <button
            className="cc-tool-btn is-emerald"
            onClick={() => handleVisibilityAction('appear')}
            disabled={resolveActionTargetIds().length === 0}
            title={`让选中构件在 ${formatClock(time)} 才现身登场（此前隐藏）`}
          >
            <StudioIcon name="eye" />
            <span>此时出现</span>
          </button>

          <button
            className="cc-tool-btn is-amber"
            onClick={() => handleVisibilityAction('disappear')}
            disabled={resolveActionTargetIds().length === 0}
            title={`让选中构件在 ${formatClock(time)} 隐身消失`}
          >
            <StudioIcon name="eyeOff" />
            <span>此时消失</span>
          </button>

          <div className="cc-move-anchor" onPointerDown={(e) => e.stopPropagation()}>
            <button
              className={`cc-tool-btn is-violet${actionMenuPos ? ' is-on' : ''}`}
              onClick={(e) => {
                setMoveMenuPos(null)
                if (actionMenuPos) {
                  setActionMenuPos(null)
                  return
                }
                const rect = e.currentTarget.getBoundingClientRect()
                const left = Math.max(10, Math.min(window.innerWidth - 420, rect.left))
                const bottom = Math.max(12, window.innerHeight - rect.top + 8)
                setActionMenuPos({ left, bottom })
              }}
              title="一键生成专业构件施工动作（天车吊装 / 顶推 / 破土生长 / 旋转 / 闪烁 / 爆炸拆解）"
            >
              <StudioIcon name="sparkles" />
              <span>构件特技</span>
              <StudioIcon name="chevronDown" size={11} />
            </button>
            {actionMenuPos && (
              <div
                className="cc-move-pop is-fixed cc-action-pop"
                style={{ left: `${actionMenuPos.left}px`, bottom: `${actionMenuPos.bottom}px` }}
                role="menu"
              >
                <div className="cc-pop-head">
                  一键构件特技（对选中构件从 {formatClock(time)} 起立刻生成）
                </div>
                <div className="cc-move-grid">
                  {OBJECT_ACTION_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      className="cc-move-card"
                      onClick={() => handleApplyObjectPreset(preset.id)}
                    >
                      <span className={`cc-move-icon is-${preset.category}`}>
                        <StudioIcon name={ACTION_PRESET_ICON[preset.id]} size={15} />
                      </span>
                      <div>
                        <b>
                          {preset.label} <i>{preset.defaultDuration}s</i>
                        </b>
                        <span>{preset.description}</span>
                      </div>
                    </button>
                  ))}
                  {animatableSelectedIds.length >= 2 && (
                    <button className="cc-move-card is-wide" onClick={handleBatchStaggered}>
                      <span className="cc-move-icon is-visibility">
                        <StudioIcon name="layers" size={15} />
                      </span>
                      <div>
                        <b>
                          所选 {animatableSelectedIds.length} 个构件依次显现 <i>3.0s</i>
                        </b>
                        <span>按空间里程顺序在 3 秒内逐个流畅长出来，做多跨安装超直观</span>
                      </div>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <span className="cc-sep" />

          {/* 镜头拍摄与剪辑区 */}
          <button
            className="cc-tool-btn is-primary"
            onClick={onRecordCamera}
            title="把当前 3D 镜头拍为下一个镜头片段（连点自动顺延 +3s）"
          >
            <StudioIcon name="camera" />
            <span>拍镜头</span>
          </button>

          <div className="cc-move-anchor" onPointerDown={(e) => e.stopPropagation()}>
            <button
              className={`cc-tool-btn is-cyan${moveMenuPos ? ' is-on' : ''}`}
              onClick={(e) => {
                setActionMenuPos(null)
                if (moveMenuPos) {
                  setMoveMenuPos(null)
                  return
                }
                const rect = e.currentTarget.getBoundingClientRect()
                const left = Math.max(10, Math.min(window.innerWidth - 404, rect.left))
                const bottom = Math.max(12, window.innerHeight - rect.top + 8)
                setMoveMenuPos({ left, bottom })
              }}
              title="一键追加剪映式镜头运镜动作（推近/拉远/环绕/俯瞰/定格）"
            >
              <StudioIcon name="clapper" />
              <span>运镜</span>
              <StudioIcon name="chevronDown" size={11} />
            </button>
            {moveMenuPos && (
              <div
                className="cc-move-pop is-fixed"
                style={{ left: `${moveMenuPos.left}px`, bottom: `${moveMenuPos.bottom}px` }}
                role="menu"
              >
                <div className="cc-pop-head">一键拼接 3D 运镜片段（从末尾无缝衔接）</div>
                <div className="cc-move-grid">
                  {CAMERA_MOVE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      className="cc-move-card"
                      onClick={() => handleAppendMovePreset(preset.id)}
                    >
                      <span className="cc-move-icon">
                        <StudioIcon name={MOVE_PRESET_ICON[preset.id]} size={15} />
                      </span>
                      <div>
                        <b>
                          {preset.label} <i>{preset.defaultDuration}s</i>
                        </b>
                        <span>{preset.description}</span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <button
            className={`cc-tool-btn${clipUnderPlayhead ? ' is-ready' : ''}`}
            onClick={handleSplit}
            title="在白色播放头位置分割镜头片段（Ctrl+B）"
          >
            <StudioIcon name="scissors" />
            <span>分割</span>
          </button>
          <button
            className="cc-tool-btn"
            onClick={() => handleFreeze(2.0)}
            title="在当前播放头插入 2 秒定格停顿"
          >
            <StudioIcon name="freeze" />
            <span>定格2s</span>
          </button>
          <button
            className="cc-tool-btn"
            onClick={handleDuplicateSelected}
            disabled={!selectedCameraClip || Boolean(selectedCameraClip.isSingleKeyPlaceholder)}
            title="复制选中的镜头片段"
          >
            <StudioIcon name="copy" />
            <span>复制</span>
          </button>
          <button className="cc-tool-btn" onClick={handleAddMarker} title="在播放头添加章节标记">
            <StudioIcon name="flag" />
            <span>标记</span>
          </button>
          <button
            className="cc-tool-btn is-danger"
            onClick={handleDeleteSelected}
            disabled={!selection || selection.kind === 'stage4d'}
            title="删除选中的镜头/关键点/整条构件动画/标记（Delete）"
          >
            <StudioIcon name="trash" />
            <span>删除</span>
          </button>
        </div>

        <div className="cc-tool-right">
          {mainCameraId && (
            <button
              className={`cc-tool-btn${previewingCam ? ' is-on' : ''}`}
              onClick={() => (previewingCam ? exitCamera() : enterCamera(mainCameraId))}
              title="切换是否通过动画主镜头观看"
            >
              <StudioIcon name="video" />
              <span>{previewingCam ? '镜头中' : '看镜头'}</span>
            </button>
          )}

          <button
            className={`cc-tool-btn${snapEnabled ? ' is-on' : ''}`}
            onClick={() => setSnapEnabled((v) => !v)}
            title={snapEnabled ? '磁吸吸附已开启（按住 Alt 可临时自由拖动）' : '点击开启磁吸吸附'}
          >
            <StudioIcon name="magnet" />
            <span>磁吸</span>
          </button>

          <div className="cc-zoom-box" title="缩放时间轴标尺（也可在轨道区 Ctrl + 滚轮缩放）">
            <button
              className="cc-zoom-step"
              onClick={() => setZoom((z) => Math.max(1, Math.round((z - 0.5) * 10) / 10))}
              disabled={zoom <= 1}
            >
              −
            </button>
            <input
              type="range"
              min={1}
              max={6}
              step={0.25}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
              aria-label="时间轴缩放"
            />
            <button
              className="cc-zoom-step"
              onClick={() => setZoom((z) => Math.min(6, Math.round((z + 0.5) * 10) / 10))}
              disabled={zoom >= 6}
            >
              +
            </button>
            {zoom > 1 && (
              <button className="cc-zoom-fit" onClick={() => setZoom(1)} title="缩放至完整适应窗口">
                适应
              </button>
            )}
          </div>

          <button className="cc-tool-btn" onClick={togglePlay} title="播放/暂停（空格）" aria-label={playing ? '暂停' : '播放'}>
            <StudioIcon name={playing ? 'pause' : 'play'} size={12} />
          </button>

          <button className="cc-tool-btn" onClick={onClose} title="收起剪辑台">
            收起
          </button>
        </div>
      </div>

      {/* 巨婴级智能情景引导条：时刻用大白话告诉你「现在点/拖哪里立刻出效果」 */}
      <div className="cc-guide-ribbon">
        {selectedNode && selectedNode.kind !== 'camera' && selectedNode.kind !== 'annotation' ? (
          <>
            <span className="cc-guide-badge is-obj">
              <StudioIcon name="cube" size={11} />
              <span>
                已选：{animatableSelectedIds.length > 1 ? `${selectedNode.name} 等 ${animatableSelectedIds.length} 项` : selectedNode.name}
              </span>
            </span>
            <span className="cc-guide-text">
              {autoKeyframe
                ? time > 0.05
                  ? `当前停在 ${formatClock(time)}：在 3D 里直接拖动它到目标位置，松手自动成动画（绝不回弹）！`
                  : '把时间轴拖到比如 3.0s 再拖动该构件，自动生成 0→3s 运动；也可直接点右侧一键特技'
                : '把鼠标放到构件上移动后点「录姿态」，或直接点右侧一键特技'}
            </span>
            <div className="cc-guide-quick">
              <button className="cc-qpill is-emerald" onClick={() => handleVisibilityAction('appear')}>
                此时出现
              </button>
              <button className="cc-qpill is-amber" onClick={() => handleVisibilityAction('disappear')}>
                此时消失
              </button>
              <button className="cc-qpill is-violet" onClick={() => handleApplyObjectPreset('hoistDrop')}>
                天车吊装
              </button>
              <button className="cc-qpill is-violet" onClick={() => handleApplyObjectPreset('slideIn')}>
                平推滑移
              </button>
              <button className="cc-qpill is-violet" onClick={() => handleApplyObjectPreset('riseUp')}>
                破土生长
              </button>
              {!hasSelectedInTracks && (
                <button className="cc-qpill" onClick={onRecordObject}>
                  + 记一帧此刻姿态
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <span className="cc-guide-badge">
              <StudioIcon name="sparkles" size={11} />
              <span>零门槛提示</span>
            </span>
            <span className="cc-guide-text">
              <b>想让构件动/消失：</b>先在 3D 画面点中构件，把时间线拖到目标秒数后直接拖鼠标移动（松手自动成帧！），或一键点「此时出现 / 此时消失 / 构件特技」。
              <b style={{ marginLeft: 8 }}>想做航拍镜头：</b>转好 3D 画面点「拍镜头」或「运镜」。
            </span>
          </>
        )}
      </div>

      {/* 主体：左轨头 + 中积木轨道画布 + 右智能属性卡 */}
      <div className="cc-workspace">
        <div className="cc-tracks-shell" onWheel={handleWheelZoom}>
          {/* 左侧固定轨道头 */}
          <div className="cc-track-headers">
            <div className="cc-ruler-corner">
              <span>{formatClock(time)}</span>
              <i>{zoom.toFixed(1)}×</i>
            </div>

            <div className="cc-track-head is-main" title="镜头主轨：点击选中片段、拖右边沿改时长、点接缝换曲线">
              <span className="cc-track-icon is-cam">
                <StudioIcon name="video" size={13} />
              </span>
              <div className="cc-track-meta">
                <b>镜头主轨</b>
                <span>{cameraClips.length > 0 ? `${cameraClips.length} 个镜头片段` : '点击拍入镜头'}</span>
              </div>
              <button className="cc-track-plus" onClick={onRecordCamera} title="拍入当前 3D 视角">
                +
              </button>
            </div>

            {objectTracks.map((tr) => {
              const visNow = isTrackVisibleAtTime(tr, time)
              const isHeadSel = selection?.kind === 'objectTrack' && selection.targetId === tr.targetId
              const statusDesc = tr.hasMotionKeys && tr.hasVisibleKeys
                ? `运动${tr.keyTimes.length}点 · 显隐控制`
                : tr.hasVisibleKeys
                  ? '显隐在场控制'
                  : tr.hasMotionKeys
                    ? `${tr.keyTimes.length} 个姿态点`
                    : '已选待添加动作'

              return (
                <div
                  key={tr.targetId}
                  className={`cc-track-head is-obj${isHeadSel ? ' is-active' : ''}`}
                  onClick={() => {
                    select(tr.targetId)
                    setSelection({ kind: 'objectTrack', targetId: tr.targetId, time: tr.keyTimes[0] })
                  }}
                  title={`${tr.targetName}（${statusDesc}）｜点击打开右侧构件制作台`}
                >
                  <span className="cc-track-icon is-obj">
                    <StudioIcon name="cube" size={13} />
                  </span>
                  <div className="cc-track-meta">
                    <b>{tr.targetName}</b>
                    <span>{statusDesc}</span>
                  </div>
                  <button
                    className={`cc-track-mini${visNow ? ' is-vis-on' : ' is-vis-off'}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      select(tr.targetId)
                      handleVisibilityAction(visNow ? 'disappear' : 'appear', [tr.targetId])
                    }}
                    title={visNow ? `当前可见 — 点击设为在 ${formatClock(time)} 消失` : `当前隐藏 — 点击设为在 ${formatClock(time)} 出现`}
                  >
                    <StudioIcon name={visNow ? 'eye' : 'eyeOff'} size={11} />
                  </button>
                  <button
                    className="cc-track-plus"
                    onClick={(e) => {
                      e.stopPropagation()
                      select(tr.targetId)
                      const rec = recordSelectedObjectKeyframe(view.id, tr.targetId, time)
                      if (rec) {
                        reload()
                        setSelection({ kind: 'objectTrack', targetId: tr.targetId, time: rec.recordedTime })
                        notify(`已在 ${formatClock(rec.recordedTime)} 记录「${tr.targetName}」当前姿态`)
                      }
                    }}
                    title={`在 ${formatClock(time)} 记录此构件当前姿态`}
                  >
                    +
                  </button>
                </div>
              )
            })}

            {stage4DClips.length > 0 && (
              <div className="cc-track-head is-4d" title="4D 施工建造阶段轨：拖动阶段交界即可调整工序快慢">
                <span className="cc-track-icon is-4d">
                  <StudioIcon name="layers" size={13} />
                </span>
                <div className="cc-track-meta">
                  <b>4D 施工建造</b>
                  <span>{stage4DClips.length} 个施工阶段</span>
                </div>
              </div>
            )}
          </div>

          {/* 右侧可水平缩放滚动的积木画布 */}
          <div ref={scrollAreaRef} className="cc-lanes-scroll">
            <div ref={lanesWrapRef} className="cc-lanes-canvas" style={{ width: `${zoom * 100}%` }}>
              {/* 顶部刻度标尺 */}
              <div
                className="cc-ruler"
                onPointerDown={(e) => {
                  if (e.button !== 0) return
                  const raw = clientXToTime(e.clientX, false)
                  const snapped = snapTime(raw, snapCandidates, snapThresholdSec(), snapEnabled && !e.altKey)
                  seekWithCamFollow(snapped.time)
                  setDrag({ kind: 'scrub', snappedTarget: snapped.snapTarget })
                }}
              >
                {rulerTicks.map(({ t, isMajor }) => (
                  <Fragment key={t}>
                    <span
                      className={`cc-ruler-tick${isMajor ? ' is-major' : ''}`}
                      style={{ left: `${timePercent(t, view.duration)}%` }}
                    />
                    {isMajor && (
                      <span className="cc-ruler-num" style={{ left: `${timePercent(t, view.duration)}%` }}>
                        {t}s
                      </span>
                    )}
                  </Fragment>
                ))}

                {view.markers.map((marker) => (
                  <button
                    key={marker.id}
                    className={`cc-marker-flag${selection?.kind === 'marker' && selection.markerId === marker.id ? ' is-selected' : ''}`}
                    style={{ left: `${timePercent(marker.time, view.duration)}%`, borderColor: marker.color }}
                    title={`${marker.label} · ${formatClock(marker.time)}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      setSelection({ kind: 'marker', markerId: marker.id })
                      seekWithCamFollow(marker.time)
                    }}
                  >
                    <i style={{ background: marker.color }} />
                    <span>{marker.label}</span>
                  </button>
                ))}
              </div>

              {/* 轨 1：镜头主轨 */}
              <div
                className="cc-lane is-main"
                onPointerDown={(e) => {
                  if (e.button !== 0) return
                  const raw = clientXToTime(e.clientX, false)
                  seekWithCamFollow(raw)
                  setDrag({ kind: 'scrub', snappedTarget: null })
                }}
              >
                {cameraClips.length === 0 ? (
                  <div className="cc-empty-main" onPointerDown={(e) => e.stopPropagation()}>
                    <span>暂无镜头片段 — 转动 3D 画面后</span>
                    <button className="cc-inline-cta" onClick={onRecordCamera}>
                      <StudioIcon name="camera" size={12} />
                      <span>拍入第 1 个镜头</span>
                    </button>
                    <span>或点</span>
                    <button className="cc-inline-cta is-cyan" onClick={() => handleAppendMovePreset('pushIn')}>
                      <StudioIcon name="pushIn" size={12} />
                      <span>一键推近特写</span>
                    </button>
                  </div>
                ) : (
                  cameraClips.map((clip, idx) => {
                    const isTrimming = drag?.kind === 'trimCamera' && drag.clip.index === clip.index
                    const effEnd = isTrimming ? drag.previewEnd : clip.endTime
                    const effDur = Math.max(0.1, effEnd - clip.startTime)
                    const leftPct = timePercent(clip.startTime, view.duration)
                    const widthPct = Math.max(2.2, timePercent(effEnd, view.duration) - leftPct)
                    const isSelected = selection?.kind === 'cameraClip' && selection.clipIndex === clip.index

                    return (
                      <Fragment key={clip.id}>
                        <div
                          className={`cc-clip is-cam${clip.isFreeze ? ' is-freeze' : ''}${clip.isSingleKeyPlaceholder ? ' is-single' : ''}${isSelected ? ' is-selected' : ''}${isTrimming ? ' is-trimming' : ''}`}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          onPointerDown={(e) => {
                            e.stopPropagation()
                            setSelection({ kind: 'cameraClip', clipIndex: clip.index })
                            const raw = clientXToTime(e.clientX, false)
                            seekWithCamFollow(raw)
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation()
                            if (onPreviewRange && !clip.isSingleKeyPlaceholder) {
                              onPreviewRange(clip.startTime, clip.endTime)
                            }
                          }}
                          title={`${clip.label}（${effDur.toFixed(1)}s · ${curveShortLabel(clip.easing)}）｜双击预览本段｜拖右边沿改时长`}
                        >
                          <div className="cc-clip-top">
                            <span className="cc-clip-title">
                              <StudioIcon name={clip.isFreeze ? 'freeze' : 'video'} size={11} />
                              <span>{clip.label}</span>
                            </span>
                            <span className="cc-clip-dur">{effDur.toFixed(1)}s</span>
                          </div>
                          <div className="cc-clip-sub">
                            <span>{clip.isFreeze ? '定格画面' : `${curveShortLabel(clip.easing)}运镜`}</span>
                            {!clip.isSingleKeyPlaceholder && (
                              <span>
                                {formatClock(clip.startTime)}–{formatClock(effEnd)}
                              </span>
                            )}
                          </div>

                          {!clip.isSingleKeyPlaceholder && (
                            <div
                              className="cc-trim-handle"
                              title="左右拖动调整本镜时长（默认磁吸顺延后续镜头；按住 Alt 仅微调交界）"
                              onPointerDown={(e: ReactPointerEvent<HTMLDivElement>) => {
                                if (e.button !== 0) return
                                e.stopPropagation()
                                setSelection({ kind: 'cameraClip', clipIndex: clip.index })
                                setDrag({
                                  kind: 'trimCamera',
                                  clip,
                                  ripple: !e.altKey,
                                  previewEnd: clip.endTime,
                                  snappedTarget: null,
                                })
                              }}
                            >
                              <i />
                            </div>
                          )}
                        </div>

                        {!clip.isSingleKeyPlaceholder && idx < cameraClips.length - 1 && (
                          <div
                            className="cc-seam-anchor"
                            style={{ left: `${timePercent(effEnd, view.duration)}%` }}
                            onPointerDown={(e) => e.stopPropagation()}
                          >
                            <button
                              className={`cc-seam-btn${curvePopup?.clipIndex === clip.index ? ' is-open' : ''}`}
                              title={`点击切换「${clip.label}」速度曲线（当前：${curveShortLabel(clip.easing)}）`}
                              onClick={(e) => {
                                if (curvePopup?.clipIndex === clip.index) {
                                  setCurvePopup(null)
                                  return
                                }
                                const rect = e.currentTarget.getBoundingClientRect()
                                const left = Math.max(10, Math.min(window.innerWidth - 180, rect.left - 72))
                                const bottom = Math.max(12, window.innerHeight - rect.top + 8)
                                setCurvePopup({ clipIndex: clip.index, left, bottom })
                              }}
                            >
                              ✦
                            </button>
                          </div>
                        )}
                      </Fragment>
                    )
                  })
                )}
              </div>

              {/* 轨 2+：构件动作与在场显隐轨（绿色在场条可拖出现/消失，紫色动作块可整体拖移） */}
              {objectTracks.map((tr) => {
                const trackSel = selection?.kind === 'objectTrack' && selection.targetId === tr.targetId
                return (
                  <div
                    key={tr.targetId}
                    className={`cc-lane is-obj${trackSel ? ' is-track-sel' : ''}`}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return
                      select(tr.targetId)
                      setSelection({ kind: 'objectTrack', targetId: tr.targetId })
                      seek(clientXToTime(e.clientX, false))
                      setDrag({ kind: 'scrub', snappedTarget: null })
                    }}
                  >
                    {/* 在场显示条（绿色胶囊条）：左端拖动改出现时刻，右端拖动改消失时刻！ */}
                    {tr.visibleSpans.map((sp) => {
                      const isTrimVis =
                        drag?.kind === 'trimObjectVis' &&
                        drag.targetId === tr.targetId &&
                        Math.abs(drag.oldStart - sp.startTime) < 0.05 &&
                        Math.abs(drag.oldEnd - sp.endTime) < 0.05
                      const sTime = isTrimVis ? drag.previewStart : sp.startTime
                      const eTime = isTrimVis ? drag.previewEnd : sp.endTime
                      const leftPct = timePercent(sTime, view.duration)
                      const widthPct = Math.max(1.8, timePercent(eTime, view.duration) - leftPct)
                      const isCustom = tr.hasVisibleKeys || isTrimVis

                      return (
                        <div
                          key={sp.id}
                          className={`cc-vis-span${isCustom ? ' is-custom' : ' is-full'}${isTrimVis ? ' is-trimming' : ''}`}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          title={
                            isCustom
                              ? `${tr.targetName} 在场区间：${formatClock(sTime)} 出现 → ${formatClock(eTime)} 消失（左右拖边沿调节时间）`
                              : `${tr.targetName} 全程显示（拖动左/右白边沿即可设定何时出现或何时消失！）`
                          }
                        >
                          {isCustom && widthPct > 12 && (
                            <span className="cc-vis-label">
                              {sTime > 0.05 ? `${formatClock(sTime)}出现` : '开头显示'}
                              {eTime < view.duration - 0.05 ? ` · ${formatClock(eTime)}消失` : ''}
                            </span>
                          )}

                          <div
                            className="cc-vis-handle is-left"
                            title="向右拖动设置「出现时刻」（之前保持隐藏）"
                            onPointerDown={(e) => {
                              if (e.button !== 0) return
                              e.stopPropagation()
                              select(tr.targetId)
                              setSelection({ kind: 'objectTrack', targetId: tr.targetId })
                              setDrag({
                                kind: 'trimObjectVis',
                                targetId: tr.targetId,
                                edge: 'left',
                                oldStart: sp.startTime,
                                oldEnd: sp.endTime,
                                previewStart: sp.startTime,
                                previewEnd: sp.endTime,
                                snappedTarget: null,
                              })
                            }}
                          />
                          <div
                            className="cc-vis-handle is-right"
                            title="向左拖动设置「消失时刻」（之后隐身）"
                            onPointerDown={(e) => {
                              if (e.button !== 0) return
                              e.stopPropagation()
                              select(tr.targetId)
                              setSelection({ kind: 'objectTrack', targetId: tr.targetId })
                              setDrag({
                                kind: 'trimObjectVis',
                                targetId: tr.targetId,
                                edge: 'right',
                                oldStart: sp.startTime,
                                oldEnd: sp.endTime,
                                previewStart: sp.startTime,
                                previewEnd: sp.endTime,
                                snappedTarget: null,
                              })
                            }}
                          />
                        </div>
                      )
                    })}

                    {/* 紫色构件运动片段（支持整段拖移） */}
                    {tr.segments.map((seg) => {
                      const isMovingSeg =
                        drag?.kind === 'moveObjectSeg' &&
                        drag.targetId === tr.targetId &&
                        Math.abs(drag.oldStart - seg.startTime) < 0.02 &&
                        Math.abs(drag.oldEnd - seg.endTime) < 0.02
                      const sTime = isMovingSeg ? drag.previewStart : seg.startTime
                      const segDur = Math.max(0.1, seg.endTime - seg.startTime)
                      const eTime = Math.min(view.duration, sTime + segDur)
                      const leftPct = timePercent(sTime, view.duration)
                      const widthPct = Math.max(2, timePercent(eTime, view.duration) - leftPct)

                      return (
                        <div
                          key={seg.id}
                          className={`cc-clip is-obj${isMovingSeg ? ' is-trimming' : ''}`}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          onPointerDown={(e) => {
                            if (e.button !== 0) return
                            e.stopPropagation()
                            select(tr.targetId)
                            setSelection({ kind: 'objectTrack', targetId: tr.targetId, time: seg.endTime })
                            const pointerT = clientXToTime(e.clientX, false)
                            if (seg.keyTimes.length >= 2) {
                              setDrag({
                                kind: 'moveObjectSeg',
                                targetId: tr.targetId,
                                oldStart: seg.startTime,
                                oldEnd: seg.endTime,
                                grabOffsetSec: Math.max(0, pointerT - seg.startTime),
                                previewStart: seg.startTime,
                                snappedTarget: null,
                              })
                            } else {
                              seek(seg.startTime)
                            }
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation()
                            onPreviewRange?.(seg.startTime, seg.endTime)
                          }}
                          title={`${tr.targetName} 运动动作（${seg.duration.toFixed(1)}s · ${curveShortLabel(seg.easing)}）｜左右拖动平移整段动作｜双击预览`}
                        >
                          <span className="cc-obj-bar-label">
                            {tr.targetName} · {seg.duration.toFixed(1)}s
                          </span>
                        </div>
                      )
                    })}

                    {/* 姿态菱形关键点（可拖动单点时间 + 磁吸） */}
                    {tr.keyTimes.map((kt) => {
                      const isDraggingKey =
                        drag?.kind === 'moveObjectKey' &&
                        drag.targetId === tr.targetId &&
                        Math.abs(drag.oldTime - kt) < 0.01
                      const isMovingWithSeg =
                        drag?.kind === 'moveObjectSeg' &&
                        drag.targetId === tr.targetId &&
                        (Math.abs(drag.oldStart - kt) < 0.02 || Math.abs(drag.oldEnd - kt) < 0.02)
                      const showT = isDraggingKey
                        ? drag.previewTime
                        : isMovingWithSeg
                          ? kt + (drag.previewStart - drag.oldStart)
                          : kt
                      const isSel =
                        selection?.kind === 'objectTrack' &&
                        selection.targetId === tr.targetId &&
                        selection.time !== undefined &&
                        Math.abs(selection.time - kt) < 0.02
                      return (
                        <button
                          key={kt}
                          className={`cc-kf-pin${isSel ? ' is-selected' : ''}${isDraggingKey ? ' is-dragging' : ''}`}
                          style={{ left: `${timePercent(showT, view.duration)}%` }}
                          title={`${tr.targetName} · ${formatClock(showT)}（左右拖动微调此姿态时刻）`}
                          onPointerDown={(e) => {
                            if (e.button !== 0) return
                            e.stopPropagation()
                            select(tr.targetId)
                            setSelection({ kind: 'objectTrack', targetId: tr.targetId, time: kt })
                            seek(kt)
                            setDrag({
                              kind: 'moveObjectKey',
                              targetId: tr.targetId,
                              oldTime: kt,
                              previewTime: kt,
                              snappedTarget: null,
                            })
                          }}
                        />
                      )
                    })}
                  </div>
                )
              })}

              {/* 轨 N：4D 施工阶段轨 */}
              {stage4DClips.length > 0 && (
                <div
                  className="cc-lane is-4d"
                  onPointerDown={(e) => {
                    if (e.button !== 0) return
                    seek(clientXToTime(e.clientX, false))
                    setDrag({ kind: 'scrub', snappedTarget: null })
                  }}
                >
                  {stage4DClips.map((stage, idx) => {
                    const isLeftTrimmed =
                      drag?.kind === 'retimeStage4D' && drag.stageIndex === idx - 1
                    const isRightTrimmed =
                      drag?.kind === 'retimeStage4D' && drag.stageIndex === idx
                    const sTime = isLeftTrimmed ? drag.previewBoundary : stage.startTime
                    const eTime = isRightTrimmed ? drag.previewBoundary : stage.endTime
                    const leftPct = timePercent(sTime, view.duration)
                    const widthPct = Math.max(2, timePercent(eTime, view.duration) - leftPct)
                    const isSel = selection?.kind === 'stage4d' && selection.stageIndex === idx

                    return (
                      <div
                        key={stage.id}
                        className={`cc-clip is-4d${isSel ? ' is-selected' : ''}`}
                        style={{
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                          borderColor: stage.color,
                          background: `linear-gradient(180deg, ${stage.color}36 0%, ${stage.color}1c 100%)`,
                        }}
                        onPointerDown={(e) => {
                          e.stopPropagation()
                          setSelection({ kind: 'stage4d', stageIndex: idx })
                          seek(sTime)
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation()
                          onPreviewRange?.(sTime, eTime)
                        }}
                        title={`${stage.label}（${stage.meshCount} 个构件 · ${(eTime - sTime).toFixed(1)}s）｜拖动右边沿可调工序快慢`}
                      >
                        <div className="cc-clip-top">
                          <span className="cc-clip-title">{stage.label}</span>
                          <span className="cc-clip-dur">{(eTime - sTime).toFixed(1)}s</span>
                        </div>
                        <div className="cc-clip-sub">
                          <span>{stage.meshCount} 构件出现</span>
                        </div>

                        {idx < stage4DClips.length - 1 && (
                          <div
                            className="cc-trim-handle"
                            title="左右拖动调整相邻两个施工阶段的节奏分配"
                            onPointerDown={(e) => {
                              if (e.button !== 0) return
                              e.stopPropagation()
                              const nextStage = stage4DClips[idx + 1]!
                              setSelection({ kind: 'stage4d', stageIndex: idx })
                              setDrag({
                                kind: 'retimeStage4D',
                                stageIndex: idx,
                                prevBoundary: stage.startTime,
                                oldBoundary: stage.endTime,
                                nextBoundary: nextStage.endTime,
                                previewBoundary: stage.endTime,
                                snappedTarget: null,
                              })
                            }}
                          >
                            <i />
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}

              {/* 磁吸青色对齐参考线 */}
              {activeSnapGuide !== null && (
                <div
                  className="cc-snap-line"
                  style={{ left: `${timePercent(activeSnapGuide, view.duration)}%` }}
                  aria-hidden
                >
                  <span>
                    <StudioIcon name="magnet" size={10} />
                    {formatClock(activeSnapGuide)}
                  </span>
                </div>
              )}

              {/* 通栏锐白垂直播放头 */}
              <div
                className="cc-playhead"
                style={{ left: `${timePercent(time, view.duration)}%` }}
                aria-hidden
              >
                <i className="cc-playhead-cap" />
              </div>
            </div>
          </div>
        </div>

        {/* 镜头速度曲线浮卡 */}
        {curvePopup && cameraClips[curvePopup.clipIndex] && (
          <div
            className="cc-curve-pop is-fixed"
            style={{ left: `${curvePopup.left}px`, bottom: `${curvePopup.bottom}px` }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="cc-curve-pop-title">切换运镜速度曲线</div>
            {SPEED_CURVE_PRESETS.map((c) => {
              const targetClip = cameraClips[curvePopup.clipIndex]!
              return (
                <button
                  key={c.id}
                  className={`cc-curve-opt${targetClip.easing === c.id ? ' is-active' : ''}`}
                  onClick={() => {
                    setCameraClipCurve(view.id, targetClip.cameraId, targetClip.endTime, c.id as Easing)
                    setCurvePopup(null)
                    reload()
                    notify(`已将「${targetClip.label}」切换为「${c.label}」`)
                  }}
                >
                  <svg viewBox="0 0 28 16" width="24" height="14" aria-hidden>
                    <path d={c.svgPath} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                  <span>{c.label}</span>
                </button>
              )
            })}
          </div>
        )}

        {/* 右侧智能属性与巨婴向导工坊 */}
        <div
          className={`cc-insp-resizer${resizingInsp ? ' is-dragging' : ''}`}
          onPointerDown={startInspectorResize}
          onDoubleClick={() => setInspectorW(284)}
          title="左右拖动调整右侧制作卡宽度（双击恢复默认）"
        />
        <aside className="cc-inspector" style={{ flex: `0 0 ${inspectorW}px` }}>
          {selectedCameraClip ? (
            <div className="cc-insp-body">
              <div className="cc-insp-head">
                <span className="cc-insp-tag is-cam">
                  <StudioIcon name={selectedCameraClip.isFreeze ? 'freeze' : 'video'} size={12} />
                  <span>{selectedCameraClip.isFreeze ? '定格片段' : `镜头 ${selectedCameraClip.index + 1}`}</span>
                </span>
                {!selectedCameraClip.isSingleKeyPlaceholder && (
                  <button
                    className="cc-mini-btn is-cyan"
                    onClick={() => onPreviewRange?.(selectedCameraClip.startTime, selectedCameraClip.endTime)}
                    title="只播放预览这一段镜头"
                  >
                    <StudioIcon name="play" size={10} />
                    <span>预览本段</span>
                  </button>
                )}
              </div>

              <div className="cc-field">
                <label>镜头名称</label>
                <input
                  key={`${selectedCameraClip.id}-${selectedCameraClip.label}`}
                  className="cc-text-input"
                  defaultValue={selectedCameraClip.label}
                  onBlur={(e) => {
                    const next = e.currentTarget.value.trim()
                    if (next && next !== selectedCameraClip.label) {
                      renameCameraClip(view.id, selectedCameraClip.startTime, next)
                      reload()
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                  }}
                />
              </div>

              {!selectedCameraClip.isSingleKeyPlaceholder && (
                <>
                  <div className="cc-field">
                    <label>
                      片段时长
                      <span className="cc-field-val">{selectedCameraClip.duration.toFixed(1)}s</span>
                    </label>
                    <div className="cc-pill-row">
                      {[2, 3, 4, 6].map((sec) => (
                        <button
                          key={sec}
                          className={`cc-pill${Math.abs(selectedCameraClip.duration - sec) < 0.15 ? ' is-active' : ''}`}
                          onClick={() => {
                            trimCameraClipDuration(
                              view.id,
                              selectedCameraClip.cameraId,
                              selectedCameraClip.startTime,
                              selectedCameraClip.endTime,
                              selectedCameraClip.startTime + sec,
                              true,
                            )
                            reload()
                            notify(`已将「${selectedCameraClip.label}」时长设为 ${sec}s`)
                          }}
                        >
                          {sec}s
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="cc-field">
                    <label>运镜速度曲线</label>
                    <div className="cc-curve-grid">
                      {SPEED_CURVE_PRESETS.map((c) => (
                        <button
                          key={c.id}
                          className={`cc-curve-btn${selectedCameraClip.easing === c.id ? ' is-active' : ''}`}
                          onClick={() => {
                            setCameraClipCurve(
                              view.id,
                              selectedCameraClip.cameraId,
                              selectedCameraClip.endTime,
                              c.id as Easing,
                            )
                            reload()
                            notify(`速度曲线已设为「${c.label}」`)
                          }}
                          title={c.description}
                        >
                          <svg viewBox="0 0 28 16" width="24" height="13" aria-hidden>
                            <path d={c.svgPath} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                          </svg>
                          <span>{c.shortLabel}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="cc-field">
                    <label>所见即所得更新视角</label>
                    <div className="cc-btn-grid">
                      <button
                        className="cc-act-btn"
                        onClick={() => {
                          const s = getViewportSurface()
                          if (!s) return
                          overwriteCameraClipEndpoint(
                            view.id,
                            selectedCameraClip.cameraId,
                            selectedCameraClip.startTime,
                            s.getCameraView(),
                          )
                          reload()
                          notify('已用当前 3D 视角更新此段起点！')
                        }}
                      >
                        <StudioIcon name="camera" size={12} />
                        <span>设为起点</span>
                      </button>
                      <button
                        className="cc-act-btn"
                        onClick={() => {
                          const s = getViewportSurface()
                          if (!s) return
                          overwriteCameraClipEndpoint(
                            view.id,
                            selectedCameraClip.cameraId,
                            selectedCameraClip.endTime,
                            s.getCameraView(),
                          )
                          reload()
                          notify('已用当前 3D 视角更新此段终点！')
                        }}
                      >
                        <StudioIcon name="camera" size={12} />
                        <span>设为终点</span>
                      </button>
                      <button
                        className="cc-act-btn"
                        onClick={() => {
                          reverseCameraClip(
                            view.id,
                            selectedCameraClip.cameraId,
                            selectedCameraClip.startTime,
                            selectedCameraClip.endTime,
                          )
                          reload()
                          notify('已倒放此段运镜方向！')
                        }}
                      >
                        <StudioIcon name="reverse" size={12} />
                        <span>倒放运镜</span>
                      </button>
                      <button
                        className="cc-act-btn"
                        onClick={() => {
                          const mid = (selectedCameraClip.startTime + selectedCameraClip.endTime) / 2
                          if (splitCameraClipAt(view.id, selectedCameraClip.cameraId, mid)) {
                            reload()
                            notify(`已在 ${formatClock(mid)} 处平分该镜头！`)
                          }
                        }}
                      >
                        <StudioIcon name="scissors" size={12} />
                        <span>居中平分</span>
                      </button>
                    </div>
                  </div>
                </>
              )}

              <div className="cc-insp-foot">
                <button
                  className="cc-mini-btn"
                  onClick={handleDuplicateSelected}
                  disabled={Boolean(selectedCameraClip.isSingleKeyPlaceholder)}
                >
                  <StudioIcon name="copy" size={11} />
                  <span>复制</span>
                </button>
                <button className="cc-mini-btn is-danger" onClick={handleDeleteSelected}>
                  <StudioIcon name="trash" size={11} />
                  <span>删除片段</span>
                </button>
              </div>
            </div>
          ) : selectedObjectTrack ? (
            <div className="cc-insp-body">
              <div className="cc-insp-head">
                <span className="cc-insp-tag is-obj">
                  <StudioIcon name="cube" size={12} />
                  <span>构件导演台</span>
                </span>
                {selectedObjectTrack.segments[0] && (
                  <button
                    className="cc-mini-btn is-cyan"
                    onClick={() => {
                      const s = selectedObjectTrack.segments[0]!
                      const lastE = selectedObjectTrack.segments[selectedObjectTrack.segments.length - 1]!.endTime
                      onPreviewRange?.(s.startTime, Math.max(s.startTime + 0.5, lastE))
                    }}
                  >
                    <StudioIcon name="play" size={10} />
                    <span>预览</span>
                  </button>
                )}
              </div>

              <div className="cc-obj-title">{selectedObjectTrack.targetName}</div>

              {/* 1. 显隐控制：出现与消失一目了然 */}
              <div className="cc-field">
                <label>
                  显示与消失时机
                  <span className="cc-field-val">
                    {selectedObjectTrack.hasVisibleKeys && selectedObjectTrack.visibleSpans[0]
                      ? `${formatClock(selectedObjectTrack.visibleSpans[0].startTime)}–${formatClock(selectedObjectTrack.visibleSpans[0].endTime)}`
                      : '全程显示'}
                  </span>
                </label>
                <div className="cc-btn-grid">
                  <button
                    className="cc-act-btn is-emerald"
                    onClick={() => handleVisibilityAction('appear', [selectedObjectTrack.targetId])}
                  >
                    <StudioIcon name="eye" size={12} />
                    <span>在 {formatClock(time)} 出现</span>
                  </button>
                  <button
                    className="cc-act-btn is-amber"
                    onClick={() => handleVisibilityAction('disappear', [selectedObjectTrack.targetId])}
                  >
                    <StudioIcon name="eyeOff" size={12} />
                    <span>在 {formatClock(time)} 消失</span>
                  </button>
                  <button
                    className="cc-act-btn"
                    onClick={() => handleApplyObjectPreset('blinkFocus', [selectedObjectTrack.targetId])}
                  >
                    <StudioIcon name="sparkles" size={12} />
                    <span>闪烁高亮3次</span>
                  </button>
                  <button
                    className="cc-act-btn"
                    onClick={() => handleVisibilityAction('always', [selectedObjectTrack.targetId])}
                  >
                    <StudioIcon name="reverse" size={12} />
                    <span>恢复全程显示</span>
                  </button>
                </div>
              </div>

              {/* 2. 一键动作特技与往返 */}
              <div className="cc-field">
                <label>一键动作魔法（从 {formatClock(time)} 开始）</label>
                <div className="cc-btn-grid">
                  <button
                    className="cc-act-btn"
                    onClick={() => handleApplyObjectPreset('hoistDrop', [selectedObjectTrack.targetId])}
                  >
                    <StudioIcon name="craneUp" size={12} />
                    <span>天车吊装落位</span>
                  </button>
                  <button
                    className="cc-act-btn"
                    onClick={() => handleApplyObjectPreset('slideIn', [selectedObjectTrack.targetId])}
                  >
                    <StudioIcon name="slideIn" size={12} />
                    <span>平推顶推滑移</span>
                  </button>
                  <button
                    className="cc-act-btn"
                    onClick={() => handleApplyObjectPreset('riseUp', [selectedObjectTrack.targetId])}
                  >
                    <StudioIcon name="riseUp" size={12} />
                    <span>破土生长成型</span>
                  </button>
                  <button
                    className="cc-act-btn"
                    onClick={() => handleApplyObjectPreset('spinWork', [selectedObjectTrack.targetId])}
                  >
                    <StudioIcon name="orbitRight" size={12} />
                    <span>旋转作业 360°</span>
                  </button>
                </div>
                {selectedObjectTrack.keyTimes.length >= 2 && (
                  <button
                    className="cc-act-btn is-full"
                    style={{ marginTop: 4 }}
                    onClick={() => {
                      const lastT = selectedObjectTrack.keyTimes[selectedObjectTrack.keyTimes.length - 1]!
                      const tRet = addObjectReturnKeyframe(view.id, selectedObjectTrack.targetId, lastT, 2.5)
                      if (tRet !== null) {
                        reload()
                        setSelection({ kind: 'objectTrack', targetId: selectedObjectTrack.targetId, time: tRet })
                        onPreviewRange?.(selectedObjectTrack.keyTimes[0]!, tRet)
                        notify(`已追加原路返回起点动作（至 ${formatClock(tRet)}）！`)
                      }
                    }}
                  >
                    <StudioIcon name="reverse" size={12} />
                    <span>原路返回起点（一去一回完整动作）</span>
                  </button>
                )}
              </div>

              {/* 3. 姿态关键点曲线与更新 */}
              {selectedKeyTime !== null && (
                <>
                  <div className="cc-field">
                    <label>
                      运动速度曲线
                      <span className="cc-field-val">@{formatClock(selectedKeyTime)}</span>
                    </label>
                    <div className="cc-curve-grid">
                      {SPEED_CURVE_PRESETS.map((c) => (
                        <button
                          key={c.id}
                          className="cc-curve-btn"
                          onClick={() => {
                            setObjectSegmentCurve(view.id, selectedObjectTrack.targetId, selectedKeyTime, c.id as Easing)
                            reload()
                            notify(`构件曲线已设为「${c.label}」`)
                          }}
                        >
                          <svg viewBox="0 0 28 16" width="24" height="13" aria-hidden>
                            <path d={c.svgPath} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                          </svg>
                          <span>{c.shortLabel}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <button
                    className="cc-act-btn is-full"
                    onClick={() => {
                      recordSelectedObjectKeyframe(view.id, selectedObjectTrack.targetId, selectedKeyTime)
                      reload()
                      notify(`已用当前 3D 姿态更新「${selectedObjectTrack.targetName}」在 ${formatClock(selectedKeyTime)} 的关键点`)
                    }}
                  >
                    <StudioIcon name="cube" size={12} />
                    <span>用当前 3D 位置覆盖 @{formatClock(selectedKeyTime)}</span>
                  </button>
                </>
              )}

              <div className="cc-insp-foot">
                {selectedKeyTime !== null && (
                  <button
                    className="cc-mini-btn is-danger"
                    onClick={() => {
                      deleteObjectKeyframeGroup(view.id, selectedObjectTrack.targetId, selectedKeyTime)
                      setSelection({ kind: 'objectTrack', targetId: selectedObjectTrack.targetId })
                      reload()
                      notify('已删除该姿态关键点')
                    }}
                  >
                    <StudioIcon name="trash" size={11} />
                    <span>删关键点</span>
                  </button>
                )}
                <button
                  className="cc-mini-btn is-danger"
                  onClick={() => {
                    clearObjectAnimationTrack(view.id, selectedObjectTrack.targetId)
                    setSelection(null)
                    reload()
                    notify(`已清空「${selectedObjectTrack.targetName}」全部动画（Ctrl+Z 可撤销）`)
                  }}
                >
                  <StudioIcon name="trash" size={11} />
                  <span>清空该构件动画</span>
                </button>
              </div>
            </div>
          ) : selectedStage4D ? (
            <div className="cc-insp-body">
              <div className="cc-insp-head">
                <span className="cc-insp-tag is-4d">
                  <StudioIcon name="layers" size={12} />
                  <span>4D 施工阶段</span>
                </span>
                <button
                  className="cc-mini-btn is-cyan"
                  onClick={() => onPreviewRange?.(selectedStage4D.startTime, selectedStage4D.endTime)}
                >
                  <StudioIcon name="play" size={10} />
                  <span>预览本阶段</span>
                </button>
              </div>
              <div className="cc-obj-title">{selectedStage4D.label}</div>
              <div className="cc-stage-stats">
                <span>起止：{formatClock(selectedStage4D.startTime)} – {formatClock(selectedStage4D.endTime)}</span>
                <span>时长：{selectedStage4D.duration.toFixed(1)}s · 包含 {selectedStage4D.meshCount} 个构件</span>
              </div>
              <div className="cc-tip">
                直接左右拖动轨道上本阶段积木块的右边沿，即可成比例加快或放慢该工序的建造节奏。
              </div>
            </div>
          ) : selectedMarker ? (
            <div className="cc-insp-body">
              <div className="cc-insp-head">
                <span className="cc-insp-tag">
                  <StudioIcon name="flag" size={12} />
                  <span>章节标记</span>
                </span>
                <button className="cc-mini-btn is-danger" onClick={handleDeleteSelected}>
                  删除
                </button>
              </div>
              <div className="cc-field">
                <label>标记名称</label>
                <input
                  key={`${selectedMarker.id}-${selectedMarker.label}`}
                  className="cc-text-input"
                  defaultValue={selectedMarker.label}
                  onBlur={(e) => {
                    updateTimelineMarker(view.id, {
                      ...selectedMarker,
                      label: e.currentTarget.value.trim() || '标记',
                    })
                    reload()
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                  }}
                />
              </div>
              <div className="cc-field-inline">
                <label>标记颜色</label>
                <input
                  type="color"
                  className="tl-color-input"
                  value={selectedMarker.color}
                  onChange={(e) => {
                    updateTimelineMarker(view.id, { ...selectedMarker, color: e.target.value })
                    reload()
                  }}
                />
                <button className="cc-mini-btn" onClick={() => seekWithCamFollow(selectedMarker.time)}>
                  跳到此处
                </button>
              </div>
            </div>
          ) : (
            <div className="cc-insp-body">
              {selectedNode && animatableSelectedIds.length > 0 ? (
                <>
                  <div className="cc-insp-head">
                    <span className="cc-insp-tag is-obj">
                      <StudioIcon name="sparkles" size={12} />
                      <span>选中构件一键工坊</span>
                    </span>
                  </div>
                  <div className="cc-obj-title">
                    {animatableSelectedIds.length > 1
                      ? `${selectedNode.name} 等 ${animatableSelectedIds.length} 项`
                      : selectedNode.name}
                  </div>
                  <div className="cc-btn-grid">
                    <button className="cc-act-btn is-emerald" onClick={() => handleVisibilityAction('appear')}>
                      <StudioIcon name="eye" size={12} />
                      <span>@{formatClock(time)} 出现</span>
                    </button>
                    <button className="cc-act-btn is-amber" onClick={() => handleVisibilityAction('disappear')}>
                      <StudioIcon name="eyeOff" size={12} />
                      <span>@{formatClock(time)} 消失</span>
                    </button>
                    <button className="cc-act-btn" onClick={() => handleApplyObjectPreset('hoistDrop')}>
                      <StudioIcon name="craneUp" size={12} />
                      <span>天车吊装</span>
                    </button>
                    <button className="cc-act-btn" onClick={() => handleApplyObjectPreset('slideIn')}>
                      <StudioIcon name="slideIn" size={12} />
                      <span>平推滑移</span>
                    </button>
                    <button className="cc-act-btn" onClick={() => handleApplyObjectPreset('riseUp')}>
                      <StudioIcon name="riseUp" size={12} />
                      <span>破土生长</span>
                    </button>
                    <button className="cc-act-btn" onClick={() => handleApplyObjectPreset('spinWork')}>
                      <StudioIcon name="orbitRight" size={12} />
                      <span>旋转 360°</span>
                    </button>
                  </div>
                  {animatableSelectedIds.length >= 2 && (
                    <div className="cc-btn-grid" style={{ marginTop: 4 }}>
                      <button className="cc-act-btn" onClick={() => handleApplyObjectPreset('explodeOut')}>
                        <StudioIcon name="explode" size={12} />
                        <span>爆炸拆解</span>
                      </button>
                      <button className="cc-act-btn is-emerald" onClick={handleBatchStaggered}>
                        <StudioIcon name="layers" size={12} />
                        <span>依次显现</span>
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="cc-insp-head">
                    <span className="cc-insp-tag">
                      <StudioIcon name="clapper" size={12} />
                      <span>傻瓜式 3 步出片</span>
                    </span>
                  </div>
                  <ol className="cc-guide-list">
                    <li>
                      <b>构件动起来：</b>点中 3D 构件 → 把时间线拉到比如 <b>3 秒</b> → 直接用鼠标拖走构件，松手即成运动！
                    </li>
                    <li>
                      <b>出现或消失：</b>点中构件直接点顶上 <b>此时出现 / 此时消失</b>，或拖动绿色在场条的左右边沿。
                    </li>
                    <li>
                      <b>镜头串烧：</b>转动视角点 <b>拍镜头</b> 或 <b>运镜</b>，满意后右下角 <b>导视频</b>！
                    </li>
                  </ol>
                </>
              )}

              <div className="cc-anim-meta">
                <div className="cc-field-inline">
                  <label>总时长</label>
                  <input
                    className="tl-num-input"
                    type="number"
                    min={1}
                    step={1}
                    value={durationDraft}
                    onChange={(e) => setDurationDraft(e.target.value)}
                    onBlur={commitDuration}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                    }}
                  />
                  <span className="tl-unit">秒</span>
                  <label className="tl-loop-check">
                    <input
                      type="checkbox"
                      checked={view.loop}
                      onChange={(e) => {
                        patchAnimation(view.id, { loop: e.target.checked })
                        reload()
                      }}
                    />
                    循环
                  </label>
                </div>
                <button
                  className="cc-mini-btn is-danger is-full"
                  onClick={() => {
                    const name = view.name
                    deleteAnimationById(view.id)
                    reload()
                    notify(`已删除动画「${name}」（Ctrl+Z 可撤销）`)
                  }}
                >
                  删除此动画方案
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}
