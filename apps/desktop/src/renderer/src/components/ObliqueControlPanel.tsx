import { useEffect, useMemo, useState, type ReactElement } from 'react'
import type { ObliqueLayerRuntimeStatus } from '@bimvz/viewport'
import {
  createAutoBoxZone,
  detectChineseCrsFromCoords,
  getChineseCrsPresets,
  solveCalibration,
  type DsmElevationMode,
  type FlattenCutoutMode,
  type GeoOriginConfig,
  type HeightDatum,
  type ObliqueLayerConfig,
  type ObliqueLodQuality,
} from '@bimvz/geo-oblique'
import {
  addObliqueZone,
  getObliqueLayers,
  getSceneGeoOrigin,
  listObliqueRuntimeEntries,
  relocateObliqueLayerPath,
  removeObliqueLayer,
  removeObliqueZone,
  setSceneGeoOrigin,
  subscribeObliqueRuntime,
  updateObliqueLayer,
  updateObliqueZone,
} from '../scene'
import { useWorkbench } from '../store'
import {
  focusObliqueLayerInViewport,
  getObliqueLayerStatuses,
  getSceneGroundTargetInViewport,
  getSceneModelBoundsInViewport,
} from '../viewport-bridge'

const FORMAT_SHORT: Record<ObliqueLayerConfig['format'], string> = {
  '3dtiles': '3D Tiles',
  'geotiff-dom': 'DOM/DSM',
  'glb-mesh': 'GLB',
  'obj-mesh': 'OBJ',
  'osgb-unsupported': 'OSGB',
}

function fmtNum(n: number, digits = 2): string {
  return Number.isFinite(n) ? n.toFixed(digits) : '0.00'
}

