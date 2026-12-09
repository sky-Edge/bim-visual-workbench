/**
 * 十种圆润写实施工机械部件原语单测。
 * 强校验：validateGeometry === []、无 NaN、单位法线、封闭体 signedVol6 > 0、底面贴近 Y = 0、尺寸精准。
 */

import { describe, expect, it } from 'vitest'
import {
  EQUIPMENT_PART_KIND_LIST,
  boundsCenter,
  boundsSize,
  isComponentKind,
  isEquipmentPartKind,
  validateGeometry,
  type GeometryData,
} from '@bimvz/core-types'
import {
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_MATERIAL_DEFS,
  GeoBuilder,
  buildComponent,
  isRegisteredKind,
  makeCabShell,
  makeChamferCylinder,
  makeCrawlerTrack,
  makeCurvedCounterweight,
  makeCurvedHood,
  makeExcavatorBucket,
  makeMixerDrum,
  makeRoundedBox,
  makeTaperedBoom,
  makeTireWheel,
} from '../src/index.js'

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

function assertSolidGeometry(
  g: GeometryData,
  opts: { expectMinY?: number; minYTol?: number } = {},
): void {
  expect(validateGeometry(g)).toEqual([])
  expect(g.indices.length).toBeGreaterThan(0)
  expect(g.positions.length).toBeGreaterThan(0)

  for (let i = 0; i < g.positions.length; i++) {
    expect(Number.isFinite(g.positions[i])).toBe(true)
  }
  for (let i = 0; i < g.uvs.length; i++) {
    expect(Number.isFinite(g.uvs[i])).toBe(true)
  }
  for (let i = 0; i < g.normals.length; i += 3) {
    const nx = g.normals[i]
    const ny = g.normals[i + 1]
    const nz = g.normals[i + 2]
    expect(Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz)).toBe(true)
    const len = Math.hypot(nx, ny, nz)
    expect(len).toBeGreaterThan(0.95)
    expect(len).toBeLessThan(1.05)
  }

  expect(signedVol6(g)).toBeGreaterThan(0)

  const minY = opts.expectMinY ?? 0
  const tol = opts.minYTol ?? 0.015
  expect(Math.abs(g.bounds.min[1] - minY)).toBeLessThanOrEqual(tol)
}

function expectSizeNear(g: GeometryData, expected: [number, number, number], tol = 0.04): void {
  const s = boundsSize(g.bounds)
  expect(Math.abs(s[0] - expected[0])).toBeLessThanOrEqual(tol)
  expect(Math.abs(s[1] - expected[1])).toBeLessThanOrEqual(tol)
  expect(Math.abs(s[2] - expected[2])).toBeLessThanOrEqual(tol)
}

describe('GeoBuilder 平滑圆润原语', () => {
  it('addRoundedBox 生成正体积平滑圆角盒与世界米数 UV', () => {
    const g = new GeoBuilder().addRoundedBox(0, 0.75, 0, 2.0, 1.5, 3.0, 0.2, 4).build()
    assertSolidGeometry(g)
    expectSizeNear(g, [2.0, 1.5, 3.0], 0.005)
    // 验证最大 UV 接近实际米数尺度（>= 2.5m）
    let maxU = 0
    for (let i = 0; i < g.uvs.length; i += 2) maxU = Math.max(maxU, g.uvs[i])
    expect(maxU).toBeGreaterThan(2.5)
  })

  it('addLathe 三轴与极点封口均输出正体积', () => {
    const profile: Array<[number, number]> = [
      [0, -0.5],
      [0.4, -0.5],
      [0.6, 0],
      [0.3, 0.5],
      [0, 0.5],
    ]
    for (const axis of ['y', 'x', 'z'] as const) {
      const cy = axis === 'y' ? 0.5 : 0.6
      const g = new GeoBuilder().addLathe(0, cy, 0, profile, 24, axis, false).build()
      assertSolidGeometry(g)
    }
  })

  it('addBevelExtrude 支持凹轮廓耳切封口且三轴均正体积', () => {
    // L 形凹多边形
    const lShape: Array<[number, number]> = [
      [-0.5, 0],
      [0.5, 0],
      [0.5, 0.3],
      [-0.1, 0.3],
      [-0.1, 1.0],
      [-0.5, 1.0],
    ]
    const gx = new GeoBuilder().addBevelExtrude(0, 0, 0, lShape, 0.8, 0.04, 'x', 3).build()
    assertSolidGeometry(gx)
    const gy = new GeoBuilder().addBevelExtrude(0, 0.4, 0, lShape, 0.8, 0.04, 'y', 3).build()
    assertSolidGeometry(gy)
    const gz = new GeoBuilder().addBevelExtrude(0, 0, 0, lShape, 0.8, 0.04, 'z', 3).build()
    assertSolidGeometry(gz)
  })
})

