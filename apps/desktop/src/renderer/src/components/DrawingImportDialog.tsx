import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import {
  createManualPierCluster,
  detectHatchLayers,
  gradePointsFromSlope,
  guessStructuralRole,
  layerSizes,
  matchElevationRows,
  mergePierClusters,
  parseElevationTable,
  reversePierClusters,
  suggestPierLabelFromShapes,
  supportsSlopeForRole,
  unitOptions,
  type DrawShape,
  type Drawing,
  type GradeControlPoint,
  type PierCluster,
  type PierElevationSpec,
  type ShapeParamOverride,
  type StructuralRole,
  type UnitChoice,
} from '@bimvz/plugin-dwg'
import PierPlanPreview from './PierPlanPreview'
import {
  analyzePiersForDialog,
  defaultDrawingRows,
  defaultPierDimsFromRows,
  layerSizeM,
  rowBuilds,
  type DrawingElevationMode,
  type DrawingImportOptions,
  type DrawingLayerRow,
  type DrawingLayerType,
} from '../drawing-import'

function formatNumber(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return '—'
  return n.toFixed(digits)
}

function unitLabel(unit: UnitChoice): string {
  return unit === 'm' ? '米 (m)' : unit === 'mm' ? '毫米 (mm)' : '厘米 (cm)'
}

function fieldLabelsForRole(role: StructuralRole | 'mixed'): { base: string; top: string; height: string } {
  switch (role) {
    case 'pile':
      return { base: '桩底标高 (m)', top: '桩顶标高 (m)', height: '桩长 (m)' }
    case 'pileCap':
      return { base: '承台底标高 (m)', top: '承台顶标高 (m)', height: '承台厚 (m)' }
    case 'cushion':
      return { base: '垫层底标高 (m)', top: '垫层顶标高 (m)', height: '垫层厚 (m)' }
    case 'pierShaft':
      return { base: '墩底标高 (m)', top: '墩顶标高 (m)', height: '墩高 (m)' }
    default:
      return { base: '底标高 (m)', top: '顶标高 (m)', height: '高度 / 厚度 (m)' }
  }
}

