/**
 * @bimvz/viewport —— B 线的渲染与交互层。
 * 对外只暴露适配器、外壳、几何转换与类型。
 */

export * from './contract'
export { ThreeRenderAdapter } from './adapter'
export { OrbitRig } from './orbit-rig'
export { ViewportSurface, captureSizeFor } from './surface'
export { makeBoxData, makePlaneData, toBufferGeometry, composeMatrix } from './geometry'
