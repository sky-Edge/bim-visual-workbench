/**
 * 附属五种 + 临建机械五种 + 通用三种。
 */
import { type GeometryData } from '@bimvz/core-types';
export interface ParapetParams {
    length: number;
    height: number;
    thickness: number;
}
/** 防撞护栏：墙体 + 顶部收窄的扶手 */
export declare function makeParapet(p: ParapetParams): GeometryData;
export interface RetainingWallParams {
    length: number;
    height: number;
    /** 底宽 */
    baseWidth: number;
    /** 顶宽 */
    topWidth: number;
}
/** 挡墙：梯形截面（重力式） */
export declare function makeRetainingWall(p: RetainingWallParams): GeometryData;
export interface SlopeParams {
    length: number;
    height: number;
    /** 坡面水平投影宽度 */
    run: number;
}
/** 边坡：楔形体 */
export declare function makeSlope(p: SlopeParams): GeometryData;
export interface DrainageParams {
    length: number;
    width: number;
    depth: number;
    wallThickness?: number;
}
/** 排水沟：U 形槽（两侧壁 + 底板） */
export declare function makeDrainage(p: DrainageParams): GeometryData;
export interface CulvertParams {
    length: number;
    width: number;
    height: number;
    wallThickness?: number;
}
/** 涵洞：方涵，四壁 + 顶板 */
export declare function makeCulvert(p: CulvertParams): GeometryData;
export interface SiteFenceParams {
    length: number;
    height: number;
    thickness: number;
    /** 立柱间距，缺省 3.2 m */
    postSpacing?: number;
}
/** 施工围挡：彩钢面板 + 立柱 */
export declare function makeSiteFence(p: SiteFenceParams): GeometryData;
export interface SiteOfficeParams {
    length: number;
    width: number;
    height: number;
}
/** 办公板房：箱体 + 出檐屋顶 */
export declare function makeSiteOffice(p: SiteOfficeParams): GeometryData;
export interface TemporaryRoadParams {
    length: number;
    width: number;
    thickness: number;
}
/** 施工便道 */
export declare function makeTemporaryRoad(p: TemporaryRoadParams): GeometryData;
export interface GantryCraneParams {
    span: number;
    height: number;
    length: number;
    legWidth?: number;
}
/** 龙门吊：四条腿 + 两侧主梁 + 横联 */
export declare function makeGantryCrane(p: GantryCraneParams): GeometryData;
export interface LaunchingGantryParams {
    length: number;
    width: number;
    height: number;
}
/** 架桥机：单主梁 + 前后支腿 */
export declare function makeLaunchingGantry(p: LaunchingGantryParams): GeometryData;
export interface ColumnParams {
    width: number;
    height: number;
    depth: number;
    /** 圆柱时给直径，方柱留空 */
    diameter?: number;
}
/** 柱：方柱或圆柱 */
export declare function makeColumn(p: ColumnParams): GeometryData;
export interface WallParams {
    length: number;
    height: number;
    thickness: number;
}
export declare function makeWall(p: WallParams): GeometryData;
export interface BeamParams {
    length: number;
    width: number;
    height: number;
}
export declare function makeBeam(p: BeamParams): GeometryData;
//# sourceMappingURL=components-misc.d.ts.map