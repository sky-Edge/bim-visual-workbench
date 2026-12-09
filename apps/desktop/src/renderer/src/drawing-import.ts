/**
 * A1 图纸翻模的 B 侧接线。
 *
 * 主进程只负责选文件 + 读字节；解析、单位归一、散线串接、带洞识别、聚墩标高解析、建场景全部在渲染进程。
 * 链路：readDrawing → normalizeUnits → dropLayers → (chainOpens) → (groupHoles) → recenterDrawing → buildScene。
 */

import {
  UNIT_SCALE,
  buildScene,
  chainOpens,
  clusterPiers,
  createGradeElevationResolver,
  createPierElevationResolver,
  defaultPlans,
  detectHatchLayers,
  dropLayers,
  fitBridgeAxis,
  groupHoles,
  guessStructuralRole,
  layerSizes,
  normalizeUnits,
  pierShaftComponent,
  pileCapComponent,
  readDrawing,
  recenterDrawing,
  shapeCenter,
  type BridgeAxis,
  type ClusterPiersResult,
  type Drawing,
  type GradeControlPoint,
  type HatchSuspect,
  type LayerPlan,
  type MassingResult,
  type PierCluster,
  type PierElevationSpec,
  type ShapeParamOverride,
  type StructuralRole,
  type UnitChoice,
} from '@bimvz/plugin-dwg'

import { sceneApi } from './scene'

export type DrawingLayerType = 'pile' | 'pileCap' | 'pierShaft' | 'extrude' | 'ignore'
export type DrawingElevationMode = 'uniform' | 'grade' | 'pierTable'

/** 图纸导入对话框里一行 = 一个原始图层 */
export interface DrawingLayerRow {
  layer: string
  /** 闭合轮廓/圆/填充边界数（原始图纸单位或串接后） */
  shapes: number
  /** 未闭合散线数 */
  opens: number
  circles: number
  /** 等效边长中位数（原始图纸单位）；没有轮廓时为 0 */
  medianEdge: number
  suspectReason: string | null
  checked: boolean
  type: DrawingLayerType
  /** 挤出/构件高度，米 */
  height: number
  /** 桩长，米；仅 type=pile 使用 */
  pileLength: number
  /** 底面标高，米 */
  baseY: number
}

export interface DrawingImportOptions {
  /** 是否自动将同层散线按端点容差串接成闭合轮廓 */
  enableChain: boolean
  /** 是否自动识别同层内洞轮廓（空心涵洞/箱体） */
  enableHoles: boolean
  /** 是否将本次翻模构件收入一个新建编组 */
  groupResult: boolean
  /** 标高模式：整层统一 / 沿线纵坡 / 按墩标高表 */
  elevationMode: DrawingElevationMode
  /** 是否以最低标高归零（相对标高，绝对标高仍记在 userData.absoluteBaseY） */
  normalizeElevationToZero: boolean
  /** 按墩标高模式下是否在翻模总组下按墩号自动建子组 */
  groupByPier: boolean
  /** 按墩标高模式下是否在每座墩顶生成「墩号 + 标高」三维核对标注 */
  createPierLabels?: boolean
  /** 纵向断面容差（沿桥轴线方向，米） */
  pierRadius: number
  /** 横向幅宽容差（垂直桥轴线方向，米） */
  transverseRadius?: number
  /** 是否合并同一跨断面的左右幅 */
  mergeTwinDecks?: boolean
  /** 可选目标墩数（如按 Excel 行数强制精确凝聚） */
  targetPierCount?: number
  /** 沿线纵坡控制点（elevationMode === 'grade'） */
  gradePoints?: GradeControlPoint[]
  /** 对话框最终确认的墩位聚类（保留用户手动合并/移出结果） */
  pierClusters?: PierCluster[]
  /** 逐墩标高配置（elevationMode === 'pierTable'） */
  pierSpecs?: PierElevationSpec[]
  /** 可视化平面图点选单个构件填写的精细覆写参数（按 DrawShape.id 索引，优先级最高） */
  shapeOverrides?: Record<number, ShapeParamOverride>
}

export interface DrawingSession {
  fileName: string
  path: string
  raw: Drawing
}

