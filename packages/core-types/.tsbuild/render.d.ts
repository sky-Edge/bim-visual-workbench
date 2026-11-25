/**
 * 渲染一帧需要的全部输入。
 * B 线的渲染模块只认这个结构，不反过来问场景要东西 —— 这样渲染可以离屏跑、
 * 可以按帧缓存、可以在插件里预演。
 */
import type { AnimationId, MaterialId, ObjectId } from './ids.js';
import type { Mat4 } from './math.js';
import type { AtmosphereState, Light } from './camera.js';
import type { Material } from './material.js';
/** 一个已解析好的可见对象：矩阵算好、几何键给好，渲染端不用再遍历层级 */
export interface RenderItem {
    objectId: ObjectId;
    /** 世界矩阵（列主序） */
    matrix: Mat4;
    /** 几何来源：参数化构件用 component 键，导入物用 geometryKey */
    geometryKey: string;
    /** 材质键；为空用默认材质 */
    materialKey: string | null;
    /** 是否投射阴影 */
    castShadow: boolean;
    receiveShadow: boolean;
}
/** 已解析的相机：位置、朝向矩阵、投影参数 */
export interface ResolvedCamera {
    /** 视图矩阵（世界 → 相机） */
    viewMatrix: Mat4;
    /** 投影矩阵 */
    projectionMatrix: Mat4;
    position: [number, number, number];
    near: number;
    far: number;
    fov: number;
    orthoHeight: number;
    projection: 'perspective' | 'orthographic';
}
export interface RenderFrameState {
    /** 秒 */
    time: number;
    /** 当前播放的动画；静态出图为 null */
    animationId: AnimationId | null;
    camera: ResolvedCamera;
    lights: Light[];
    atmosphere: AtmosphereState;
    items: RenderItem[];
    /** 本帧用到的材质表：渲染端按 item.materialKey 查 */
    materials: Record<string, Material>;
    /** 场景默认材质；item.materialKey 为 null 时用它 */
    defaultMaterialId: MaterialId | null;
    /** 输出分辨率（像素） */
    width: number;
    height: number;
    /** 是否透明背景（出 PNG 去底用） */
    transparentBackground: boolean;
    /** 画质档：预览降采样、出图拉满 */
    quality: 'preview' | 'final';
}
//# sourceMappingURL=render.d.ts.map