/**
 * 施工机械与现场圆润写实预制体实例化层（19 种机械 · 6 大品类 · 18 套 PBR 材质）。
 *
 * 特点：
 * - 蓝图数据全部来源于 @bimvz/component-lib，所有部件均为纯参数化 ComponentKind，随 .esscene 轻量存盘与 100% 还原；
 * - 按标准 PBR 材质预设名自动复用已有场景材质，避免重复插入导致材质表膨胀，支持警示顶灯自发光 emissive；
 * - 单次 sceneApi.transaction 原子创建整机 Group 与全部子网格，支持整机移动/旋转/缩放、一步 Ctrl+Z 撤销与智能错位贴地（对齐沙盘 groundY 或 Y=0）。
 */

import type { MaterialId, ObjectId, Quat, Vec3 } from '@bimvz/core-types'
import {
  EQUIPMENT_BLUEPRINTS,
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_MATERIAL_DEFS,
  getEquipmentBlueprint,
  type EquipmentBlueprint,
  type EquipmentCategory,
  type EquipmentCategoryMeta,
  type EquipmentMaterialPreset,
} from '@bimvz/component-lib'
import { sceneApi, sceneSandtableConfig } from './scene'

export {
  EQUIPMENT_BLUEPRINTS,
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_MATERIAL_DEFS,
  getEquipmentBlueprint,
  type EquipmentBlueprint,
  type EquipmentCategory,
  type EquipmentCategoryMeta,
  type EquipmentMaterialPreset,
}

export type KnownEquipmentPrefabId =
  | 'excavator'
  | 'wheelLoader'
  | 'bulldozer'
  | 'motorGrader'
  | 'mobileCrane'
  | 'boomTruck'
  | 'crawlerCrane'
  | 'towerCrane'
  | 'concreteMixer'
  | 'concretePump'
  | 'rotaryDrill'
  | 'pileDriver'
  | 'roadRoller'
  | 'asphaltPaver'
  | 'dumpTruck'
  | 'flatbedTrailer'
  | 'aerialLift'
  | 'siteContainer'
  | 'fence'

export type EquipmentPrefabId = KnownEquipmentPrefabId | (string & {})

export interface EquipmentPrefabItem {
  id: EquipmentPrefabId
  label: string
  hint: string
  category: EquipmentCategory
  categoryLabel: string
  spec: string
  description: string
  accentColor: string
}

/** 向后兼容的机械预制体列表（透出全部 19 种圆润写实蓝图元数据） */
export const EQUIPMENT_PREFABS: readonly EquipmentPrefabItem[] = EQUIPMENT_BLUEPRINTS.map((bp) => ({
  id: bp.id,
  label: bp.label,
  hint: `${bp.spec} · ${bp.description}`,
  category: bp.category,
  categoryLabel: bp.categoryLabel,
  spec: bp.spec,
  description: bp.description,
  accentColor: bp.accentColor,
}))

export interface InsertEquipmentOptions {
  /** 指定水平放置坐标 [x, z]；未传则按场景已有机械数智能错位排布 */
  originXZ?: [number, number]
  /** 指定贴地标高 Y；未传则自动对齐沙盘地面高度 groundY（默认 0） */
  groundY?: number
}

export interface InsertEquipmentResult {
  groupId: string
  meshIds: string[]
  label: string
  blueprint: EquipmentBlueprint
  position: Vec3
}

/** 欧拉角（弧度 [rx, ry, rz]，XYZ 顺序）转四元数 [x, y, z, w]，与 Three.js Euler('XYZ') 完全一致 */
function quatFromEulerXYZ(rx: number, ry: number, rz: number): Quat {
  const cx = Math.cos(rx * 0.5)
  const sx = Math.sin(rx * 0.5)
  const cy = Math.cos(ry * 0.5)
  const sy = Math.sin(ry * 0.5)
  const cz = Math.cos(rz * 0.5)
  const sz = Math.sin(rz * 0.5)
  // q = qx * qy * qz
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ]
}

function resolveGroundY(overrideY?: number): number {
  if (typeof overrideY === 'number' && Number.isFinite(overrideY)) return overrideY
  const st = sceneSandtableConfig()
  return typeof st.groundY === 'number' && Number.isFinite(st.groundY) ? st.groundY : 0
}

