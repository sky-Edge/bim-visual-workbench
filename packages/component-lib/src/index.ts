/**
 * @bimvz/component-lib —— 参数化构件生成。
 * 全部纯函数：参数进，GeometryData 出，不持有场景状态。
 */

export { GeoBuilder, filletPolygon2D, type Axis3 } from './builder.js'

export * from './primitives.js'
export * from './components-lower.js'
export * from './components-upper.js'
export * from './components-misc.js'
export * from './equipment-parts.js'
export * from './equipment/index.js'
export {
  EQUIPMENT_PART_KIND_LIST,
  isEquipmentPartKind,
  type EquipmentPartKind,
} from '@bimvz/core-types'

import type { ComponentKind, GeometryData } from '@bimvz/core-types'
import {
  makeBox, makeCylinder, makeCone, makeSphere, makeCapsule, makeTorus,
  makePlane, makeDisc, makeWedge, makePyramid, makePrism, makeTube,
} from './primitives.js'
import {
  makePile, makePileCap, makePierShaft, makePierCap, makeAbutment, makeFooting, makeBearing,
} from './components-lower.js'
import {
  makeBoxGirder, makeTGirder, makeSlab, makeDeckPavement, makeExpansionJoint,
} from './components-upper.js'
import {
  makeParapet, makeRetainingWall, makeSlope, makeDrainage, makeCulvert,
  makeSiteFence, makeSiteOffice, makeTemporaryRoad, makeGantryCrane, makeLaunchingGantry,
  makeColumn, makeWall, makeBeam,
} from './components-misc.js'
import {
  makeRoundedBox, makeChamferCylinder, makeTireWheel, makeCrawlerTrack, makeCabShell,
  makeCurvedCounterweight, makeMixerDrum, makeExcavatorBucket, makeTaperedBoom, makeCurvedHood,
} from './equipment-parts.js'

/** 构件类别到生成函数的统一入口，sceneApi 用这个按 component 出几何 */
const REGISTRY: Record<ComponentKind, (params: Record<string, unknown>) => GeometryData> = {
  box: (p) => makeBox(p as never),
  cylinder: (p) => makeCylinder(p as never),
  cone: (p) => makeCone(p as never),
  sphere: (p) => makeSphere(p as never),
  capsule: (p) => makeCapsule(p as never),
  torus: (p) => makeTorus(p as never),
  plane: (p) => makePlane(p as never),
  disc: (p) => makeDisc(p as never),
  wedge: (p) => makeWedge(p as never),
  pyramid: (p) => makePyramid(p as never),
  prism: (p) => makePrism(p as never),
  tube: (p) => makeTube(p as never),
  pile: (p) => makePile(p as never),
  pileCap: (p) => makePileCap(p as never),
  pierShaft: (p) => makePierShaft(p as never),
  pierCap: (p) => makePierCap(p as never),
  abutment: (p) => makeAbutment(p as never),
  footing: (p) => makeFooting(p as never),
  bearing: (p) => makeBearing(p as never),
  boxGirder: (p) => makeBoxGirder(p as never),
  tGirder: (p) => makeTGirder(p as never),
  slab: (p) => makeSlab(p as never),
  deckPavement: (p) => makeDeckPavement(p as never),
  expansionJoint: (p) => makeExpansionJoint(p as never),
  parapet: (p) => makeParapet(p as never),
  retainingWall: (p) => makeRetainingWall(p as never),
  slope: (p) => makeSlope(p as never),
  drainage: (p) => makeDrainage(p as never),
  culvert: (p) => makeCulvert(p as never),
  siteFence: (p) => makeSiteFence(p as never),
  siteOffice: (p) => makeSiteOffice(p as never),
  temporaryRoad: (p) => makeTemporaryRoad(p as never),
  gantryCrane: (p) => makeGantryCrane(p as never),
  launchingGantry: (p) => makeLaunchingGantry(p as never),
  column: (p) => makeColumn(p as never),
  wall: (p) => makeWall(p as never),
  beam: (p) => makeBeam(p as never),
  roundedBox: (p) => makeRoundedBox(p as never),
  chamferCylinder: (p) => makeChamferCylinder(p as never),
  tireWheel: (p) => makeTireWheel(p as never),
  crawlerTrack: (p) => makeCrawlerTrack(p as never),
  cabShell: (p) => makeCabShell(p as never),
  curvedCounterweight: (p) => makeCurvedCounterweight(p as never),
  mixerDrum: (p) => makeMixerDrum(p as never),
  excavatorBucket: (p) => makeExcavatorBucket(p as never),
  taperedBoom: (p) => makeTaperedBoom(p as never),
  curvedHood: (p) => makeCurvedHood(p as never),
}

export function isRegisteredKind(kind: string): kind is ComponentKind {
  return kind in REGISTRY
}

/** 按构件类别生成几何 */
export function buildComponent(kind: ComponentKind, params: Record<string, unknown>): GeometryData {
  const fn = REGISTRY[kind]
  if (!fn) throw new Error(`未注册的构件类别：${kind}`)
  return fn(params ?? {})
}
