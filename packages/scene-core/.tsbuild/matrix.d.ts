/**
 * 相机矩阵。列主序，与 WebGL / Three.js 一致，B 线拿过去直接能用。
 * 只做渲染需要的那三个：视图、透视、正交。
 */
import type { Mat4, Vec3 } from '@bimvz/core-types';
/** 视图矩阵（世界 → 相机） */
export declare function lookAtView(eye: Vec3, target: Vec3, up?: Vec3): Mat4;
/** 透视投影矩阵 */
export declare function perspective(fovDeg: number, aspect: number, near: number, far: number): Mat4;
/** 正交投影矩阵，按视口高度定标 */
export declare function orthographic(height: number, aspect: number, near: number, far: number): Mat4;
//# sourceMappingURL=matrix.d.ts.map