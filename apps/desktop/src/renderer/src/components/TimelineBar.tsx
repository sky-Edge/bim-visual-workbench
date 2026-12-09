import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react'
import {
  advanceTime,
  buildCameraClips,
  buildStage4DClips,
  formatClock,
  keyframeTimes,
  nearestKeyframeTime,
  ratioToTime,
  timePercent,
} from '@bimvz/timeline'
import {
  createCameraTourAnimation,
  createConstruction4DAnimation,
  createEmptyAnimation,
  createOrbitShowcaseAnimation,
  patchAnimation,
  primaryCameraObjectOfAnimation,
  recordSelectedObjectKeyframe,
  recordViewportCameraKeyframe,
  timelineViewOf,
} from '../scene'
import { getViewportSurface } from '../viewport-bridge'
import TimelineEditor from './TimelineEditor'
import { StudioIcon } from './StudioIcons'
import { useWorkbench } from '../store'

const SPEEDS = [0.5, 1, 2]

function majorStepFor(duration: number): number {
  if (duration <= 12) return 2
  if (duration <= 30) return 5
  if (duration <= 60) return 10
  return 15
}

export default function TimelineBar(): ReactElement {
  const time = useWorkbench((s) => s.time)
  const duration = useWorkbench((s) => s.duration)
  const playing = useWorkbench((s) => s.playing)
  const speed = useWorkbench((s) => s.speed)
  const loop = useWorkbench((s) => s.loop)
  const followCamera = useWorkbench((s) => s.followCamera)
  const animationId = useWorkbench((s) => s.animationId)
  const animationName = useWorkbench((s) => s.animationName)
  const animationOptions = useWorkbench((s) => s.animationOptions)
  const activeCamera = useWorkbench((s) => s.activeCamera)
  const selectedId = useWorkbench((s) => s.selectedId)
  const selectedIds = useWorkbench((s) => s.selectedIds)
  const revision = useWorkbench((s) => s.revision)

  const togglePlay = useWorkbench((s) => s.togglePlay)
  const setSpeed = useWorkbench((s) => s.setSpeed)
  const setPlaying = useWorkbench((s) => s.setPlaying)
  const setFollowCamera = useWorkbench((s) => s.setFollowCamera)
  const seek = useWorkbench((s) => s.seek)
  const selectAnimation = useWorkbench((s) => s.selectAnimation)
  const enterCamera = useWorkbench((s) => s.enterCamera)
  const exitCamera = useWorkbench((s) => s.exitCamera)
  const openExport = useWorkbench((s) => s.openExport)
  const reload = useWorkbench((s) => s.reload)
  const notify = useWorkbench((s) => s.notify)
  const expanded = useWorkbench((s) => s.timelineExpanded)
  const setExpanded = useWorkbench((s) => s.setTimelineExpanded)
  const timelineHeight = useWorkbench((s) => s.timelineHeight)
  const setTimelineHeight = useWorkbench((s) => s.setTimelineHeight)

  const rulerRef = useRef<HTMLDivElement | null>(null)
  const previewEndRef = useRef<number | null>(null)
  const [createMenuOpen, setCreateMenuOpen] = useState(false)
  const [resizingDrawer, setResizingDrawer] = useState(false)

  const startDrawerResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>): void => {
      if (e.button !== 0) return
      e.preventDefault()
      const startY = e.clientY
      const startH = timelineHeight
      setResizingDrawer(true)
      const onMove = (ev: PointerEvent): void => {
        const dy = startY - ev.clientY
        const maxH = Math.max(220, Math.round(window.innerHeight * 0.66))
        setTimelineHeight(Math.max(180, Math.min(maxH, startH + dy)))
      }
      const onUp = (): void => {
        setResizingDrawer(false)
        window.removeEventListener('pointermove', onMove)
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp, { once: true })
    },
    [timelineHeight, setTimelineHeight],
  )

  // 轨道视图只在文档变化时重算，播放头每帧不重建
  const view = useMemo(() => timelineViewOf(animationId), [animationId, revision])
  const marks = useMemo(() => keyframeTimes(view?.keyframes ?? []), [view])
  const animCameraId = useMemo(() => primaryCameraObjectOfAnimation(animationId), [animationId, revision])
  const miniCamClips = useMemo(
    () => (view ? buildCameraClips(view.keyframes, view.markers, view.duration) : []),
    [view],
  )
  const miniStageClips = useMemo(
    () => (view ? buildStage4DClips(view.keyframes, view.markers, view.duration) : []),
    [view],
  )

  const handlePreviewRange = useCallback(
    (startTime: number, endTime: number): void => {
      previewEndRef.current = endTime
      if (followCamera && animCameraId && activeCamera?.objectId !== animCameraId) {
        enterCamera(animCameraId, { lockToView: false })
      }
      seek(startTime)
      setPlaying(true)
    },
    [followCamera, animCameraId, activeCamera, enterCamera, seek, setPlaying],
  )

  // 点外部自动关闭新建弹出菜单
  useEffect(() => {
    if (!createMenuOpen) return
    const close = (): void => setCreateMenuOpen(false)
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [createMenuOpen])

  // 播放循环：只推进 time，支持单片段区间预览（预览本段到终点自动停）
  useEffect(() => {
    if (!playing) {
      previewEndRef.current = null
      return
    }
    let raf = 0
    let last = performance.now()
    const tick = (now: number): void => {
      const dt = Math.min((now - last) / 1000, 0.1) * speed
      last = now
      const s = useWorkbench.getState()
      const segEnd = previewEndRef.current
      if (segEnd !== null && s.time + dt >= segEnd) {
        s.setTime(segEnd)
        previewEndRef.current = null
        s.setPlaying(false)
        return
      }
      const next = advanceTime(s.time, dt, { duration: s.duration, loop: s.loop })
      s.setTime(next.time)
      if (next.ended) {
        s.setPlaying(false)
        return
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, speed])

  const seekAt = (clientX: number): void => {
    const el = rulerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = (clientX - rect.left) / rect.width
    const targetT = ratioToTime(ratio, duration)
    // 拖时间轴预览相机动画时自动切入机位，所见即所得
    if (followCamera && animCameraId && activeCamera?.objectId !== animCameraId) {
      enterCamera(animCameraId)
    }
    seek(targetT)
  }

  const onDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    seekAt(e.clientX)
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* 合成事件没有活动指针，忽略 */
    }
  }

  const onMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.buttons !== 1) return
    seekAt(e.clientX)
  }

  /* ---------------- 零门槛一键新建与录制操作 ---------------- */

  const startCreatedAnimation = (newAnimId: string, camObjId: string | null, toast: string, autoStart = true): void => {
    setCreateMenuOpen(false)
    reload()
    selectAnimation(newAnimId)
    seek(0)
    if (camObjId) {
      setFollowCamera(true)
      enterCamera(camObjId, { lockToView: false })
    }
    if (autoStart) {
      setPlaying(true)
    }
    notify(toast)
  }

  const handleCreateCameraTour = (): void => {
    const res = createCameraTourAnimation()
    if (!res) {
      notify('当前场景少于 2 个预设机位，已改为生成「360° 环绕航拍」动画。')
      handleCreateOrbit()
      return
    }
    startCreatedAnimation(
      res.animationId,
      res.cameraObjectId,
      `已串联 ${res.stopCount} 个工程机位生成漫游动画并开始播放（拖鼠可随时接管视角）。`
    )
  }

  const handleCreateOrbit = (): void => {
    const res = createOrbitShowcaseAnimation(16)
    startCreatedAnimation(
      res.animationId,
      res.cameraObjectId,
      '已生成 16 秒「360° 全场环绕航拍」循环动画并开始播放！'
    )
  }

  const handleCreate4D = (): void => {
    const res = createConstruction4DAnimation(18)
    if (!res) {
      notify('当前场景实体构件过少，请先打开模型后再生成 4D 施工建造动画。')
      return
    }
    startCreatedAnimation(
      res.animationId,
      null,
      `已按真实工序生成「4D 桥梁施工建造动画」（涵盖 ${res.meshCount} 个构件，5 大阶段）并开始播放！`
    )
  }

  const handleCreateBlank = (): void => {
    const id = createEmptyAnimation()
    setCreateMenuOpen(false)
    reload()
    selectAnimation(id)
    seek(0)
    setExpanded(true)
    notify('已新建空白动画：转好角度点「拍镜头」，或选中构件移动后点「录构件」即可打帧。')
  }

  const handleRecordCameraView = (): void => {
    const surface = getViewportSurface()
    if (!surface) return
    // 如果当前正锁在动画机位里，先平滑解锁拿到当前视图
    const curView = surface.getCameraView()
    if (playing) setPlaying(false)
    const res = recordViewportCameraKeyframe(animationId, curView, time, 3.0)
    reload()
    selectAnimation(res.animationId)
    seek(res.recordedTime)
    notify(
      res.keyframeCount === 1
        ? `已录第 1 个镜头（${formatClock(res.recordedTime)}）！转动 3D 视角后再点「拍镜头」即可自动衔接下一镜。`
        : `已录第 ${res.keyframeCount} 个镜头（${formatClock(res.recordedTime)}），点播放立即预览平滑转场！`
    )
  }

  const handleRecordSelectedObject = (): void => {
    const ids = selectedIds.length > 0 ? selectedIds : selectedId ? [selectedId] : []
    if (ids.length === 0) {
      notify('先在 3D 视口或大纲里选中要动起来的构件/设备，再点「录构件」。')
      return
    }
    if (playing) setPlaying(false)
    let animId = animationId
    let recordedT = time
    let firstLabel = ''
    let count = 0
    for (const id of ids) {
      const res = recordSelectedObjectKeyframe(animId, id, recordedT)
      if (!res) continue
      animId = res.animationId
      recordedT = res.recordedTime
      if (!firstLabel) firstLabel = res.label
      count++
    }
    if (count === 0 || !animId) return
    reload()
    selectAnimation(animId)
    seek(recordedT)
    notify(
      count === 1
        ? `已在 ${formatClock(recordedT)} 记录「${firstLabel}」姿态！拖时间轴后再直接移动构件，松手即自动成动画！`
        : `已在 ${formatClock(recordedT)} 记录 ${count} 个构件的姿态！拖时间轴再移动构件，松手即自动成动画！`,
    )
  }

  const handleToggleLoop = (): void => {
    if (!animationId) return
    patchAnimation(animationId, { loop: !loop })
    reload()
    notify(!loop ? '已开启循环播放' : '已切换为单次播放')
  }

  const handleToggleFollowCamera = (): void => {
    const next = !followCamera
    setFollowCamera(next)
    if (!next && activeCamera && activeCamera.objectId === animCameraId) {
      exitCamera()
    } else if (next && animCameraId) {
      enterCamera(animCameraId, { lockToView: false })
    }
    notify(next ? '已开启「跟随动画镜头」' : '已关闭镜头跟随（自由视角下观看构件动画）')
  }

  const handleSmartPlay = (): void => {
    if (!animationId) {
      setCreateMenuOpen(true)
      notify('当前还没有动画，选一个模板 1 秒生成，或点「拍镜头」直接开拍！')
      return
    }
    togglePlay()
  }

  const nextSpeed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length] ?? 1
  const majorStep = majorStepFor(duration)
  const tickCount = Math.max(1, Math.ceil(duration))
  const ticks = useMemo(() => Array.from({ length: tickCount + 1 }, (_, i) => i), [tickCount])
  const headPct = timePercent(time, duration)
  const keyframeCount = view?.keyframes.length ?? 0
  const clipCount = miniCamClips.length + miniStageClips.length

  return (
    <div className={`timeline${expanded && view ? ' has-drawer' : ''}`}>
      {expanded && view && (
        <div
          className="tl-docked-studio-wrap"
          style={{ height: `min(${timelineHeight}px, 64vh)` }}
        >
          <div
            className={`tl-top-resizer${resizingDrawer ? ' is-dragging' : ''}`}
            onPointerDown={startDrawerResize}
            onDoubleClick={() => setTimelineHeight(300)}
            title="上下拖动自由调整剪辑台高度（双击恢复默认）"
          >
            <i />
          </div>
          <TimelineEditor
            view={view}
            onClose={() => setExpanded(false)}
            onRecordCamera={handleRecordCameraView}
            onRecordObject={handleRecordSelectedObject}
            onPreviewRange={handlePreviewRange}
          />
        </div>
      )}

      <div className="tl-bar-row">
      {/* 左区：动画切换 + 一键生成菜单 */}
      <div className="tl-left-cluster">
        {animationOptions.length > 0 ? (
          <select
            className="tl-anim-select"
            value={animationId ?? ''}
            onChange={(e) => {
              const nextId = e.target.value
              if (!nextId) return
              selectAnimation(nextId)
              const picked = animationOptions.find((a) => a.id === nextId)
              if (picked && /4D|施工|建造/.test(picked.name)) {
                notify(`已切换到「${picked.name}」，点 ▶ 或拖动时间轴即可观看从桩基到桥面贯通！`)
              } else if (picked) {
                notify(`已切换到「${picked.name}」，点 ▶ 或按空格即可播放。`)
              }
            }}
            title="切换动画方案"
          >
            {animationOptions.map((anim) => (
              <option key={anim.id} value={anim.id}>
                {anim.name} · {anim.duration.toFixed(0)}s
              </option>
            ))}
          </select>
        ) : null}

        <div className="tl-create-anchor" onPointerDown={(e) => e.stopPropagation()}>
          <button
            className={`tl-btn tl-create-btn${animationOptions.length === 0 ? ' is-cta' : ''}${createMenuOpen ? ' is-on' : ''}`}
            onClick={() => setCreateMenuOpen((v) => !v)}
            title="一键生成专业工程漫游 / 4D 建造动画，或新建空白动画"
          >
            {animationOptions.length === 0 ? '+ 创建 / 一键生成动画' : '+ 新建'}
          </button>

          {createMenuOpen && (
            <div className="tl-create-pop" role="menu" aria-label="创建动画方案">
              <div className="tl-pop-title">一键创建工程动画（可随时 Ctrl+Z 撤销）</div>
              <button className="tl-preset-item" onClick={handleCreateCameraTour}>
                <b>
                  <StudioIcon name="video" size={13} />
                  <span>工程机位串烧漫游</span>
                </b>
                <span>自动串联场景全部预设机位，平滑转场直出宣传片</span>
              </button>
              <button className="tl-preset-item" onClick={handleCreateOrbit}>
                <b>
                  <StudioIcon name="orbitRight" size={13} />
                  <span>全场 360° 环绕航拍</span>
                </b>
                <span>按模型真实尺寸自动生成 16 秒高低起伏环绕鸟瞰</span>
              </button>
              <button className="tl-preset-item" onClick={handleCreate4D}>
                <b>
                  <StudioIcon name="layers" size={13} />
                  <span>4D 桥梁施工建造动画</span>
                </b>
                <span>桩基 → 承台 → 墩柱盖梁 → 主梁逐联架设 → 桥面贯通</span>
              </button>
              <button className="tl-preset-item is-subtle" onClick={handleCreateBlank}>
                <b>
                  <StudioIcon name="plus" size={13} />
                  <span>新建空白时间轴</span>
                </b>
                <span>手动转动视角点「拍镜头」或选构件自由打关键帧</span>
              </button>
            </div>
          )}
        </div>

        <button
          className="tl-btn tl-rec-btn"
          onClick={handleRecordCameraView}
          title="把当前 3D 镜头拍为镜头片段（连点自动顺延 +3 秒，像剪映拼镜头！）"
        >
          <StudioIcon name="camera" size={12} />
          <span>拍镜头</span>
        </button>

        <button
          className="tl-btn tl-rec-btn"
          onClick={handleRecordSelectedObject}
          title="记录当前选中构件/设备的位置与姿态（先选中构件再点）"
        >
          <StudioIcon name="cube" size={12} />
          <span>录构件</span>
        </button>
      </div>

      {/* 播放控制 */}
      <div className="tl-controls">
        <button
          className="tl-btn tl-jump"
          onClick={() => {
            const t = nearestKeyframeTime(view?.keyframes ?? [], time, -1)
            if (t !== null) seek(t)
          }}
          disabled={marks.length === 0}
          title="跳到上一关键帧"
          aria-label="上一关键帧"
        >
          <StudioIcon name="prev" size={11} />
        </button>
        <button
          className={`tl-btn tl-play${playing ? ' is-playing' : ''}`}
          onClick={handleSmartPlay}
          title={playing ? '暂停（空格）' : '播放（空格，带相机轨自动跟随镜头）'}
          aria-label={playing ? '暂停' : '播放'}
        >
          <StudioIcon name={playing ? 'pause' : 'play'} size={12} />
        </button>
        <button
          className="tl-btn tl-jump"
          onClick={() => {
            const t = nearestKeyframeTime(view?.keyframes ?? [], time, 1)
            if (t !== null) seek(t)
          }}
          disabled={marks.length === 0}
          title="跳到下一关键帧"
          aria-label="下一关键帧"
        >
          <StudioIcon name="next" size={11} />
        </button>
        <button
          className={`tl-btn tl-icon-toggle${loop ? ' is-on' : ''}`}
          onClick={handleToggleLoop}
          disabled={!animationId}
          title={loop ? '循环播放（点击切换单次）' : '单次播放（点击开启循环）'}
        >
          <StudioIcon name="loop" size={12} />
        </button>
        {animCameraId && (
          <button
            className={`tl-btn tl-icon-toggle${followCamera ? ' is-on' : ''}`}
            onClick={handleToggleFollowCamera}
            title={followCamera ? '跟随动画镜头已开启（拖鼠随时接管自由视角）' : '已关闭镜头跟随（点击恢复跟拍）'}
          >
            <StudioIcon name="video" size={12} />
          </button>
        )}
      </div>

      <div className="tl-clock">
        {formatClock(time)} <span className="tl-total">/ {formatClock(duration)}</span>
      </div>

      {/* 交互式时间标尺（自动抗重叠刻度 + 彩色阶段旗标） */}
      <div
        ref={rulerRef}
        className="tl-ruler"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={(e) => {
          try {
            e.currentTarget.releasePointerCapture(e.pointerId)
          } catch {
            /* ignore */
          }
        }}
        title="点击或左右拖动实时预览任意时刻"
      >
        <div className="tl-scale" aria-hidden>
          {ticks.map((t) => {
            const pct = duration > 0 ? (t / duration) * 100 : 0
            if (pct > 100) return null
            const isMajor = t % majorStep === 0 || t === tickCount
            if (!isMajor && duration > 30 && t % 2 !== 0) return null
            return (
              <div key={t} className={`tl-tick${isMajor ? ' is-major' : ''}`} style={{ left: `${pct}%` }}>
                {isMajor && <span className="tl-num">{t}s</span>}
              </div>
            )
          })}
        </div>

        {/* 剪映式迷你片段色带：收起时也能一眼看清各镜头/施工阶段分布 */}
        {miniCamClips.length > 0 ? (
          <div className="tl-mini-clips" aria-hidden>
            {miniCamClips.map((c) => {
              const l = timePercent(c.startTime, duration)
              const w = Math.max(1.2, timePercent(c.endTime, duration) - l)
              return (
                <span
                  key={c.id}
                  className={`tl-mini-clip${c.isFreeze ? ' is-freeze' : ''}`}
                  style={{ left: `${l}%`, width: `${w}%` }}
                />
              )
            })}
          </div>
        ) : miniStageClips.length > 0 ? (
          <div className="tl-mini-clips" aria-hidden>
            {miniStageClips.map((s) => {
              const l = timePercent(s.startTime, duration)
              const w = Math.max(1.2, timePercent(s.endTime, duration) - l)
              return (
                <span
                  key={s.id}
                  className="tl-mini-clip is-4d"
                  style={{ left: `${l}%`, width: `${w}%`, background: `${s.color}55`, borderColor: s.color }}
                />
              )
            })}
          </div>
        ) : (
          marks.slice(0, 80).map((t) => (
            <i
              key={t}
              className="tl-kf"
              style={{ left: `${timePercent(t, duration)}%` }}
              title={`关键帧 ${formatClock(t)}`}
            />
          ))
        )}

        {view?.markers.map((marker) => (
          <button
            key={marker.id}
            className="tl-bar-marker"
            type="button"
            style={{ left: `${timePercent(marker.time, duration)}%`, borderBottomColor: marker.color }}
            title={`${marker.label} · ${formatClock(marker.time)}（点击直达该阶段）`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              if (followCamera && animCameraId && activeCamera?.objectId !== animCameraId) {
                enterCamera(animCameraId)
              }
              seek(marker.time)
            }}
          />
        ))}

        <div className="tl-playhead" style={{ left: `${headPct}%` }}>
          <span className="tl-head-time">{formatClock(time)}</span>
        </div>
      </div>

      {/* 右区：倍速、轨道抽屉、一键导视频 */}
      <div className="tl-right-cluster">
        <button className="tl-speed" onClick={() => setSpeed(nextSpeed)} title="点击切换播放倍速（0.5× / 1× / 2×）">
          {speed}×
        </button>

        <button
          className={`tl-expand${expanded ? ' is-on' : ''}`}
          onClick={() => {
            if (!view) {
              setCreateMenuOpen(true)
              return
            }
            setExpanded(!expanded)
          }}
          title={view ? '展开/收起剪映风格多轨剪辑台（分割、定格、运镜模板、拖边调时长）' : '先创建一条动画即可展开剪辑台'}
        >
          <StudioIcon name="scissors" size={12} />
          <span>剪辑台{clipCount > 0 ? ` (${clipCount}段)` : ''}</span>
        </button>

        {view && (
          <button
            className="tl-btn tl-export-btn"
            onClick={() => openExport('video')}
            title="把当前动画直接渲染导出为高清 MP4 视频"
          >
            导视频
          </button>
        )}

        <div className="tl-hint" title={`${animationName} · ${clipCount} 片段 / ${keyframeCount} 关键帧`}>
          {view ? (clipCount > 0 ? `${clipCount} 片段` : `${keyframeCount} 帧`) : '点左侧一键生成'}
        </div>
      </div>
      </div>
    </div>
  )
}
