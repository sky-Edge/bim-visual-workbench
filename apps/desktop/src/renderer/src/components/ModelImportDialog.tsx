import { useMemo, useState, type ReactElement } from 'react'
import type { ParsedModelResult } from '@bimvz/viewport'
import type { ModelImportOptions } from '../model-import'

function fmt(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return '—'
  return n.toFixed(digits)
}

function rgbCss(c: [number, number, number]): string {
  // 粗略线性→sRGB 仅用于弹窗色块示意
  const toSrgb = (v: number): number => Math.round(Math.min(1, Math.max(0, Math.pow(v, 1 / 2.2))) * 255)
  return `rgb(${toSrgb(c[0])}, ${toSrgb(c[1])}, ${toSrgb(c[2])})`
}

export default function ModelImportDialog({
  fileName,
  parsed,
  onClose,
  onImport,
}: {
  fileName: string
  parsed: ParsedModelResult
  onClose: () => void
  onImport: (options: ModelImportOptions) => Promise<void>
}): ReactElement {
  const [scale, setScale] = useState<number>(parsed.suggestedScale)
  const [zUpToYUp, setZUpToYUp] = useState<boolean>(parsed.format === 'stl' || parsed.format === 'obj')
  const [centerXZ, setCenterXZ] = useState<boolean>(true)
  const [groundToZero, setGroundToZero] = useState<boolean>(true)
  const [baseY, setBaseY] = useState<number>(0)
  const [groupResult, setGroupResult] = useState<boolean>(true)
  const [mergeIntoSingle, setMergeIntoSingle] = useState<boolean>(parsed.parts.length > 150)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const previewSize = useMemo(() => {
    const s = Number.isFinite(scale) && scale > 0 ? scale : 1
    const sx = parsed.bounds.size[0] * s
    const sy = (zUpToYUp ? parsed.bounds.size[2] : parsed.bounds.size[1]) * s
    const sz = (zUpToYUp ? parsed.bounds.size[1] : parsed.bounds.size[2]) * s
    return { sx, sy, sz }
  }, [parsed.bounds.size, scale, zUpToYUp])

  const submit = (): void => {
    if (busy) return
    setBusy(true)
    setError(null)
    void onImport({
      scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
      zUpToYUp,
      centerXZ,
      groundToZero,
      baseY: Number.isFinite(baseY) ? baseY : 0,
      groupResult,
      mergeIntoSingle,
    })
      .then(() => onClose())
      .catch((e: Error) => {
        setError(e.message)
        setBusy(false)
      })
  }

  return (
    <div className="cmp-backdrop" onPointerDown={onClose}>
      <div
        className="cmp-dialog mdl-dialog"
        role="dialog"
        aria-label="导入三维模型"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="cmp-head">
          <div>
            <b>导入三维模型 · {fileName}</b>
            <span>
              {parsed.format.toUpperCase()} · {parsed.parts.length} 个子构件 · {parsed.totalTriangles.toLocaleString()} 个三角面 · 解析{' '}
              {parsed.parseMs} ms
            </span>
          </div>
          <button className="cmp-close" onClick={onClose} title="关闭" disabled={busy}>
            ×
          </button>
        </div>

        <div className="mdl-body">
          <div className="mdl-summary-strip">
            <div>
              <span>导入后预计尺寸（长 × 高 × 宽）</span>
              <b>
                {fmt(previewSize.sx, 2)} m × {fmt(previewSize.sy, 2)} m × {fmt(previewSize.sz, 2)} m
              </b>
            </div>
            <div className="mdl-guess">{parsed.suggestedScaleReason}</div>
          </div>

          {parsed.warnings.length > 0 && (
            <div className="dwg-notice is-suspect">{parsed.warnings.join('；')}</div>
          )}

          <div className="mdl-grid">
            <div className="mdl-card">
              <div className="mdl-card-title">单位与缩放</div>
              <div className="mdl-preset-row">
                {[
                  { label: '米 (1:1)', val: 1 },
                  { label: '厘米 (0.01)', val: 0.01 },
                  { label: '毫米 (0.001)', val: 0.001 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    className={`dwg-mini${Math.abs(scale - preset.val) < 1e-6 ? ' is-accent' : ''}`}
                    onClick={() => setScale(preset.val)}
                    disabled={busy}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <label className="mdl-num-row">
                <span>自定义缩放倍率</span>
                <input
                  type="number"
                  min={0.0001}
                  step={0.001}
                  value={scale}
                  disabled={busy}
                  onChange={(e) => setScale(Math.max(0.0001, Number(e.target.value) || 1))}
                />
              </label>
            </div>

            <div className="mdl-card">
              <div className="mdl-card-title">坐标与落位</div>
              <label className="tb-pop-check" title="Revit / 3ds Max / AutoCAD / Rhino 导出的模型常为 Z 轴朝上，勾选后自动立正">
                <input type="checkbox" checked={zUpToYUp} onChange={(e) => setZUpToYUp(e.target.checked)} disabled={busy} />
                <span>Z 轴朝上转 Y 轴朝上（立正模型）</span>
              </label>
              <label className="tb-pop-check" title="把模型水平中心移到场景原点附近，避免工程大地坐标导致模型飞出视口">
                <input type="checkbox" checked={centerXZ} onChange={(e) => setCenterXZ(e.target.checked)} disabled={busy} />
                <span>水平中心归零（消除大坐标偏移）</span>
              </label>
              <div className="mdl-ground-row">
                <label className="tb-pop-check">
                  <input type="checkbox" checked={groundToZero} onChange={(e) => setGroundToZero(e.target.checked)} disabled={busy} />
                  <span>底面贴合标高</span>
                </label>
                <label className="dwg-field">
                  <input
                    type="number"
                    step={0.5}
                    value={baseY}
                    disabled={busy}
                    onChange={(e) => setBaseY(Number(e.target.value) || 0)}
                  />
                  <span>m</span>
                </label>
              </div>
            </div>
          </div>

          <div className="mdl-options-row">
            <label className="tb-pop-check">
              <input type="checkbox" checked={groupResult} onChange={(e) => setGroupResult(e.target.checked)} disabled={busy} />
              <span>收入独立编组（大纲好管理、可整组移动与聚焦）</span>
            </label>
            <label className="tb-pop-check">
              <input
                type="checkbox"
                checked={mergeIntoSingle}
                onChange={(e) => setMergeIntoSingle(e.target.checked)}
                disabled={busy || parsed.parts.length <= 1}
              />
              <span>合并为单个网格（子构件极多时可提升流畅度）</span>
            </label>
          </div>

          <div className="mdl-parts-wrap">
            <div className="mdl-parts-head">
              <span>识别到的子构件与材质（共 {parsed.parts.length} 个）</span>
              <span>三角面数</span>
            </div>
            <div className="mdl-parts-list">
              {parsed.parts.slice(0, 150).map((part, i) => (
                <div key={i} className="mdl-part-row">
                  <i className="mdl-swatch" style={{ background: rgbCss(part.material.baseColor) }} title={part.material.name} />
                  <span className="mdl-part-name">{part.name}</span>
                  <span className="mdl-part-mat">{part.material.name}</span>
                  <span className="mdl-part-tris">{part.triangles.toLocaleString()}</span>
                </div>
              ))}
              {parsed.parts.length > 150 && (
                <div className="mdl-part-more">另有 {parsed.parts.length - 150} 个子构件未展开显示，导入时全部保留。</div>
              )}
            </div>
          </div>
        </div>

        <div className="dwg-foot">
          <div className="dwg-summary">
            <span>
              将写入 <b>{mergeIntoSingle ? 1 : parsed.parts.length}</b> 个实体网格 · <b>{parsed.totalTriangles.toLocaleString()}</b> 面
            </span>
            <span className="dwg-summary-sub">支持科技粒子沙盘、实时剖切、标注、保存持久化与 Ctrl+Z 整批撤销</span>
          </div>
          <div className="dwg-actions">
            {error && <span className="dwg-error">{error}</span>}
            <button className="dwg-btn" onClick={onClose} disabled={busy}>
              取消
            </button>
            <button className="dwg-btn is-primary" onClick={submit} disabled={busy}>
              {busy ? '正在导入…' : '确认导入'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