export interface DrawingImportExecution {
  result: MassingResult
  /** ObjectId 转成界面用的 string */
  objects: string[]
  /** 编组对象 id（若开启编组） */
  groupId?: string
  /** 按墩建子组数量 */
  pierGroupCount: number
  /** 散线串接新形成的轮廓数 */
  chainedTotal: number
  /** 相对标高归零减去的基准海拔（米） */
  datumOffset: number
}

/** 弹主进程选文件框，再在渲染进程解析字节 */
export async function pickDrawing(): Promise<DrawingSession | null> {
  const picked = await window.bimvz.openDrawingDialog()
  if (!picked.ok) {
    if (picked.canceled) return null
    throw new Error(picked.error ?? '打开图纸失败')
  }
  if (!picked.data || !picked.name) throw new Error('主进程没有返回图纸字节')
  const raw = await readDrawing({ name: picked.name, data: picked.data })
  return { fileName: picked.name, path: picked.path ?? picked.name, raw }
}

/**
 * 解析后生成默认图层行。
 * 疑似填充层不勾并标灰；没有闭合轮廓的注释层也不勾（若有散线则允许启用串接后翻模）。
 */
export function defaultDrawingRows(raw: Drawing): DrawingLayerRow[] {
  const defaults = new Map(defaultPlans(normalizeUnits(raw, raw.guess.unit)).map((p) => [p.layer, p]))
  const suspects = new Map(detectHatchLayers(raw).map((s) => [s.layer, s]))
  const sizes = new Map(layerSizes(raw).map((s) => [s.layer, s]))
  const opensByLayer = new Map<string, number>()
  for (const o of raw.opens) {
    opensByLayer.set(o.layer, (opensByLayer.get(o.layer) ?? 0) + 1)
  }

  return raw.layers.map((layer) => {
    const plan = defaults.get(layer.name)
    const suspect = suspects.get(layer.name)
    const size = sizes.get(layer.name)
    const shapes = size?.count ?? layer.closedPolys + layer.circles
    const opens = opensByLayer.get(layer.name) ?? 0
    const hasShapes = shapes > 0

    let type: DrawingLayerType
    if (suspect) type = 'ignore'
    else if (plan?.component?.kind === 'pile' && layer.circles > 0) type = 'pile'
    else if (!plan?.ignore && hasShapes && /承台/.test(layer.name) && !/垫层/.test(layer.name)) type = 'pileCap'
    else if (!plan?.ignore && hasShapes && /墩柱$|墩身/.test(layer.name)) type = 'pierShaft'
    else if (plan?.ignore || !hasShapes) type = 'ignore'
    else type = 'extrude'

    const checked = !suspect && !plan?.ignore && hasShapes && type !== 'ignore'

    return {
      layer: layer.name,
      shapes,
      opens,
      circles: layer.circles,
      medianEdge: size?.medianEdge ?? 0,
      suspectReason: suspect?.reason ?? null,
      checked,
      type,
      height: plan?.height ?? 1,
      pileLength: 12,
      baseY: plan?.baseY ?? 0,
    }
  })
}

/** 把一行图层的尺寸换算成米，给表格显示 */
export function layerSizeM(row: DrawingLayerRow, unit: UnitChoice): number {
  return row.medianEdge * UNIT_SCALE[unit]
}

/** 一行是否是“会被翻出来”的状态（启用散线串接时，含散线层也允许勾选） */
export function rowBuilds(row: DrawingLayerRow, enableChain = false): boolean {
  const hasGeom = row.shapes > 0 || (enableChain && row.opens >= 3)
  return row.checked && row.type !== 'ignore' && hasGeom
}

/**
 * 预处理图纸（归一单位 + 剔除未勾层 + 可选串接 + 可选内洞），
 * 供对话框聚墩预览与正式翻模复用，确保 shape.id 与顺序完全一致。
 */
