/**
 * 施工机械蓝图与标准 PBR 材质预设契约。
 * 供各机械蓝图模块与桌面端共享，纯数据无 Three.js 依赖。
 */

import type { ComponentKind, ComponentParamValue } from '@bimvz/core-types'

export type EquipmentCategory =
  | 'earthmoving' // 土方机械
  | 'crane' // 起重吊装
  | 'concrete' // 混凝土机械
  | 'piling' // 桩工基础
  | 'road' // 路面压实
  | 'transport' // 运输高空现场

export type EquipmentMaterialPreset =
  | 'paintYellow'
  | 'paintRed'
  | 'paintOrange'
  | 'paintBlue'
  | 'paintWhite'
  | 'paintGreen'
  | 'engineGrille'
  | 'tireRubber'
  | 'wheelRim'
  | 'crawlerTrack'
  | 'chromePiston'
  | 'darkChassis'
  | 'cabGlass'
  | 'mixerSpiral'
  | 'hazardStripe'
  | 'beaconAmber'
  | 'corrugatedPanel'
  | 'wornSteel'

export interface EquipmentPartSpec {
  name: string
  kind: ComponentKind
  params: Record<string, ComponentParamValue>
  pos: [number, number, number]
  /** 欧拉角（弧度 [rx, ry, rz]，XYZ 顺序），默认 [0, 0, 0] */
  rot?: [number, number, number]
  material: EquipmentMaterialPreset
}

export interface EquipmentBlueprint {
  id: string
  label: string
  category: EquipmentCategory
  categoryLabel: string
  /** 型号/吨位与外形尺寸简述，例如 "22t · 9.5×3.0×3.2m" */
  spec: string
  description: string
  /** 默认主色标记（供 UI 色标圆点展示） */
  accentColor: string
  parts: EquipmentPartSpec[]
}

export interface EquipmentCategoryMeta {
  id: EquipmentCategory
  label: string
  description: string
}

/** 六大施工机械分类元数据（按展示顺序排列） */
export const EQUIPMENT_CATEGORIES: readonly EquipmentCategoryMeta[] = [
  { id: 'earthmoving', label: '土方机械', description: '挖掘机、装载机、推土机、平地机' },
  { id: 'crane', label: '起重吊装', description: '汽车吊、随车吊、履带吊、塔式起重机' },
  { id: 'concrete', label: '混凝土机械', description: '混凝土搅拌车、臂架泵车' },
  { id: 'piling', label: '桩工基础', description: '旋挖钻机、打桩机' },
  { id: 'road', label: '路面压实', description: '振动压路机、沥青摊铺机' },
  { id: 'transport', label: '运输高空现场', description: '自卸车、平板拖车、高空作业车、集装箱板房、施工围栏' },
] as const

export interface EquipmentMaterialDef {
  /** 含中英文关键字的标准材质名，确保视口程序化贴图 100% 精准匹配 */
  name: string
  baseColor: [number, number, number]
  roughness: number
  metalness: number
  emissive?: [number, number, number]
}

/** 18 种施工机械标准 PBR 材质定义（与视口 textures.ts / adapter.ts 契约对齐） */
export const EQUIPMENT_MATERIAL_DEFS: Readonly<Record<EquipmentMaterialPreset, EquipmentMaterialDef>> = {
  paintYellow: {
    name: '工程烤漆黄 paintYellow',
    baseColor: [0.93, 0.71, 0.11],
    roughness: 0.28,
    metalness: 0.22,
  },
  paintRed: {
    name: '工程烤漆红 paintRed',
    baseColor: [0.78, 0.15, 0.13],
    roughness: 0.28,
    metalness: 0.22,
  },
  paintOrange: {
    name: '工程烤漆橙 paintOrange',
    baseColor: [0.92, 0.39, 0.08],
    roughness: 0.28,
    metalness: 0.22,
  },
  paintBlue: {
    name: '工程烤漆蓝 paintBlue',
    baseColor: [0.16, 0.44, 0.76],
    roughness: 0.28,
    metalness: 0.24,
  },
  paintWhite: {
    name: '工程烤漆白 paintWhite',
    baseColor: [0.9, 0.91, 0.92],
    roughness: 0.3,
    metalness: 0.15,
  },
  paintGreen: {
    name: '工程烤漆绿 paintGreen',
    baseColor: [0.56, 0.78, 0.14],
    roughness: 0.28,
    metalness: 0.22,
  },
  engineGrille: {
    name: '散热百叶格栅 engineGrille',
    baseColor: [0.16, 0.17, 0.19],
    roughness: 0.55,
    metalness: 0.55,
  },
  tireRubber: {
    name: '工程轮胎橡胶 tireRubber',
    baseColor: [0.12, 0.12, 0.13],
    roughness: 0.86,
    metalness: 0.02,
  },
  wheelRim: {
    name: '钢制轮毂 wheelRim',
    baseColor: [0.76, 0.78, 0.81],
    roughness: 0.34,
    metalness: 0.78,
  },
  crawlerTrack: {
    name: '履带锻钢链板 crawlerTrack',
    baseColor: [0.19, 0.2, 0.22],
    roughness: 0.62,
    metalness: 0.68,
  },
  chromePiston: {
    name: '镀铬液压杆 chromePiston',
    baseColor: [0.88, 0.9, 0.93],
    roughness: 0.1,
    metalness: 0.96,
  },
  darkChassis: {
    name: '铸铁深灰底盘 darkChassis',
    baseColor: [0.2, 0.22, 0.25],
    roughness: 0.58,
    metalness: 0.55,
  },
  cabGlass: {
    name: '驾驶室隔热玻璃 cabGlass',
    baseColor: [0.11, 0.17, 0.24],
    roughness: 0.08,
    metalness: 0.1,
  },
  mixerSpiral: {
    name: '搅拌罐螺旋漆 mixerSpiral',
    baseColor: [0.92, 0.92, 0.92],
    roughness: 0.36,
    metalness: 0.18,
  },
  hazardStripe: {
    name: '黄黑警示斜纹 hazardStripe',
    baseColor: [0.94, 0.76, 0.12],
    roughness: 0.38,
    metalness: 0.1,
  },
  beaconAmber: {
    name: '警示顶灯 beaconAmber',
    baseColor: [1.0, 0.58, 0.06],
    roughness: 0.15,
    metalness: 0.05,
    emissive: [0.95, 0.48, 0.04],
  },
  corrugatedPanel: {
    name: '彩钢波纹板 corrugatedPanel',
    baseColor: [0.86, 0.89, 0.92],
    roughness: 0.42,
    metalness: 0.32,
  },
  wornSteel: {
    name: '磨损铲斗钢 wornSteel',
    baseColor: [0.28, 0.3, 0.33],
    roughness: 0.52,
    metalness: 0.74,
  },
}
