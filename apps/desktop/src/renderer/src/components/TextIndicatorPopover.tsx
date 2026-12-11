import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from 'react'
import {
  TEXT_INDICATOR_PRESET_COLORS,
  textIndicatorViewOf,
  updateTextIndicator,
} from '../scene'
import { useWorkbench } from '../store'

export interface TextIndicatorPopoverProps {
  indicatorId: string
  anchor?: { x: number; y: number }
  containerWidth: number
  containerHeight: number
  onClose: () => void
  onDeleteCancel: (indicatorId: string) => void
  onContinueInsert?: () => void
}

const POPOVER_WIDTH = 296
const POPOVER_HEIGHT = 316
const MARGIN_X = 14
const MARGIN_TOP = 64
const MARGIN_BOTTOM = 44

const TEXT_SIZE_PRESETS = [
  { label: '小', size: 0.32 },
  { label: '标准', size: 0.48 },
  { label: '大', size: 0.78 },
  { label: '特大', size: 1.25 },
] as const

export default function TextIndicatorPopover({
  indicatorId,
  anchor,
  containerWidth,
  containerHeight,
  onClose,
  onDeleteCancel,
  onContinueInsert,
}: TextIndicatorPopoverProps): ReactElement | null {
  const revision = useWorkbench((s) => s.revision)
  const reload = useWorkbench((s) => s.reload)
  const item = useMemo(() => textIndicatorViewOf(indicatorId), [indicatorId, revision])

  const [draftText, setDraftText] = useState<string>(() => item?.text ?? '')
  const inputRef = useRef<HTMLInputElement | null>(null)
  const syncTimerRef = useRef<number | null>(null)

  useEffect(() => {
    const current = textIndicatorViewOf(indicatorId)
    setDraftText(current?.text ?? '')
    const raf = requestAnimationFrame(() => {
      const el = inputRef.current
      if (el) {
        el.focus()
        el.select()
      }
    })
    return () => {
      cancelAnimationFrame(raf)
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current)
        syncTimerRef.current = null
      }
    }
  }, [indicatorId])

  useEffect(() => {
    if (!item) return
    if (document.activeElement !== inputRef.current) {
      setDraftText(item.text)
    }
  }, [item?.text])

  if (!item) return null

  const clearSyncTimer = (): void => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current)
      syncTimerRef.current = null
    }
  }

  const commitTextNow = (raw: string): void => {
    clearSyncTimer()
    const current = textIndicatorViewOf(indicatorId)
    if (!current || raw === current.text) return
    updateTextIndicator(indicatorId, { text: raw })
    reload()
  }

  const handleTextChange = (next: string): void => {
    setDraftText(next)
    clearSyncTimer()
    syncTimerRef.current = window.setTimeout(() => {
      syncTimerRef.current = null
      const current = textIndicatorViewOf(indicatorId)
      if (!current || next === current.text) return
      updateTextIndicator(indicatorId, { text: next })
      reload()
    }, 180)
  }

  const handleConfirm = (): void => {
    commitTextNow(draftText)
    onClose()
  }

  const handleContinue = (): void => {
    commitTextNow(draftText)
    onClose()
    onContinueInsert?.()
  }

  const handleDelete = (): void => {
    clearSyncTimer()
    onDeleteCancel(indicatorId)
  }

  const safeW = Math.max(POPOVER_WIDTH + MARGIN_X * 2, containerWidth || 960)
  const safeH = Math.max(POPOVER_HEIGHT + MARGIN_TOP + MARGIN_BOTTOM, containerHeight || 600)
  const rawLeft = anchor ? anchor.x - POPOVER_WIDTH / 2 : (safeW - POPOVER_WIDTH) / 2
  const rawTop = anchor ? anchor.y - POPOVER_HEIGHT - 18 : Math.max(MARGIN_TOP + 16, safeH * 0.24)
  const clampedLeft = Math.round(Math.max(MARGIN_X, Math.min(safeW - POPOVER_WIDTH - MARGIN_X, rawLeft)))
  const clampedTop = Math.round(Math.max(MARGIN_TOP, Math.min(safeH - POPOVER_HEIGHT - MARGIN_BOTTOM, rawTop)))

  const cardStyle: CSSProperties = {
    left: `${clampedLeft}px`,
    top: `${clampedTop}px`,
    '--zone-accent': item.color,
  } as CSSProperties

  return (
    <div
      className="vp-zone-popover"
      style={cardStyle}
      role="dialog"
      aria-label="编辑三维文字指示"
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <div className="vp-zone-pop-head">
        <span className="vp-zone-pop-title">
          <i className="vp-zone-pop-dot" style={{ background: item.color, boxShadow: `0 0 10px ${item.color}` }} />
          <span>三维文字指示</span>
          <em className="vp-zone-pop-meta">{item.style === 'leader' ? '引线' : '悬浮'}</em>
        </span>
        <button className="vp-zone-pop-close" onClick={handleConfirm} title="确认并关闭（Esc）" aria-label="关闭">
          ×
        </button>
      </div>

      <div className="vp-zone-pop-row">
        <label className="vp-zone-pop-label" htmlFor="vp-callout-text-input">
          指示文字
        </label>
        <input
          id="vp-callout-text-input"
          ref={inputRef}
          className="vp-zone-pop-input"
          type="text"
          value={draftText}
          placeholder="输入文字指示，如：1#主墩承台 / 塔吊作业半径"
          onChange={(e) => handleTextChange(e.target.value)}
          onBlur={() => commitTextNow(draftText)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') {
              e.preventDefault()
              handleConfirm()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              handleConfirm()
            }
          }}
        />
      </div>

      <div className="vp-zone-pop-row">
        <span className="vp-zone-pop-label">显示样式</span>
        <div className="vp-zone-seg">
          <button
            type="button"
            className={`vp-zone-seg-btn${item.style === 'leader' ? ' is-active' : ''}`}
            onClick={() => {
              updateTextIndicator(indicatorId, { style: 'leader' })
              reload()
            }}
          >
            引线指示
          </button>
          <button
            type="button"
            className={`vp-zone-seg-btn${item.style === 'text' ? ' is-active' : ''}`}
            onClick={() => {
              updateTextIndicator(indicatorId, { style: 'text' })
              reload()
            }}
          >
            纯悬浮文字
          </button>
        </div>
      </div>

      <div className="vp-zone-pop-row">
        <span className="vp-zone-pop-label">指示色彩</span>
        <div className="vp-zone-swatches" role="radiogroup" aria-label="预设指示色">
          {TEXT_INDICATOR_PRESET_COLORS.map((preset) => {
            const active = item.color.toLowerCase() === preset.hex.toLowerCase()
            return (
              <button
                key={preset.id}
                type="button"
                className={`vp-zone-swatch${active ? ' is-active' : ''}`}
                style={{ '--swatch-color': preset.hex } as CSSProperties}
                onClick={() => {
                  updateTextIndicator(indicatorId, { color: preset.hex })
                  reload()
                }}
                title={`${preset.label} (${preset.hex})`}
                aria-label={preset.label}
                aria-checked={active}
                role="radio"
              />
            )
          })}
        </div>
      </div>

      <div className="vp-zone-pop-row">
        <span className="vp-zone-pop-label">引线高度</span>
        <div className="vp-zone-slider-wrap">
          <input
            className="vp-zone-slider"
            type="range"
            min={0.5}
            max={40}
            step={0.5}
            value={Math.min(40, Math.max(0.5, item.lift))}
            onChange={(e) => {
              updateTextIndicator(indicatorId, { lift: Number(e.target.value) })
              reload()
            }}
          />
          <span className="vp-zone-val">{item.lift.toFixed(1)} m</span>
        </div>
      </div>

      <div className="vp-zone-pop-row">
        <span className="vp-zone-pop-label">文字大小</span>
        <div className="vp-zone-slider-wrap">
          <input
            className="vp-zone-slider"
            type="range"
            min={0.2}
            max={3.0}
            step={0.05}
            value={Math.min(3.0, Math.max(0.2, item.size))}
            onChange={(e) => {
              updateTextIndicator(indicatorId, { size: Number(e.target.value) })
              reload()
            }}
          />
          <span className="vp-zone-val">{Math.round((item.size / 0.48) * 100)}%</span>
        </div>
      </div>

      <div className="vp-zone-pop-row">
        <span className="vp-zone-pop-label" />
        <div className="vp-zone-seg is-four">
          {TEXT_SIZE_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className={`vp-zone-seg-btn${Math.abs(item.size - p.size) < 0.03 ? ' is-active' : ''}`}
              onClick={() => {
                updateTextIndicator(indicatorId, { size: p.size })
                reload()
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {item.availableZones.length > 0 && (
        <div className="vp-zone-pop-row">
          <label className="vp-zone-pop-label" htmlFor="vp-callout-parent-select">
            所属区域
          </label>
          <select
            id="vp-callout-parent-select"
            className="vp-zone-pop-select"
            value={item.parentZoneId ?? ''}
            onChange={(e) => {
              updateTextIndicator(indicatorId, { parentZoneId: e.target.value || null })
              reload()
            }}
          >
            <option value="">独立文字指示</option>
            {item.availableZones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.label}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="vp-zone-pop-actions">
        <button
          type="button"
          className="vp-zone-btn is-danger"
          onClick={handleDelete}
          title="删除刚插入的文字指示并关闭"
        >
          删除取消
        </button>
        <div className="vp-zone-pop-right">
          {onContinueInsert && (
            <button
              type="button"
              className="vp-zone-btn"
              onClick={handleContinue}
              title="保存当前文字指示并继续点击插入下一个"
            >
              继续插入
            </button>
          )}
          <button
            type="button"
            className="vp-zone-btn is-primary"
            onClick={handleConfirm}
            title="确认保存文字指示（Enter）"
          >
            确认
          </button>
        </div>
      </div>
    </div>
  )
}
