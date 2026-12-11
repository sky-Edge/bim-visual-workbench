import { useEffect, useMemo, useState, type ReactElement } from 'react'
import {
  EXPORT_TARGET_SOFTWARE,
  getExportFormatMeta,
  getExportTargetSoftware,
  type ExportModelFormat,
  type ExportScope,
  type ExportSoftwareFormatChoice,
  type ExportTargetSoftware,
  type ExportTargetSoftwareId,
  type ModelExportOptions,
} from '@bimvz/viewport'
import { useWorkbench } from '../store'
import { executeSceneModelExport, previewSceneModelExport, type ModelExportExecution } from '../model-export'
import { getObliqueExportMeshes } from '../viewport-bridge'

function fmtNum(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return '—'
  return Math.abs(n) >= 1000 ? Math.round(n).toLocaleString() : n.toFixed(digits)
}

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function unitSuffix(scale: number): string {
  if (Math.abs(scale - 1) < 1e-6) return 'm'
  if (Math.abs(scale - 100) < 1e-3) return 'cm'
  if (Math.abs(scale - 1000) < 1e-3) return 'mm'
  return `×${scale}`
}

export default function ModelExportDialog(): ReactElement | null {
  const open = useWorkbench((s) => s.modelExportOpen)
  const setOpen = useWorkbench((s) => s.setModelExportOpen)
  const sceneName = useWorkbench((s) => s.sceneName)
  const revision = useWorkbench((s) => s.revision)
  const selectedIds = useWorkbench((s) => s.selectedIds)
  const time = useWorkbench((s) => s.time)
  const notify = useWorkbench((s) => s.notify)

  const [softwareId, setSoftwareId] = useState<ExportTargetSoftwareId>('blender')
  const [format, setFormat] = useState<ExportModelFormat>('glb')
  const [scope, setScope] = useState<ExportScope>('visible')
  const [scale, setScale] = useState<number>(1)
  const [yUpToZUp, setYUpToZUp] = useState<boolean>(false)
  const [centerAndGround, setCenterAndGround] = useState<boolean>(false)
  const [preserveHierarchy, setPreserveHierarchy] = useState<boolean>(true)
  const [binary, setBinary] = useState<boolean>(true)
  const [includeMtl, setIncludeMtl] = useState<boolean>(true)
  const [includeVertexColors, setIncludeVertexColors] = useState<boolean>(true)
  const [includeCamerasAndLights, setIncludeCamerasAndLights] = useState<boolean>(true)
  const [includeReality, setIncludeReality] = useState<boolean>(true)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastResult, setLastResult] = useState<ModelExportExecution | null>(null)

  useEffect(() => {
    if (!open) return
    setError(null)
    if (scope === 'selected' && selectedIds.length === 0) {
      setScope('visible')
    }
  }, [open, selectedIds.length, scope])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault()
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, busy, setOpen])

  const options: ModelExportOptions = useMemo(
    () => ({
      format,
      scope,
      scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
      yUpToZUp,
      centerAndGround,
      preserveHierarchy,
      binary,
      includeMtl,
      includeVertexColors,
      includeCamerasAndLights,
      includeReality,
    }),
    [
      format,
      scope,
      scale,
      yUpToZUp,
      centerAndGround,
      preserveHierarchy,
      binary,
      includeMtl,
      includeVertexColors,
      includeCamerasAndLights,
      includeReality,
    ]
  )

  const preview = useMemo(() => {
    if (!open) return null
    return previewSceneModelExport(options)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, options, revision, selectedIds, time])

  if (!open || !preview) return null

  const software = getExportTargetSoftware(softwareId)
  const meta = getExportFormatMeta(format)
  const activeChoice =
    software.formats.find((f) => f.format === format) ?? software.formats[0]!
  const unit = unitSuffix(options.scale)
  const loadedRealityCount = getObliqueExportMeshes().length
  const totalExportMeshes = preview.meshCount + preview.realityMeshCount

  const applyChoiceDefaults = (choice: ExportSoftwareFormatChoice): void => {
    setFormat(choice.format)
    setScale(choice.defaultScale)
    setYUpToZUp(choice.defaultYUpToZUp)
    if (choice.defaultBinary !== undefined) setBinary(choice.defaultBinary)
    if (choice.defaultIncludeMtl !== undefined) setIncludeMtl(choice.defaultIncludeMtl)
    if (choice.defaultIncludeVertexColors !== undefined) {
      setIncludeVertexColors(choice.defaultIncludeVertexColors)
    }
    if (choice.defaultIncludeCamerasAndLights !== undefined) {
      setIncludeCamerasAndLights(choice.defaultIncludeCamerasAndLights)
    }
    setError(null)
    setLastResult(null)
  }

  const selectSoftware = (next: ExportTargetSoftware): void => {
    setSoftwareId(next.id)
    const primary = next.formats.find((f) => f.recommended) ?? next.formats[0]!
    applyChoiceDefaults(primary)
  }

  const handleExport = (): void => {
    if (busy || totalExportMeshes === 0) return
    setBusy(true)
    setError(null)
    setLastResult(null)
    void executeSceneModelExport(options)
      .then((res) => {
        if (res.canceled) {
          setBusy(false)
          return
        }
        setLastResult(res)
        setBusy(false)
        if (res.result && res.filePath) {
          const extraParts: string[] = []
          if (res.result.stats.realityMeshCount > 0) {
            extraParts.push(`含 ${res.result.stats.realityMeshCount} 个实景分块`)
          }
          if (res.sidecarPaths && res.sidecarPaths.length > 0) {
            extraParts.push(`含 ${res.sidecarPaths.length} 个配套材质/贴图文件`)
          } else if (res.sidecarPath) {
            extraParts.push('含配套 .mtl 材质库')
          }
          const extraHint = extraParts.length > 0 ? `（${extraParts.join(' · ')}）` : ''
          notify(
            `已为「${software.shortName}」导出 ${meta.shortLabel} 模型${extraHint}：${res.result.stats.meshCount} 个构件 · ${res.result.stats.triangleCount.toLocaleString()} 面 (${fmtBytes(res.result.stats.byteLength)})`
          )
        }
      })
      .catch((e: Error) => {
        setError(e.message)
        setBusy(false)
      })
  }

  return (
    <div className="cmp-backdrop" onPointerDown={() => !busy && setOpen(false)}>
      <div
        className="cmp-dialog mex-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="导出场景模型"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="cmp-head">
          <div>
            <b>导出场景到其他 3D / BIM / CAD 软件</b>
            <span>
              当前场景「{sceneName}」 · 先选目标软件，再选对应导出格式并自动匹配推荐坐标系与单位
            </span>
          </div>
          <button className="cmp-close" onClick={() => setOpen(false)} disabled={busy} title="关闭">
            ×
          </button>
        </div>

        <div className="mex-body">
          <div className="mdl-summary-strip">
            <div>
              <span>
                导出规模（{preview.meshCount} 个构件
                {preview.realityMeshCount > 0 ? ` + ${preview.realityMeshCount} 个实景分块` : ''} ·{' '}
                {preview.triangleCount.toLocaleString()} 面 · {preview.materialCount} 个材质）
              </span>
              <b>
                {totalExportMeshes > 0
                  ? `${fmtNum(preview.size[0])} × ${fmtNum(preview.size[1])} × ${fmtNum(preview.size[2])} ${unit}`
                  : '无可导出构件'}
              </b>
            </div>
            <div className="mdl-guess">
              {software.name} · {meta.label}（{yUpToZUp ? 'Z 轴朝上' : 'Y 轴朝上'}）
            </div>
          </div>

          <div className="mex-section">
            <div className="mex-section-head">
              <b>1. 选择要导入的目标软件</b>
              <span className="mex-preset-label">点击软件自动筛选兼容格式并预置最佳坐标/单位</span>
            </div>

            <div className="mex-software-grid" role="radiogroup" aria-label="目标三维软件">
              {EXPORT_TARGET_SOFTWARE.map((sw) => {
                const active = sw.id === softwareId
                return (
                  <button
                    key={sw.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`mex-software-card${active ? ' is-active' : ''}`}
                    onClick={() => selectSoftware(sw)}
                    disabled={busy}
                  >
                    <div className="mex-sw-top">
                      <span className="mex-sw-badge">{sw.badge}</span>
                      <div className="mex-sw-titles">
                        <b>{sw.name}</b>
                        <span>{sw.category}</span>
                      </div>
                    </div>
                    <div className="mex-sw-desc">{sw.description}</div>
                    <div className="mex-sw-formats">
                      {sw.formats.map((f) => (
                        <span key={f.format} className={f.recommended ? 'is-rec' : ''}>
                          .{f.format.toUpperCase()}
                        </span>
                      ))}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="mex-section">
            <div className="mex-section-head">
              <b>2. 选择「{software.name}」的导出格式</b>
              <span className="mex-preset-label">{activeChoice.note}</span>
            </div>

            <div className="mex-format-grid" role="radiogroup" aria-label="导出模型格式">
              {software.formats.map((choice) => {
                const item = getExportFormatMeta(choice.format)
                const active = format === choice.format
                return (
                  <button
                    key={choice.format}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`mex-format-card${active ? ' is-active' : ''}`}
                    onClick={() => applyChoiceDefaults(choice)}
                    disabled={busy}
                  >
                    <div className="mex-card-top">
                      <span className="mex-ext-badge">.{item.ext.toUpperCase()}</span>
                      <span className="mex-card-title">{item.shortLabel}</span>
                      {choice.recommended && <span className="mex-rec-tag">推荐</span>}
                    </div>
                    <div className="mex-card-desc">{choice.note}</div>
                    <div className="mex-card-caps">
                      {item.supportsMaterials && <span>保留材质</span>}
                      {item.supportsReality && <span>支持实景</span>}
                      {item.supportsHierarchy && <span>{item.id === 'dxf' ? '分图层' : '保留层级'}</span>}
                      {item.supportsCamerasLights && <span>灯光相机</span>}
                      {!item.supportsMaterials && !item.supportsHierarchy && <span>纯三角网格</span>}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="mdl-grid">
            <div className="mdl-card">
              <div className="mdl-card-title">3. 导出范围与结构选项</div>
              <div className="mdl-preset-row">
                <button
                  type="button"
                  className={`dwg-mini${scope === 'visible' ? ' is-accent' : ''}`}
                  onClick={() => setScope('visible')}
                  disabled={busy}
                >
                  当前可见构件
                </button>
                <button
                  type="button"
                  className={`dwg-mini${scope === 'all' ? ' is-accent' : ''}`}
                  onClick={() => setScope('all')}
                  disabled={busy}
                >
                  全部构件（含隐藏）
                </button>
                <button
                  type="button"
                  className={`dwg-mini${scope === 'selected' ? ' is-accent' : ''}`}
                  onClick={() => setScope('selected')}
                  disabled={busy || selectedIds.length === 0}
                  title={
                    selectedIds.length === 0
                      ? '请先在视口或大纲中选中构件'
                      : `仅导出当前选中的 ${selectedIds.length} 个对象`
                  }
                >
                  仅选中 ({selectedIds.length})
                </button>
              </div>

              <label className="tb-pop-check">
                <input
                  type="checkbox"
                  checked={preserveHierarchy}
                  onChange={(e) => setPreserveHierarchy(e.target.checked)}
                  disabled={busy || !meta.supportsHierarchy}
                />
                <span>
                  {meta.supportsHierarchy
                    ? format === 'dxf'
                      ? '按构件名称自动分 CAD 图层'
                      : '保留大纲编组层级与构件命名'
                    : `${meta.shortLabel} 格式将自动合并为扁平网格列表`}
                </span>
              </label>

              <label
                className="tb-pop-check"
                title={
                  meta.supportsReality
                    ? '将当前视口中已加载的倾斜摄影 / GeoTIFF 正射地形随模型一并导出（保留航拍贴图与压平/挖洞效果）'
                    : `${meta.shortLabel} 格式不支持带贴图的实景三维`
                }
              >
                <input
                  type="checkbox"
                  checked={meta.supportsReality && includeReality}
                  onChange={(e) => setIncludeReality(e.target.checked)}
                  disabled={busy || !meta.supportsReality}
                />
                <span>
                  {meta.supportsReality
                    ? loadedRealityCount > 0
                      ? `同时导出实景三维（已加载 ${loadedRealityCount} 个可见分块）`
                      : '同时导出实景三维（当前未加载实景）'
                    : `${meta.shortLabel} 格式不支持带贴图的实景三维`}
                </span>
              </label>

              {meta.supportsCamerasLights && (
                <label className="tb-pop-check">
                  <input
                    type="checkbox"
                    checked={includeCamerasAndLights}
                    onChange={(e) => setIncludeCamerasAndLights(e.target.checked)}
                    disabled={busy}
                  />
                  <span>同时导出场景机位与灯光（GLB / glTF）</span>
                </label>
              )}

              {meta.supportsMtl && (
                <label className="tb-pop-check">
                  <input
                    type="checkbox"
                    checked={includeMtl}
                    onChange={(e) => setIncludeMtl(e.target.checked)}
                    disabled={busy}
                  />
                  <span>同步生成配套 .mtl 材质库（保留颜色与透明度）</span>
                </label>
              )}

              {meta.supportsBinaryToggle && (
                <label className="tb-pop-check">
                  <input
                    type="checkbox"
                    checked={binary}
                    onChange={(e) => setBinary(e.target.checked)}
                    disabled={busy}
                  />
                  <span>使用二进制格式导出（体积小、加载快，推荐）</span>
                </label>
              )}

              {meta.supportsVertexColors && (
                <label className="tb-pop-check">
                  <input
                    type="checkbox"
                    checked={includeVertexColors}
                    onChange={(e) => setIncludeVertexColors(e.target.checked)}
                    disabled={busy}
                  />
                  <span>将材质颜色写入顶点色（CloudCompare / MeshLab 直接着色）</span>
                </label>
              )}
            </div>

            <div className="mdl-card">
              <div className="mdl-card-title">4. 单位与坐标系转换</div>
              <div className="mdl-preset-row">
                {[
                  { label: '米 (1:1)', val: 1 },
                  { label: '厘米 (×100)', val: 100 },
                  { label: '毫米 (×1000)', val: 1000 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className={`dwg-mini${Math.abs(scale - preset.val) < 1e-6 ? ' is-accent' : ''}`}
                    onClick={() => setScale(preset.val)}
                    disabled={busy}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <label className="mdl-num-row">
                <span>自定义导出缩放倍率</span>
                <input
                  type="number"
                  min={0.0001}
                  step={0.1}
                  value={scale}
                  disabled={busy}
                  onChange={(e) => setScale(Math.max(0.0001, Number(e.target.value) || 1))}
                />
              </label>

              <label
                className="tb-pop-check"
                title="AutoCAD / 3ds Max / Revit / Rhino / SolidWorks 常用 Z 轴朝上；Blender / Unity / Maya / glTF 默认 Y 轴朝上"
              >
                <input
                  type="checkbox"
                  checked={yUpToZUp}
                  onChange={(e) => setYUpToZUp(e.target.checked)}
                  disabled={busy}
                />
                <span>转为 Z 轴朝上（AutoCAD / Revit / SolidWorks / Rhino）</span>
              </label>

              <label
                className="tb-pop-check"
                title="把导出模型的水平中心移至 (0,0) 且底面贴合 0 标高，方便其他软件居中查看或 3D 打印摆放"
              >
                <input
                  type="checkbox"
                  checked={centerAndGround}
                  onChange={(e) => setCenterAndGround(e.target.checked)}
                  disabled={busy}
                />
                <span>水平中心归零且底面贴合原点</span>
              </label>
            </div>
          </div>

          {softwareId === 'sketchup-rhino' && (format === 'glb' || format === 'gltf') && (
            <div className="dwg-notice is-suspect">
              提示：仅 SketchUp 2024/2025+ 支持原生导入 GLB/glTF；若提示导入失败（或使用 SketchUp 2023 及更早版本），建议改用上方首选的「.DAE (COLLADA)」或「.DXF」，并确保取消勾选「导出机位与灯光」。
            </div>
          )}

          {softwareId === 'sketchup-rhino' && format === 'obj' && (
            <div className="dwg-notice is-suspect">
              提示：Rhino 可直接打开 OBJ，但 SketchUp 原生不支持 OBJ（需装第三方插件）；SketchUp 免插件导入请改选「.DAE (COLLADA)」。
            </div>
          )}

          {preview.warnings.length > 0 && (
            <div className="dwg-notice is-suspect">{preview.warnings.join('；')}</div>
          )}

          {error && <div className="dwg-notice is-error">{error}</div>}

          {lastResult?.ok && lastResult.filePath && lastResult.result && (
            <div className="mex-result-box">
              <div className="mex-result-info">
                <b>
                  导出成功 · {fmtBytes(lastResult.result.stats.byteLength)} · 耗时{' '}
                  {lastResult.result.stats.durationMs} ms
                </b>
                <span title={lastResult.filePath}>主文件：{lastResult.filePath}</span>
                {lastResult.sidecarPaths && lastResult.sidecarPaths.length > 0 ? (
                  <span title={lastResult.sidecarPaths.join('\n')}>
                    配套文件：共 {lastResult.sidecarPaths.length} 个（{lastResult.sidecarPaths[0]}
                    {lastResult.sidecarPaths.length > 1 ? ' 等' : ''}）
                  </span>
                ) : (
                  lastResult.sidecarPath && (
                    <span title={lastResult.sidecarPath}>材质库：{lastResult.sidecarPath}</span>
                  )
                )}
              </div>
              <button
                type="button"
                className="export-mini primary"
                onClick={() => void window.bimvz.showInFolder(lastResult.filePath!)}
              >
                打开所在文件夹
              </button>
            </div>
          )}
        </div>

        <div className="cmp-foot">
          <div className="mex-foot-hint">
            目标软件：<b>{software.name}</b> · 格式：<b>{meta.label}</b>（.{meta.ext}）
          </div>
          <div className="mex-foot-actions">
            <button type="button" className="dwg-btn" onClick={() => setOpen(false)} disabled={busy}>
              关闭
            </button>
            <button
              type="button"
              className="dwg-btn is-primary"
              onClick={handleExport}
              disabled={busy || totalExportMeshes === 0}
            >
              {busy ? '正在生成模型…' : `导出为 ${software.shortName} (.${meta.ext.toUpperCase()})…`}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
