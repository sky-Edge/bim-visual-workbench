/**
 * 二十五种工程构件：每个函数一条，断言包围盒尺寸。
 *
 * 期望值都按"原点在底面中心、向 +Y 生长"的约定手算：
 * 有些构件带附属部分（盖梁挡块、桥台背墙、板房屋顶），包围盒会比主体大，
 * 这里如实写出来，改实现时数字一变就会红。
 */

import { describe, expect, it } from 'vitest'
import { boundsSize, validateGeometry, type GeometryData } from '@bimvz/core-types'
import {
  makePile, makePileCap, makePierShaft, makePierCap, makeAbutment, makeFooting, makeBearing,
  makeBoxGirder, makeTGirder, makeSlab, makeDeckPavement, makeExpansionJoint,
  makeParapet, makeRetainingWall, makeSlope, makeDrainage, makeCulvert,
  makeSiteFence, makeSiteOffice, makeTemporaryRoad, makeGantryCrane, makeLaunchingGantry,
  makeColumn, makeWall, makeBeam,
  isRegisteredKind, buildComponent,
} from '../src/index.js'

const near = (g: GeometryData, expect3: [number, number, number], tol = 0.03): void => {
  const s = boundsSize(g.bounds)
  expect(s[0]).toBeCloseTo(expect3[0], -Math.log10(tol))
  expect(s[1]).toBeCloseTo(expect3[1], -Math.log10(tol))
  expect(s[2]).toBeCloseTo(expect3[2], -Math.log10(tol))
  expect(validateGeometry(g)).toEqual([])
}

describe('下部结构', () => {
  it('桩 Φ1.5 × 12', () => near(makePile({ diameter: 1.5, length: 12 }), [1.5, 12, 1.5]))
  it('承台 6 × 2 × 6（倒角不改外框）', () => near(makePileCap({ width: 6, height: 2, depth: 6 }), [6, 2, 6]))
  it('墩身 2 × 6 × 2（收坡在内侧）', () => near(makePierShaft({ width: 2, height: 6, depth: 2 }), [2, 6, 2]))
  it('盖梁 8 × 1.5 × 2 + 挡块（挡块高 0.27）', () =>
    near(makePierCap({ width: 8, height: 1.5, depth: 2, overhang: 0.18 }), [8, 1.77, 2]))
  it('桥台 10 × 8 × 4 + 背墙', () => near(makeAbutment({ width: 10, height: 8, depth: 4 }), [10, 10, 4]))
  it('扩大基础 6 × 2 × 6', () => near(makeFooting({ width: 6, height: 2, depth: 6 }), [6, 2, 6]))
  it('支座 0.4 × 0.2 × 0.4（上下钢板外扩 1.25 倍）', () =>
    near(makeBearing({ width: 0.4, height: 0.2, depth: 0.4 }), [0.5, 0.2, 0.5]))
})

describe('上部结构', () => {
  it('箱梁 25 × 1.8 × 8', () => near(makeBoxGirder({ length: 25, width: 8, height: 1.8 }), [25, 1.8, 8]))
  it('T 梁 25 × 2.4 × 2.2', () => near(makeTGirder({ length: 25, width: 2.4, height: 2.2 }), [25, 2.2, 2.4]))
  it('桥面板 25 × 0.25 × 8', () => near(makeSlab({ length: 25, width: 8, thickness: 0.25 }), [25, 0.25, 8]))
  it('桥面铺装 25 × 0.2 × 8', () =>
    near(makeDeckPavement({ length: 25, width: 8, thickness: 0.2 }), [25, 0.2, 8]))
  it('伸缩缝 8 × 0.3 × 0.6', () =>
    near(makeExpansionJoint({ length: 8, width: 0.6, height: 0.3 }), [8, 0.3, 0.6]))
})

describe('附属工程', () => {
  it('防撞护栏 25 × 1.1 × 0.35（扶手外扩 1.25 倍）', () =>
    near(makeParapet({ length: 25, height: 1.1, thickness: 0.35 }), [25, 1.1, 0.4375]))
  it('挡墙 20 × 6（底宽 3 顶宽 1）', () =>
    near(makeRetainingWall({ length: 20, height: 6, baseWidth: 3, topWidth: 1 }), [20, 6, 3]))
  it('边坡 20 × 5 × 4', () => near(makeSlope({ length: 20, height: 5, run: 4 }), [20, 5, 4]))
  it('排水沟 50 × 0.6 × 0.8', () =>
    near(makeDrainage({ length: 50, width: 0.6, depth: 0.8 }), [50, 0.8, 0.6]))
  it('涵洞 30 × 3 × 4', () => near(makeCulvert({ length: 30, width: 4, height: 3 }), [30, 3, 4]))
})

describe('临建与机械', () => {
  it('围挡 120 × 2.2（立柱各伸出 0.05）', () =>
    near(makeSiteFence({ length: 120, height: 2.2, thickness: 0.1 }), [120.1, 2.2, 0.1]))
  it('板房 20 × 3 × 6（屋顶出檐 4%）', () =>
    near(makeSiteOffice({ length: 20, width: 6, height: 3 }), [20.8, 3.18, 6.48]))
  it('施工便道 140 × 0.15 × 6', () =>
    near(makeTemporaryRoad({ length: 140, width: 6, thickness: 0.15 }), [140, 0.15, 6]))
  it('龙门吊 跨度 30 高 18 长 8', () =>
    near(makeGantryCrane({ span: 30, height: 18, length: 8 }), [8, 18, 30]))
  it('架桥机 46 × 18 × 12', () =>
    near(makeLaunchingGantry({ length: 46, width: 12, height: 18 }), [46, 18, 12]))
})

describe('通用', () => {
  it('方柱 2 × 4 × 2', () => near(makeColumn({ width: 2, height: 4, depth: 2 }), [2, 4, 2]))
  it('圆柱 Φ3 × 4', () => near(makeColumn({ width: 0, height: 4, depth: 0, diameter: 3 }), [3, 4, 3]))
  it('墙 10 × 3 × 0.4', () => near(makeWall({ length: 10, height: 3, thickness: 0.4 }), [10, 3, 0.4]))
  it('梁 6 × 0.3 × 0.5', () => near(makeBeam({ length: 6, width: 0.5, height: 0.3 }), [6, 0.3, 0.5]))
})

describe('注册表', () => {
  it('25 种工程构件全部注册', () => {
    const kinds = [
      'pile', 'pileCap', 'pierShaft', 'pierCap', 'abutment', 'footing', 'bearing',
      'boxGirder', 'tGirder', 'slab', 'deckPavement', 'expansionJoint',
      'parapet', 'retainingWall', 'slope', 'drainage', 'culvert',
      'siteFence', 'siteOffice', 'temporaryRoad', 'gantryCrane', 'launchingGantry',
      'column', 'wall', 'beam',
    ]
    expect(kinds).toHaveLength(25)
    for (const k of kinds) expect(isRegisteredKind(k)).toBe(true)
  })

  it('通过注册表拿得到几何', () => {
    const g = buildComponent('pile', { diameter: 1.2, length: 10 })
    near(g, [1.2, 10, 1.2])
  })
})