export default function ObliqueControlPanel(): ReactElement {
  const revision = useWorkbench((s) => s.revision)
  const reload = useWorkbench((s) => s.reload)
  const notify = useWorkbench((s) => s.notify)
  const openObliqueImport = useWorkbench((s) => s.openObliqueImport)
  const activeObliqueLayerId = useWorkbench((s) => s.activeObliqueLayerId)
  const setActiveObliqueLayerId = useWorkbench((s) => s.setActiveObliqueLayerId)
  const obliqueCalibration = useWorkbench((s) => s.obliqueCalibration)
  const startObliqueCalibration = useWorkbench((s) => s.startObliqueCalibration)
  const removeObliqueCalibrationPair = useWorkbench((s) => s.removeObliqueCalibrationPair)
  const cancelObliqueCalibration = useWorkbench((s) => s.cancelObliqueCalibration)
  const obliqueZoneDraw = useWorkbench((s) => s.obliqueZoneDraw)
  const startObliqueZoneDraw = useWorkbench((s) => s.startObliqueZoneDraw)
  const cancelObliqueZoneDraw = useWorkbench((s) => s.cancelObliqueZoneDraw)

  const [runtimeTick, setRuntimeTick] = useState(0)
  const [statuses, setStatuses] = useState<ObliqueLayerRuntimeStatus[]>([])
  const [geoOpen, setGeoOpen] = useState(false)
  const [zoneMarginM, setZoneMarginM] = useState(5)
  const [zoneFlattenY, setZoneFlattenY] = useState(0)
  const [zoneFeatherM, setZoneFeatherM] = useState(2)

  // 订阅主进程授权状态变化
  useEffect(() => {
    return subscribeObliqueRuntime(() => {
      setRuntimeTick((t) => t + 1)
    })
  }, [])

  // 轻量轮询视口层 3D Tiles / GeoTIFF 加载状态与瓦片数
  useEffect(() => {
    const sync = (): void => {
      setStatuses(getObliqueLayerStatuses())
    }
    sync()
    const timer = window.setInterval(sync, 900)
    return () => window.clearInterval(timer)
  }, [revision, runtimeTick])

  const layers = useMemo(() => {
    void revision
    return getObliqueLayers()
  }, [revision])

  const runtimeEntries = useMemo(() => {
    void runtimeTick
    void revision
    return listObliqueRuntimeEntries()
  }, [runtimeTick, revision])

  const geoOrigin = useMemo(() => {
    void revision
    return getSceneGeoOrigin()
  }, [revision])

  const presets = useMemo(() => getChineseCrsPresets(), [])

  // 场景 GeoOrigin 编辑表单本地受控状态
  const [editCrs, setEditCrs] = useState(geoOrigin?.crs ?? 'EPSG:4526')
  const [editE, setEditE] = useState(geoOrigin ? String(geoOrigin.originEasting) : '')
  const [editN, setEditN] = useState(geoOrigin ? String(geoOrigin.originNorthing) : '')
  const [editH, setEditH] = useState(geoOrigin ? String(geoOrigin.originElevation) : '0')
  const [editNorthRot, setEditNorthRot] = useState(String(geoOrigin?.northRotationDeg ?? 0))
  const [editDatum, setEditDatum] = useState<HeightDatum>(geoOrigin?.heightDatum ?? 'cgcs-1985')

  useEffect(() => {
    setEditCrs(geoOrigin?.crs ?? 'EPSG:4526')
    setEditE(geoOrigin ? String(geoOrigin.originEasting) : '')
    setEditN(geoOrigin ? String(geoOrigin.originNorthing) : '')
    setEditH(geoOrigin ? String(geoOrigin.originElevation) : '0')
    setEditNorthRot(String(geoOrigin?.northRotationDeg ?? 0))
    setEditDatum(geoOrigin?.heightDatum ?? 'cgcs-1985')
  }, [geoOrigin])

  const activeLayer: ObliqueLayerConfig | null = useMemo(() => {
    if (layers.length === 0) return null
    return layers.find((l) => l.id === activeObliqueLayerId) ?? layers[0]
  }, [layers, activeObliqueLayerId])

  const statusById = useMemo(() => {
    const map = new Map<string, ObliqueLayerRuntimeStatus>()
    for (const s of statuses) map.set(s.id, s)
    return map
  }, [statuses])

  const calibrationPreview = useMemo(() => {
    if (!obliqueCalibration || obliqueCalibration.pairs.length === 0) return null
    try {
      return solveCalibration(obliqueCalibration.pairs)
    } catch {
      return null
    }
  }, [obliqueCalibration])

  const patchActive = (patch: Partial<ObliqueLayerConfig>): void => {
    if (!activeLayer) return
    updateObliqueLayer(activeLayer.id, patch)
    reload()
  }

  const handleRelocate = async (layerId: string): Promise<void> => {
    const picked = await window.bimvz.oblique.pickDirectory()
    if (!picked.ok) {
      if (!picked.canceled && picked.error) notify(`选择目录失败：${picked.error}`)
      return
    }
    const res = await relocateObliqueLayerPath(layerId, picked.path)
    reload()
    if (res.ok) {
      notify('已重新定位倾斜摄影数据目录并恢复流式加载。')
    } else {
      notify(`重新定位失败：${res.error ?? '未找到可用入口文件'}`)
    }
  }

  const handleSnapElevationToModelBottom = (): void => {
    if (!activeLayer) return
    const groundTarget = getSceneGroundTargetInViewport()
    const modelBounds = getSceneModelBoundsInViewport()
    if (!groundTarget && !modelBounds) {
      notify('当前场景没有可见的工程模型，无法计算模型地面标高。')
      return
    }
    const targetY = groundTarget ? groundTarget.y : modelBounds!.min[1]
    const targetLabel = groundTarget ? groundTarget.sourceLabel : '模型底面'
    const st = statusById.get(activeLayer.id)
    const b = st?.boundsLocal
    if (st?.groundYLocal !== undefined && Number.isFinite(st.groundYLocal)) {
      const deltaY = targetY - st.groundYLocal
      const nextOffsetY = Number((activeLayer.offsetY + deltaY).toFixed(3))
      patchActive({ offsetY: nextOffsetY })
      notify(
        `已将实景地面贴合至${targetLabel}（Y=${targetY.toFixed(2)} m，ΔY=${nextOffsetY.toFixed(2)} m）。`,
      )
    } else if (b) {
      const heightSpan = Math.max(0, b[4] - b[1])
      // 正射贴图通常高度跨度较小取中值，倾斜三维地形取中下偏地面参考高程
      const currentRefY = heightSpan < 2 ? (b[1] + b[4]) * 0.5 : b[1] + heightSpan * 0.35
      const deltaY = targetY - currentRefY
      const nextOffsetY = Number((activeLayer.offsetY + deltaY).toFixed(3))
      patchActive({ offsetY: nextOffsetY })
      notify(
        `已将实景地面高程贴合至${targetLabel}（Y=${targetY.toFixed(2)} m，ΔY=${nextOffsetY.toFixed(2)} m）。`,
      )
    } else {
      patchActive({ offsetY: Number(targetY.toFixed(3)) })
      notify(`已将高程微调设为${targetLabel} Y=${targetY.toFixed(2)} m（待瓦片加载完成后可再次精确贴合）。`)
    }
  }

  const handleSaveGeoOrigin = (): void => {
    const e = Number(editE)
    const n = Number(editN)
    const h = Number(editH)
    const rot = Number(editNorthRot)
    if (!Number.isFinite(e) || !Number.isFinite(n) || !editCrs.trim()) {
      notify('请填写有效的坐标系与东/北坐标数值。')
      return
    }
    const det = detectChineseCrsFromCoords(e, n)
    const nextOrigin: GeoOriginConfig = {
      crs: editCrs.trim(),
      originEasting: det.eastNorthSwapped ? det.normalizedEasting : e,
      originNorthing: det.eastNorthSwapped ? det.normalizedNorthing : n,
      originElevation: Number.isFinite(h) ? h : 0,
      northRotationDeg: Number.isFinite(rot) ? rot : 0,
      heightDatum: editDatum,
      ...(det.eastNorthSwapped ? { eastNorthSwapped: true } : {}),
    }
    setSceneGeoOrigin(nextOrigin)
    reload()
    notify(`已更新场景大地原点（${nextOrigin.crs}），实景地面已按新坐标系重新落位。`)
  }

  const handleClearGeoOrigin = (): void => {
    setSceneGeoOrigin(undefined)
    reload()
    notify('已清除场景大地原点，实景地面将回退为智能居中贴地模式。')
  }

  const handleApplyCalibration = (): void => {
    if (!obliqueCalibration || !calibrationPreview) return
    updateObliqueLayer(obliqueCalibration.layerId, {
      offsetX: Number(calibrationPreview.offsetX.toFixed(4)),
      offsetY: Number(calibrationPreview.offsetY.toFixed(4)),
      offsetZ: Number(calibrationPreview.offsetZ.toFixed(4)),
      rotationDeg: Number(calibrationPreview.rotationDeg.toFixed(4)),
    })
    cancelObliqueCalibration()
    reload()
    notify(
      `2 点配准已应用：旋转 ${calibrationPreview.rotationDeg.toFixed(2)}°，RMS 残差 ${calibrationPreview.rmsErrorM.toFixed(3)} m（Ctrl+Z 可撤销）。`,
    )
  }

  const handleCreateAutoZone = (mode: FlattenCutoutMode): void => {
    if (!activeLayer) return
    const modelBounds = getSceneModelBoundsInViewport()
    if (!modelBounds) {
      notify('当前场景没有可见的工程模型网格，无法自动计算模型范围；可改用「视口手绘」模式。')
      return
    }
    const margin = Number.isFinite(zoneMarginM) ? Math.max(0, zoneMarginM) : 5
    const targetY =
      mode === 'flatten'
        ? Number.isFinite(zoneFlattenY)
          ? zoneFlattenY
          : Number(modelBounds.min[1].toFixed(2))
        : undefined
    const zone = createAutoBoxZone(
      [modelBounds.min[0], modelBounds.min[2]],
      [modelBounds.max[0], modelBounds.max[2]],
      margin,
      mode,
      targetY,
      {
        id: `zone-${Date.now().toString(36)}`,
        name: mode === 'cutout' ? `模型范围挖洞 (+${margin}m)` : `模型范围压平 (+${margin}m)`,
        featherM: Number.isFinite(zoneFeatherM) ? Math.max(0, zoneFeatherM) : 0,
      },
    )
    addObliqueZone(activeLayer.id, zone)
    reload()
    notify(`已生成「${zone.name}」（覆盖 ${modelBounds.meshCount} 个模型构件），Ctrl+Z 可撤销。`)
  }

  return (
    <div className="obq-panel">
      {/* 顶栏：导入入口 */}
      <div className="obq-panel-head">
        <div>
          <b>实景地面 / 倾斜摄影</b>
          <span>{layers.length ? `${layers.length} 个图层` : '尚未导入'}</span>
        </div>
        <button
          type="button"
          className="dwg-mini is-accent"
          onClick={() => openObliqueImport(null)}
        >
          + 导入实景
        </button>
      </div>

      {/* 空状态 */}
      {layers.length === 0 ? (
        <div className="obq-empty">
          <div className="obq-empty-title">把大疆智图实景三维或正射地面铺进工程场景</div>
          <p className="obq-empty-desc">
            支持 3D Tiles (B3DM)、DOM+DSM GeoTIFF、GLB/OBJ；按视锥流式加载几十 GB 数据，保存 .esscene 只写轻量路径引用。
          </p>
          <button
            type="button"
            className="dwg-mini is-accent"
            onClick={() => openObliqueImport(null)}
          >
            选择大疆成果目录 / 文件…
          </button>
        </div>
      ) : (
        <>
          {/* 1. 图层列表 */}
          <div className="obq-sec">
            <div className="obq-sec-label">图层列表</div>
            <div className="obq-layer-list">
              {layers.map((layer) => {
                const rt = runtimeEntries[layer.id]
                const st = statusById.get(layer.id)
                const isActive = activeLayer?.id === layer.id
                const isMissing = rt?.authState === 'missing'
                const isAuthError = rt?.authState === 'error'
                return (
                  <div
                    key={layer.id}
                    className={`obq-layer-item${isActive ? ' is-active' : ''}`}
                    onClick={() => setActiveObliqueLayerId(layer.id)}
                  >
                    <button
                      type="button"
                      className={`obq-eye-btn${layer.enabled ? ' is-on' : ''}`}
                      title={layer.enabled ? '隐藏该图层' : '显示该图层'}
                      onClick={(e) => {
                        e.stopPropagation()
                        updateObliqueLayer(layer.id, { enabled: !layer.enabled })
                        reload()
                      }}
                    >
                      {layer.enabled ? '显' : '隐'}
                    </button>
                    <div className="obq-layer-info">
                      <div className="obq-layer-name" title={layer.entryFilePath}>
                        <span>{layer.name}</span>
                        <em>{FORMAT_SHORT[layer.format]}</em>
                      </div>
                      <div className="obq-layer-status">
                        {isMissing ? (
                          <span className="obq-pill is-err">路径失效</span>
                        ) : isAuthError ? (
                          <span className="obq-pill is-err" title={rt?.errorMessage}>
                            授权失败
                          </span>
                        ) : st?.state === 'error' ? (
                          <span className="obq-pill is-err" title={st.message}>
                            加载出错
                          </span>
                        ) : st?.state === 'loading' || rt?.authState === 'resolving' ? (
                          <span className="obq-pill is-load">加载中…</span>
                        ) : st?.state === 'ready' ? (
                          <span className="obq-pill is-ok">
                            就绪{st.loadedTiles ? ` · ${st.loadedTiles} 瓦片` : ''}
                          </span>
                        ) : (
                          <span className="obq-pill">待命</span>
                        )}
                      </div>
                    </div>
                    <div className="obq-layer-actions" onClick={(e) => e.stopPropagation()}>
                      {(isMissing || isAuthError) && (
                        <button
                          type="button"
                          className="obq-tiny-btn is-warn"
                          title="原磁盘路径已移动或重命名，点击重新定位"
                          onClick={() => void handleRelocate(layer.id)}
                        >
                          定位文件
                        </button>
                      )}
                      {!isMissing && (
                        <button
                          type="button"
                          className="obq-tiny-btn"
                          title="飞镜定位到该倾斜摄影范围"
                          onClick={() => {
                            if (!focusObliqueLayerInViewport(layer.id)) {
                              notify('该图层包围盒尚未就绪，请稍候加载完成再定位。')
                            }
                          }}
                        >
                          聚焦
                        </button>
                      )}
                      <button
                        type="button"
                        className="obq-tiny-btn is-danger"
                        title="从场景中移除该实景图层（不删除磁盘原文件）"
                        onClick={() => {
                          if (obliqueCalibration?.layerId === layer.id) cancelObliqueCalibration()
                          if (obliqueZoneDraw?.layerId === layer.id) cancelObliqueZoneDraw()
                          removeObliqueLayer(layer.id)
                          reload()
                          notify(`已移除实景图层「${layer.name}」（磁盘原文件未受影响）。`)
                        }}
                      >
                        删
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          {activeLayer && (
            <>
              {/* 2. 常用画面控制 */}
              <div className="obq-sec">
                <div className="obq-sec-label">画面控制</div>

                <label className="obq-slider-row">
                  <span>透明度</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={activeLayer.opacity}
                    onChange={(e) => patchActive({ opacity: Number(e.target.value) })}
                  />
                  <em>{Math.round(activeLayer.opacity * 100)}%</em>
                </label>

                <label className="obq-slider-row">
                  <span>亮度</span>
                  <input
                    type="range"
                    min={0.5}
                    max={1.6}
                    step={0.02}
                    value={activeLayer.brightness}
                    onChange={(e) => patchActive({ brightness: Number(e.target.value) })}
                  />
                  <em>{Math.round(activeLayer.brightness * 100)}%</em>
                </label>

                <label className="obq-slider-row">
                  <span>对比度</span>
                  <input
                    type="range"
                    min={0.5}
                    max={1.6}
                    step={0.02}
                    value={activeLayer.contrast}
                    onChange={(e) => patchActive({ contrast: Number(e.target.value) })}
                  />
                  <em>{Math.round(activeLayer.contrast * 100)}%</em>
                </label>

                <div className="obq-row-between">
                  <span className="obq-field-lbl">LOD 清晰度</span>
                  <div className="tb-seg-mini">
                    {([
                      ['fast', '流畅'],
                      ['hd', '高清'],
                      ['ultra', '超清'],
                    ] as Array<[ObliqueLodQuality, string]>).map(([q, label]) => (
                      <button
                        key={q}
                        type="button"
                        className={activeLayer.lodQuality === q ? 'is-active' : ''}
                        onClick={() => patchActive({ lodQuality: q })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="obq-check-row">
                  <input
                    type="checkbox"
                    checked={activeLayer.bypassToneMapping !== false}
                    onChange={(e) => patchActive({ bypassToneMapping: e.target.checked })}
                  />
                  <span>实景色彩还原（绕过电影色调映射）</span>
                </label>

                <label className="obq-check-row">
                  <input
                    type="checkbox"
                    checked={activeLayer.hideDefaultGround !== false}
                    onChange={(e) => patchActive({ hideDefaultGround: e.target.checked })}
                  />
                  <span>隐藏默认网格地面（防 Z-fighting 闪烁）</span>
                </label>
              </div>

              {/* 3. 精准对齐与兜底校准 */}
              <div className="obq-sec">
                <div className="obq-sec-label">精准对齐与校准</div>

                <div className="obq-btn-grid">
                  <button
                    type="button"
                    className="dwg-mini"
                    onClick={handleSnapElevationToModelBottom}
                    title="自动测量当前可见工程模型最底面，一键抬升/降低实景地面贴合"
                  >
                    高程贴合模型底面
                  </button>
                  <button
                    type="button"
                    className={`dwg-mini${obliqueCalibration?.layerId === activeLayer.id ? ' is-accent' : ''}`}
                    onClick={() => {
                      if (obliqueCalibration?.layerId === activeLayer.id) {
                        cancelObliqueCalibration()
                      } else {
                        startObliqueCalibration(activeLayer.id)
                        notify(
                          '已开启图上 2 点配准：第 1 步先在视口点击倾斜摄影上的特征点，第 2 步点击工程模型对应点。',
                        )
                      }
                    }}
                  >
                    {obliqueCalibration?.layerId === activeLayer.id ? '退出 2 点配准' : '图上 2 点配准'}
                  </button>
                </div>

                {/* 2 点配准进行中卡片 */}
                {obliqueCalibration?.layerId === activeLayer.id && (
                  <div className="obq-calib-card">
                    <div className="obq-calib-step">
                      {obliqueCalibration.stage === 'pick-oblique'
                        ? `第 ${obliqueCalibration.pairs.length + 1} 组 · 第 1 步：点击倾斜摄影上的特征点`
                        : `第 ${obliqueCalibration.pairs.length + 1} 组 · 第 2 步：点击工程模型上的对应点`}
                    </div>
                    {obliqueCalibration.pairs.length > 0 && (
                      <div className="obq-calib-pairs">
                        {obliqueCalibration.pairs.map((pair, idx) => (
                          <div key={idx} className="obq-calib-pair-row">
                            <span>
                              点对 #{idx + 1}
                              {calibrationPreview
                                ? ` · 残差 ${fmtNum(calibrationPreview.residualsM[idx] ?? 0, 3)} m`
                                : ''}
                            </span>
                            <button
                              type="button"
                              className="obq-tiny-btn is-danger"
                              onClick={() => removeObliqueCalibrationPair(idx)}
                            >
                              删
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    {calibrationPreview ? (
                      <div className="obq-calib-summary">
                        <div>
                          解算模式：{calibrationPreview.mode === 'translation-only' ? '1 组纯平移' : '2D 刚体旋转 + 平移'}
                        </div>
                        <div>
                          预计残差 RMS：<b>{fmtNum(calibrationPreview.rmsErrorM, 3)} m</b>（水平{' '}
                          {fmtNum(calibrationPreview.horizontalRmsErrorM, 3)} m / 高程{' '}
                          {fmtNum(calibrationPreview.verticalRmsErrorM, 3)} m）
                        </div>
                        <div>
                          旋转 {fmtNum(calibrationPreview.rotationDeg, 2)}° · Δ(
                          {fmtNum(calibrationPreview.offsetX, 2)}, {fmtNum(calibrationPreview.offsetY, 2)},{' '}
                          {fmtNum(calibrationPreview.offsetZ, 2)}) m
                        </div>
                      </div>
                    ) : (
                      <div className="obq-calib-hint">
                        支持采集 1 组（纯平移）或 2~4 组（刚体旋转+平移，推荐 2 组远距离特征点）。
                      </div>
                    )}
                    <div className="obq-calib-actions">
                      <button
                        type="button"
                        className="dwg-mini is-accent"
                        disabled={!calibrationPreview}
                        onClick={handleApplyCalibration}
                      >
                        一键应用配准
                      </button>
                      <button type="button" className="dwg-mini" onClick={cancelObliqueCalibration}>
                        取消
                      </button>
                    </div>
                  </div>
                )}

                {/* ΔX / ΔY / ΔZ / 旋转角微调 */}
                <div className="obq-nudge-grid">
                  <label>
                    <span>ΔX 东 (m)</span>
                    <input
                      type="number"
                      step={0.5}
                      value={activeLayer.offsetX}
                      onChange={(e) => patchActive({ offsetX: Number(e.target.value) || 0 })}
                    />
                  </label>
                  <label>
                    <span>ΔY 高 (m)</span>
                    <input
                      type="number"
                      step={0.2}
                      value={activeLayer.offsetY}
                      onChange={(e) => patchActive({ offsetY: Number(e.target.value) || 0 })}
                    />
                  </label>
                  <label>
                    <span>ΔZ 南 (m)</span>
                    <input
                      type="number"
                      step={0.5}
                      value={activeLayer.offsetZ}
                      onChange={(e) => patchActive({ offsetZ: Number(e.target.value) || 0 })}
                    />
                  </label>
                  <label>
                    <span>旋转 (°)</span>
                    <input
                      type="number"
                      step={0.1}
                      value={activeLayer.rotationDeg}
                      onChange={(e) => patchActive({ rotationDeg: Number(e.target.value) || 0 })}
                    />
                  </label>
                </div>

                <div className="obq-row-between">
                  <label className="obq-check-row">
                    <input
                      type="checkbox"
                      checked={activeLayer.autoGeoidCompensation !== false}
                      onChange={(e) => patchActive({ autoGeoidCompensation: e.target.checked })}
                    />
                    <span>EGM96 大地水准面高自动纠偏</span>
                  </label>
                  <button
                    type="button"
                    className="obq-tiny-btn"
                    onClick={() => patchActive({ offsetX: 0, offsetY: 0, offsetZ: 0, rotationDeg: 0 })}
                  >
                    复位
                  </button>
                </div>

                {activeLayer.format === 'geotiff-dom' && activeLayer.dsmFilePath && (
                  <label className="obq-mini-field" style={{ marginTop: 6 }}>
                    <span>DSM 高程模式</span>
                    <select
                      value={
                        activeLayer.dsmElevationMode ??
                        (activeLayer.autoGeoidCompensation !== false ? 'align-ground' : 'orthometric')
                      }
                      onChange={(e) =>
                        patchActive({ dsmElevationMode: e.target.value as DsmElevationMode })
                      }
                    >
                      <option value="align-ground">自动贴齐场景地面（推荐）</option>
                      <option value="ellipsoidal">按椭球高 + EGM96 纠偏</option>
                      <option value="orthometric">保留 DSM 原始绝对高程</option>
                    </select>
                  </label>
                )}

                {/* 折叠区：场景大地原点编辑 */}
                <div className="obq-fold">
                  <button
                    type="button"
                    className="obq-fold-btn"
                    onClick={() => setGeoOpen((v) => !v)}
                  >
                    <span>场景大地原点 ({geoOrigin ? geoOrigin.crs : '未绑定'})</span>
                    <em>{geoOpen ? '收起' : '展开'}</em>
                  </button>
                  {geoOpen && (
                    <div className="obq-fold-body">
                      <label className="obq-mini-field">
                        <span>坐标系</span>
                        <select value={editCrs} onChange={(e) => setEditCrs(e.target.value)}>
                          {!presets.some((p) => p.code.toUpperCase() === editCrs.toUpperCase()) && editCrs && (
                            <option value={editCrs}>
                              自定义投影 ({editCrs.length > 32 ? `${editCrs.slice(0, 32)}…` : editCrs})
                            </option>
                          )}
                          {presets.map((p) => (
                            <option key={p.code} value={p.code}>
                              {p.code} · {p.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="obq-mini-field">
                        <span>高程基准</span>
                        <select
                          value={editDatum}
                          onChange={(e) => setEditDatum(e.target.value as HeightDatum)}
                        >
                          <option value="cgcs-1985">1985 国家高程基准</option>
                          <option value="ellipsoidal">WGS84 椭球高</option>
                          <option value="local">局部相对高程</option>
                        </select>
                      </label>
                      <div className="obq-nudge-grid">
                        <label>
                          <span>东 E (m)</span>
                          <input
                            type="number"
                            step="any"
                            value={editE}
                            onChange={(e) => setEditE(e.target.value)}
                          />
                        </label>
                        <label>
                          <span>北 N (m)</span>
                          <input
                            type="number"
                            step="any"
                            value={editN}
                            onChange={(e) => setEditN(e.target.value)}
                          />
                        </label>
                        <label>
                          <span>高程 H (m)</span>
                          <input
                            type="number"
                            step="any"
                            value={editH}
                            onChange={(e) => setEditH(e.target.value)}
                          />
                        </label>
                        <label>
                          <span>正北偏角 (°)</span>
                          <input
                            type="number"
                            step={0.1}
                            value={editNorthRot}
                            onChange={(e) => setEditNorthRot(e.target.value)}
                          />
                        </label>
                      </div>
                      <div className="obq-calib-actions">
                        <button type="button" className="dwg-mini is-accent" onClick={handleSaveGeoOrigin}>
                          保存原点
                        </button>
                        {geoOrigin && (
                          <button type="button" className="dwg-mini" onClick={handleClearGeoOrigin}>
                            清除原点
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* 4. 压平 / 挖洞管理 */}
              <div className="obq-sec">
                <div className="obq-sec-label">
                  压平 / 挖洞管理（{activeLayer.zones.length} 个区域）
                </div>

                <div className="obq-nudge-grid is-three">
                  <label>
                    <span>外扩边距 (m)</span>
                    <input
                      type="number"
                      step={1}
                      min={0}
                      value={zoneMarginM}
                      onChange={(e) => setZoneMarginM(Number(e.target.value) || 0)}
                    />
                  </label>
                  <label>
                    <span>压平标高 (m)</span>
                    <input
                      type="number"
                      step={0.5}
                      value={zoneFlattenY}
                      onChange={(e) => setZoneFlattenY(Number(e.target.value) || 0)}
                    />
                  </label>
                  <label>
                    <span>羽化宽 (m)</span>
                    <input
                      type="number"
                      step={0.5}
                      min={0}
                      value={zoneFeatherM}
                      onChange={(e) => setZoneFeatherM(Number(e.target.value) || 0)}
                    />
                  </label>
                </div>

                <div className="obq-btn-grid">
                  <button
                    type="button"
                    className="dwg-mini"
                    onClick={() => handleCreateAutoZone('cutout')}
                  >
                    一键按模型挖洞
                  </button>
                  <button
                    type="button"
                    className="dwg-mini"
                    onClick={() => handleCreateAutoZone('flatten')}
                  >
                    一键按模型压平
                  </button>
                  <button
                    type="button"
                    className={`dwg-mini${obliqueZoneDraw?.layerId === activeLayer.id && obliqueZoneDraw.mode === 'cutout' ? ' is-accent' : ''}`}
                    onClick={() => {
                      if (obliqueZoneDraw?.layerId === activeLayer.id && obliqueZoneDraw.mode === 'cutout') {
                        cancelObliqueZoneDraw()
                      } else {
                        startObliqueZoneDraw({
                          layerId: activeLayer.id,
                          mode: 'cutout',
                          targetY: zoneFlattenY,
                          featherM: zoneFeatherM,
                        })
                        notify('手绘挖洞模式：在视口左键逐点点击多边形顶点，双击或按 Enter 闭合生成挖洞。')
                      }
                    }}
                  >
                    视口手绘挖洞
                  </button>
                  <button
                    type="button"
                    className={`dwg-mini${obliqueZoneDraw?.layerId === activeLayer.id && obliqueZoneDraw.mode === 'flatten' ? ' is-accent' : ''}`}
                    onClick={() => {
                      if (obliqueZoneDraw?.layerId === activeLayer.id && obliqueZoneDraw.mode === 'flatten') {
                        cancelObliqueZoneDraw()
                      } else {
                        startObliqueZoneDraw({
                          layerId: activeLayer.id,
                          mode: 'flatten',
                          targetY: zoneFlattenY,
                          featherM: zoneFeatherM,
                        })
                        notify('手绘压平模式：在视口左键逐点点击多边形顶点，双击或按 Enter 闭合生成压平区域。')
                      }
                    }}
                  >
                    视口手绘压平
                  </button>
                </div>

                {activeLayer.zones.length > 0 && (
                  <div className="obq-zone-list">
                    {activeLayer.zones.map((z) => (
                      <div key={z.id} className="obq-zone-item">
                        <div className="obq-zone-top">
                          <label className="obq-zone-check">
                            <input
                              type="checkbox"
                              checked={z.enabled}
                              onChange={(e) => {
                                updateObliqueZone(activeLayer.id, z.id, { enabled: e.target.checked })
                                reload()
                              }}
                            />
                            <span>{z.name}</span>
                          </label>
                          <div className="obq-zone-top-right">
                            <button
                              type="button"
                              className="obq-tiny-btn"
                              onClick={() => {
                                const nextMode: FlattenCutoutMode = z.mode === 'cutout' ? 'flatten' : 'cutout'
                                updateObliqueZone(activeLayer.id, z.id, {
                                  mode: nextMode,
                                  ...(nextMode === 'flatten' && z.targetY === undefined
                                    ? { targetY: zoneFlattenY }
                                    : {}),
                                })
                                reload()
                              }}
                            >
                              {z.mode === 'cutout' ? '挖洞' : '压平'}
                            </button>
                            <button
                              type="button"
                              className="obq-tiny-btn is-danger"
                              onClick={() => {
                                removeObliqueZone(activeLayer.id, z.id)
                                reload()
                              }}
                            >
                              删
                            </button>
                          </div>
                        </div>
                        <div className="obq-zone-params">
                          {z.mode === 'flatten' && (
                            <label>
                              <span>标高 Y</span>
                              <input
                                type="number"
                                step={0.5}
                                value={z.targetY ?? 0}
                                onChange={(e) => {
                                  updateObliqueZone(activeLayer.id, z.id, {
                                    targetY: Number(e.target.value) || 0,
                                  })
                                  reload()
                                }}
                              />
                            </label>
                          )}
                          <label>
                            <span>羽化(m)</span>
                            <input
                              type="number"
                              step={0.5}
                              min={0}
                              value={z.featherM ?? 0}
                              onChange={(e) => {
                                updateObliqueZone(activeLayer.id, z.id, {
                                  featherM: Math.max(0, Number(e.target.value) || 0),
                                })
                                reload()
                              }}
                            />
                          </label>
                          <span className="obq-zone-pts">{z.polygonXZ.length} 点</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}
