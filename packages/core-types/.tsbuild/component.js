/**
 * 参数化构件的类别清单。
 *
 * 十二种基础体是"几何原语"，二十五种工程构件是"行业语义"。
 * 两者都只是标签 + 参数字典，具体怎么生成几何是 C3 的事，
 * 这里只保证类型层面认得出来。
 */
const PRIMITIVE_KINDS = new Set([
    'box',
    'cylinder',
    'cone',
    'sphere',
    'capsule',
    'torus',
    'plane',
    'disc',
    'wedge',
    'pyramid',
    'prism',
    'tube',
]);
const ENGINEERING_KINDS = new Set([
    'pile',
    'pileCap',
    'pierShaft',
    'pierCap',
    'abutment',
    'footing',
    'bearing',
    'boxGirder',
    'tGirder',
    'slab',
    'deckPavement',
    'expansionJoint',
    'parapet',
    'retainingWall',
    'slope',
    'drainage',
    'culvert',
    'siteFence',
    'siteOffice',
    'temporaryRoad',
    'gantryCrane',
    'launchingGantry',
    'column',
    'wall',
    'beam',
]);
export function isPrimitiveKind(k) {
    return PRIMITIVE_KINDS.has(k);
}
export function isEngineeringKind(k) {
    return ENGINEERING_KINDS.has(k);
}
export function isComponentKind(k) {
    return PRIMITIVE_KINDS.has(k) || ENGINEERING_KINDS.has(k);
}
//# sourceMappingURL=component.js.map