/**
 * @bimvz/plugin-dwg —— A1 图纸翻模。
 *
 * 链路：readDrawing → normalizeUnits → dropLayers → recenterDrawing → buildScene
 * 每一步都是纯函数（除了 buildScene 要 SceneApi），中间结果可以随便看、随便改。
 */

/* 解析 */
export { readDrawing, type DrawingInput, type ParseStage } from './parse.js'

/* 类型 */
export type {
  Drawing,
  DrawShape,
  DrawOpen,
  DrawText,
  LayerStat,
  Pt,
  UnitChoice,
} from './types.js'
export { UNIT_SCALE } from './types.js'

/* 单位 */
export { normalizeUnits, unitOptions } from './units.js'

/* 预处理 */
export {
  recenterDrawing,
  detectHatchLayers,
  dropLayers,
  keepLayers,
  clipToRect,
  groupHoles,
  type HatchSuspect,
} from './prepare.js'

/* 散线串接 */
export { chainOpens, type ChainOptions, type ChainResult } from './chain.js'

/* 几何 */
export { triangulate, triangulateWithHoles, pointInPolygon, signedArea, cleanRing } from './triangulate.js'
export { extrudeShape, type ExtrudeOptions } from './extrude.js'

/* 变标高（聚墩 / 标高表 / 纵坡插值） */
export {
  clusterPiers,
  createManualPierCluster,
  mergePierClusters,
  reversePierClusters,
  supportsSlopeForRole,
  fitBridgeAxis,
  projectOnAxis,
  parseElevationTable,
  normalizePierKey,
  matchElevationRows,
  evaluateGradeProfile,
  gradePointsFromSlope,
  createPierElevationResolver,
  createGradeElevationResolver,
  guessStructuralRole,
  shapeCenter,
  slopeRotationQuat,
  type ClusterPiersOptions,
  type ClusterPiersResult,
  type PierLabelSource,
  type ShapeParamOverride,
  type StructuralRole,
  type PierCluster,
  type PierElevationSpec,
  type ParsedElevationRow,
  type MatchElevationResult,
  type GradeControlPoint,
  type BridgeAxis,
  type ResolvedShapeElevation,
  type ShapeElevationResolver,
} from './elevation.js'

/* 2D CAD 选区（窗选 / 交叉选 / 套索 / 多边形 / Ctrl-Shift 加减） */
export {
  selectShapesByRect,
  selectShapesByPolygon,
  applySelectionOp,
  suggestPierLabelFromShapes,
  segmentsIntersect,
  type SelectionBoolOp,
} from './selection.js'

/* 场景构建 */
export {
  buildScene,
  defaultPlans,
  layerSizes,
  fitOrientedBox,
  pileCapComponent,
  pierShaftComponent,
  snapDim,
  yawQuat,
  type OrientedBox2D,
  type LayerPlan,
  type MassingPlan,
  type MassingResult,
  type MassingIssue,
} from './build.js'
