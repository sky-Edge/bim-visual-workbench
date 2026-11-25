/**
 * 下部结构七种：桩、承台、墩身、盖梁、桥台、扩大基础、支座。
 * 全部按「原点在底面中心、向 +Y 生长」的约定生成。
 */
import { type GeometryData } from '@bimvz/core-types';
export interface PileParams {
    diameter: number;
    length: number;
    segments?: number;
}
/** 桩：圆柱，桩底在 y=0 */
export declare function makePile(p: PileParams): GeometryData;
export interface PileCapParams {
    width: number;
    height: number;
    depth: number;
    /** 四角倒角尺寸，0 表示不倒角 */
    chamfer?: number;
}
/** 承台：带倒角的长方体（桥梁承台四角都是斜的，方正一块看着像混凝土墩） */
export declare function makePileCap(p: PileCapParams): GeometryData;
export interface PierShaftParams {
    width: number;
    height: number;
    depth: number;
    /** 顶部收坡比例 0~0.4，墩身常见 1:40 收紧 */
    taperRatio?: number;
}
/** 墩身：带收坡的方柱 */
export declare function makePierShaft(p: PierShaftParams): GeometryData;
export interface PierCapParams {
    width: number;
    height: number;
    depth: number;
    /** 梁端外挑长度，缺省 0 */
    overhang?: number;
}
/** 盖梁：主体 + 两端略高的挡块 */
export declare function makePierCap(p: PierCapParams): GeometryData;
export interface AbutmentParams {
    width: number;
    height: number;
    depth: number;
    /** 背墙高度，占 height 的比例 */
    backWallRatio?: number;
}
/** 桥台：台身 + 背后挡墙 */
export declare function makeAbutment(p: AbutmentParams): GeometryData;
export interface FootingParams {
    width: number;
    height: number;
    depth: number;
    /** 阶梯层数，默认 2 */
    steps?: number;
}
/** 扩大基础：两级台阶 */
export declare function makeFooting(p: FootingParams): GeometryData;
export interface BearingParams {
    width: number;
    height: number;
    depth: number;
}
/** 支座：上下钢板夹橡胶块 */
export declare function makeBearing(p: BearingParams): GeometryData;
//# sourceMappingURL=components-lower.d.ts.map