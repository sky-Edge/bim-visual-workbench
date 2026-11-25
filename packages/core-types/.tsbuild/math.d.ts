/**
 * 基础数学类型。全部是纯数据（数组 / 数字），可以直接 JSON 序列化。
 * 不用类：场景文档要能整体 stringify 落盘，类实例会在这里栽跟头。
 */
/** 三维向量 [x, y, z]，单位米 */
export type Vec3 = [number, number, number];
/** 四元数 [x, y, z, w]，与 Three.js 的约定一致（B 线直接可用） */
export type Quat = [number, number, number, number];
/** 线性空间颜色 [r, g, b]，各分量 0~1 */
export type ColorRGB = [number, number, number];
/** 轴对齐包围盒 */
export interface Bounds3 {
    min: Vec3;
    max: Vec3;
}
export declare const VEC3_ZERO: Vec3;
export declare const VEC3_ONE: Vec3;
export declare const QUAT_IDENTITY: Quat;
export declare const COLOR_WHITE: ColorRGB;
/** 欧拉角（角度制）转四元数。顺序为 YXZ，与常见的「先偏航后俯仰」操作习惯一致。 */
export declare function quatFromEulerDeg(yawDeg: number, pitchDeg: number, rollDeg: number): Quat;
/** 四元数转欧拉角（角度制），YXZ 顺序 */
export declare function eulerDegFromQuat(q: Quat): [number, number, number];
export declare function vec3Add(a: Vec3, b: Vec3): Vec3;
export declare function vec3Sub(a: Vec3, b: Vec3): Vec3;
export declare function vec3Scale(a: Vec3, k: number): Vec3;
export declare function emptyBounds(): Bounds3;
export declare function isEmptyBounds(b: Bounds3): boolean;
/** 用一个点扩张包围盒（就地修改） */
export declare function boundsExpand(b: Bounds3, p: Vec3): void;
/** 合并两个包围盒（返回新对象） */
export declare function boundsUnion(a: Bounds3, b: Bounds3): Bounds3;
/** 包围盒尺寸 */
export declare function boundsSize(b: Bounds3): Vec3;
/** 包围盒中心 */
export declare function boundsCenter(b: Bounds3): Vec3;
/** 4×4 矩阵，列主序（与 WebGL / Three.js 一致） */
export type Mat4 = [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number
];
export declare const MAT4_IDENTITY: Mat4;
/** 由位移、旋转、缩放合成世界矩阵（列主序） */
export declare function composeMatrix(p: Vec3, q: Quat, s: Vec3): Mat4;
/** 矩阵相乘 a * b */
export declare function mat4Multiply(a: Mat4, b: Mat4): Mat4;
/** 取矩阵的平移分量 */
export declare function mat4Translation(m: Mat4): Vec3;
//# sourceMappingURL=math.d.ts.map