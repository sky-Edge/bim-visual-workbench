import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react'
import { advanceTime, formatClock, keyframeTimes, nearestKeyframeTime, ratioToTime, timePercent } from '@bimvz/timeline'
import { timelineViewOf } from '../scene'
import TimelineEditor from './TimelineEditor'
import { useWorkbench } from '../store'

const SPEEDS = [0.5, 1, 2]

export default function TimelineBar(): ReactElement {
  const time = useWorkbench((s) => s.time)
  const duration = useWorkbench((s) => s.duration)
  const playing = useWorkbench((s) => s.playing)
  const speed = useWorkbench((s) => s.speed)
  const loop = useWorkbench((s) => s.loop)
  const animationId = useWorkbench((s) => s.animationId)
  const animationName = useWorkbench((s) => s.animationName)
  const animationOptions = useWorkbench((s) => s.animationOptions)
  const revision = useWorkbench((s) => s.revision)
  const togglePlay = useWorkbench((s) => s.togglePlay)
  const setSpeed = useWorkbench((s) => s.setSpeed)
  const setPlaying = useWorkbench((s) => s.setPlaying)
  const stepFrames = useWorkbench((s) => s.stepFrames)
  const seek = useWorkbench((s) => s.seek)
  const selectAnimation = useWorkbench((s) => s.selectAnimation)
  const rulerRef = useRef<HTMLDivElement | null>(null)
  const [expanded, setExpanded] = useState(false)

  // 轨道视图只在文档变化时重算，播放头每帧不重建
  const view = useMemo(() => timelineViewOf(animationId), [animationId, revision])
  const marks = useMemo(() => keyframeTimes(view?.keyframes ?? []), [view])

  // 播放循环：只推进 time，插值由引擎完成
  useEffect(() => {
    if (!playing) return
    let raf = 0
    let last = performance.now()
    const tick = (now: number): void => {
      const dt = Math.min((now - last) / 1000, 0.1) * speed
      last = now
      const s = useWorkbench.getState()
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
    seek(ratioToTime(ratio, duration))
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

  const nextSpeed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length] ?? 1
  const ticks = Array.from({ length: Math.max(1, Math.round(duration)) + 1 }, (_, i) => i)
  const headPct = timePercent(time, duration)
  const keyframeCount = view?.keyframes.length ?? 0
  const markerCount = view?.markers.length ?? 0

  return (
    <div className={`timeline${expanded && view ? ' has-drawer' : ''}`}>
      {expanded && view && <TimelineEditor view={view} onClose={() => setExpanded(false)} />}

      <div className="tl-title">时间轴</div>

      <select
        className="tl-anim-select"
        value={animationId ?? ''}
        onChange={(e) => {
          if (e.target.value) selectAnimation(e.target.value)
        }}
        disabled={animationOptions.length === 0}
        title="切换动画"
      >
        {animationOptions.length === 0 ? <option value="">未创建动画</option> : null}
        {animationOptions.map((anim) => (
          <option key={anim.id} value={anim.id}>
            {anim.name} · {anim.duration.toFixed(1)}s
          </option>
        ))}
      </select>

      <div className="tl-controls">
        <button
          className="tl-btn tl-jump"
          onClick={() => {
            const t = nearestKeyframeTime(view?.keyframes ?? [], time, -1)
            if (t !== null) seek(t)
          }}
          disabled={marks.length === 0}
          title="上一关键帧"
          aria-label="上一关键帧"
        >
          |◀
        </button>
        <button className="tl-btn" onClick={() => stepFrames(-1)} title="上一帧（←）" aria-label="上一帧">
          ◀
        </button>
        <button
          className={`tl-btn tl-play${playing ? ' is-playing' : ''}`}
          onClick={togglePlay}
          title={playing ? '暂停（空格）' : '播放（空格）'}
          aria-label={playing ? '暂停' : '播放'}
        >
          {playing ? '⏸' : '▶'}
        </button>
        <button className="tl-btn" onClick={() => stepFrames(1)} title="下一帧（→）" aria-label="下一帧">
          ▶
        </button>
        <button
          className="tl-btn tl-jump"
          onClick={() => {
            const t = nearestKeyframeTime(view?.keyframes ?? [], time, 1)
            if (t !== null) seek(t)
          }}
          disabled={marks.length === 0}
          title="下一关键帧"
          aria-label="下一关键帧"
        >
          ▶|
        </button>
      </div>

      <div className="tl-clock">
        {formatClock(time)} <span className="tl-total">/ {formatClock(duration)}</span>
      </div>

      <div
        ref={rulerRef}
        className="tl-ruler"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={(e) => {
          try {
            e.currentTarget.releasePointerCapture(e.pointerId)
          } catch {
            /* 没捕获成功就不用释放 */
          }
        }}
        title="点击或拖动定位时间"
      >
        <div className="tl-scale" aria-hidden>
          {ticks.map((t) => {
            const pct = duration > 0 ? (t / duration) * 100 : 0
            if (pct > 100) return null
            return (
              <div key={t} className={`tl-tick${t % 2 === 0 ? ' is-major' : ''}`} style={{ left: `${pct}%` }}>
                {t % 2 === 0 && <span className="tl-num">{t}s</span>}
              </div>
            )
          })}
        </div>

        {marks.map((t) => (
          <i
            key={t}
            className="tl-kf"
            style={{ left: `${timePercent(t, duration)}%` }}
            title={`关键帧 ${formatClock(t)}`}
          />
        ))}

        {view?.markers.map((marker) => (
          <button
            key={marker.id}
            className="tl-bar-marker"
            type="button"
            style={{ left: `${timePercent(marker.time, duration)}%`, borderBottomColor: marker.color }}
            title={`${marker.label} · ${formatClock(marker.time)}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              setExpanded(true)
            }}
          />
        ))}

        <div className="tl-playhead" style={{ left: `${headPct}%` }}>
          <span className="tl-head-time">{formatClock(time)}</span>
        </div>
      </div>

      <button className="tl-speed" onClick={() => setSpeed(nextSpeed)} title="切换播放倍速">
        {speed}×
      </button>

      <button
        className={`tl-expand${expanded ? ' is-on' : ''}`}
        onClick={() => setExpanded((v) => !v)}
        disabled={!view}
        title="展开时间轴轨道视图"
      >
        轨道
      </button>

      <div className="tl-hint">
        {animationName} · {keyframeCount} 关键帧{markerCount > 0 ? ` · ${markerCount} 标记` : ''}
        {loop ? ' · 循环' : ''}
      </div>
    </div>
  )
}
