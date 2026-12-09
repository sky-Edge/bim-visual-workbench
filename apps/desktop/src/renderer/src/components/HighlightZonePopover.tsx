import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from 'react'
import {
  HIGHLIGHT_ZONE_PRESET_COLORS,
  highlightZoneViewOf,
  updateHighlightZone,
} from '../scene'
import { useWorkbench } from '../store'

export interface HighlightZonePopoverProps {
  zoneId: string
  anchor?: { x: number; y: number }
  containerWidth: number
  containerHeight: number
  onClose: () => void
  onDeleteCancel: (zoneId: string) => void
  onContinueDraw?: (shape: 'rect' | 'polygon') => void
  onAddChildZone?: (parentZoneId: string, shape: 'rect' | 'polygon') => void
}

const POPOVER_WIDTH = 296
const POPOVER_HEIGHT = 286
const MARGIN_X = 14
const MARGIN_TOP = 64
const MARGIN_BOTTOM = 44

function formatArea(areaSqm: number): string {
  if (!Number.isFinite(areaSqm) || areaSqm <= 0) return '0 m²'
  if (areaSqm >= 10000) return `${(areaSqm / 10000).toFixed(2)} 万m²`
  return `${areaSqm.toFixed(1)} m²`
}

export default function HighlightZonePopover({
  zoneId,
  anchor,
  containerWidth,
  containerHeight,
  onClose,
  onDeleteCancel,
  onContinueDraw,
  onAddChildZone,
}: HighlightZonePopoverProps): ReactElement | null {
  const revision = useWorkbench((s) => s.revision)
  const reload = useWorkbench((s) => s.reload)
  const zone = useMemo(() => highlightZoneViewOf(zoneId), [zoneId, revision])

  const [draftLabel, setDraftLabel] = useState<string>(() => zone?.label ?? '')
  const inputRef = useRef<HTMLInputElement | null>(null)
  const syncTimerRef = useRef<number | null>(null)

  // 切换到新创建的区域时重置草稿并自动聚焦全选文字输入框
  useEffect(() => {
    const current = highlightZoneViewOf(zoneId)
    setDraftLabel(current?.label ?? '')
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
  }, [zoneId])

  // 若外部（如撤销/属性面板）改了文字且当前未在输入，保持同步
  useEffect(() => {
    if (!zone) return
    if (document.activeElement !== inputRef.current) {
      setDraftLabel(zone.label)
    }
  }, [zone?.label])

  if (!zone) return null

  const clearSyncTimer = (): void => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current)
      syncTimerRef.current = null
    }
  }

  const commitLabelNow = (raw: string): void => {
    clearSyncTimer()
    const current = highlightZoneViewOf(zoneId)
    if (!current || raw === current.label) return
    updateHighlightZone(zoneId, { label: raw })
    reload()
  }

  const handleLabelChange = (next: string): void => {
    setDraftLabel(next)
    clearSyncTimer()
    syncTimerRef.current = window.setTimeout(() => {
      syncTimerRef.current = null
      const current = highlightZoneViewOf(zoneId)
      if (!current || next === current.label) return
      updateHighlightZone(zoneId, { label: next })
      reload()
    }, 180)
  }

  const handlePickColor = (hex: string): void => {
    updateHighlightZone(zoneId, { color: hex })
    reload()
  }

  const handleHeightChange = (nextHeight: number): void => {
    if (!Number.isFinite(nextHeight)) return
    updateHighlightZone(zoneId, { height: nextHeight })
    reload()
  }

  const handleConfirm = (): void => {
    commitLabelNow(draftLabel)
    onClose()
  }

  const handleContinue = (): void => {
    commitLabelNow(draftLabel)
    onClose()
    onContinueDraw?.(zone.shape)
  }

  const handleAddChild = (): void => {
    commitLabelNow(draftLabel)
    onClose()
    onAddChildZone?.(zoneId, zone.shape)
  }

  const handleDelete = (): void => {
    clearSyncTimer()
    onDeleteCancel(zoneId)
  }

  // 计算锚定坐标并严格钳制在视口安全边界内，避免挡住顶部工具坞或溢出边缘
  const safeW = Math.max(POPOVER_WIDTH + MARGIN_X * 2, containerWidth || 960)
  const safeH = Math.max(POPOVER_HEIGHT + MARGIN_TOP + MARGIN_BOTTOM, containerHeight || 600)
  const rawLeft = anchor ? anchor.x - POPOVER_WIDTH / 2 : (safeW - POPOVER_WIDTH) / 2
  const rawTop = anchor ? anchor.y - POPOVER_HEIGHT - 18 : Math.max(MARGIN_TOP + 16, safeH * 0.24)
  const clampedLeft = Math.round(Math.max(MARGIN_X, Math.min(safeW - POPOVER_WIDTH - MARGIN_X, rawLeft)))
  const clampedTop = Math.round(Math.max(MARGIN_TOP, Math.min(safeH - POPOVER_HEIGHT - MARGIN_BOTTOM, rawTop)))

  const cardStyle: CSSProperties = {
    left: `${clampedLeft}px`,
    top: `${clampedTop}px`,
    '--zone-accent': zone.color,
  } as CSSProperties

  const sliderHeight = Math.min(80, Math.max(1, zone.height))

  return (
    <div
      className="vp-zone-popover"
      style={cardStyle}
      role="dialog"
      aria-label="编辑荧光高亮区域标识"
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <div className="vp-zone-pop-head">
        <span className="vp-zone-pop-title">
          <i className="vp-zone-pop-dot" style={{ background: zone.color, boxShadow: `0 0 10px ${zone.color}` }} />
          <span>
            {zone.hierarchyRole === 'parent'
              ? '母级高亮区域'
              : zone.hierarchyRole === 'child'
                ? '子级高亮区域'
                : zone.shape === 'rect'
                  ? '矩形高亮'
                  : '多边形高亮'}
          </span>
          <em className="vp-zone-pop-meta">{formatArea(zone.areaSqm)}</em>
        </span>
        <button className="vp-zone-pop-close" onClick={handleConfirm} title="确认并关闭（Esc）" aria-label="关闭">
          ×
        </button>
      </div>

      <div className="vp-zone-pop-row">
        <label className="vp-zone-pop-label" htmlFor="vp-zone-label-input">
          文字标识
        </label>
        <input
          id="vp-zone-label-input"
          ref={inputRef}
          className="vp-zone-pop-input"
          type="text"
          value={draftLabel}
          placeholder="输入区域标识文字，如：A区基坑施工范围"
          onChange={(e) => handleLabelChange(e.target.value)}
          onBlur={() => commitLabelNow(draftLabel)}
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
        <span className="vp-zone-pop-label">荧光色彩</span>
        <div className="vp-zone-swatches" role="radiogroup" aria-label="预设荧光色">
          {HIGHLIGHT_ZONE_PRESET_COLORS.map((preset) => {
            const active = zone.color.toLowerCase() === preset.hex.toLowerCase()
            return (
              <button
                key={preset.id}
                type="button"
                className={`vp-zone-swatch${active ? ' is-active' : ''}`}
                style={{ '--swatch-color': preset.hex } as CSSProperties}
                onClick={() => handlePickColor(preset.hex)}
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
        <span className="vp-zone-pop-label">光幕高度</span>
        <div className="vp-zone-slider-wrap">
          <input
            className="vp-zone-slider"
            type="range"
            min={1}
            max={80}
            step={0.5}
            value={sliderHeight}
            onChange={(e) => handleHeightChange(Number(e.target.value))}
            title="拖动实时调节从地面向上升起的光幕高度（米）"
          />
          <span className="vp-zone-val">{zone.height.toFixed(1)} m</span>
        </div>
      </div>

      <div className="vp-zone-pop-row">
        <label className="vp-zone-pop-label" htmlFor="vp-zone-parent-select">
          所属母区
        </label>
        <select
          id="vp-zone-parent-select"
          className="vp-zone-pop-select"
          value={zone.parentZoneId ?? ''}
          onChange={(e) => {
            updateHighlightZone(zoneId, { parentZoneId: e.target.value || null })
            reload()
          }}
        >
          <option value="">无（母级 / 独立区域）</option>
          {zone.availableParents.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </div>

      <div className="vp-zone-pop-row">
        <label className="vp-zone-pop-label" htmlFor="vp-zone-pattern-select">
          底面纹理
        </label>
        <select
          id="vp-zone-pattern-select"
          className="vp-zone-pop-select"
          value={zone.pattern}
          onChange={(e) => {
            updateHighlightZone(zoneId, {
              pattern: e.target.value as 'auto' | 'grid' | 'hatch' | 'crosshatch' | 'dots',
            })
            reload()
          }}
        >
          <option value="auto">自动（按子母与重叠区分）</option>
          <option value="grid">正交工程网格</option>
          <option value="hatch">45° 荧光斜纹</option>
          <option value="crosshatch">-45° 交叉斜纹</option>
          <option value="dots">科技点阵</option>
        </select>
      </div>

      <div className="vp-zone-pop-actions">
        <button
          type="button"
          className="vp-zone-btn is-danger"
          onClick={handleDelete}
          title="删除刚框选的高亮区域并关闭"
        >
          删除取消
        </button>
        <div className="vp-zone-pop-right">
          {onAddChildZone && (
            <button
              type="button"
              className="vp-zone-btn"
              onClick={handleAddChild}
              title="保存当前区域并在其内部继续绘制子区"
            >
              + 子区
            </button>
          )}
          {onContinueDraw && (
            <button
              type="button"
              className="vp-zone-btn"
              onClick={handleContinue}
              title="保存当前区域并继续框选下一个"
            >
              继续框选
            </button>
          )}
          <button
            type="button"
            className="vp-zone-btn is-primary"
            onClick={handleConfirm}
            title="确认保存文字标识与样式（Enter）"
          >
            确认
          </button>
        </div>
      </div>
    </div>
  )
}
