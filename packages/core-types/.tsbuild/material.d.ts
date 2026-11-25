/**
 * 材质：只描述外观，不含着色器代码。
 * 引擎不认识 PBR 的细节，只提供一组标准参数，B 线负责翻译成 Three 的
 * MeshStandardMaterial。这样材质也能在 Node 里被序列化和单测。
 */
import type { MaterialId } from './ids.js';
import type { ColorRGB } from './math.js';
/** 预设名。B 线按预设挑贴图，引擎只管参数。 */
export type MaterialPreset = 'concrete' | 'steel' | 'asphalt' | 'soil' | 'timber' | 'glass' | 'paint' | 'custom';
export interface Material {
    id: MaterialId;
    name: string;
    preset: MaterialPreset;
    /** 基础色，线性空间 */
    baseColor: ColorRGB;
    /** 粗糙度 0~1 */
    roughness: number;
    /** 金属度 0~1 */
    metalness: number;
    /** 不透明度 0~1；小于 1 时 B 线需要开混合 */
    opacity: number;
    /** 双面渲染 */
    doubleSided: boolean;
    /** 贴图平铺密度：每多少米一个循环；0 表示不贴 */
    textureScale: number;
    /** 自发光颜色与强度，夜间场景用 */
    emissive?: ColorRGB;
    emissiveIntensity?: number;
}
export declare const MATERIAL_DEFAULTS: Omit<Material, 'id' | 'name'>;
/** 工程里最常用的几个预设，B 线可以直接拿来初始化 */
export declare const MATERIAL_PRESETS: Record<Exclude<MaterialPreset, 'custom'>, Omit<Material, 'id' | 'name' | 'preset'>>;
//# sourceMappingURL=material.d.ts.map