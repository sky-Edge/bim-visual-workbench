/**
 * @bimvz/component-lib —— 参数化构件生成。
 * 全部纯函数：参数进，GeometryData 出，不持有场景状态。
 */
export { GeoBuilder } from './builder.js';
export * from './primitives.js';
export * from './components-lower.js';
export * from './components-upper.js';
export * from './components-misc.js';
import { makeBox, makeCylinder, makeCone, makeSphere, makeCapsule, makeTorus, makePlane, makeDisc, makeWedge, makePyramid, makePrism, makeTube, } from './primitives.js';
import { makePile, makePileCap, makePierShaft, makePierCap, makeAbutment, makeFooting, makeBearing, } from './components-lower.js';
import { makeBoxGirder, makeTGirder, makeSlab, makeDeckPavement, makeExpansionJoint, } from './components-upper.js';
import { makeParapet, makeRetainingWall, makeSlope, makeDrainage, makeCulvert, makeSiteFence, makeSiteOffice, makeTemporaryRoad, makeGantryCrane, makeLaunchingGantry, makeColumn, makeWall, makeBeam, } from './components-misc.js';
/** 构件类别到生成函数的统一入口，sceneApi 用这个按 component 出几何 */
const REGISTRY = {
    box: (p) => makeBox(p),
    cylinder: (p) => makeCylinder(p),
    cone: (p) => makeCone(p),
    sphere: (p) => makeSphere(p),
    capsule: (p) => makeCapsule(p),
    torus: (p) => makeTorus(p),
    plane: (p) => makePlane(p),
    disc: (p) => makeDisc(p),
    wedge: (p) => makeWedge(p),
    pyramid: (p) => makePyramid(p),
    prism: (p) => makePrism(p),
    tube: (p) => makeTube(p),
    pile: (p) => makePile(p),
    pileCap: (p) => makePileCap(p),
    pierShaft: (p) => makePierShaft(p),
    pierCap: (p) => makePierCap(p),
    abutment: (p) => makeAbutment(p),
    footing: (p) => makeFooting(p),
    bearing: (p) => makeBearing(p),
    boxGirder: (p) => makeBoxGirder(p),
    tGirder: (p) => makeTGirder(p),
    slab: (p) => makeSlab(p),
    deckPavement: (p) => makeDeckPavement(p),
    expansionJoint: (p) => makeExpansionJoint(p),
    parapet: (p) => makeParapet(p),
    retainingWall: (p) => makeRetainingWall(p),
    slope: (p) => makeSlope(p),
    drainage: (p) => makeDrainage(p),
    culvert: (p) => makeCulvert(p),
    siteFence: (p) => makeSiteFence(p),
    siteOffice: (p) => makeSiteOffice(p),
    temporaryRoad: (p) => makeTemporaryRoad(p),
    gantryCrane: (p) => makeGantryCrane(p),
    launchingGantry: (p) => makeLaunchingGantry(p),
    column: (p) => makeColumn(p),
    wall: (p) => makeWall(p),
    beam: (p) => makeBeam(p),
};
export function isRegisteredKind(kind) {
    return kind in REGISTRY;
}
/** 按构件类别生成几何 */
export function buildComponent(kind, params) {
    const fn = REGISTRY[kind];
    if (!fn)
        throw new Error(`未注册的构件类别：${kind}`);
    return fn(params ?? {});
}
//# sourceMappingURL=index.js.map