/**
 * 全部 19 种施工机械蓝图全量回归测试。
 *
 * 强校验项：
 * 1. 19 种蓝图 ID 唯一、符合冻结契约且覆盖全部 6 大机械分类；
 * 2. 所有子件材质均属于标准 18 套 EQUIPMENT_MATERIAL_DEFS；
 * 3. 所有子件经 buildComponent 生成后 validateGeometry === []、无 NaN 且封闭体 signedVol6 > 0；
 * 4. 按 part.pos 与 part.rot（Three.js XYZ 欧拉角）变换真实顶点后，整机包围盒 minY 精确贴地（|minY| <= 0.03）且三维尺寸合理。
 */

import { describe, expect, it } from 'vitest'
import { validateGeometry, type GeometryData } from '@bimvz/core-types'
import {
  EQUIPMENT_BLUEPRINTS,
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_MATERIAL_DEFS,
  buildComponent,
  getEquipmentBlueprint,
  listEquipmentBlueprints,
  type EquipmentBlueprint,
} from '../src/index.js'

const EXPECTED_IDS = [
  'excavator',
  'wheelLoader',
  'bulldozer',
  'motorGrader',
  'mobileCrane',
  'boomTruck',
  'crawlerCrane',
  'towerCrane',
  'concreteMixer',
  'concretePump',
  'rotaryDrill',
  'pileDriver',
  'roadRoller',
  'asphaltPaver',
  'dumpTruck',
  'flatbedTrailer',
  'aerialLift',
  'siteContainer',
  'fence',
] as const

function signedVol6(g: GeometryData): number {
  let v = 0
  for (let i = 0; i < g.indices.length; i += 3) {
    const i0 = g.indices[i] * 3
    const i1 = g.indices[i + 1] * 3
    const i2 = g.indices[i + 2] * 3
    const ax = g.positions[i0]
    const ay = g.positions[i0 + 1]
    const az = g.positions[i0 + 2]
    const bx = g.positions[i1]
    const by = g.positions[i1 + 1]
    const bz = g.positions[i1 + 2]
    const cx = g.positions[i2]
    const cy = g.positions[i2 + 1]
    const cz = g.positions[i2 + 2]
    v += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)
  }
  return v
}

/** 计算整台机械经所有子件 pos + XYZ 欧拉角 rot 变换后的真实世界包围盒 */
function computeEquipmentWorldBounds(bp: EquipmentBlueprint): {
  min: [number, number, number]
  max: [number, number, number]
  partsChecked: number
} {
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity

  for (const part of bp.parts) {
    expect(part.material in EQUIPMENT_MATERIAL_DEFS).toBe(true)

    const g = buildComponent(part.kind, part.params)
    expect(validateGeometry(g)).toEqual([])
    expect(g.indices.length).toBeGreaterThan(0)
    expect(signedVol6(g)).toBeGreaterThan(0)

    const [px, py, pz] = part.pos
    const [rx, ry, rz] = part.rot ?? [0, 0, 0]
    const cx = Math.cos(rx)
    const sx = Math.sin(rx)
    const cy = Math.cos(ry)
    const sy = Math.sin(ry)
    const cz = Math.cos(rz)
    const sz = Math.sin(rz)

    // Three.js Euler('XYZ') 旋转矩阵：R = Rx(rx) * Ry(ry) * Rz(rz)
    for (let i = 0; i < g.positions.length; i += 3) {
      const x0 = g.positions[i]
      const y0 = g.positions[i + 1]
      const z0 = g.positions[i + 2]

      // Rz
      const x1 = x0 * cz - y0 * sz
      const y1 = x0 * sz + y0 * cz
      const z1 = z0

      // Ry
      const x2 = x1 * cy + z1 * sy
      const y2 = y1
      const z2 = -x1 * sy + z1 * cy

      // Rx + 平移
      const wx = x2 + px
      const wy = y2 * cx - z2 * sx + py
      const wz = y2 * sx + z2 * cx + pz

      if (wx < minX) minX = wx
      if (wy < minY) minY = wy
      if (wz < minZ) minZ = wz
      if (wx > maxX) maxX = wx
      if (wy > maxY) maxY = wy
      if (wz > maxZ) maxZ = wz
    }
  }

  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    partsChecked: bp.parts.length,
  }
}

describe('施工机械蓝图汇总与查询 API', () => {
  it('共 19 种唯一 ID 且与冻结清单一致、覆盖全部 6 大分类', () => {
    expect(EQUIPMENT_BLUEPRINTS).toHaveLength(19)

    const ids = EQUIPMENT_BLUEPRINTS.map((bp) => bp.id)
    expect(new Set(ids).size).toBe(19)
    for (const id of EXPECTED_IDS) {
      const found = getEquipmentBlueprint(id)
      expect(found, `missing blueprint ${id}`).toBeDefined()
      expect(found?.id).toBe(id)
      expect(found?.parts.length).toBeGreaterThanOrEqual(4)
    }
    expect(getEquipmentBlueprint('non-existent-id')).toBeUndefined()

    // 覆盖全部 6 大分类且 listEquipmentBlueprints 筛选一致
    expect(listEquipmentBlueprints()).toHaveLength(19)
    let totalByCat = 0
    for (const cat of EQUIPMENT_CATEGORIES) {
      const list = listEquipmentBlueprints(cat.id)
      expect(list.length, `category ${cat.id} should not be empty`).toBeGreaterThan(0)
      for (const bp of list) expect(bp.category).toBe(cat.id)
      totalByCat += list.length
    }
    expect(totalByCat).toBe(19)
  })
})

describe('19 种施工机械几何完整性与精确落地校验', () => {
  for (const bp of EQUIPMENT_BLUEPRINTS) {
    it(`${bp.id}（${bp.label}，${bp.parts.length} 部件）：几何有效、正体积且精确贴地`, () => {
      const { min, max, partsChecked } = computeEquipmentWorldBounds(bp)
      expect(partsChecked).toBe(bp.parts.length)

      for (let axis = 0; axis < 3; axis++) {
        expect(Number.isFinite(min[axis])).toBe(true)
        expect(Number.isFinite(max[axis])).toBe(true)
        const span = max[axis] - min[axis]
        expect(span).toBeGreaterThan(0.2)
        expect(span).toBeLessThan(60)
      }

      // 整机最低点精确贴地 |minY| <= 0.03m
      expect(Math.abs(min[1]), `${bp.id} minY=${min[1]}`).toBeLessThanOrEqual(0.03)
    })
  }
})