function prepareWorkingDrawing(
  raw: Drawing,
  unit: UnitChoice,
  rows: DrawingLayerRow[],
  enableChain: boolean,
  enableHoles: boolean
): { working: Drawing; chainedTotal: number } {
  let working = normalizeUnits(raw, unit)
  const ignored = rows.filter((row) => !rowBuilds(row, enableChain)).map((row) => row.layer)
  working = dropLayers(working, ignored)

  let chainedTotal = 0
  if (enableChain && working.opens.length > 0) {
    const chained = chainOpens(working, { tolerance: 0.05 })
    working = chained.drawing
    chainedTotal = chained.chainedTotal
  }
  if (enableHoles) {
    working = groupHoles(working)
  }
  return { working, chainedTotal }
}

/** 从图层默认参数推算各结构角色的默认厚度/高度，用于初始化按墩标高表 */
export function defaultPierDimsFromRows(rows: readonly DrawingLayerRow[]): {
  capBaseY: number
  capHeight: number
  pierHeight: number
  pileLength: number
  cushionHeight: number
} {
  const cap = rows.find((r) => guessStructuralRole(r.layer, r.type) === 'pileCap')
  const pier = rows.find((r) => guessStructuralRole(r.layer, r.type) === 'pierShaft')
  const pile = rows.find((r) => guessStructuralRole(r.layer, r.type) === 'pile')
  const cushion = rows.find((r) => guessStructuralRole(r.layer, r.type) === 'cushion')
  return {
    capBaseY: cap?.baseY ?? 0,
    capHeight: cap?.height ?? 2,
    pierHeight: pier?.height ?? 6,
    pileLength: pile?.pileLength ?? 12,
    cushionHeight: cushion?.height ?? 0.2,
  }
}

/** 构造图层角色映射表，让聚墩引擎准确识别承台/墩柱主体锚点 */
function layerRolesFromRows(rows: readonly DrawingLayerRow[]): Record<string, StructuralRole> {
  const out: Record<string, StructuralRole> = {}
  for (const r of rows) {
    out[r.layer] = guessStructuralRole(r.layer, r.type)
  }
  return out
}

/** 供对话框实时聚墩预览（同时返回已归一到米的预览图纸，用于 2D 平面图核对） */
export function analyzePiersForDialog(
  raw: Drawing,
  unit: UnitChoice,
  rows: DrawingLayerRow[],
  enableChain: boolean,
  enableHoles: boolean,
  opts: {
    longitudinalRadius: number
    transverseRadius: number
    mergeTwinDecks: boolean
    targetPierCount?: number
  }
): ClusterPiersResult & { previewDrawing: Drawing } {
  const { working } = prepareWorkingDrawing(raw, unit, rows, enableChain, enableHoles)
  const result = clusterPiers(working, {
    longitudinalRadius: opts.longitudinalRadius,
    transverseRadius: opts.transverseRadius,
    mergeTwinDecks: opts.mergeTwinDecks,
    ...(opts.targetPierCount && opts.targetPierCount > 0 ? { targetPierCount: opts.targetPierCount } : {}),
    layerRoles: layerRolesFromRows(rows),
  })
  return { ...result, previewDrawing: working }
}

/** 把界面行组装成 A1 的 LayerPlan */
function plansFromRows(drawing: Drawing, rows: DrawingLayerRow[], enableChain: boolean): LayerPlan[] {
  const defaults = new Map(defaultPlans(drawing).map((p) => [p.layer, p]))

  return rows.map((row) => {
    if (!rowBuilds(row, enableChain)) return { layer: row.layer, ignore: true }
    const role = guessStructuralRole(row.layer, row.type)

    if (row.type === 'pile' && row.circles > 0) {
      const baseParams = defaults.get(row.layer)?.component?.params
      return {
        layer: row.layer,
        baseY: row.baseY,
        role,
        component: {
          kind: 'pile',
          params: (shape) => {
            const params = baseParams?.(shape) ?? {
              diameter: Math.round(Math.max(0.3, (shape.r ?? 0.75) * 2) * 20) / 20,
            }
            return { ...params, length: row.pileLength }
          },
        },
      }
    }

    if (row.type === 'pileCap') {
      return {
        layer: row.layer,
        height: row.height,
        baseY: row.baseY,
        role,
        component: pileCapComponent(row.height),
      }
    }

    if (row.type === 'pierShaft') {
      return {
        layer: row.layer,
        height: row.height,
        baseY: row.baseY,
        role,
        component: pierShaftComponent(row.height),
      }
    }

    return { layer: row.layer, height: row.height, baseY: row.baseY, role }
  })
}

