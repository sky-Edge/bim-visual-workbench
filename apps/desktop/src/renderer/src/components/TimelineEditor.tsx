import { Fragment, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { AnimatablePath, Easing } from '@bimvz/core-types'
import { formatClock, ratioToTime, timePercent } from '@bimvz/timeline'
import {
  addTimelineKeyframe,
  addTimelineMarker,
  changeAnimationDuration,
  deleteTimelineKeyframe,
  deleteTimelineMarker,
  updateTimelineKeyframe,
  updateTimelineMarker,
} from '../scene'
import {
  defaultPathForKind,
  EASING_LABEL,
  EASING_OPTIONS,
  formatValue,
  isBoolValue,
  isNumberValue,
  isQuatValue,
  isVec3Value,
  PATH_LABEL,
  pathsForTargetKind,
  valueWithIndex,
  type KeyframeValue,
  type TimelineAnimationView,
  type TimelineKeyframeView,
  type TimelineMarkerView,
  type TimelineTargetKind,
  type TimelineTrackView,
} from '../timeline-model'
import { useWorkbench } from '../store'

interface Props {
  view: TimelineAnimationView
  onClose: () => void
}

function targetKindFromNode(kind: string | undefined): TimelineTargetKind {
  if (kind === 'camera') return 'camera'
  if (kind === 'light') return 'light'
  if (kind === 'mesh') return 'mesh'
  return 'group'
}

function NumberInput({
  value,
  onCommit,
  step = 0.1,
  suffix,
}: {
  value: number
  onCommit: (next: number) => void
  step?: number
  suffix?: string
}): ReactElement {
  return (
    <span className="tl-num-wrap">
      <input
        key={`${value}`}
        className="tl-num-input"
        type="number"
        step={step}
        defaultValue={Number.isFinite(value) ? Number(value.toFixed(3)).toString() : '0'}
        onBlur={(e) => {
          const next = Number(e.currentTarget.value)
          if (Number.isFinite(next)) onCommit(next)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
      />
      {suffix && <i className="tl-unit">{suffix}</i>}
    </span>
  )
}

function KeyframeValueFields({
  value,
  onChange,
}: {
  value: KeyframeValue
  onChange: (next: KeyframeValue) => void
}): ReactElement {
  if (isBoolValue(value)) {
    return (
      <select className="tl-select" value={value ? 'true' : 'false'} onChange={(e) => onChange(e.target.value === 'true')}>
        <option value="true">显示</option>
        <option value="false">隐藏</option>
      </select>
    )
  }
  if (isNumberValue(value)) {
    return <NumberInput value={value} step={0.01} onCommit={onChange} />
  }
  if (isVec3Value(value) || isQuatValue(value)) {
    const axes = isQuatValue(value) ? ['X', 'Y', 'Z', 'W'] : ['X', 'Y', 'Z']
    return (
      <div className="tl-vec-grid">
        {value.map((component, index) => (
          <label key={axes[index]} className="tl-vec-cell">
            <span>{axes[index]}</span>
            <NumberInput
              value={Number(component)}
              step={0.01}
              onCommit={(next) => onChange(valueWithIndex(value, index, next))}
            />
          </label>
        ))}
      </div>
    )
  }
  return <span className="tl-mono">{formatValue(value)}</span>
}

function KeyframeInspector({
  view,
  keyframe,
  onClear,
  notify,
}: {
  view: TimelineAnimationView
  keyframe: TimelineKeyframeView
  onClear: () => void
  notify: (text: string) => void
}): ReactElement {
  const seek = useWorkbench((s) => s.seek)

  const commit = (patch: Partial<TimelineKeyframeView>): void => {
    updateTimelineKeyframe(view.id, { ...keyframe, ...patch })
    if (patch.time !== undefined) seek(Math.min(patch.time, view.duration))
  }

  const commitEasing = (easing: Easing): void => {
    commit({
      easing,
      ...(easing === 'bezier' ? { bezier: keyframe.bezier ?? [0.25, 0, 0.75, 1] } : {}),
    })
  }

  const commitBezier = (index: number, next: number): void => {
    const curve = [...(keyframe.bezier ?? [0.25, 0, 0.75, 1])] as [number, number, number, number]
    curve[index] = next
    commit({ bezier: curve })
  }

  const remove = (): void => {
    deleteTimelineKeyframe(view.id, keyframe.id)
    onClear()
    notify('关键帧已删除')
  }

  return (
    <div className="tl-inspector">
      <div className="tl-insp-head">
        <span className="tl-insp-title">关键帧</span>
        <span className="tl-badge">{keyframe.pathLabel}</span>
        <button className="tl-mini danger" onClick={remove} title="删除当前关键帧">
          删除
        </button>
      </div>
      <div className="tl-insp-target" title={keyframe.targetId}>
        {keyframe.targetName}
        <span className="tl-muted">{keyframe.pathLabel}</span>
      </div>

      <div className="tl-field-row">
        <span className="tl-field-label">时间</span>
        <NumberInput
          value={keyframe.time}
          step={0.1}
          suffix="s"
          onCommit={(next) => commit({ time: Math.max(0, Math.min(view.duration, next)) })}
        />
        <button className="tl-link" onClick={() => seek(keyframe.time)}>
          跳到该帧
        </button>
      </div>

      <div className="tl-field-row">
        <span className="tl-field-label">缓动</span>
        <select
          className="tl-select"
          value={keyframe.easing}
          onChange={(e) => commitEasing(e.target.value as Easing)}
        >
          {EASING_OPTIONS.map((easing) => (
            <option key={easing} value={easing}>
              {EASING_LABEL[easing]} · {easing}
            </option>
          ))}
        </select>
      </div>

      {keyframe.easing === 'bezier' && (
        <div className="tl-bezier">
          {(keyframe.bezier ?? [0.25, 0, 0.75, 1]).map((n, i) => (
            <label key={i}>
              <span>P{i + 1}</span>
              <NumberInput value={n} step={0.01} onCommit={(next) => commitBezier(i, next)} />
            </label>
          ))}
        </div>
      )}

      <div className="tl-value-head">关键值</div>
      <KeyframeValueFields value={keyframe.value} onChange={(value) => commit({ value })} />
      <div className="tl-insp-hint">
        {keyframe.easing === 'step' ? '阶梯缓动：保持上一帧值，到下一帧跳变。' : '修改立即写入命令栈，可用 Ctrl+Z 撤销。'}
      </div>
    </div>
  )
}

function MarkerInspector({
  view,
  marker,
  onClear,
  notify,
}: {
  view: TimelineAnimationView
  marker: TimelineMarkerView
  onClear: () => void
  notify: (text: string) => void
}): ReactElement {
  const seek = useWorkbench((s) => s.seek)

  const commit = (patch: Partial<TimelineMarkerView>): void => {
    updateTimelineMarker(view.id, { ...marker, ...patch })
    if (patch.time !== undefined) seek(Math.min(patch.time, view.duration))
  }

  const remove = (): void => {
    deleteTimelineMarker(view.id, marker.id)
    onClear()
    notify('标记已删除')
  }

  return (
    <div className="tl-inspector">
      <div className="tl-insp-head">
        <span className="tl-insp-title">时间轴标记</span>
        <button className="tl-mini danger" onClick={remove} title="删除当前标记">
          删除
        </button>
      </div>

      <div className="tl-field-row">
        <span className="tl-field-label">标签</span>
        <input
          key={`${marker.id}-${marker.label}`}
          className="tl-text-input"
          defaultValue={marker.label}
          onBlur={(e) => commit({ label: e.currentTarget.value.trim() || '标记' })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
      </div>

      <div className="tl-field-row">
        <span className="tl-field-label">时间</span>
        <NumberInput
          value={marker.time}
          step={0.1}
          suffix="s"
          onCommit={(next) => commit({ time: Math.max(0, Math.min(view.duration, next)) })}
        />
        <button className="tl-link" onClick={() => seek(marker.time)}>
          跳到该帧
        </button>
      </div>

      <div className="tl-field-row">
        <span className="tl-field-label">颜色</span>
        <input
          className="tl-color-input"
          type="color"
          value={marker.color}
          onChange={(e) => commit({ color: e.currentTarget.value })}
        />
        <span className="tl-mono tl-muted">{marker.color}</span>
      </div>

      <div className="tl-insp-hint">标记只标注事件，不参与采样；显示在时间轴尺上。</div>
    </div>
  )
}

export default function TimelineEditor({ view, onClose }: Props): ReactElement {
  const time = useWorkbench((s) => s.time)
  const playing = useWorkbench((s) => s.playing)
  const selectedId = useWorkbench((s) => s.selectedId)
  const nodes = useWorkbench((s) => s.nodes)
  const activeCamera = useWorkbench((s) => s.activeCamera)
  const seek = useWorkbench((s) => s.seek)
  const select = useWorkbench((s) => s.select)
  const togglePlay = useWorkbench((s) => s.togglePlay)
  const enterCamera = useWorkbench((s) => s.enterCamera)
  const exitCamera = useWorkbench((s) => s.exitCamera)
  const notify = useWorkbench((s) => s.notify)

  const [selectedKeyframeId, setSelectedKeyframeId] = useState<string | null>(null)
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null)
  const [addPath, setAddPath] = useState<AnimatablePath>('transform.position')
  const [durationDraft, setDurationDraft] = useState(view.duration.toFixed(1))
  const animationRef = useRef(view.id)

  const selectedNode = selectedId ? nodes.find((n) => n.id === selectedId) ?? null : null
  const targetKind = selectedNode ? targetKindFromNode(selectedNode.kind) : 'group'
  const pathOptions = useMemo(() => pathsForTargetKind(targetKind), [targetKind])
  const selectedKeyframe = selectedKeyframeId
    ? view.keyframes.find((k) => k.id === selectedKeyframeId) ?? null
    : null
  const selectedMarker = selectedMarkerId ? view.markers.find((m) => m.id === selectedMarkerId) ?? null : null
  const cameraTrack = view.tracks.find((t) => t.targetKind === 'camera')
  const lightTrack = view.tracks.find((t) => t.targetKind === 'light')
  const previewing = cameraTrack ? activeCamera?.objectId === cameraTrack.targetId : false
  const ticks = useMemo(
    () => Array.from({ length: Math.max(1, Math.round(view.duration)) + 1 }, (_, i) => i),
    [view.duration],
  )

  useEffect(() => {
    setDurationDraft(view.duration.toFixed(1))
  }, [view.duration])

  useEffect(() => {
    if (animationRef.current !== view.id) {
      animationRef.current = view.id
      setSelectedKeyframeId(null)
      setSelectedMarkerId(null)
    }
  }, [view.id])

  useEffect(() => {
    if (!pathOptions.includes(addPath)) setAddPath(defaultPathForKind(targetKind))
  }, [addPath, pathOptions, targetKind])

  useEffect(() => {
    if (selectedKeyframeId && !view.keyframes.some((k) => k.id === selectedKeyframeId)) setSelectedKeyframeId(null)
    if (selectedMarkerId && !view.markers.some((m) => m.id === selectedMarkerId)) setSelectedMarkerId(null)
  }, [view.keyframes, view.markers, selectedKeyframeId, selectedMarkerId])

  const seekFromEvent = (clientX: number, el: HTMLElement): void => {
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    seek(ratioToTime((clientX - rect.left) / rect.width, view.duration))
  }

  const pickKeyframe = (keyframe: TimelineKeyframeView): void => {
    setSelectedKeyframeId(keyframe.id)
    setSelectedMarkerId(null)
    seek(keyframe.time)
  }

  const addAtCurrent = (): void => {
    if (!selectedId) {
      notify('先在大纲或轨道里选中对象，再打关键帧')
      return
    }
    const existing = view.keyframes.find(
      (k) => k.targetId === selectedId && k.path === addPath && Math.abs(k.time - time) < 1e-6,
    )
    const id = addTimelineKeyframe(view.id, selectedId, addPath, time)
    if (!id) return
    setSelectedKeyframeId(id)
    setSelectedMarkerId(null)
    notify(
      existing
        ? '该轨此刻已有键，已选中'
        : `已在 ${formatClock(time)} 给「${selectedNode?.name ?? '对象'} · ${PATH_LABEL[addPath]}」打键`,
    )
  }

  const addOnTrack = (track: TimelineTrackView): void => {
    const existing = track.keys.some((k) => Math.abs(k.time - time) < 1e-6)
    const id = addTimelineKeyframe(view.id, track.targetId, track.path, time)
    if (!id) return
    select(track.targetId)
    setAddPath(track.path)
    setSelectedKeyframeId(id)
    setSelectedMarkerId(null)
    notify(
      existing
        ? '该轨此刻已有键，已选中'
        : `已在 ${formatClock(time)} 给「${track.targetName} · ${track.pathLabel}」打键`,
    )
  }

  const addMarkerAtCurrent = (): void => {
    const id = addTimelineMarker(view.id, time)
    if (!id) return
    setSelectedMarkerId(id)
    setSelectedKeyframeId(null)
    notify(`已在 ${formatClock(time)} 加标记`)
  }

  const commitDuration = (): void => {
    const next = Number(durationDraft)
    if (!Number.isFinite(next) || next <= 0) {
      setDurationDraft(view.duration.toFixed(1))
      return
    }
    if (Math.abs(next - view.duration) < 0.001) {
      setDurationDraft(view.duration.toFixed(1))
      return
    }
    changeAnimationDuration(view.id, next)
    notify(`动画时长改为 ${next.toFixed(1)}s`)
  }

  return (
    <div className="tl-drawer" role="region" aria-label="时间轴轨道编辑器">
      <div className="tl-drawer-head">
        <div className="tl-drawer-title">
          <b>轨道视图</b>
          <span>{view.name}</span>
          <span className="tl-muted">
            {view.tracks.length} 轨 · {view.keyframes.length} 关键帧 · {view.markers.length} 标记
          </span>
          {lightTrack && (
            <span className="tl-warn" title="A 的 buildFrameState 尚未应用灯光强度采样，预览/出图亮度暂不变">
              灯光预览待 A
            </span>
          )}
        </div>

        <div className="tl-add-kf">
          <span className="tl-target-pill" title={selectedId ?? ''}>
            {selectedNode?.name ?? '未选对象'}
          </span>
          <select
            className="tl-select"
            value={addPath}
            disabled={!selectedNode}
            onChange={(e) => setAddPath(e.target.value as AnimatablePath)}
            title="选择要给哪个属性打关键帧"
          >
            {pathOptions.map((path) => (
              <option key={path} value={path}>
                {PATH_LABEL[path]}
              </option>
            ))}
          </select>
          <button className="tl-action" onClick={addAtCurrent} disabled={!selectedNode} title="在播放头位置打关键帧">
            + 关键帧
          </button>
        </div>

        <div className="tl-drawer-actions">
          <button className="tl-action" onClick={addMarkerAtCurrent} title="在播放头位置加时间轴标记">
            + 标记
          </button>
          {cameraTrack && (
            <button
              className={`tl-action${previewing ? ' is-on' : ''}`}
              onClick={() => (previewing ? exitCamera() : enterCamera(cameraTrack.targetId))}
              title="进入/退出该动画的机位预览"
            >
              {previewing ? '退出机位' : '机位预览'}
            </button>
          )}
          <button className="tl-action" onClick={togglePlay} title={playing ? '暂停预览' : '播放预览'}>
            {playing ? '暂停' : '播放'}
          </button>
          <button className="tl-action" onClick={onClose} title="收起轨道视图">
            收起
          </button>
        </div>
      </div>

      <div className="tl-editor-body">
        <div className="tl-grid">
          <div className="tl-grid-head">
            <div className="tl-grid-label">轨道</div>
            <div
              className="tl-head-lane"
              onPointerDown={(e) => seekFromEvent(e.clientX, e.currentTarget)}
              title="点击定位时间"
            >
              {ticks.map((t) => {
                const pct = timePercent(t, view.duration)
                return (
                  <Fragment key={t}>
                    <span className={`tl-head-tick${t % 2 === 0 ? ' is-major' : ''}`} style={{ left: `${pct}%` }} />
                    {t % 2 === 0 && (
                      <span className="tl-head-num" style={{ left: `${pct}%` }}>
                        {t}s
                      </span>
                    )}
                  </Fragment>
                )
              })}
              {view.markers.map((marker) => (
                <button
                  key={marker.id}
                  className={`tl-marker${selectedMarkerId === marker.id ? ' is-selected' : ''}`}
                  style={{ left: `${timePercent(marker.time, view.duration)}%`, borderColor: marker.color }}
                  title={`${marker.label} · ${formatClock(marker.time)}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    setSelectedMarkerId(marker.id)
                    setSelectedKeyframeId(null)
                    seek(marker.time)
                  }}
                >
                  <i style={{ background: marker.color }} />
                  <span>{marker.label}</span>
                </button>
              ))}
              <div className="tl-head-playhead" style={{ left: `${timePercent(time, view.duration)}%` }} />
            </div>
          </div>

          <div className="tl-grid-body">
            {view.tracks.length === 0 ? (
              <div className="tl-tracks-empty">当前动画还没有关键帧。选中对象后在顶部或轨道上加第一帧。</div>
            ) : (
              <div className="tl-grid-body-inner">
                <div className="tl-grid-labels">
                  {view.tracks.map((track) => (
                    <div
                      key={track.key}
                      className={`tl-track-label${
                        selectedKeyframe?.targetId === track.targetId && selectedKeyframe?.path === track.path
                          ? ' is-active'
                          : ''
                      }`}
                      onClick={() => {
                        select(track.targetId)
                        setAddPath(track.path)
                      }}
                      title={`${track.targetName} · ${track.pathLabel}`}
                    >
                      <span className={`tl-kind-dot kind-${track.targetKind}`} />
                      <span className="tl-track-name">{track.targetName}</span>
                      <span className="tl-track-path">{track.pathLabel}</span>
                      <button
                        className="tl-track-add"
                        title={`在 ${formatClock(time)} 给该轨打关键帧`}
                        onClick={(e) => {
                          e.stopPropagation()
                          addOnTrack(track)
                        }}
                      >
                        +
                      </button>
                    </div>
                  ))}
                </div>
                <div className="tl-grid-lanes">
                  {view.tracks.map((track) => (
                    <div
                      key={track.key}
                      className="tl-track-lane"
                      onPointerDown={(e) => seekFromEvent(e.clientX, e.currentTarget)}
                      title="点击定位时间"
                    >
                      {ticks.map((t) => (
                        <span
                          key={t}
                          className={`tl-lane-tick${t % 2 === 0 ? ' is-major' : ''}`}
                          style={{ left: `${timePercent(t, view.duration)}%` }}
                        />
                      ))}
                      {track.keys.map((keyframe) => (
                        <button
                          key={keyframe.id}
                          className={`tl-keyframe${selectedKeyframeId === keyframe.id ? ' is-selected' : ''}`}
                          style={{ left: `${timePercent(keyframe.time, view.duration)}%` }}
                          title={`${formatClock(keyframe.time)} · ${EASING_LABEL[keyframe.easing]}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            pickKeyframe(keyframe)
                          }}
                        />
                      ))}
                    </div>
                  ))}
                  <div
                    className="tl-body-playhead"
                    style={{ left: `${timePercent(time, view.duration)}%` }}
                    aria-hidden
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        <aside className="tl-side">
          {selectedKeyframe ? (
            <KeyframeInspector
              view={view}
              keyframe={selectedKeyframe}
              onClear={() => setSelectedKeyframeId(null)}
              notify={notify}
            />
          ) : selectedMarker ? (
            <MarkerInspector
              view={view}
              marker={selectedMarker}
              onClear={() => setSelectedMarkerId(null)}
              notify={notify}
            />
          ) : (
            <div className="tl-inspector">
              <div className="tl-insp-head">
                <span className="tl-insp-title">轨道检查器</span>
              </div>
              <div className="tl-insp-hint">
                点菱形选关键帧，点旗标选标记。轨道左侧「+」可直接在该轨播放头位置打键。
              </div>
              <div className="tl-empty-camera">
                相机动画要先进入机位预览，播放时取景才会跟着关键帧走。
              </div>
            </div>
          )}

          <div className="tl-anim-settings">
            <div className="tl-setting-row">
              <span className="tl-field-label">时长</span>
              <input
                className="tl-num-input"
                type="number"
                min={0.1}
                step={0.1}
                value={durationDraft}
                onChange={(e) => setDurationDraft(e.target.value)}
                onBlur={commitDuration}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                }}
              />
              <span className="tl-unit">s</span>
              <span className="tl-muted">{view.loop ? '循环' : '单次'}</span>
            </div>
            <div className="tl-setting-note">改时长只动动画边界，不移动关键帧。</div>
          </div>
        </aside>
      </div>
    </div>
  )
}