export default function DrawingImportDialog({
  fileName,
  raw,
  onClose,
  onImport,
}: {
  fileName: string
  raw: Drawing
  onClose: () => void
  onImport: (unit: UnitChoice, rows: DrawingLayerRow[], options: DrawingImportOptions) => Promise<void>
}): ReactElement {
  const [stepTab, setStepTab] = useState<'layers' | 'elevation'>('layers')
  const [unit, setUnit] = useState<UnitChoice>(raw.guess.unit)
  const [rows, setRows] = useState<DrawingLayerRow[]>(() => defaultDrawingRows(raw))
  const [enableChain, setEnableChain] = useState(true)
  const [enableHoles, setEnableHoles] = useState(true)
  const [groupResult, setGroupResult] = useState(true)

  // 第 2 步：CAD 平面工作台与右侧边栏状态
  const [sideTab, setSideTab] = useState<'pick' | 'piers' | 'settings'>('pick')
  const [uiMode, setUiMode] = useState<'interactive' | 'grade'>('interactive')
  const [usePierTable, setUsePierTable] = useState(false)
  const [normalizeToZero, setNormalizeToZero] = useState(true)
  const [groupByPier, setGroupByPier] = useState(true)
  const [createPierLabels, setCreatePierLabels] = useState(true)
  const [mergeTwinDecks, setMergeTwinDecks] = useState(true)
  const [pierRadius, setPierRadius] = useState(8)
  const [transverseRadius, setTransverseRadius] = useState(32)
  const [targetPierCount, setTargetPierCount] = useState<number | ''>('')
  const [pasteText, setPasteText] = useState('')
  const [parsedExcelCount, setParsedExcelCount] = useState(0)
  const [matchNotice, setMatchNotice] = useState<string | null>(null)
  const [clusters, setClusters] = useState<PierCluster[]>([])
  const [pierSpecs, setPierSpecs] = useState<PierElevationSpec[]>([])
  const [shapeOverrides, setShapeOverrides] = useState<Record<number, ShapeParamOverride>>({})
  const [selectedShapeIds, setSelectedShapeIds] = useState<number[]>([])
  const [activePierIdx, setActivePierIdx] = useState<number | null>(0)
  const [focusNonce, setFocusNonce] = useState(0)
  const pierCardRefs = useRef<Array<HTMLDivElement | null>>([])

  // 右侧「选参设标高」表单草稿状态
  const [draftBaseY, setDraftBaseY] = useState('')
  const [draftTopY, setDraftTopY] = useState('')
  const [draftHeight, setDraftHeight] = useState('')
  const [draftCrossSlope, setDraftCrossSlope] = useState('0')
  const [draftLongSlope, setDraftLongSlope] = useState('0')
  const [draftNote, setDraftNote] = useState('')
  const [manualPierLabel, setManualPierLabel] = useState('')

  // 纵坡模式状态
  const [slopeStartY, setSlopeStartY] = useState(0)
  const [slopePct, setSlopePct] = useState(2.5)
  const [gradePoints, setGradePoints] = useState<GradeControlPoint[]>([
    { ratio: 0, elevation: 0, label: '起点' },
    { ratio: 0.5, elevation: 3, label: '变坡点' },
    { ratio: 1, elevation: 1, label: '终点' },
  ])

  const csvInputRef = useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const options = useMemo(() => unitOptions(raw), [raw])
  const suspects = useMemo(() => detectHatchLayers(raw), [raw])
  const sizes = useMemo(() => new Map(layerSizes(raw).map((s) => [s.layer, s])), [raw])
  const selected = rows.filter((r) => rowBuilds(r, enableChain))
  const estimate = selected.reduce((sum, row) => sum + row.shapes, 0)
  const selectedUnit = options.find((o) => o.unit === unit) ?? options[0]
  const effectiveElevationMode: DrawingElevationMode =
    uiMode === 'grade' ? 'grade' : usePierTable && pierSpecs.length > 0 ? 'pierTable' : 'uniform'

  // 仅当进入「墩位与标高」页签或启用了按墩/纵坡时计算空间聚墩
  const pierAnalysis = useMemo(() => {
    if (stepTab !== 'elevation' && uiMode !== 'grade' && !usePierTable) {
      return {
        clusters: [] as PierCluster[],
        axis: { origin: { x: 0, y: 0 }, dir: { x: 1, y: 0 }, length: 0, minProj: 0, maxProj: 0 },
        unassignedShapeIds: [] as number[],
        anchorSummary: '',
        previewDrawing: raw,
      }
    }
    return analyzePiersForDialog(raw, unit, rows, enableChain, enableHoles, {
      longitudinalRadius: pierRadius,
      transverseRadius,
      mergeTwinDecks,
      targetPierCount: typeof targetPierCount === 'number' && targetPierCount > 0 ? targetPierCount : undefined,
    })
  }, [
    raw,
    unit,
    rows,
    enableChain,
    enableHoles,
    pierRadius,
    transverseRadius,
    mergeTwinDecks,
    targetPierCount,
    stepTab,
    uiMode,
    usePierTable,
  ])

  // 当聚墩结果变化时，同步 clusters 并保留已填标高
  useEffect(() => {
    setClusters(pierAnalysis.clusters)
    if (!pierAnalysis.clusters.length) {
      setPierSpecs([])
      return
    }
    const defaults = defaultPierDimsFromRows(rows)
    if (pasteText.trim()) {
      const parsed = parseElevationTable(pasteText)
      if (parsed.length > 0) {
        const matched = matchElevationRows(pierAnalysis.clusters, parsed, defaults)
        setPierSpecs(matched.specs)
        setParsedExcelCount(parsed.length)
        return
      }
    }
    setPierSpecs((prev) => {
      const prevById = new Map(prev.map((p) => [p.pierId ?? p.label, p]))
      return pierAnalysis.clusters.map((c) => {
        const old = prevById.get(c.id)
        if (old) return { ...old, pierId: c.id }
        return {
          pierId: c.id,
          label: c.label,
          capBaseY: defaults.capBaseY,
          capHeight: defaults.capHeight,
          pierHeight: defaults.pierHeight,
          pileLength: defaults.pileLength,
          cushionHeight: defaults.cushionHeight,
        }
      })
    })
  }, [pierAnalysis.clusters]) // eslint-disable-line react-hooks/exhaustive-deps

  const layerDefaultsMap = useMemo(() => {
    const out: Record<string, { height: number; pileLength: number; baseY: number; type: string }> = {}
    for (const r of rows) {
      out[r.layer] = { height: r.height, pileLength: r.pileLength, baseY: r.baseY, type: r.type }
    }
    return out
  }, [rows])

  const shapeById = useMemo(
    () => new Map(pierAnalysis.previewDrawing.shapes.map((s) => [s.id, s])),
    [pierAnalysis.previewDrawing.shapes]
  )

  const shapeToPierIdx = useMemo(() => {
    const m = new Map<number, number>()
    clusters.forEach((c, idx) => {
      for (const sid of c.shapeIds) m.set(sid, idx)
    })
    return m
  }, [clusters])

  const selectedShapes = useMemo(
    () => selectedShapeIds.map((id) => shapeById.get(id)).filter((s): s is DrawShape => Boolean(s)),
    [selectedShapeIds, shapeById]
  )
  const primaryShape = selectedShapes[0] ?? null
  const primaryPierIdx = primaryShape ? shapeToPierIdx.get(primaryShape.id) ?? null : null
  const primaryPier = primaryPierIdx !== null ? clusters[primaryPierIdx] ?? null : null
  const primaryPierSpec = primaryPierIdx !== null ? specsByIndex(pierSpecs, primaryPierIdx) : null

  const selectedLayerGroups = useMemo(() => {
    const map = new Map<string, number[]>()
    for (const s of selectedShapes) {
      const list = map.get(s.layer)
      if (list) list.push(s.id)
      else map.set(s.layer, [s.id])
    }
    return Array.from(map.entries()).sort((a, b) => b[1].length - a[1].length)
  }, [selectedShapes])

  const singleLayerName = selectedLayerGroups.length === 1 ? selectedLayerGroups[0]![0] : null

  const showSlope = useMemo(
    () =>
      selectedShapes.some((s) => {
        const defType = layerDefaultsMap[s.layer]?.type
        const role = guessStructuralRole(s.layer, defType)
        return supportsSlopeForRole(s.layer, role, defType)
      }),
    [selectedShapes, layerDefaultsMap]
  )

  const activeFieldLabels = useMemo(() => {
    if (!selectedShapes.length) return fieldLabelsForRole('mixed')
    const roles = new Set<StructuralRole>(
      selectedShapes.map((s) => guessStructuralRole(s.layer, layerDefaultsMap[s.layer]?.type))
    )
    if (roles.size === 1) return fieldLabelsForRole(Array.from(roles)[0]!)
    return fieldLabelsForRole('mixed')
  }, [selectedShapes, layerDefaultsMap])

  function syncDraftForSelection(ids: readonly number[]): void {
    const list = ids.map((id) => shapeById.get(id)).filter((s): s is DrawShape => Boolean(s))
    const lead = list[0]
    if (!lead) return
    const existing = list.map((s) => shapeOverrides[s.id]).find((o) => Boolean(o))
    const def = layerDefaultsMap[lead.layer]
    const defH = def ? (def.type === 'pile' ? def.pileLength : def.height) : 2
    const defBase = def?.baseY ?? 0

    const baseVal = existing?.baseY ?? defBase
    const hVal =
      existing?.height ??
      (existing?.baseY !== undefined && existing?.topY !== undefined
        ? Math.max(0.1, existing.topY - existing.baseY)
        : defH)
    const topVal = existing?.topY ?? Math.round((baseVal + Math.abs(hVal)) * 1000) / 1000

    setDraftBaseY(String(baseVal))
    setDraftHeight(String(Math.round(Math.abs(hVal) * 1000) / 1000))
    setDraftTopY(String(topVal))
    setDraftCrossSlope(String(existing?.crossSlopePct ?? 0))
    setDraftLongSlope(String(existing?.longSlopePct ?? 0))
    setDraftNote(list.length === 1 ? (existing?.note ?? '') : '')
    setManualPierLabel(suggestPierLabelFromShapes(pierAnalysis.previewDrawing, list, clusters.length + 1))
  }

  function handleSelectedShapeIdsChange(ids: number[], reason?: string): void {
    setSelectedShapeIds(ids)
    if (ids.length > 0) {
      syncDraftForSelection(ids)
      setSideTab('pick')
    }
    if (reason) setMatchNotice(reason)
  }

  function buildDraftOverride(): ShapeParamOverride {
    const baseY = Number(draftBaseY)
    const topY = Number(draftTopY)
    const height = Number(draftHeight)
    const crossSlopePct = showSlope ? Number(draftCrossSlope) : 0
    const longSlopePct = showSlope ? Number(draftLongSlope) : 0
    return {
      ...(draftBaseY.trim() !== '' && Number.isFinite(baseY) ? { baseY } : {}),
      ...(draftTopY.trim() !== '' && Number.isFinite(topY) ? { topY } : {}),
      ...(draftHeight.trim() !== '' && Number.isFinite(height) && height > 0 ? { height } : {}),
      ...(showSlope && Number.isFinite(crossSlopePct) && Math.abs(crossSlopePct) > 1e-4 ? { crossSlopePct } : {}),
      ...(showSlope && Number.isFinite(longSlopePct) && Math.abs(longSlopePct) > 1e-4 ? { longSlopePct } : {}),
      ...(draftNote.trim() ? { note: draftNote.trim() } : {}),
    }
  }

  function applyDraftToSelected(): void {
    if (!selectedShapes.length) return
    const ov = buildDraftOverride()
    const { note: _omitNote, ...shared } = ov
    void _omitNote
    const patches: Record<number, ShapeParamOverride> = {}
    for (const s of selectedShapes) {
      patches[s.id] = selectedShapes.length === 1 ? ov : shared
    }
    setShapeOverrides((prev) => ({ ...prev, ...patches }))
    const targetText =
      selectedShapes.length === 1
        ? `「${selectedShapes[0]!.layer} #${selectedShapes[0]!.id}」`
        : singleLayerName
          ? `${selectedShapes.length} 个「${singleLayerName}」`
          : `已选 ${selectedShapes.length} 个构件`
    setMatchNotice(`已应用参数到 ${targetText}。`)
  }

  function applyDraftToSamePierLayer(): void {
    if (!primaryShape || !singleLayerName || !primaryPier) return
    const ov = buildDraftOverride()
    const { note: _omitNote, ...shared } = ov
    void _omitNote
    const ids = primaryPier.shapeIds.filter((sid) => shapeById.get(sid)?.layer === singleLayerName)
    const patches: Record<number, ShapeParamOverride> = {}
    for (const sid of ids) patches[sid] = shared
    setShapeOverrides((prev) => ({ ...prev, ...patches }))
    setMatchNotice(
      `已同步到「${primaryPierSpec?.label || primaryPier.label}」全部 ${ids.length} 个「${singleLayerName}」。`
    )
  }

  function applyDraftToWholeLayer(): void {
    if (!singleLayerName) return
    const ov = buildDraftOverride()
    const { note: _omitNote, ...shared } = ov
    void _omitNote
    const patches: Record<number, ShapeParamOverride> = {}
    let cnt = 0
    for (const s of pierAnalysis.previewDrawing.shapes) {
      if (s.layer !== singleLayerName) continue
      patches[s.id] = shared
      cnt++
    }
    setShapeOverrides((prev) => ({ ...prev, ...patches }))
    setMatchNotice(`已同步到「${singleLayerName}」整层 ${cnt} 个构件。`)
  }

  function clearSelectedOverrides(): void {
    if (!selectedShapeIds.length) return
    setShapeOverrides((prev) => {
      const next = { ...prev }
      for (const id of selectedShapeIds) delete next[id]
      return next
    })
    setMatchNotice(`已清除 ${selectedShapeIds.length} 个构件的自定义参数。`)
  }

  function handleCreateManualPierFromSelection(): void {
    if (!selectedShapeIds.length) return
    const label = manualPierLabel.trim() || `${clusters.length + 1}#墩`
    const res = createManualPierCluster(
      clusters,
      pierAnalysis.previewDrawing,
      selectedShapeIds,
      label,
      pierAnalysis.axis
    )
    if (res.insertedIndex < 0) return
    const defaults = defaultPierDimsFromRows(rows)
    setClusters(res.clusters)
    setPierSpecs((prev) => {
      const prevById = new Map(prev.map((p) => [p.pierId ?? p.label, p]))
      return res.clusters.map((c) => {
        const old = prevById.get(c.id)
        if (old) return { ...old, pierId: c.id }
        return {
          pierId: c.id,
          label: c.label,
          capBaseY: defaults.capBaseY,
          capHeight: defaults.capHeight,
          pierHeight: defaults.pierHeight,
          pileLength: defaults.pileLength,
          cushionHeight: defaults.cushionHeight,
        }
      })
    })
    setActivePierIdx(res.insertedIndex)
    setUsePierTable(true)
    setMatchNotice(`已将选中的 ${selectedShapeIds.length} 个构件划定为「${label}」，共 ${res.clusters.length} 座墩。`)
  }

  function patchRow(index: number, patch: Partial<DrawingLayerRow>): void {
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  }

  function setChecked(index: number, checked: boolean): void {
    const row = rows[index]
    if (!row) return
    const buildable = row.shapes > 0 || (enableChain && row.opens >= 3)
    const nextType: DrawingLayerType = checked && row.type === 'ignore' && buildable ? 'extrude' : row.type
    patchRow(index, { checked, type: nextType })
  }

  function selectBuildable(): void {
    setRows((prev) =>
      prev.map((row) => ({
        ...row,
        checked: row.shapes > 0 && !row.suspectReason,
        type: row.shapes > 0 && !row.suspectReason && row.type === 'ignore' ? 'extrude' : row.type,
      }))
    )
  }

  function selectNone(): void {
    setRows((prev) => prev.map((row) => ({ ...row, checked: false })))
  }

  function applyExcelText(text: string, overrideClusters?: PierCluster[]): void {
    const parsed = parseElevationTable(text)
    setParsedExcelCount(parsed.length)
    if (!parsed.length) {
      setMatchNotice('未识别到有效标高行：请从 Excel 复制包含「墩号、承台底标高…」的表格。')
      return
    }
    const activeClusters = overrideClusters ?? clusters
    const defaults = defaultPierDimsFromRows(rows)
    const matched = matchElevationRows(activeClusters, parsed, defaults)
    setPierSpecs(matched.specs)
    setUsePierTable(true)
    setUiMode('interactive')
    setMatchNotice(
      `已解析 ${parsed.length} 行并启用按墩标高表：精确匹配 ${matched.exactMatched} 座，顺序匹配 ${matched.orderMatched} 座。`
    )
  }

  function alignPiersToExcelCount(): void {
    if (parsedExcelCount < 1) return
    setTargetPierCount(parsedExcelCount)
    const nextAnalysis = analyzePiersForDialog(raw, unit, rows, enableChain, enableHoles, {
      longitudinalRadius: pierRadius,
      transverseRadius,
      mergeTwinDecks,
      targetPierCount: parsedExcelCount,
    })
    setClusters(nextAnalysis.clusters)
    applyExcelText(pasteText, nextAnalysis.clusters)
  }

  function mergeIntoPrevPier(idx: number): void {
    if (idx <= 0 || idx >= clusters.length) return
    const nextClusters = mergePierClusters(clusters, idx - 1, idx)
    setClusters(nextClusters)
    setPierSpecs((prev) =>
      prev.filter((_, i) => i !== idx).map((sp, i) => ({ ...sp, pierId: nextClusters[i]?.id ?? sp.pierId }))
    )
    setMatchNotice(`已并入「${nextClusters[idx - 1]?.label ?? '上一墩'}」，当前共 ${nextClusters.length} 座墩。`)
  }

  function removePierAt(idx: number): void {
    if (idx < 0 || idx >= clusters.length) return
    const removed = clusters[idx]
    const nextClusters = clusters.filter((_, i) => i !== idx).map((c, i) => ({ ...c, index: i }))
    setClusters(nextClusters)
    setPierSpecs((prev) => prev.filter((_, i) => i !== idx))
    setActivePierIdx((prev) => (prev === null ? null : Math.min(prev, Math.max(0, nextClusters.length - 1))))
    setMatchNotice(`已移出「${removed?.label ?? ''}」，当前共 ${nextClusters.length} 座墩。`)
  }

  function reversePierOrder(): void {
    if (clusters.length <= 1) return
    const nextClusters = reversePierClusters(clusters)
    setClusters(nextClusters)
    if (pasteText.trim()) {
      applyExcelText(pasteText, nextClusters)
    } else {
      setPierSpecs((prev) =>
        [...prev].reverse().map((sp, i) => ({
          ...sp,
          pierId: nextClusters[i]?.id ?? sp.pierId,
          label: nextClusters[i]?.labelSource === 'auto' ? nextClusters[i]!.label : sp.label,
        }))
      )
      setMatchNotice('已反转起终点方向（绿标=新起点，橙标=新终点）。')
    }
  }

  function handleSelectPierFromMap(idx: number): void {
    setActivePierIdx(idx)
    if (sideTab === 'piers') {
      pierCardRefs.current[idx]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }

  function focusPierFromCard(idx: number): void {
    setActivePierIdx(idx)
    setFocusNonce((n) => n + 1)
  }

  function fillDemoPiers(): void {
    if (!clusters.length) return
    const defaults = defaultPierDimsFromRows(rows)
    const lines = ['墩号\t承台底标高\t承台厚\t墩顶标高\t桩长']
    clusters.forEach((c, idx) => {
      const arch = Math.sin(c.ratio * Math.PI) * 3.5
      const capBase = Math.round((10 + arch) * 100) / 100
      const capH = defaults.capHeight
      const pierTop = Math.round((capBase + capH + defaults.pierHeight + arch * 0.6) * 100) / 100
      const pileL = Math.round((defaults.pileLength + (idx % 3) * 2) * 10) / 10
      lines.push(`${c.label}\t${capBase}\t${capH}\t${pierTop}\t${pileL}`)
    })
    const sample = lines.join('\n')
    setPasteText(sample)
    applyExcelText(sample)
  }

  function onPickCsvFile(e: React.ChangeEvent<HTMLInputElement>): void {
    const file = e.target.files?.[0]
    if (!file) return
    void file.text().then((txt) => {
      setPasteText(txt)
      applyExcelText(txt)
    })
    e.target.value = ''
  }

  function patchPierSpec(index: number, patch: Partial<PierElevationSpec>): void {
    setPierSpecs((prev) => prev.map((sp, i) => (i === index ? { ...sp, ...patch } : sp)))
    setUsePierTable(true)
    setUiMode('interactive')
  }

  function applySlopeGenerator(): void {
    const pts = gradePointsFromSlope(slopeStartY, slopePct, pierAnalysis.axis.length || 100)
    setGradePoints(pts)
  }

  function patchGradePoint(index: number, patch: Partial<GradeControlPoint>): void {
    setGradePoints((prev) => prev.map((pt, i) => (i === index ? { ...pt, ...patch } : pt)))
  }

  function addGradePoint(): void {
    setGradePoints((prev) => {
      const next = [...prev, { ratio: 0.5, elevation: slopeStartY, label: `变坡点${prev.length}` }]
      return next.sort((a, b) => a.ratio - b.ratio)
    })
  }

  function removeGradePoint(index: number): void {
    setGradePoints((prev) => (prev.length <= 2 ? prev : prev.filter((_, i) => i !== index)))
  }

  function submit(): void {
    if (busy || !selected.length) return
    setError(null)
    setBusy(true)
    void onImport(unit, rows, {
      enableChain,
      enableHoles,
      groupResult,
      elevationMode: effectiveElevationMode,
      normalizeElevationToZero: normalizeToZero,
      groupByPier,
      createPierLabels,
      pierRadius,
      transverseRadius,
      mergeTwinDecks,
      targetPierCount: typeof targetPierCount === 'number' && targetPierCount > 0 ? targetPierCount : undefined,
      gradePoints,
      pierClusters: clusters,
      pierSpecs,
      shapeOverrides,
    })
      .then(() => onClose())
      .catch((e: Error) => {
        setError(e.message)
        setBusy(false)
      })
  }

  const overrideCount = Object.keys(shapeOverrides).length
  const selectedHasOverride = selectedShapeIds.some((id) => Boolean(shapeOverrides[id]))
  const modeLabel =
    uiMode === 'grade'
      ? `按纵坡起伏（${gradePoints.length} 个控制点）`
      : usePierTable && pierSpecs.length > 0
        ? `按墩标高表（${pierSpecs.length} 座墩）${overrideCount > 0 ? ` + 单设 ${overrideCount} 件` : ''}`
        : `图层默认${overrideCount > 0 ? ` + 单设 ${overrideCount} 件` : ''}`

  return (
    <div className="cmp-backdrop" onPointerDown={onClose}>
      <div
        className={`cmp-dialog dwg-dialog${stepTab === 'elevation' ? ' is-workspace' : ''}`}
        role="dialog"
        aria-label="图纸翻模"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="cmp-head">
          <div>
            <b>图纸翻模 · {fileName}</b>
            <span>
              {raw.format.toUpperCase()} · {raw.version} · {raw.entityCount} 个实体 · 解析 {raw.parseMs} ms
            </span>
          </div>
          <div className="dwg-step-tabs">
            <button
              className={`dwg-step-tab${stepTab === 'layers' ? ' is-active' : ''}`}
              onClick={() => setStepTab('layers')}
              disabled={busy}
            >
              1. 图层与构件
            </button>
            <button
              className={`dwg-step-tab${stepTab === 'elevation' ? ' is-active' : ''}`}
              onClick={() => setStepTab('elevation')}
              disabled={busy}
            >
              2. 墩位与标高{overrideCount > 0 ? `（单设 ${overrideCount}）` : ''}
            </button>
          </div>
          <button className="cmp-close" onClick={onClose} title="关闭" disabled={busy}>
            ×
          </button>
        </div>

        {stepTab === 'layers' ? (
          <>
            <div className="dwg-toolbar">
              <div className="dwg-toolbar-main">
                <label className="dwg-unit">
                  <span>图纸单位</span>
                  <select value={unit} onChange={(e) => setUnit(e.target.value as UnitChoice)} disabled={busy}>
                    {options.map((option) => (
                      <option key={option.unit} value={option.unit}>
                        {unitLabel(option.unit)} · {formatNumber(option.widthM, 1)} × {formatNumber(option.heightM, 1)} m
                        {option.plausible ? ' · 合理' : ' · 存疑'}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="dwg-guess">
                  自动判断：{unitLabel(raw.guess.unit)}。{raw.guess.reason}
                  {selectedUnit && !selectedUnit.plausible ? ' 当前尺寸不像常规工点，请核对单位。' : ''}
                </div>
              </div>
              <div className="dwg-toolbar-actions">
                <label className="dwg-mini" title="把同一图层内的未闭合散线按端点容差自动串接成闭合轮廓">
                  <input type="checkbox" checked={enableChain} onChange={(e) => setEnableChain(e.target.checked)} disabled={busy} /> 散线串接
                </label>
                <label className="dwg-mini" title="自动识别同层内的空心洞口（如涵洞/箱体），避免挤成实心">
                  <input type="checkbox" checked={enableHoles} onChange={(e) => setEnableHoles(e.target.checked)} disabled={busy} /> 识别内洞
                </label>
                <label className="dwg-mini" title="将本次翻模构件收入独立编组，方便大纲管理与一键聚焦">
                  <input type="checkbox" checked={groupResult} onChange={(e) => setGroupResult(e.target.checked)} disabled={busy} /> 结果编组
                </label>
                <button className="dwg-mini" onClick={selectBuildable} disabled={busy}>
                  全选可翻模
                </button>
                <button className="dwg-mini" onClick={selectNone} disabled={busy}>
                  全部不选
                </button>
              </div>
            </div>

            {(suspects.length > 0 || raw.warnings.length > 0) && (
              <div className="dwg-notices">
                {suspects.length > 0 && (
                  <div className="dwg-notice is-suspect">
                    已识别 {suspects.length} 个疑似填充层，默认不勾并标灰：
                    {suspects.map((s) => s.layer).join('、')}。确认要翻时再手动勾选。
                  </div>
                )}
                {raw.warnings.length > 0 && (
                  <div className="dwg-notice">
                    解析提示：{raw.warnings.slice(0, 4).join('；')}
                    {raw.warnings.length > 4 ? `；另有 ${raw.warnings.length - 4} 条` : ''}
                  </div>
                )}
              </div>
            )}

            <div className="dwg-scroll">
              <table className="dwg-table">
                <thead>
                  <tr>
                    <th className="dwg-col-check">翻</th>
                    <th>原始图层</th>
                    <th>数量</th>
                    <th>尺寸</th>
                    <th>类型</th>
                    <th>高度 / 桩长</th>
                    <th>默认基底标高</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => {
                    const isSuspect = Boolean(row.suspectReason)
                    const hasShapes = row.shapes > 0
                    const canChain = enableChain && row.opens >= 3
                    const canBuild = hasShapes || canChain
                    const size = sizes.get(row.layer)
                    const median = size?.medianEdge ?? row.medianEdge
                    return (
                      <tr
                        key={row.layer}
                        data-layer={row.layer}
                        className={`${isSuspect ? 'is-suspect' : ''}${!canBuild ? ' is-empty' : ''}`}
                      >
                        <td className="dwg-col-check">
                          <input
                            type="checkbox"
                            checked={row.checked}
                            disabled={busy || !canBuild}
                            onChange={(e) => setChecked(index, e.target.checked)}
                            title={!canBuild ? '该层没有闭合轮廓或可串接散线' : '勾选后参与翻模'}
                          />
                        </td>
                        <td>
                          <div className="dwg-layer-name">{row.layer}</div>
                          <div className="dwg-layer-meta">
                            {row.circles > 0 ? `${row.circles} 个圆` : '无圆'}
                            {row.opens > 0 ? ` · ${row.opens} 条散线` : ''}
                          </div>
                          {isSuspect ? (
                            <div className="dwg-suspect" title={row.suspectReason ?? undefined}>
                              疑似填充图案：{row.shapes} 个轮廓尺寸几乎一致
                            </div>
                          ) : null}
                        </td>
                        <td>
                          {hasShapes ? <b>{row.shapes}</b> : canChain ? <b>散线</b> : '—'}
                          {hasShapes ? (
                            <span className="dwg-count-unit"> 个轮廓</span>
                          ) : canChain ? (
                            <span className="dwg-count-unit"> ({row.opens}条)</span>
                          ) : null}
                        </td>
                        <td>
                          {hasShapes ? (
                            <span className="dwg-size">
                              {formatNumber(layerSizeM(row, unit))} m
                              <small>
                                原始 {formatNumber(median, 2)} {unit}
                              </small>
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td>
                          <select
                            className="dwg-type"
                            value={row.type}
                            disabled={busy || !canBuild}
                            onChange={(e) => patchRow(index, { type: e.target.value as DrawingLayerType })}
                          >
                            <option value="extrude" disabled={!canBuild}>
                              挤出
                            </option>
                            <option value="pile" disabled={!hasShapes || row.circles === 0}>
                              桩（参数化）
                            </option>
                            <option value="pileCap" disabled={!canBuild}>
                              承台（参数化）
                            </option>
                            <option value="pierShaft" disabled={!canBuild}>
                              墩柱（参数化）
                            </option>
                            <option value="ignore">忽略</option>
                          </select>
                        </td>
                        <td>
                          {row.type === 'pile' ? (
                            <label className="dwg-field" title="桩长写入 component.params.length；若启用按墩标高表将按各墩桩长覆盖">
                              <input
                                type="number"
                                min={0.1}
                                step={0.5}
                                value={row.pileLength}
                                disabled={busy || !row.checked}
                                onChange={(e) =>
                                  patchRow(index, { pileLength: Math.max(0.1, Number(e.target.value) || 0.1) })
                                }
                              />
                              <span>m</span>
                            </label>
                          ) : row.type !== 'ignore' ? (
                            <label className="dwg-field">
                              <input
                                type="number"
                                step={0.1}
                                value={row.height}
                                disabled={busy || !row.checked}
                                onChange={(e) => patchRow(index, { height: Number(e.target.value) || 0 })}
                              />
                              <span>m</span>
                            </label>
                          ) : (
                            <span className="dwg-muted">—</span>
                          )}
                        </td>
                        <td>
                          {row.type === 'ignore' || !canBuild ? (
                            <span className="dwg-muted">—</span>
                          ) : (
                            <label className="dwg-field">
                              <input
                                type="number"
                                step={0.1}
                                value={row.baseY}
                                disabled={busy || !row.checked}
                                onChange={(e) => patchRow(index, { baseY: Number(e.target.value) || 0 })}
                              />
                              <span>m</span>
                            </label>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {!rows.length && <div className="cmp-empty">图里没有可用的图层。</div>}
            </div>
          </>
        ) : (
          /* 第 2 步：CAD 风格左右分栏工作台（左侧满高大画布，右侧固定 390px 操作栏，绝不遮挡图纸） */
          <div className="dwg-ws-split">
            <PierPlanPreview
              drawing={pierAnalysis.previewDrawing}
              clusters={clusters}
              specs={pierSpecs}
              activeIdx={activePierIdx}
              onSelectIdx={handleSelectPierFromMap}
              selectedShapeIds={selectedShapeIds}
              onSelectedShapeIdsChange={handleSelectedShapeIdsChange}
              shapeOverrides={shapeOverrides}
              onReverseOrder={reversePierOrder}
              focusNonce={focusNonce}
            />

            <aside className="dwg-ws-side">
              <div className="dwg-side-tabs">
                <button
                  className={`dwg-side-tab${sideTab === 'pick' ? ' is-active' : ''}`}
                  onClick={() => setSideTab('pick')}
                >
                  选参设标高
                  {selectedShapeIds.length > 0 && <em className="dwg-tab-badge">{selectedShapeIds.length}</em>}
                </button>
                <button
                  className={`dwg-side-tab${sideTab === 'piers' ? ' is-active' : ''}`}
                  onClick={() => setSideTab('piers')}
                >
                  墩位 / Excel
                  <em className="dwg-tab-badge is-dim">{clusters.length}</em>
                </button>
                <button
                  className={`dwg-side-tab${sideTab === 'settings' ? ' is-active' : ''}`}
                  onClick={() => setSideTab('settings')}
                >
                  聚墩 / 纵坡
                  {uiMode === 'grade' && <em className="dwg-tab-badge">纵坡</em>}
                </button>
              </div>

              {matchNotice && (
                <div className="dwg-side-notice">
                  <span>{matchNotice}</span>
                  <button onClick={() => setMatchNotice(null)} title="关闭提示">
                    ×
                  </button>
                </div>
              )}

              <div className="dwg-side-body">
                {sideTab === 'pick' && (
                  <>
                    {selectedShapes.length === 0 ? (
                      <div className="dwg-guide-card">
                        <b>在左侧平面图直接选取构件</b>
                        <ul>
                          <li>
                            <em>矩形</em> 左→右<b>蓝实线</b>全包才选，右→左<b>绿虚线</b>碰边即选；单击选中单个构件
                          </li>
                          <li>
                            <em>套索 / 多边形</em> 一笔或逐点贴边圈选斜桥桩群，不误选隔壁承台
                          </li>
                          <li>
                            <em>Ctrl 加选 · Shift 减选</em> 自由增删选区，也可直接点上方工具条切换
                          </li>
                          <li>
                            <em>中键 / 右键 / 空格+左键</em> 随时平移画布，滚轮缩放，<code>Esc</code> 清空
                          </li>
                        </ul>
                        {overrideCount > 0 && (
                          <div className="dwg-guide-foot">
                            <span>已单设 <b>{overrideCount}</b> 个构件（图面翠绿高亮）</span>
                            <button
                              className="dwg-mini"
                              onClick={() => {
                                setShapeOverrides({})
                                setMatchNotice('已清空全部单设参数。')
                              }}
                            >
                              清空全部单设
                            </button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <>
                        <div className="dwg-sel-card">
                          <div className="dwg-sel-head">
                            <div>
                              <b>
                                {selectedShapes.length === 1
                                  ? `${primaryShape!.layer} · #${primaryShape!.id}`
                                  : `已选中 ${selectedShapes.length} 个构件`}
                              </b>
                              <span>
                                {selectedShapes.length === 1
                                  ? `${
                                      primaryShape!.kind === 'circle' && primaryShape!.r
                                        ? `圆 Φ${(primaryShape!.r * 2).toFixed(2)} m`
                                        : `面积 ${primaryShape!.area.toFixed(1)} m²`
                                    }${primaryPier ? ` · 所属 ${primaryPierSpec?.label || primaryPier.label}` : ''}`
                                  : `跨 ${selectedLayerGroups.length} 个图层`}
                              </span>
                            </div>
                            <button className="dwg-mini" onClick={() => setSelectedShapeIds([])}>
                              清空 (Esc)
                            </button>
                          </div>

                          {/* 按图层快速「只保留」或点 × 「剔除该层」 */}
                          {selectedLayerGroups.length > 1 && (
                            <div className="dwg-filter-pills">
                              <span className="dwg-filter-label">图层筛选（点名称只留，点 × 剔除）：</span>
                              <div className="dwg-filter-row">
                                {selectedLayerGroups.map(([layer, ids]) => (
                                  <span key={layer} className="dwg-chip-pair">
                                    <button
                                      className="dwg-chip-keep"
                                      onClick={() => handleSelectedShapeIdsChange(ids, `已筛选只保留「${layer}」(${ids.length} 个)`)}
                                      title={`只保留这 ${ids.length} 个「${layer}」`}
                                    >
                                      {layer} ({ids.length})
                                    </button>
                                    <button
                                      className="dwg-chip-drop"
                                      onClick={() => {
                                        const dropSet = new Set(ids)
                                        const rest = selectedShapeIds.filter((id) => !dropSet.has(id))
                                        handleSelectedShapeIdsChange(rest, `已从选区剔除「${layer}」(${ids.length} 个)`)
                                      }}
                                      title={`从当前选区移除「${layer}」`}
                                    >
                                      ×
                                    </button>
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}

                          <div className="dwg-side-form-grid">
                            <label>
                              <span>{activeFieldLabels.base}</span>
                              <input
                                type="number"
                                step={0.1}
                                value={draftBaseY}
                                onChange={(e) => {
                                  const v = e.target.value
                                  setDraftBaseY(v)
                                  const b = Number(v)
                                  const h = Number(draftHeight)
                                  if (Number.isFinite(b) && Number.isFinite(h) && h > 0) {
                                    setDraftTopY(String(Math.round((b + h) * 1000) / 1000))
                                  }
                                }}
                              />
                            </label>
                            <label>
                              <span>{activeFieldLabels.top}</span>
                              <input
                                type="number"
                                step={0.1}
                                value={draftTopY}
                                onChange={(e) => {
                                  const v = e.target.value
                                  setDraftTopY(v)
                                  const t = Number(v)
                                  const b = Number(draftBaseY)
                                  if (Number.isFinite(t) && Number.isFinite(b) && t > b) {
                                    setDraftHeight(String(Math.round((t - b) * 1000) / 1000))
                                  }
                                }}
                              />
                            </label>
                            <label>
                              <span>{activeFieldLabels.height}</span>
                              <input
                                type="number"
                                min={0.05}
                                step={0.1}
                                value={draftHeight}
                                onChange={(e) => {
                                  const v = e.target.value
                                  setDraftHeight(v)
                                  const h = Number(v)
                                  const b = Number(draftBaseY)
                                  if (Number.isFinite(h) && h > 0 && Number.isFinite(b)) {
                                    setDraftTopY(String(Math.round((b + h) * 1000) / 1000))
                                  }
                                }}
                              />
                            </label>
                            {showSlope && (
                              <>
                                <label title="构件横向坡度百分比，如 2 表示 +2%">
                                  <span>横坡 (%)</span>
                                  <input
                                    type="number"
                                    step={0.5}
                                    value={draftCrossSlope}
                                    onChange={(e) => setDraftCrossSlope(e.target.value)}
                                  />
                                </label>
                                <label title="构件沿桥向纵向坡度百分比">
                                  <span>纵坡 (%)</span>
                                  <input
                                    type="number"
                                    step={0.5}
                                    value={draftLongSlope}
                                    onChange={(e) => setDraftLongSlope(e.target.value)}
                                  />
                                </label>
                              </>
                            )}
                            <label>
                              <span>{selectedShapes.length === 1 ? '构件名称 (选填)' : '统一备注 (选填)'}</span>
                              <input
                                value={draftNote}
                                onChange={(e) => setDraftNote(e.target.value)}
                                placeholder={showSlope ? '如 12#左幅盖梁' : '如 1#墩桩基'}
                              />
                            </label>
                          </div>

                          <button className="dwg-btn is-primary dwg-full-btn" onClick={applyDraftToSelected}>
                            {selectedShapes.length === 1 ? '应用到本构件' : `批量应用到已选 ${selectedShapes.length} 个构件`}
                          </button>

                          <div className="dwg-sel-subactions">
                            {singleLayerName && primaryPier && (
                              <button className="dwg-mini" onClick={applyDraftToSamePierLayer}>
                                同步本墩同类
                              </button>
                            )}
                            {singleLayerName && (
                              <button className="dwg-mini" onClick={applyDraftToWholeLayer}>
                                同步整层
                              </button>
                            )}
                            {selectedHasOverride && (
                              <button className="dwg-mini" onClick={clearSelectedOverrides}>
                                清除自定义
                              </button>
                            )}
                          </div>
                        </div>

                        {/* 同一批选中的构件可直接一键划定并命名为新墩位，无需重新框选 */}
                        <div className="dwg-sel-card is-pier-box">
                          <div className="dwg-sel-subhead">
                            <b>划定为自定义墩位</b>
                            <span>用当前已选的 {selectedShapes.length} 个构件组建一座墩</span>
                          </div>
                          <div className="dwg-manual-row">
                            <input
                              value={manualPierLabel}
                              onChange={(e) => setManualPierLabel(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleCreateManualPierFromSelection()
                              }}
                              placeholder="输入墩号，如 1#墩、0#台"
                            />
                            <button className="dwg-mini is-accent" onClick={handleCreateManualPierFromSelection}>
                              设为墩位
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </>
                )}

                {sideTab === 'piers' && (
                  <>
                    <div className="dwg-side-checks">
                      <label className="dwg-mini" title="勾选后按下方各墩标高咬合翻模；未勾选时仅使用第 1 步默认标高 + 图面单设">
                        <input
                          type="checkbox"
                          checked={usePierTable}
                          onChange={(e) => {
                            setUsePierTable(e.target.checked)
                            if (e.target.checked) setUiMode('interactive')
                          }}
                        />{' '}
                        启用按墩标高表
                      </label>
                      <label className="dwg-mini">
                        <input type="checkbox" checked={groupByPier} onChange={(e) => setGroupByPier(e.target.checked)} /> 按墩分子组
                      </label>
                      <label className="dwg-mini">
                        <input type="checkbox" checked={createPierLabels} onChange={(e) => setCreatePierLabels(e.target.checked)} /> 墩顶标牌
                      </label>
                    </div>

                    <div className="dwg-excel-box">
                      <textarea
                        className="dwg-excel-input"
                        rows={2}
                        value={pasteText}
                        onChange={(e) => setPasteText(e.target.value)}
                        placeholder="直接从 Excel 复制粘贴标高表（墩号 / 承台底 / 承台厚 / 墩顶 / 桩长）"
                      />
                      <div className="dwg-excel-actions">
                        <button className="dwg-mini is-accent" onClick={() => applyExcelText(pasteText)}>
                          识别填入
                        </button>
                        {parsedExcelCount > 0 && parsedExcelCount !== clusters.length && (
                          <button className="dwg-mini is-accent" onClick={alignPiersToExcelCount}>
                            按 {parsedExcelCount} 墩对齐
                          </button>
                        )}
                        <button className="dwg-mini" onClick={() => csvInputRef.current?.click()}>
                          导入 CSV
                        </button>
                        <button className="dwg-mini" onClick={fillDemoPiers}>
                          示例数据
                        </button>
                        <input
                          ref={csvInputRef}
                          type="file"
                          accept=".csv,.tsv,.txt"
                          style={{ display: 'none' }}
                          onChange={onPickCsvFile}
                        />
                      </div>
                    </div>

                    <div className="dwg-pier-cards">
                      {pierSpecs.map((sp, idx) => {
                        const cl = clusters[idx]
                        const isActive = idx === activePierIdx
                        const sourceTag =
                          cl?.labelSource === 'manual'
                            ? '手动'
                            : cl?.labelSource === 'direct'
                              ? '原图'
                              : cl?.labelSource === 'pile-vote'
                                ? '桩号'
                                : '顺序'
                        return (
                          <div
                            key={sp.pierId ?? idx}
                            ref={(el) => {
                              pierCardRefs.current[idx] = el
                            }}
                            className={`dwg-pier-card${isActive ? ' is-active' : ''}`}
                            onClick={() => setActivePierIdx(idx)}
                          >
                            <div className="dwg-pier-card-head">
                              <span className="dwg-pier-seq">#{idx + 1}</span>
                              <input
                                className="dwg-pier-name-in"
                                value={sp.label}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => patchPierSpec(idx, { label: e.target.value })}
                              />
                              <span className={`dwg-src-tag is-${cl?.labelSource ?? 'auto'}`}>{sourceTag}</span>
                              <span className="dwg-pier-span">
                                {cl?.spanFromPrevM !== null && cl?.spanFromPrevM !== undefined
                                  ? `跨 ${formatNumber(cl.spanFromPrevM, 1)}m`
                                  : '起点'}
                              </span>
                              <div className="dwg-pier-card-ops">
                                <button
                                  className="dwg-tiny-btn"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    focusPierFromCard(idx)
                                  }}
                                  title="在左侧大图放大定位此墩"
                                >
                                  定位
                                </button>
                                <button
                                  className="dwg-tiny-btn"
                                  disabled={idx === 0}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    mergeIntoPrevPier(idx)
                                  }}
                                  title="并入上一墩"
                                >
                                  ↑并
                                </button>
                                <button
                                  className="dwg-tiny-btn"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    removePierAt(idx)
                                  }}
                                  title="移出墩表"
                                >
                                  ×
                                </button>
                              </div>
                            </div>
                            <div className="dwg-pier-card-grid" onClick={(e) => e.stopPropagation()}>
                              <label>
                                <span>承台底</span>
                                <input
                                  type="number"
                                  step={0.1}
                                  value={sp.capBaseY}
                                  onChange={(e) => patchPierSpec(idx, { capBaseY: Number(e.target.value) || 0 })}
                                />
                              </label>
                              <label>
                                <span>承台厚</span>
                                <input
                                  type="number"
                                  min={0.1}
                                  step={0.1}
                                  value={sp.capHeight}
                                  onChange={(e) =>
                                    patchPierSpec(idx, { capHeight: Math.max(0.1, Number(e.target.value) || 0.1) })
                                  }
                                />
                              </label>
                              <label title="填墩顶标高将自动反算墩高">
                                <span>墩顶(选填)</span>
                                <input
                                  type="number"
                                  step={0.1}
                                  placeholder={`高${sp.pierHeight}`}
                                  value={sp.pierTopY ?? ''}
                                  onChange={(e) => {
                                    const rawVal = e.target.value.trim()
                                    if (!rawVal) {
                                      patchPierSpec(idx, { pierTopY: undefined })
                                      return
                                    }
                                    const v = Number(rawVal)
                                    if (!Number.isFinite(v)) return
                                    const computedH = Math.max(
                                      0.2,
                                      Math.round((v - (sp.capBaseY + sp.capHeight)) * 1000) / 1000
                                    )
                                    patchPierSpec(idx, { pierTopY: v, pierHeight: computedH })
                                  }}
                                />
                              </label>
                              <label>
                                <span>桩长</span>
                                <input
                                  type="number"
                                  min={0.5}
                                  step={0.5}
                                  value={sp.pileLength}
                                  onChange={(e) =>
                                    patchPierSpec(idx, {
                                      pileLength: Math.max(0.5, Number(e.target.value) || 0.5),
                                      pileBottomY: undefined,
                                    })
                                  }
                                />
                              </label>
                            </div>
                          </div>
                        )
                      })}
                      {!pierSpecs.length && <div className="cmp-empty">请先在第 1 步勾选要翻模的图层。</div>}
                    </div>
                  </>
                )}

                {sideTab === 'settings' && (
                  <>
                    <div className="dwg-sel-card">
                      <div className="dwg-sel-subhead">
                        <b>自动聚墩识别微调</b>
                        <span>
                          当前识别 {clusters.length} 座墩
                          {pierAnalysis.anchorSummary ? `（${pierAnalysis.anchorSummary}）` : ''}
                        </span>
                      </div>
                      <div className="dwg-side-checks">
                        <label className="dwg-mini">
                          <input
                            type="checkbox"
                            checked={mergeTwinDecks}
                            onChange={(e) => setMergeTwinDecks(e.target.checked)}
                          />{' '}
                          合并左右幅
                        </label>
                        <label className="dwg-mini">
                          <input
                            type="checkbox"
                            checked={normalizeToZero}
                            onChange={(e) => setNormalizeToZero(e.target.checked)}
                          />{' '}
                          海拔自动归零
                        </label>
                      </div>
                      <div className="dwg-side-form-grid">
                        <label>
                          <span>纵向聚墩容差 (m)</span>
                          <input
                            type="number"
                            min={2}
                            max={40}
                            step={1}
                            value={pierRadius}
                            onChange={(e) => setPierRadius(Math.max(2, Number(e.target.value) || 8))}
                          />
                        </label>
                        {mergeTwinDecks && (
                          <label>
                            <span>左右幅宽容差 (m)</span>
                            <input
                              type="number"
                              min={8}
                              max={80}
                              step={2}
                              value={transverseRadius}
                              onChange={(e) => setTransverseRadius(Math.max(8, Number(e.target.value) || 32))}
                            />
                          </label>
                        )}
                        <label title="已知全桥确切墩数（如 25）时填入，引擎按桥跨间距精确凝聚">
                          <span>目标墩数 (留空自动)</span>
                          <input
                            type="number"
                            min={1}
                            max={500}
                            step={1}
                            placeholder="自动"
                            value={targetPierCount}
                            onChange={(e) => {
                              const rawVal = e.target.value.trim()
                              if (!rawVal) {
                                setTargetPierCount('')
                                return
                              }
                              const n = Math.floor(Number(rawVal))
                              setTargetPierCount(Number.isFinite(n) && n >= 1 ? n : '')
                            }}
                          />
                        </label>
                      </div>
                      <button className="dwg-mini" onClick={reversePierOrder} disabled={clusters.length <= 1}>
                        ⇄ 反转起终点顺序
                      </button>
                    </div>

                    <div className="dwg-sel-card">
                      <div className="dwg-sel-subhead">
                        <b>全桥沿线纵坡起伏</b>
                        <span>桥轴线估算总长 {formatNumber(pierAnalysis.axis.length, 1)} m</span>
                      </div>
                      <label className="dwg-mini">
                        <input
                          type="checkbox"
                          checked={uiMode === 'grade'}
                          onChange={(e) => setUiMode(e.target.checked ? 'grade' : 'interactive')}
                        />{' '}
                        启用沿线纵坡插值（替代按墩标高表）
                      </label>
                      {uiMode === 'grade' && (
                        <>
                          <div className="dwg-side-form-grid">
                            <label>
                              <span>起点标高 (m)</span>
                              <input
                                type="number"
                                step={0.5}
                                value={slopeStartY}
                                onChange={(e) => setSlopeStartY(Number(e.target.value) || 0)}
                              />
                            </label>
                            <label>
                              <span>纵坡 (%)</span>
                              <input
                                type="number"
                                step={0.5}
                                value={slopePct}
                                onChange={(e) => setSlopePct(Number(e.target.value) || 0)}
                              />
                            </label>
                          </div>
                          <div className="dwg-sel-subactions">
                            <button className="dwg-mini is-accent" onClick={applySlopeGenerator}>
                              生成起终点
                            </button>
                            <button className="dwg-mini" onClick={addGradePoint}>
                              + 添加变坡点
                            </button>
                          </div>
                          <div className="dwg-grade-list">
                            {gradePoints.map((pt, idx) => (
                              <div key={idx} className="dwg-grade-row">
                                <input
                                  value={pt.label ?? ''}
                                  onChange={(e) => patchGradePoint(idx, { label: e.target.value })}
                                  placeholder={`点${idx + 1}`}
                                />
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  step={5}
                                  value={Math.round(pt.ratio * 100)}
                                  onChange={(e) =>
                                    patchGradePoint(idx, {
                                      ratio: Math.min(1, Math.max(0, (Number(e.target.value) || 0) / 100)),
                                    })
                                  }
                                  title="沿桥轴线百分比位置"
                                />
                                <span>%</span>
                                <input
                                  type="number"
                                  step={0.1}
                                  value={pt.elevation}
                                  onChange={(e) => patchGradePoint(idx, { elevation: Number(e.target.value) || 0 })}
                                  title="基准标高 (m)"
                                />
                                <span>m</span>
                                <button
                                  className="dwg-tiny-btn"
                                  disabled={gradePoints.length <= 2}
                                  onClick={() => removeGradePoint(idx)}
                                >
                                  ×
                                </button>
                              </div>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            </aside>
          </div>
        )}

        <div className="dwg-foot">
          <div className="dwg-summary">
            <span>
              已选 <b>{selected.length}</b> / {rows.length} 层，预计 <b>{estimate}</b> 个构件 · 标高：<b>{modeLabel}</b>
            </span>
            <span className="dwg-summary-sub">
              当前单位 {unitLabel(unit)} · 同墩垫层/桩/承台/墩柱自动咬合 · 一次事务，Ctrl+Z 整批撤销
            </span>
          </div>
          <div className="dwg-actions">
            {error && <span className="dwg-error">{error}</span>}
            {stepTab === 'layers' && (
              <button className="dwg-btn" onClick={() => setStepTab('elevation')} disabled={busy}>
                墩位与标高…
              </button>
            )}
            <button className="dwg-btn" onClick={onClose} disabled={busy}>
              取消
            </button>
            <button className="dwg-btn is-primary" onClick={submit} disabled={busy || !selected.length}>
              {busy ? '正在翻模…' : `开始翻模${estimate ? `（${estimate}）` : ''}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function specsByIndex(specs: readonly PierElevationSpec[], idx: number): PierElevationSpec | null {
  return specs[idx] ?? null
}
