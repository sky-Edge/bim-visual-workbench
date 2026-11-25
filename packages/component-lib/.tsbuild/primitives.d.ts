/**
 * 十二种基础体。每个都是纯函数：给参数，出 GeometryData。
 * 原点统一在底面中心，向 +Y 生长。
 */
import { type GeometryData } from '@bimvz/core-types';
export interface BoxParams {
    width: number;
    height: number;
    depth: number;
}
export declare function makeBox(p: BoxParams): GeometryData;
export interface CylinderParams {
    radius: number;
    height: number;
    segments?: number;
    /** 顶面半径，做圆台用；缺省等于 radius */
    radiusTop?: number;
}
export declare function makeCylinder(p: CylinderParams): GeometryData;
export interface ConeParams {
    radius: number;
    height: number;
    segments?: number;
}
export declare function makeCone(p: ConeParams): GeometryData;
export interface SphereParams {
    radius: number;
    segments?: number;
}
export declare function makeSphere(p: SphereParams): GeometryData;
export interface CapsuleParams {
    radius: number;
    height: number;
    segments?: number;
}
export declare function makeCapsule(p: CapsuleParams): GeometryData;
export interface TorusParams {
    radius: number;
    tube: number;
    segments?: number;
    ringSegments?: number;
}
export declare function makeTorus(p: TorusParams): GeometryData;
export interface PlaneParams {
    width: number;
    depth: number;
}
export declare function makePlane(p: PlaneParams): GeometryData;
export interface DiscParams {
    radius: number;
    segments?: number;
}
export declare function makeDisc(p: DiscParams): GeometryData;
export interface WedgeParams {
    width: number;
    height: number;
    depth: number;
}
export declare function makeWedge(p: WedgeParams): GeometryData;
export interface PyramidParams {
    width: number;
    height: number;
    depth: number;
}
export declare function makePyramid(p: PyramidParams): GeometryData;
export interface PrismParams {
    /** 截面多边形（XZ 平面，逆时针），单位米 */
    points: [number, number][];
    height: number;
}
export declare function makePrism(p: PrismParams): GeometryData;
export interface TubeParams {
    radius: number;
    innerRadius: number;
    height: number;
    segments?: number;
}
export declare function makeTube(p: TubeParams): GeometryData;
//# sourceMappingURL=primitives.d.ts.map