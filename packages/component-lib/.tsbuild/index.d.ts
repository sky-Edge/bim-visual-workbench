/**
 * @bimvz/component-lib —— 参数化构件生成。
 * 全部纯函数：参数进，GeometryData 出，不持有场景状态。
 */
export { GeoBuilder } from './builder.js';
export * from './primitives.js';
export * from './components-lower.js';
export * from './components-upper.js';
export * from './components-misc.js';
import type { ComponentKind, GeometryData } from '@bimvz/core-types';
export declare function isRegisteredKind(kind: string): kind is ComponentKind;
/** 按构件类别生成几何 */
export declare function buildComponent(kind: ComponentKind, params: Record<string, unknown>): GeometryData;
//# sourceMappingURL=index.d.ts.map