describe('十种圆润参数化机械部件', () => {
  it('1. roundedBox 默认与自定义圆角尺寸准确、底面贴 Y=0', () => {
    const gDef = makeRoundedBox()
    assertSolidGeometry(gDef)
    expectSizeNear(gDef, [1, 1, 1], 0.005)

    const gCustom = makeRoundedBox({ width: 2.4, height: 1.2, depth: 3.6, radius: 0.25, segments: 5 })
    assertSolidGeometry(gCustom)
    expectSizeNear(gCustom, [2.4, 1.2, 3.6], 0.005)
  })

  it('2. chamferCylinder 覆盖 y / x / z 三轴与圆台', () => {
    const gy = makeChamferCylinder({ radiusTop: 0.4, radiusBottom: 0.5, height: 1.4, bevel: 0.06, axis: 'y' })
    assertSolidGeometry(gy)
    expectSizeNear(gy, [1.0, 1.4, 1.0], 0.01)

    const gx = makeChamferCylinder({ radiusTop: 0.35, radiusBottom: 0.35, height: 1.8, bevel: 0.05, axis: 'x' })
    assertSolidGeometry(gx)
    expectSizeNear(gx, [1.8, 0.7, 0.7], 0.01)

    const gz = makeChamferCylinder({ radiusTop: 0.3, radiusBottom: 0.45, height: 2.0, bevel: 0.05, axis: 'z' })
    assertSolidGeometry(gz)
    expectSizeNear(gz, [0.9, 0.9, 2.0], 0.01)
  })

  it('3. tireWheel 覆盖 tire / rim / both 三种拆件模式且同心落地', () => {
    const gBoth = makeTireWheel({ outerRadius: 0.6, width: 0.38, rimRadius: 0.3, part: 'both' })
    assertSolidGeometry(gBoth)
    expectSizeNear(gBoth, [0.38, 1.2, 1.2], 0.015)

    const gTire = makeTireWheel({ outerRadius: 0.6, width: 0.38, rimRadius: 0.3, part: 'tire' })
    assertSolidGeometry(gTire)
    expectSizeNear(gTire, [0.38, 1.2, 1.2], 0.015)

    // rim 与 tire 共享轮轴心 cy = outerRadius，方便直接同坐标拼装
    const gRim = makeTireWheel({ outerRadius: 0.6, width: 0.38, rimRadius: 0.3, part: 'rim' })
    assertSolidGeometry(gRim, { expectMinY: 0.6 - 0.3 * 1.02, minYTol: 0.02 })
    expect(boundsCenter(gRim.bounds)[1]).toBeCloseTo(0.6, 2)
  })

  it('4. crawlerTrack 跑道形圆头履带尺寸精准、底面贴 Y=0', () => {
    const g = makeCrawlerTrack({ length: 4.2, width: 0.62, height: 0.88, bevel: 0.06, segments: 16 })
    assertSolidGeometry(g)
    expectSizeNear(g, [0.62, 0.88, 4.2], 0.015)
  })

  it('5. cabShell 流线斜坡前挡驾驶室底面贴 Y=0、尺寸匹配', () => {
    const g = makeCabShell({
      width: 1.15,
      height: 1.65,
      depth: 1.85,
      roofDepth: 1.25,
      frontSlope: 0.38,
      radius: 0.12,
      segments: 4,
    })
    assertSolidGeometry(g)
    expectSizeNear(g, [1.15, 1.65, 1.85], 0.02)
  })

  it('6. curvedCounterweight 尾部弧形铸铁配重底面贴 Y=0、尺寸匹配', () => {
    const g = makeCurvedCounterweight({
      width: 2.6,
      height: 1.15,
      depth: 1.1,
      curveBulge: 0.45,
      bevel: 0.1,
      segments: 18,
    })
    assertSolidGeometry(g)
    expectSizeNear(g, [2.6, 1.15, 1.1], 0.02)
  })

  it('7. mixerDrum 梨形双锥搅拌滚筒底面贴 Y=0、环向连续 UV', () => {
    const g = makeMixerDrum({
      length: 5.2,
      maxRadius: 1.12,
      frontRadius: 0.62,
      rearRadius: 0.52,
      radialSegments: 28,
    })
    assertSolidGeometry(g)
    expectSizeNear(g, [2.24, 2.24, 5.2], 0.02)
    // 检查环向 u 覆盖 [0, 1]
    let minU = Infinity
    let maxU = -Infinity
    for (let i = 0; i < g.uvs.length; i += 2) {
      minU = Math.min(minU, g.uvs[i])
      maxU = Math.max(maxU, g.uvs[i])
    }
    expect(minU).toBeCloseTo(0, 3)
    expect(maxU).toBeCloseTo(1, 3)
  })

  it('8. excavatorBucket 覆盖 excavator / loader / dozer 三种风格与有/无斗齿', () => {
    const gExc = makeExcavatorBucket({ width: 1.2, height: 0.95, depth: 1.1, teeth: 5, style: 'excavator' })
    assertSolidGeometry(gExc)
    expect(boundsSize(gExc.bounds)[0]).toBeCloseTo(1.2, 1)

    const gLoader = makeExcavatorBucket({ width: 2.6, height: 1.1, depth: 1.3, teeth: 0, style: 'loader' })
    assertSolidGeometry(gLoader)
    expect(boundsSize(gLoader.bounds)[0]).toBeCloseTo(2.6, 1)

    const gDozer = makeExcavatorBucket({ width: 3.4, height: 1.25, depth: 0.95, teeth: 0, style: 'dozer' })
    assertSolidGeometry(gDozer)
    expect(boundsSize(gDozer.bounds)[0]).toBeCloseTo(3.4, 1)
  })

  it('9. taperedBoom 覆盖直臂 (arch=0) 与弯臂 (arch>0) 且底面贴 Y=0', () => {
    const gStraight = makeTaperedBoom({
      length: 5.0,
      rootWidth: 0.55,
      rootHeight: 0.68,
      tipWidth: 0.34,
      tipHeight: 0.42,
      radius: 0.07,
      arch: 0,
    })
    assertSolidGeometry(gStraight)
    expectSizeNear(gStraight, [0.55, 0.68, 5.0], 0.02)
    expect(gStraight.bounds.min[2]).toBeCloseTo(0, 3)
    expect(gStraight.bounds.max[2]).toBeCloseTo(5.0, 2)

    const gArch = makeTaperedBoom({
      length: 5.6,
      rootWidth: 0.55,
      rootHeight: 0.68,
      tipWidth: 0.34,
      tipHeight: 0.42,
      radius: 0.07,
      arch: 0.55,
    })
    assertSolidGeometry(gArch)
    expect(boundsSize(gArch.bounds)[1]).toBeGreaterThan(1.0)
    expect(boundsSize(gArch.bounds)[2]).toBeCloseTo(5.6, 2)
  })

  it('10. curvedHood 流线斜坡发动机罩/重卡车头底面贴 Y=0、尺寸匹配', () => {
    const g = makeCurvedHood({
      width: 2.3,
      height: 1.35,
      depth: 2.1,
      noseDrop: 0.28,
      radius: 0.16,
      segments: 4,
    })
    assertSolidGeometry(g)
    expectSizeNear(g, [2.3, 1.35, 2.1], 0.02)
  })
})

