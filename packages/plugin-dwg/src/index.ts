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
  type HatchSuspect,
} from './prepare.js'

/* 几何 */
export { triangulate, signedArea, cleanRing } from './triangulate.js'
export { extrudeShape, type ExtrudeOptions } from './extrude.js'

/* 场景构建 */
export {
  buildScene,
  defaultPlans,
  layerSizes,
  type LayerPlan,
  type MassingPlan,
  type MassingResult,
  type MassingIssue,
} from './build.js'