/**
 * 执行一次翻模。整批在 buildScene 的单个 transaction 里完成，界面只需 reload 一次。
 */
export function executeDrawingImport(
  raw: Drawing,
  unit: UnitChoice,
  rows: DrawingLayerRow[],
  options: DrawingImportOptions = {
    enableChain: true,
    enableHoles: true,
    groupResult: true,
    elevationMode: 'uniform',
    normalizeElevationToZero: true,
    groupByPier: true,
    pierRadius: 12,
  }
): DrawingImportExecution {
  const { working, chainedTotal } = prepareWorkingDrawing(
    raw,
    unit,
    rows,
    options.enableChain,
    options.enableHoles
  )
  const plans = plansFromRows(working, rows, options.enableChain)
  const recentered = recenterDrawing(working)

  let resolveElevation: ReturnType<typeof createPierElevationResolver>['resolver'] | undefined
  let datumOffset = 0
  let groupByPier = false

  if (options.elevationMode === 'pierTable' && options.pierSpecs?.length) {
    const clusters =
      options.pierClusters && options.pierClusters.length > 0
        ? options.pierClusters
        : clusterPiers(recentered.drawing, {
            longitudinalRadius: options.pierRadius,
            transverseRadius: options.transverseRadius ?? 32,
            mergeTwinDecks: options.mergeTwinDecks !== false,
            ...(options.targetPierCount && options.targetPierCount > 0
              ? { targetPierCount: options.targetPierCount }
              : {}),
            layerRoles: layerRolesFromRows(rows),
          }).clusters
    const built = createPierElevationResolver(clusters, options.pierSpecs, {
      normalizeToZero: options.normalizeElevationToZero,
    })
    resolveElevation = built.resolver
    datumOffset = built.datumOffset
    groupByPier = options.groupByPier
  } else if (options.elevationMode === 'grade' && options.gradePoints?.length) {
    const axis = fitBridgeAxis(recentered.drawing.shapes.map(shapeCenter))
    const built = createGradeElevationResolver(axis, options.gradePoints, {
      normalizeToZero: options.normalizeElevationToZero,
    })
    resolveElevation = built.resolver
    datumOffset = built.datumOffset
  }

  if (
    datumOffset === 0 &&
    options.normalizeElevationToZero &&
    options.shapeOverrides &&
    Object.keys(options.shapeOverrides).length > 0
  ) {
    const baseYs = Object.values(options.shapeOverrides)
      .map((ov) => ov.baseY)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    if (baseYs.length > 0) {
      const minY = Math.min(...baseYs)
      // 仅当用户输入的是典型绝对海拔（> 20 m）时自动归零，避免把 0~10 m 相对标高误偏移
      if (minY > 20) datumOffset = minY
    }
  }

  const result = buildScene(sceneApi, recentered.drawing, {
    layers: plans,
    origin: recentered.origin,
    unmapped: 'ignore',
    ...(options.groupResult ? { groupName: `翻模 · ${raw.fileName}` } : {}),
    ...(resolveElevation ? { resolveElevation } : {}),
    groupByPier,
    createPierLabels: options.elevationMode === 'pierTable' && options.createPierLabels !== false,
    ...(options.shapeOverrides && Object.keys(options.shapeOverrides).length > 0
      ? { shapeOverrides: options.shapeOverrides, datumOffset }
      : {}),
  })

  return {
    result,
    objects: result.objects.map((id) => String(id)),
    ...(result.groupId ? { groupId: String(result.groupId) } : {}),
    pierGroupCount: Object.keys(result.pierGroupIds ?? {}).length,
    chainedTotal,
    datumOffset,
  }
}

export type {
  BridgeAxis,
  ClusterPiersResult,
  HatchSuspect,
  MassingResult,
  PierCluster,
  PierElevationSpec,
  GradeControlPoint,
  ShapeParamOverride,
}
