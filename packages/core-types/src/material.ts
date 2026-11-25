/**
 * 材质：只描述外观，不含着色器代码。
 * 引擎不认识 PBR 的细节，只提供一组标准参数，B 线负责翻译成 Three 的
 * MeshStandardMaterial。这样材质也能在 Node 里被序列化和单测。
 */

import type { MaterialId } from './ids.js'
import type { ColorRGB } from './math.js'

/** 预设名。B 线按预设挑贴图，引擎只管参数。 */
export type MaterialPreset =
  | 'concrete'
  | 'steel'
  | 'asphalt'
  | 'soil'
  | 'timber'
  | 'glass'
  | 'paint'
  | 'custom'

export interface Material {
  id: MaterialId
  name: string
  preset: MaterialPreset
  /** 基础色，线性空间 */
  baseColor: ColorRGB
  /** 粗糙度 0~1 */
  roughness: number
  /** 金属度 0~1 */
  metalness: number
  /** 不透明度 0~1；小于 1 时 B 线需要开混合 */
  opacity: number
  /** 双面渲染 */
  doubleSided: boolean
  /** 贴图平铺密度：每多少米一个循环；0 表示不贴 */
  textureScale: number
  /** 自发光颜色与强度，夜间场景用 */
  emissive?: ColorRGB
  emissiveIntensity?: number
}

export const MATERIAL_DEFAULTS: Omit<Material, 'id' | 'name'> = {
  preset: 'custom',
  baseColor: [0.72, 0.74, 0.76],
  roughness: 0.85,
  metalness: 0.02,
  opacity: 1,
  doubleSided: false,
  textureScale: 4,
}

/** 工程里最常用的几个预设，B 线可以直接拿来初始化 */
export const MATERIAL_PRESETS: Record<Exclude<MaterialPreset, 'custom'>, Omit<Material, 'id' | 'name' | 'preset'>> = {
  concrete: { baseColor: [0.72, 0.73, 0.74], roughness: 0.9, metalness: 0.02, opacity: 1, doubleSided: false, textureScale: 4 },
  steel: { baseColor: [0.47, 0.5, 0.53], roughness: 0.42, metalness: 0.72, opacity: 1, doubleSided: false, textureScale: 2 },
  asphalt: { baseColor: [0.33, 0.34, 0.35], roughness: 0.88, metalness: 0.03, opacity: 1, doubleSided: false, textureScale: 6 },
  soil: { baseColor: [0.48, 0.44, 0.39], roughness: 0.96, metalness: 0.01, opacity: 1, doubleSided: false, textureScale: 10 },
  timber: { baseColor: [0.54, 0.45, 0.34], roughness: 0.84, metalness: 0.02, opacity: 1, doubleSided: false, textureScale: 3 },
  glass: { baseColor: [0.6, 0.72, 0.8], roughness: 0.12, metalness: 0.1, opacity: 0.35, doubleSided: true, textureScale: 1 },
  paint: { baseColor: [0.85, 0.85, 0.86], roughness: 0.6, metalness: 0.05, opacity: 1, doubleSided: false, textureScale: 2 },
}