describe('注册表与机械蓝图契约', () => {
  it('10 种 EquipmentPartKind 全部注册且可通过 buildComponent 生成有效几何', () => {
    expect(EQUIPMENT_PART_KIND_LIST).toHaveLength(10)
    for (const k of EQUIPMENT_PART_KIND_LIST) {
      expect(isEquipmentPartKind(k)).toBe(true)
      expect(isComponentKind(k)).toBe(true)
      expect(isRegisteredKind(k)).toBe(true)
      const g = buildComponent(k, {})
      assertSolidGeometry(g)
    }
  })

  it('机械分类与 18 种标准 PBR 材质定义完整', () => {
    expect(EQUIPMENT_CATEGORIES).toHaveLength(6)
    const matKeys = Object.keys(EQUIPMENT_MATERIAL_DEFS)
    expect(matKeys).toHaveLength(18)
    for (const [key, def] of Object.entries(EQUIPMENT_MATERIAL_DEFS)) {
      expect(def.name).toContain(key)
      expect(def.baseColor).toHaveLength(3)
      expect(def.roughness).toBeGreaterThanOrEqual(0)
      expect(def.roughness).toBeLessThanOrEqual(1)
      expect(def.metalness).toBeGreaterThanOrEqual(0)
      expect(def.metalness).toBeLessThanOrEqual(1)
    }
    expect(EQUIPMENT_MATERIAL_DEFS.beaconAmber.emissive).toEqual([0.95, 0.48, 0.04])
  })
})
