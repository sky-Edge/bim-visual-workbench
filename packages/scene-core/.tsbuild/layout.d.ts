/**
 * 布置工具：一次摆一排，而不是一根一根点。
 *
 * 分两层：
 * - planXxx 是纯函数，只算位置和朝向，不碰场景，可以单测
 * - placeInstances 负责批量创建，包在一个事务里，撤销一次全退
 */
import { type ComponentRef, type LayerId, type MaterialId, type ObjectId, type ObjectKind, type SceneApi, type Vec3 } from '@bimvz/core-types';
/** 一个待放置的实例 */
export interface LayoutItem {
    position: Vec3;
    /** 绕竖轴的角度（度） */
    rotY: number;
    /** 等比缩放，默认 1 */
    scale?: number;
}
export interface GridOptions {
    /** x 方向数量 */
    countX: number;
    /** z 方向数量 */
    countZ: number;
    /** x 方向间距（米） */
    spacingX: number;
    /** z 方向间距（米） */
    spacingZ: number;
    /** 起点（第一根的位置），默认原点 */
    origin?: Vec3;
    /** 整体朝向（度） */
    rotY?: number;
    /** 是否以原点为中心对称排布，默认 false（从 origin 向正方向排） */
    centered?: boolean;
}
/** 矩形阵列：排桩、排墩、场地上的方格 */
export declare function planGrid(o: GridOptions): LayoutItem[];
export interface LinearOptions {
    count: number;
    /** 相邻间距（米） */
    spacing: number;
    /** 沿哪个轴 */
    along?: 'x' | 'z';
    origin?: Vec3;
    /** 每个实例的朝向（度），不随线路转 */
    rotY?: number;
    /** 朝向是否跟随布置方向（沿 x 时转 90°），默认 false */
    faceAlong?: boolean;
}
/** 沿线等距：一排护栏、一排支座 */
export declare function planLinear(o: LinearOptions): LayoutItem[];
export interface PathOptions {
    /** 折线点（XZ 平面） */
    points: [number, number][];
    /** 相邻实例的弧长间距（米） */
    spacing: number;
    /** 标高（米） */
    y?: number;
    /** 相对路径的侧向偏移（米，左正右负） */
    offset?: number;
    /** 朝向是否跟随切线方向，默认 true */
    follow?: boolean;
    /** 起始点之前先留出的距离 */
    startOffset?: number;
    /** 最多放多少个，防止参数写错把场景撑爆 */
    maxCount?: number;
}
/** 沿折线等距：沿桥长布墩、沿便道布围挡 */
export declare function planPath(o: PathOptions): LayoutItem[];
export interface ScatterOptions {
    /** 撒布范围（XZ 矩形） */
    min: [number, number];
    max: [number, number];
    count: number;
    /** 随机种子，同一种子结果可复现 */
    seed?: number;
    /** 最小间距（米），0 表示不检查 */
    minDistance?: number;
    /** 标高 */
    y?: number;
    /** 是否随机朝向，默认 true */
    randomRotY?: boolean;
}
/** 随机撒布：树、料堆、临时设备 */
export declare function planScatter(o: ScatterOptions): LayoutItem[];
export interface PlaceTemplate {
    /** 基础名，实例会拼成「桩-1」「桩-2」 */
    name: string;
    kind: ObjectKind;
    component?: ComponentRef;
    materialId?: MaterialId;
    layerId?: LayerId;
    tags?: string[];
    parentId?: ObjectId | null;
}
/**
 * 把位置计划落成对象。整批包在一个事务里 —— 撤销一次全退，不留半排。
 * 返回新建的对象 ID，顺序与 plan 一致。
 */
export declare function placeInstances(api: SceneApi, plan: LayoutItem[], tpl: PlaceTemplate): ObjectId[];
/**
 * 镜像：把选中的对象沿某个竖直平面复制一份。
 * axis='x' 表示「以 x = plane 为对称面」。
 *
 * 只处理每个选中对象本身（不递归子对象）：工程里镜像的是独立的墩、桩、灯，
 * 带子树的情况交给调用方自己展开 —— 盲目深拷贝会把子对象的相对位置算错。
 */
export declare function mirrorObjects(api: SceneApi, ids: ObjectId[], axis: 'x' | 'z', plane: number): ObjectId[];
//# sourceMappingURL=layout.d.ts.map