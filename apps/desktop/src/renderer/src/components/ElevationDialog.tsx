import { useState, type ReactElement } from 'react'
import type { SceneNodeView } from '@bimvz/panels'
import { adjustElevation, type ElevationAdjustMode } from '../scene'

export default function ElevationDialog({
  node,
  selectedNodes,
  onClose,
  onApplied,
}: {
  node: SceneNodeView
  selectedNodes?: SceneNodeView[]
  onClose: () => void
  onApplied: (count: number, summary: string) => void
}): ReactElement {
  const isMulti = Boolean(selectedNodes && selectedNodes.length >= 2)
  const isGroup = !isMulti && node.kind === 'group' && node.children.length > 0
  const [mode, setMode] = useState<ElevationAdjustMode>('offset')
  const [applyToChildren, setApplyToChildren] = useState(isGroup && node.children.length > 1)
  const [value, setValue] = useState(1)
  const [endValue, setEndValue] = useState(4)

  function submit(): void {
    const count = adjustElevation({
      targetId: node.id,
      ...(isMulti && selectedNodes ? { targetIds: selectedNodes.map((n) => n.id) } : {}),
      applyToChildren: isGroup ? applyToChildren : false,
      mode,
      value,
      endValue,
    })
    const summary =
      mode === 'offset'
        ? `标高整体${value >= 0 ? '抬升' : '降低'} ${Math.abs(value)} m`
        : mode === 'align'
          ? `标高对齐到 ${value} m`
          : `沿线渐变标高 ${value} → ${endValue} m`
    onApplied(count, summary)
    onClose()
  }

  return (
    <div className="cmp-backdrop" onPointerDown={onClose}>
      <div
        className="cmp-dialog elev-dialog"
        role="dialog"
        aria-label="调整标高"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="cmp-head">
          <div>
            <b>调整标高 · {isMulti ? `已选 ${selectedNodes!.length} 个对象` : node.name}</b>
            <span>
              {isMulti
                ? `对所选 ${selectedNodes!.length} 个对象批量调整标高`
                : `当前 Y = ${node.transform.position[1].toFixed(2)} m${isGroup ? ` · 包含 ${node.children.length} 个子项` : ''}`}
            </span>
          </div>
          <button className="cmp-close" onClick={onClose} title="关闭">
            ×
          </button>
        </div>

        <div className="elev-body">
          <div className="elev-modes">
            <label className={`dwg-mode-card${mode === 'offset' ? ' is-active' : ''}`}>
              <input type="radio" name="adjMode" checked={mode === 'offset'} onChange={() => setMode('offset')} />
              <div>
                <b>整体抬升 / 降低</b>
                <span>在当前标高上加减偏移 ΔY</span>
              </div>
            </label>
            <label className={`dwg-mode-card${mode === 'align' ? ' is-active' : ''}`}>
              <input type="radio" name="adjMode" checked={mode === 'align'} onChange={() => setMode('align')} />
              <div>
                <b>统一对齐标高</b>
                <span>把目标 Y 标高设为同一数值</span>
              </div>
            </label>
            <label className={`dwg-mode-card${mode === 'gradient' ? ' is-active' : ''}`}>
              <input
                type="radio"
                name="adjMode"
                checked={mode === 'gradient'}
                disabled={!isGroup && !isMulti}
                onChange={() => {
                  setMode('gradient')
                  if (isGroup) setApplyToChildren(true)
                }}
              />
              <div>
                <b>沿线渐变标高</b>
                <span>选中翻模组或多选多个构件时，按沿线顺序线性渐变</span>
              </div>
            </label>
          </div>

          {isGroup && (
            <label className="elev-check">
              <input
                type="checkbox"
                checked={applyToChildren}
                disabled={mode === 'gradient'}
                onChange={(e) => setApplyToChildren(e.target.checked)}
              />
              <span>作用于组内 {node.children.length} 个子项（勾选后可逐墩独立渐变；不勾则整体移动整组）</span>
            </label>
          )}

          <div className="elev-fields">
            <label className="export-field">
              <span>{mode === 'offset' ? '标高偏移 ΔY (m)' : mode === 'align' ? '目标标高 Y (m)' : '起点标高 Y₀ (m)'}</span>
              <input type="number" step={0.1} value={value} onChange={(e) => setValue(Number(e.target.value) || 0)} />
            </label>
            {mode === 'gradient' && (
              <label className="export-field">
                <span>终点标高 Y₁ (m)</span>
                <input type="number" step={0.1} value={endValue} onChange={(e) => setEndValue(Number(e.target.value) || 0)} />
              </label>
            )}
          </div>
        </div>

        <div className="dwg-foot">
          <div className="dwg-summary">
            <span>走场景命令栈，应用后可随时 Ctrl+Z 一步撤销</span>
          </div>
          <div className="dwg-actions">
            <button className="dwg-btn" onClick={onClose}>
              取消
            </button>
            <button className="dwg-btn is-primary" onClick={submit}>
              应用标高
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
