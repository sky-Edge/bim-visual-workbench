/**
 * 施工机械蓝图库统一入口：汇总 6 大类 19 种圆润写实施工机械蓝图与查询工具。
 */

export * from './types.js'
export { EARTHMOVING_AND_CRANE_BLUEPRINTS } from './earthmoving-cranes.js'
export { CONCRETE_ROAD_SITE_BLUEPRINTS } from './concrete-road-site.js'

import type { EquipmentBlueprint, EquipmentCategory } from './types.js'
import { EARTHMOVING_AND_CRANE_BLUEPRINTS } from './earthmoving-cranes.js'
import { CONCRETE_ROAD_SITE_BLUEPRINTS } from './concrete-road-site.js'

/** 全部 19 种内置施工机械蓝图（按 6 大工程分类有序排列） */
export const EQUIPMENT_BLUEPRINTS: readonly EquipmentBlueprint[] = [
  ...EARTHMOVING_AND_CRANE_BLUEPRINTS,
  ...CONCRETE_ROAD_SITE_BLUEPRINTS,
]

const BLUEPRINT_MAP: ReadonlyMap<string, EquipmentBlueprint> = new Map(
  EQUIPMENT_BLUEPRINTS.map((bp) => [bp.id, bp]),
)

/** 按蓝图 ID 获取对应施工机械蓝图 */
export function getEquipmentBlueprint(id: string): EquipmentBlueprint | undefined {
  return BLUEPRINT_MAP.get(id)
}

/** 按工程分类筛选施工机械蓝图；不传 category 时返回全部 19 种 */
export function listEquipmentBlueprints(category?: EquipmentCategory): readonly EquipmentBlueprint[] {
  if (!category) return EQUIPMENT_BLUEPRINTS
  return EQUIPMENT_BLUEPRINTS.filter((bp) => bp.category === category)
}
