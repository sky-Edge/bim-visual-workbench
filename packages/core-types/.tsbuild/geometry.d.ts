/**
 * 几何数据：场景里所有可见形状的统一表示。
 *
 * 硬约束：这里不出现任何 Three.js 类型。引擎只生产数据，B 线负责把它转成
 * BufferGeometry。好处是几何可以在 Node 里算、在单测里断言、在插件沙箱里传递，
 * 都不需要 WebGL 上下文。
 */
import { boundsCenter, boundsSize, type Bounds3, type Vec3 } from './math.js';
export interface GeometryData {
    /** 顶点坐标，每 3 个数一个点 */
    positions: Float32Array;
    /** 三角面索引，每 3 个索引一个面 */
    indices: Uint32Array;
    /** 顶点法线，每 3 个数一个 */
    normals: Float32Array;
    /** 纹理坐标，每 2 个数一个 */
    uvs: Float32Array;
    /** 轴对齐包围盒，生成时算好，避免下游反复遍历 */
    bounds: Bounds3;
}
/** 顶点数 */
export declare function vertexCount(g: GeometryData): number;
/** 三角面数 */
export declare function triangleCount(g: GeometryData): number;
/** 从 position 数组直接算包围盒 */
export declare function boundsFromPositions(positions: Float32Array): Bounds3;
/**
 * 几何自检：索引越界、数组长度不是 3/2 的整数倍、包围盒对不上。
 * 单测里用它兜底，生成函数写错了当场就能发现，不会等到渲染时花屏。
 */
export declare function validateGeometry(g: GeometryData): string[];
/** 包围盒尺寸，写单测时最常用 */
export { boundsSize, boundsCenter };
export type { Bounds3, Vec3 };
//# sourceMappingURL=geometry.d.ts.map