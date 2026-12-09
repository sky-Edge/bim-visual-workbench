import { useCallback, useEffect, useMemo, useState, type DragEvent, type ReactElement } from 'react'
import {
  createDefaultObliqueLayerConfig,
  detectChineseCrsFromCoords,
  getChineseCrsPresets,
  type DetectedDjiCandidate,
  type DetectedDjiSource,
  type DsmElevationMode,
  type GeoOriginConfig,
  type HeightDatum,
  type ObliqueFormat,
  type ObliqueLayerConfig,
} from '@bimvz/geo-oblique'
import {
  addAndAuthorizeObliqueLayers,
  detectCurrentSceneGeoOrigin,
  type SceneGeoOriginCandidate,
} from '../scene'
import { joinLocalPath } from '../oblique-store'
import { useWorkbench } from '../store'
import { focusObliqueLayerInViewport } from '../viewport-bridge'

function formatBytes(bytes: number | undefined): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '—'
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${bytes} B`
}

function formatBadge(format: ObliqueFormat, hasDsm: boolean): { text: string; tone: string } {
  switch (format) {
    case '3dtiles':
      return { text: '大疆 3D Tiles 实景三维', tone: 'is-good' }
    case 'geotiff-dom':
      return { text: hasDsm ? '大疆 DOM+DSM 正射地形' : '大疆 DOM 正射影像', tone: 'is-good' }
    case 'glb-mesh':
      return { text: 'GLB 实景三维网格', tone: 'is-info' }
    case 'obj-mesh':
      return { text: '带贴图 OBJ 实景网格', tone: 'is-info' }
    case 'osgb-unsupported':
      return { text: '纯 OSGB 引导提示', tone: 'is-warn' }
  }
}

function formatCrsDisplay(crs: string | undefined, presets: ReturnType<typeof getChineseCrsPresets>): string {
  if (!crs) return '未检测到坐标系'
  const upper = crs.toUpperCase()
  const found = presets.find((p) => p.code.toUpperCase() === upper)
  if (found) return `${found.name} (${found.code})`
  if (crs.startsWith('ENU:')) return `局部站心坐标系 (${crs})`
  if (crs.length > 56) return `${crs.slice(0, 56)}…`
  return crs
}

type AlignStrategy = 'use-existing' | 'bind-detected' | 'manual-origin' | 'smart-center'

export default function ObliqueImportDialog({
  initialPath,
  onClose,
}: {
  initialPath: string | null
  onClose: () => void
}): ReactElement {
  const reload = useWorkbench((s) => s.reload)
  const notify = useWorkbench((s) => s.notify)
  const setRightTab = useWorkbench((s) => s.setRightTab)
  const setActiveObliqueLayerId = useWorkbench((s) => s.setActiveObliqueLayerId)

  const presets = useMemo(() => getChineseCrsPresets(), [])
  const sceneCandidate: SceneGeoOriginCandidate = useMemo(() => detectCurrentSceneGeoOrigin(), [])

  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [scanRootDir, setScanRootDir] = useState<string>('')
  const [source, setSource] = useState<DetectedDjiSource | null>(null)
  const [selectedIndexes, setSelectedIndexes] = useState<number[]>([])
  const [importing, setImporting] = useState(false)

  // 对齐策略状态
  const [alignStrategy, setAlignStrategy] = useState<AlignStrategy>(() => {
    if (sceneCandidate.sourceKind === 'existing-geo-origin') return 'use-existing'
    if (
      sceneCandidate.sourceKind === 'bridge-meta-origin' ||
      sceneCandidate.sourceKind === 'dwg-origin' ||
      sceneCandidate.sourceKind === 'model-raw-origin'
    ) {
      return 'bind-detected'
    }
    return 'smart-center'
  })

  // 手填或编辑大地原点
  const [manualPaste, setManualPaste] = useState('')
  const [originCrs, setOriginCrs] = useState<string>(
    sceneCandidate.suggestedGeoOrigin?.crs ?? 'EPSG:4526',
  )
  const [originE, setOriginE] = useState<string>(
    sceneCandidate.suggestedGeoOrigin ? String(sceneCandidate.suggestedGeoOrigin.originEasting) : '',
  )
  const [originN, setOriginN] = useState<string>(
    sceneCandidate.suggestedGeoOrigin ? String(sceneCandidate.suggestedGeoOrigin.originNorthing) : '',
  )
  const [originH, setOriginH] = useState<string>(
    sceneCandidate.suggestedGeoOrigin ? String(sceneCandidate.suggestedGeoOrigin.originElevation) : '0',
  )
  const [originNorthRot, setOriginNorthRot] = useState<string>(
    sceneCandidate.suggestedGeoOrigin?.northRotationDeg !== undefined
      ? String(sceneCandidate.suggestedGeoOrigin.northRotationDeg)
      : '0',
  )
  const [heightDatum, setHeightDatum] = useState<HeightDatum>(
    sceneCandidate.suggestedGeoOrigin?.heightDatum ?? 'cgcs-1985',
  )
  const [eastNorthSwapped, setEastNorthSwapped] = useState<boolean>(
    sceneCandidate.suggestedGeoOrigin?.eastNorthSwapped ?? false,
  )
  const [autoDetectHint, setAutoDetectHint] = useState<string>(
    sceneCandidate.detection?.reason ?? '',
  )
  const [enableDsmTerrain, setEnableDsmTerrain] = useState<boolean>(true)
  const [dsmElevationMode, setDsmElevationMode] = useState<DsmElevationMode>('align-ground')

  const runScan = useCallback(async (targetPath: string) => {
    if (!targetPath) return
    setScanning(true)
    setScanError(null)
    try {
      const res = await window.bimvz.oblique.scanSource(targetPath)
      if (!res.ok) {
        setSource(null)
        setSelectedIndexes([])
        setScanError(res.error ?? '目录扫描失败')
        return
      }
      setScanRootDir(res.rootDir)
      setSource(res.source)
      // 默认勾选推荐的可加载候选
      const recIdx = res.source.recommended
        ? res.source.candidates.findIndex(
            (c) => c.loadable && c.entryRelativePath === res.source.recommended?.entryRelativePath,
          )
        : -1
      if (recIdx >= 0) {
        setSelectedIndexes([recIdx])
      } else {
        const firstLoadable = res.source.candidates.findIndex((c) => c.loadable)
        setSelectedIndexes(firstLoadable >= 0 ? [firstLoadable] : [])
      }
      // 若当前无原点，或原场景探测到 6 位无带号模糊坐标（suggestedCrs 为空），自动采用源影像 .prj/GeoTIFF 识别出的精确 CRS
      const isAmbiguousSceneCrs =
        sceneCandidate.sourceKind === 'none' ||
        ((sceneCandidate.sourceKind === 'dwg-origin' || sceneCandidate.sourceKind === 'model-raw-origin') &&
          !sceneCandidate.detection?.suggestedCrs)
      if (res.source.detectedCrs && isAmbiguousSceneCrs && /^EPSG:\d+$/i.test(res.source.detectedCrs)) {
        setOriginCrs(res.source.detectedCrs.toUpperCase())
      }
    } catch (e) {
      setScanError(e instanceof Error ? e.message : String(e))
      setSource(null)
      setSelectedIndexes([])
    } finally {
      setScanning(false)
    }
  }, [sceneCandidate.sourceKind, sceneCandidate.detection?.suggestedCrs])

  useEffect(() => {
    if (initialPath) {
      void runScan(initialPath)
    }
  }, [initialPath, runScan])

  const handlePickDir = async (): Promise<void> => {
    const res = await window.bimvz.oblique.pickDirectory()
    if (res.ok) {
      await runScan(res.path)
    } else if (!res.canceled && res.error) {
      setScanError(res.error)
    }
  }

  const handlePickFiles = async (): Promise<void> => {
    const res = await window.bimvz.oblique.pickFiles()
    if (res.ok) {
      if (res.paths.length > 0) {
        await runScan(res.paths[0])
      }
    } else if (!res.canceled && res.error) {
      setScanError(res.error)
    }
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
    const file = e.dataTransfer?.files?.[0]
    if (!file) return
    const p = window.bimvz.oblique.getPathForFile(file)
    if (!p) {
      setScanError('未能读取拖入项目的本地磁盘路径，请改用「选择大疆文件夹」按钮。')
      return
    }
    void runScan(p)
  }

  // 一键粘贴坐标自动识别 EPSG 与东/北互换
  const applyCoordAutoDetect = (rawXStr: string, rawYStr: string): void => {
    const x = Number(rawXStr.trim())
    const y = Number(rawYStr.trim())
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    const det = detectChineseCrsFromCoords(x, y)
    if (det.detected) {
      if (det.suggestedCrs) setOriginCrs(det.suggestedCrs)
      setOriginE(String(det.normalizedEasting))
      setOriginN(String(det.normalizedNorthing))
      setEastNorthSwapped(det.eastNorthSwapped)
      setAutoDetectHint(det.reason)
    }
  }

  const handlePasteLine = (text: string): void => {
    setManualPaste(text)
    const nums = text.match(/-?\d+(?:\.\d+)?/g)
    if (!nums || nums.length < 2) return
    const x = Number(nums[0])
    const y = Number(nums[1])
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    const det = detectChineseCrsFromCoords(x, y)
    if (det.detected) {
      if (det.suggestedCrs) setOriginCrs(det.suggestedCrs)
      setOriginE(String(det.normalizedEasting))
      setOriginN(String(det.normalizedNorthing))
      setEastNorthSwapped(det.eastNorthSwapped)
      setAutoDetectHint(det.reason)
    } else {
      setOriginE(String(x))
      setOriginN(String(y))
    }
    if (nums.length >= 3 && Number.isFinite(Number(nums[2]))) {
      setOriginH(nums[2])
    }
  }

  const toggleCandidate = (idx: number): void => {
    setSelectedIndexes((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx].sort((a, b) => a - b),
    )
  }

  const selectLoadableSiblings = (): void => {
    if (!source) return
    const firstLoadable = source.candidates.findIndex((c) => c.loadable)
    if (firstLoadable >= 0) {
      setSelectedIndexes([firstLoadable])
    }
  }

  const loadableSelected: DetectedDjiCandidate[] = useMemo(() => {
    if (!source) return []
    return selectedIndexes
      .map((idx) => source.candidates[idx])
      .filter((c): c is DetectedDjiCandidate => Boolean(c && c.loadable))
  }, [source, selectedIndexes])

  const canSubmit = useMemo(() => {
    if (importing || scanning || loadableSelected.length === 0) return false
    if (alignStrategy === 'manual-origin' || alignStrategy === 'bind-detected') {
      const e = Number(originE)
      const n = Number(originN)
      return Number.isFinite(e) && Number.isFinite(n) && originCrs.trim().length > 0
    }
    return true
  }, [importing, scanning, loadableSelected.length, alignStrategy, originE, originN, originCrs])

  const handleImport = async (): Promise<void> => {
    if (!canSubmit || !source || !scanRootDir) return
    setImporting(true)
    setScanError(null)
    try {
      let geoOriginToSave: GeoOriginConfig | undefined
      if (alignStrategy === 'bind-detected' || alignStrategy === 'manual-origin') {
        const e = Number(originE)
        const n = Number(originN)
        const h = Number(originH)
        const rot = Number(originNorthRot)
        geoOriginToSave = {
          crs: originCrs.trim(),
          originEasting: e,
          originNorthing: n,
          originElevation: Number.isFinite(h) ? h : 0,
          ...(Number.isFinite(rot) && rot !== 0 ? { northRotationDeg: rot } : {}),
          heightDatum,
          eastNorthSwapped,
        }
      }

      const now = Date.now().toString(36)
      const newLayers: ObliqueLayerConfig[] = loadableSelected.map((cand, i) => {
        const entryFilePath = joinLocalPath(scanRootDir, cand.entryRelativePath)
        const useDsm = cand.format === 'geotiff-dom' && Boolean(cand.dsmRelativePath) && enableDsmTerrain
        const dsmFilePath =
          useDsm && cand.dsmRelativePath ? joinLocalPath(scanRootDir, cand.dsmRelativePath) : undefined
        const metadataPath = cand.metadataRelativePath
          ? joinLocalPath(scanRootDir, cand.metadataRelativePath)
          : undefined
        return createDefaultObliqueLayerConfig({
          id: `oblique-${now}-${i}`,
          name: cand.label,
          format: cand.format,
          sourceRootPath: scanRootDir,
          entryFilePath,
          ...(dsmFilePath ? { dsmFilePath, dsmElevationMode } : {}),
          ...(metadataPath ? { metadataPath } : {}),
          ...(cand.sourceCrs ? { sourceCrs: cand.sourceCrs } : {}),
          ...(cand.sourceOrigin ? { sourceOrigin: cand.sourceOrigin } : {}),
          ...(cand.totalSizeBytes ? { fileSizeBytes: cand.totalSizeBytes } : {}),
        })
      })

      const results = await addAndAuthorizeObliqueLayers(newLayers, geoOriginToSave)
      const okCount = results.filter((r) => r.authState === 'authorized').length
      reload()
      setActiveObliqueLayerId(newLayers[0].id)
      setRightTab('oblique')
      // 延迟一帧待视口挂载图层后尝试聚焦（若已就绪）
      setTimeout(() => {
        focusObliqueLayerInViewport(newLayers[0].id)
      }, 300)

      if (alignStrategy === 'smart-center') {
        notify(
          `已导入 ${okCount} 个实景地面图层（智能居中贴合模型脚下）；如需毫米级贴合，请在右侧「实景地面」面板点击「图上 2 点配准」。`,
        )
      } else {
        notify(
          `已导入 ${okCount} 个实景地面图层并启用自动坐标对齐（${geoOriginToSave?.crs ?? sceneCandidate.suggestedGeoOrigin?.crs ?? '已绑定坐标系'}），Ctrl+S 仅保存轻量路径引用。`,
        )
      }
      onClose()
    } catch (e) {
      setScanError(e instanceof Error ? e.message : String(e))
      setImporting(false)
    }
  }

  return (
    <div className="cmp-backdrop" onPointerDown={() => !importing && onClose()}>
      <div
        className="cmp-dialog obq-dialog"
        role="dialog"
        aria-label="导入大疆倾斜摄影与实景地面贴图"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="cmp-head">
          <div>
            <b>导入倾斜摄影 / 实景地面贴图</b>
            <span>支持大疆智图 3D Tiles (B3DM)、DOM+DSM GeoTIFF、GLB/OBJ · 全程流式加载，.esscene 零膨化</span>
          </div>
          <button className="cmp-close" onClick={onClose} title="关闭" disabled={importing}>
            ×
          </button>
        </div>

        <div className="obq-body">
          {/* 1. 选择 / 拖入大疆目录区域 */}
          <div
            className={`obq-dropzone${dragOver ? ' is-over' : ''}${source ? ' is-compact' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              e.stopPropagation()
              setDragOver(true)
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target) setDragOver(false)
            }}
            onDrop={handleDrop}
          >
            <div className="obq-drop-title">
              {scanning
                ? '正在扫描大疆智图成果目录并识别坐标系…'
                : source
                  ? `已扫描目录：${scanRootDir}`
                  : '将大疆智图成果文件夹或 tileset.json / .tif 直接拖到这里'}
            </div>
            <div className="obq-drop-actions">
              <button
                type="button"
                className="dwg-mini is-accent"
                onClick={() => void handlePickDir()}
                disabled={scanning || importing}
              >
                选择大疆文件夹
              </button>
              <button
                type="button"
                className="dwg-mini"
                onClick={() => void handlePickFiles()}
                disabled={scanning || importing}
              >
                选择入口文件
              </button>
            </div>
            {!source && (
              <div className="obq-drop-sub">
                自动识别 terra_b3dms / tileset.json、DOM+DSM GeoTIFF (.tif + .tfw)、OBJ/GLB + metadata.xml
              </div>
            )}
          </div>

          {scanError && <div className="dwg-notice is-suspect">{scanError}</div>}

          {/* 2. 扫描识别卡片列表 */}
          {source && (
            <div className="obq-section">
              <div className="obq-sec-head">
                <b>识别结果（{source.candidates.length} 项 · 总计 {formatBytes(source.totalSizeBytes)}）</b>
                {source.detectedCrs && (
                  <span className="obq-crs-chip">
                    源坐标系：{formatCrsDisplay(source.detectedCrs, presets)}
                  </span>
                )}
              </div>

              {source.candidates.length === 0 ? (
                <div className="dwg-notice is-suspect">
                  当前目录未识别出可用的 tileset.json、GeoTIFF (.tif)、GLB 或 OBJ 文件，请确认是否选对了大疆成果目录。
                </div>
              ) : (
                <div className="obq-cand-list">
                  {source.candidates.map((cand, idx) => {
                    const badge = formatBadge(cand.format, Boolean(cand.dsmRelativePath))
                    const checked = selectedIndexes.includes(idx)
                    const isRecommended =
                      source.recommended?.entryRelativePath === cand.entryRelativePath && cand.loadable
                    return (
                      <label
                        key={`${cand.format}-${cand.entryRelativePath}`}
                        className={`obq-cand-card${checked ? ' is-selected' : ''}${!cand.loadable ? ' is-disabled' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!cand.loadable || importing}
                          onChange={() => toggleCandidate(idx)}
                        />
                        <div className="obq-cand-main">
                          <div className="obq-cand-top">
                            <span className={`obq-badge ${badge.tone}`}>{badge.text}</span>
                            {isRecommended && <span className="obq-badge is-rec">推荐</span>}
                            <b className="obq-cand-name">{cand.label}</b>
                            <span className="obq-cand-size">{formatBytes(cand.totalSizeBytes)}</span>
                          </div>
                          <div className="obq-cand-meta">
                            <span>入口：{cand.entryRelativePath}</span>
                            {cand.dsmRelativePath && <span>配套 DSM：{cand.dsmRelativePath}</span>}
                            {cand.tileCount && cand.tileCount > 1 && <span>分块：{cand.tileCount} 个</span>}
                          </div>
                          <div className="obq-cand-meta">
                            <span>坐标系：{formatCrsDisplay(cand.sourceCrs, presets)}</span>
                            {cand.sourceOrigin && (
                              <span>
                                原点：({cand.sourceOrigin[0].toFixed(2)}, {cand.sourceOrigin[1].toFixed(2)},{' '}
                                {cand.sourceOrigin[2].toFixed(2)})
                              </span>
                            )}
                            {!cand.sourceOrigin && cand.centerGeographic && (
                              <span>
                                中心：{cand.centerGeographic[0].toFixed(5)}°E, {cand.centerGeographic[1].toFixed(5)}°N,{' '}
                                {cand.centerGeographic[2].toFixed(1)}m
                              </span>
                            )}
                          </div>
                        </div>
                      </label>
                    )
                  })}
                </div>
              )}

              {/* 纯 OSGB 或同级 OSGB 引导 */}
              {source.osgbGuidance && (
                <div className="obq-osgb-box">
                  <div className="obq-osgb-head">
                    <b>检测到 {source.osgbGuidance.detectedOsgbCount} 个 OSGB 瓦片</b>
                    {source.osgbGuidance.hasLoadableSibling && (
                      <button
                        type="button"
                        className="dwg-mini is-accent"
                        onClick={selectLoadableSiblings}
                      >
                        一键切换同级 B3DM / DOM
                      </button>
                    )}
                  </div>
                  <p className="obq-osgb-msg">{source.osgbGuidance.message}</p>
                  {source.osgbGuidance.sourceCrs && (
                    <div className="obq-cand-meta">
                      <span>已解析 metadata.xml 坐标系：{formatCrsDisplay(source.osgbGuidance.sourceCrs, presets)}</span>
                      {source.osgbGuidance.sourceOrigin && (
                        <span>
                          原点：({source.osgbGuidance.sourceOrigin.map((v) => v.toFixed(2)).join(', ')})
                        </span>
                      )}
                    </div>
                  )}
                  {!source.osgbGuidance.hasLoadableSibling && source.osgbGuidance.steps.length > 0 && (
                    <ol className="obq-osgb-steps">
                      {source.osgbGuidance.steps.map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ol>
                  )}
                </div>
              )}

              {source.warnings.length > 0 && (
                <div className="dwg-notice is-suspect">{source.warnings.join('；')}</div>
              )}

              {/* 正射影像配套 DSM 高程选项 */}
              {loadableSelected.some((c) => c.format === 'geotiff-dom' && Boolean(c.dsmRelativePath)) && (
                <div className="obq-origin-form" style={{ marginTop: 8 }}>
                  <label className="obq-check-row">
                    <input
                      type="checkbox"
                      checked={enableDsmTerrain}
                      onChange={(e) => setEnableDsmTerrain(e.target.checked)}
                    />
                    <span>叠加配套 DSM 三维地形起伏（取消勾选则作为纯二维正射底图贴齐设计地面）</span>
                  </label>
                  {enableDsmTerrain && (
                    <div className="obq-form-row" style={{ marginTop: 6 }}>
                      <span>DSM 高程基准</span>
                      <select
                        value={dsmElevationMode}
                        onChange={(e) => setDsmElevationMode(e.target.value as DsmElevationMode)}
                      >
                        <option value="align-ground">自动贴齐场景地面（推荐，消除无人机椭球高偏差与飞点）</option>
                        <option value="ellipsoidal">按 WGS84 椭球高 + EGM96 粗纠偏转换</option>
                        <option value="orthometric">保留 DSM 原始绝对高程（仅当 DSM 已转 1985 正常高时使用）</option>
                      </select>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 3. 坐标系与场景自动对齐区 */}
          <div className="obq-section">
            <div className="obq-sec-head">
              <b>坐标系与对齐方式</b>
              {sceneCandidate.sourceKind === 'existing-geo-origin' && (
                <span className="obq-status-ok">全自动坐标转换就绪</span>
              )}
            </div>

            {sceneCandidate.sourceKind === 'existing-geo-origin' && sceneCandidate.suggestedGeoOrigin ? (
              <div className="obq-align-card is-ready">
                <div className="obq-align-title">
                  全自动坐标转换就绪（{source?.detectedCrs ?? '源 CRS'} → {sceneCandidate.suggestedGeoOrigin.crs}）
                </div>
                <div className="obq-cand-meta">
                  <span>
                    当前场景大地原点：E={sceneCandidate.suggestedGeoOrigin.originEasting.toFixed(3)} m · N=
                    {sceneCandidate.suggestedGeoOrigin.originNorthing.toFixed(3)} m · H=
                    {sceneCandidate.suggestedGeoOrigin.originElevation.toFixed(2)} m
                    {sceneCandidate.suggestedGeoOrigin.northRotationDeg
                      ? ` · 正北偏角 ${sceneCandidate.suggestedGeoOrigin.northRotationDeg.toFixed(3)}°`
                      : ''}
                  </span>
                </div>
              </div>
            ) : (
              <>
                {(sceneCandidate.sourceKind === 'bridge-meta-origin' ||
                  sceneCandidate.sourceKind === 'dwg-origin' ||
                  sceneCandidate.sourceKind === 'model-raw-origin') && (
                  <div className="obq-align-card is-detected">
                    <label className="obq-radio-row">
                      <input
                        type="radio"
                        name="obq-align"
                        checked={alignStrategy === 'bind-detected'}
                        onChange={() => setAlignStrategy('bind-detected')}
                      />
                      <div>
                        <b>一键确认并绑定探测到的工程原点（推荐，全自动对齐）</b>
                        <div className="obq-cand-meta">
                          <span>{sceneCandidate.sourceLabel}</span>
                          {autoDetectHint && <span>{autoDetectHint}</span>}
                        </div>
                      </div>
                    </label>
                  </div>
                )}

                <div className="obq-align-options">
                  <label className={`obq-radio-card${alignStrategy === 'smart-center' ? ' is-selected' : ''}`}>
                    <input
                      type="radio"
                      name="obq-align"
                      checked={alignStrategy === 'smart-center'}
                      onChange={() => setAlignStrategy('smart-center')}
                    />
                    <div>
                      <b>智能居中贴合模型脚下（零输入）</b>
                      <span>自动将实景地面铺在工程模型正下方，导入后可在右侧用「图上 2 点配准」精确对齐。</span>
                    </div>
                  </label>

                  <label className={`obq-radio-card${alignStrategy === 'manual-origin' ? ' is-selected' : ''}`}>
                    <input
                      type="radio"
                      name="obq-align"
                      checked={alignStrategy === 'manual-origin'}
                      onChange={() => setAlignStrategy('manual-origin')}
                    />
                    <div>
                      <b>填入模型大地原点（CGCS2000 自动识别带号）</b>
                      <span>粘贴 8 位带号坐标自动推断 EPSG 与东/北互换，实现毫米级真坐标套合。</span>
                    </div>
                  </label>
                </div>

                {(alignStrategy === 'manual-origin' || alignStrategy === 'bind-detected') && (
                  <div className="obq-origin-form">
                    <div className="obq-form-row">
                      <span>快捷粘贴坐标</span>
                      <input
                        type="text"
                        placeholder="粘贴如 38512345.67, 3421000.12, 420.5（自动识别 3°/6°带与东/北互换）"
                        value={manualPaste}
                        onChange={(e) => handlePasteLine(e.target.value)}
                      />
                    </div>
                    <div className="obq-form-grid">
                      <label>
                        <span>坐标系 (EPSG)</span>
                        <select value={originCrs} onChange={(e) => setOriginCrs(e.target.value)}>
                          {!presets.some((p) => p.code.toUpperCase() === originCrs.toUpperCase()) && originCrs && (
                            <option value={originCrs}>
                              自定义投影 ({originCrs.length > 36 ? `${originCrs.slice(0, 36)}…` : originCrs})
                            </option>
                          )}
                          {presets.map((p) => (
                            <option key={p.code} value={p.code}>
                              {p.code} · {p.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span>高程基准</span>
                        <select
                          value={heightDatum}
                          onChange={(e) => setHeightDatum(e.target.value as HeightDatum)}
                        >
                          <option value="cgcs-1985">1985 国家高程基准（正高）</option>
                          <option value="ellipsoidal">WGS84 / CGCS2000 椭球高</option>
                          <option value="local">局部相对高程</option>
                        </select>
                      </label>
                    </div>
                    <div className="obq-form-grid is-three">
                      <label>
                        <span>东坐标 E (m)</span>
                        <input
                          type="number"
                          step="any"
                          value={originE}
                          onChange={(e) => setOriginE(e.target.value)}
                          onBlur={() => applyCoordAutoDetect(originE, originN)}
                        />
                      </label>
                      <label>
                        <span>北坐标 N (m)</span>
                        <input
                          type="number"
                          step="any"
                          value={originN}
                          onChange={(e) => setOriginN(e.target.value)}
                          onBlur={() => applyCoordAutoDetect(originE, originN)}
                        />
                      </label>
                      <label>
                        <span>原点高程 H (m)</span>
                        <input
                          type="number"
                          step="any"
                          value={originH}
                          onChange={(e) => setOriginH(e.target.value)}
                        />
                      </label>
                    </div>
                    <div className="obq-form-row" style={{ marginTop: 6 }}>
                      <span>正北偏角 (°)</span>
                      <input
                        type="number"
                        step={0.1}
                        value={originNorthRot}
                        onChange={(e) => setOriginNorthRot(e.target.value)}
                        title="模型主轴相对真北的旋转偏角（如桥梁按弦向摆正时的角度，默认 0）"
                      />
                    </div>
                    {autoDetectHint && (
                      <div className="obq-detect-note">
                        自动识别：{autoDetectHint}
                        {eastNorthSwapped ? '（已自动处理 CAD 东/北互换）' : ''}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        <div className="cmp-foot">
          <div className="obq-foot-hint">
            {loadableSelected.length > 0
              ? `已选 ${loadableSelected.length} 个实景图层 · 仅保存轻量路径引用，绝不膨化场景文件`
              : '请先选择大疆成果文件夹或入口文件'}
          </div>
          <div className="cmp-foot-actions">
            <button type="button" className="dwg-mini" onClick={onClose} disabled={importing}>
              取消
            </button>
            <button
              type="button"
              className="dwg-mini is-accent"
              disabled={!canSubmit}
              onClick={() => void handleImport()}
            >
              {importing ? '正在授权并导入…' : `一键导入${loadableSelected.length > 1 ? ` (${loadableSelected.length})` : ''}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
