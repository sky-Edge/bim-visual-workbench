/**
 * 上部结构五种：箱梁、T 梁、桥面板、桥面铺装、伸缩缝。
 * 箱梁和 T 梁按"能看出截面形状"的精度做 —— 底板、腹板、翼缘分开建，
 * 剖开的时候不是一块实心豆腐。
 */
import { type GeometryData } from '@bimvz/core-types';
export interface BoxGirderParams {
    length: number;
    width: number;
    height: number;
    /** 腹板厚度，缺省取宽度的 5% */
    webThickness?: number;
    /** 底板厚度，缺省取高度的 15% */
    bottomThickness?: number;
    /** 两侧翼缘外挑，缺省 0 */
    cantilever?: number;
}
/** 箱梁：底板 + 两腹板 + 顶板 + 外挑翼缘 */
export declare function makeBoxGirder(p: BoxGirderParams): GeometryData;
export interface TGirderParams {
    length: number;
    width: number;
    height: number;
    /** 腹板宽度（顺桥向看不出来，是横桥向厚度） */
    webWidth?: number;
    /** 翼缘板厚 */
    flangeThickness?: number;
}
/** T 梁：腹板 + 顶翼缘 */
export declare function makeTGirder(p: TGirderParams): GeometryData;
export interface SlabParams {
    length: number;
    width: number;
    thickness: number;
}
/** 桥面板 / 现浇板 */
export declare function makeSlab(p: SlabParams): GeometryData;
export interface DeckPavementParams {
    length: number;
    width: number;
    thickness: number;
}
/** 桥面铺装：薄层，比结构板更薄 */
export declare function makeDeckPavement(p: DeckPavementParams): GeometryData;
export interface ExpansionJointParams {
    /** 沿桥宽方向的长度 */
    length: number;
    /** 顺桥向宽度 */
    width: number;
    /** 构造高度（嵌入梁体的深度） */
    height: number;
}
/** 伸缩缝：缝体 + 两侧齿板 */
export declare function makeExpansionJoint(p: ExpansionJointParams): GeometryData;
//# sourceMappingURL=components-upper.d.ts.map