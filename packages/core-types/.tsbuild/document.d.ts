/**
 * 场景文档：一个 .esscene 文件对应一个 SceneDocument。
 * 全部是纯数据，JSON.stringify 后可以直接落盘。
 */
import type { Animation } from './animation.js';
import type { AtmosphereState, Camera, Light } from './camera.js';
import type { MaterialId, ObjectId } from './ids.js';
import type { Material } from './material.js';
import type { SceneLayer, SceneObject } from './object.js';
/** 文档格式版本。读旧文件时按它做迁移。 */
export declare const SCENE_FORMAT_VERSION = "1.0";
export interface SceneSettings {
    /** 场景单位，固定米 */
    unit: 'm';
    /** 网格间距（米） */
    gridSize: number;
    /** 网格分段数 */
    gridDivisions: number;
    /** 环境背景色（无天空时） */
    backgroundColor: [number, number, number];
    /** 向上轴，固定 Y */
    upAxis: 'y';
    /** 默认材质，新建对象没指定材质时用 */
    defaultMaterialId: MaterialId | null;
    /** 当前氛围；未设置时用 DEFAULT_ATMOSPHERE */
    atmosphere?: AtmosphereState;
}
/** 默认氛围：晴天偏冷，工程图看着干净 */
export declare const DEFAULT_ATMOSPHERE: AtmosphereState;
export declare const SCENE_SETTINGS_DEFAULTS: SceneSettings;
export interface SceneMeta {
    id: string;
    name: string;
    /** 项目名，出图角标用 */
    projectName: string;
    createdAt: number;
    updatedAt: number;
    /** 写文件的工具版本 */
    author: string;
}
export interface SceneDocument {
    formatVersion: string;
    meta: SceneMeta;
    settings: SceneSettings;
    objects: Record<string, SceneObject>;
    /** 根对象顺序 */
    rootIds: ObjectId[];
    materials: Record<string, Material>;
    cameras: Record<string, Camera>;
    lights: Record<string, Light>;
    animations: Record<string, Animation>;
    layers: Record<string, SceneLayer>;
}
export interface SceneStats {
    objects: number;
    meshes: number;
    cameras: number;
    lights: number;
    materials: number;
    keyframes: number;
    triangles: number;
}
/** 新建一份空文档 */
export declare function createEmptyDocument(name: string, projectName?: string): SceneDocument;
//# sourceMappingURL=document.d.ts.map