function computeStaggeredXZ(existingEquipmentCount: number): [number, number] {
  const cols = 4
  const col = existingEquipmentCount % cols
  const row = Math.floor(existingEquipmentCount / cols)
  return [14 + col * 9, 8 + row * 10]
}

function ensureEquipmentMaterial(
  preset: EquipmentMaterialPreset,
  cache: Map<EquipmentMaterialPreset, MaterialId>
): MaterialId {
  const cached = cache.get(preset)
  if (cached) return cached

  const def = EQUIPMENT_MATERIAL_DEFS[preset]
  const existing = Object.values(sceneApi.getDocument().materials).find((m) => m.name === def.name)
  if (existing) {
    cache.set(preset, existing.id)
    return existing.id
  }

  const matId = sceneApi.createMaterial({
    name: def.name,
    baseColor: [def.baseColor[0], def.baseColor[1], def.baseColor[2]],
    roughness: def.roughness,
    metalness: def.metalness,
    opacity: 1,
    doubleSided: false,
  })
  if (def.emissive) {
    sceneApi.updateMaterial(matId, {
      emissive: [def.emissive[0], def.emissive[1], def.emissive[2]],
      emissiveIntensity: 1.2,
    })
  }
  cache.set(preset, matId)
  return matId
}

/**
 * 插入一台圆润写实施工机械/现场模型，严格贴地（对齐沙盘 groundY 或 Y = 0）。
 * 连续插入自动水平错位，避免重叠；整机单次事务入撤销栈。
 */
export function insertEquipmentPrefab(
  id: EquipmentPrefabId,
  originOrOpts?: [number, number] | InsertEquipmentOptions
): InsertEquipmentResult {
  const bp = getEquipmentBlueprint(id)
  if (!bp) {
    throw new Error(`未找到施工机械蓝图：${id}`)
  }

  const opts: InsertEquipmentOptions = Array.isArray(originOrOpts)
    ? { originXZ: originOrOpts }
    : (originOrOpts ?? {})

  const doc = sceneApi.getDocument()
  const allObjects = Object.values(doc.objects)
  const existingTotal = allObjects.filter(
    (o) => o.kind === 'group' && (typeof o.userData?.equipmentId === 'string' || o.tags.includes('施工设备'))
  ).length
  const sameKindCount = allObjects.filter(
    (o) => o.kind === 'group' && (o.userData?.equipmentId === bp.id || o.name.startsWith(bp.label))
  ).length

  const [x, z] = opts.originXZ ?? computeStaggeredXZ(existingTotal)
  const y = resolveGroundY(opts.groundY)
  const groupName = `${bp.label}${sameKindCount + 1}`

  let groupId!: ObjectId
  const meshIds: string[] = []
  const matCache = new Map<EquipmentMaterialPreset, MaterialId>()

  sceneApi.transaction(`插入${groupName}`, () => {
    groupId = sceneApi.createObject({
      name: groupName,
      kind: 'group',
      transform: { position: [x, y, z] },
      tags: ['施工设备', bp.categoryLabel, bp.label],
      userData: {
        atomicAssembly: true,
        equipmentId: bp.id,
        equipmentCategory: bp.category,
        equipmentCategoryLabel: bp.categoryLabel,
        equipmentSpec: bp.spec,
      },
    })

    for (const part of bp.parts) {
      const matId = ensureEquipmentMaterial(part.material, matCache)
      const hasRot =
        part.rot !== undefined &&
        (part.rot[0] !== 0 || part.rot[1] !== 0 || part.rot[2] !== 0)
      const oid = sceneApi.createObject({
        name: part.name,
        kind: 'mesh',
        parentId: groupId,
        component: { kind: part.kind, params: { ...part.params } },
        materialId: matId,
        transform: {
          position: [part.pos[0], part.pos[1], part.pos[2]],
          ...(hasRot && part.rot ? { rotation: quatFromEulerXYZ(part.rot[0], part.rot[1], part.rot[2]) } : {}),
        },
      })
      meshIds.push(String(oid))
    }
  })

  return {
    groupId: String(groupId),
    meshIds,
    label: groupName,
    blueprint: bp,
    position: [x, y, z],
  }
}

/** 向后兼容别名：等同于 insertEquipmentPrefab */
export function addEquipmentPrefab(
  id: EquipmentPrefabId,
  originXZ?: [number, number]
): InsertEquipmentResult {
  return insertEquipmentPrefab(id, originXZ)
}
