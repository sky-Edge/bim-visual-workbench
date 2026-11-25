/**
 * 十二种基础体：给定参数，断言包围盒尺寸。
 * 顺带跑一遍 validateGeometry，避免索引越界、法线数量对不上这类低级错误。
 */

import { describe, expect, it } from 'vitest'
import { boundsSize, validateGeometry, type GeometryData } from '@bimvz/core-types'
import {
  makeBox, makeCylinder, makeCone, makeSphere, makeCapsule, makeTorus,
  makePlane, makeDisc, makeWedge, makePyramid, makePrism, makeTube,
} from '../src/index.js'

const near = (g: GeometryData, expect3: [number, number, number], tol = 0.02): void => {
  const s = boundsSize(g.bounds)
  expect(s[0]).toBeCloseTo(expect3[0], -Math.log10(tol))
  expect(s[1]).toBeCloseTo(expect3[1], -Math.log10(tol))
  expect(s[2]).toBeCloseTo(expect3[2], -Math.log10(tol))
  expect(validateGeometry(g)).toEqual([])
}

describe('基础体包围盒', () => {
  it('box 2×3×4', () => near(makeBox({ width: 2, height: 3, depth: 4 }), [2, 3, 4]))

  it('cylinder r1 h5', () => near(makeCylinder({ radius: 1, height: 5 }), [2, 5, 2]))

  it('cone r1 h5', () => near(makeCone({ radius: 1, height: 5 }), [2, 5, 2]))

  it('sphere r1', () => near(makeSphere({ radius: 1 }), [2, 2, 2]))

  it('capsule r0.5 h3', () => near(makeCapsule({ radius: 0.5, height: 3 }), [1, 3, 1]))

  it('torus R2 r0.3', () => near(makeTorus({ radius: 2, tube: 0.3 }), [4.6, 0.6, 4.6], 0.05))

  it('plane 2×4 是零高度的面', () => near(makePlane({ width: 2, depth: 4 }), [2, 0, 4]))

  it('disc r1.5 是零高度的面', () => near(makeDisc({ radius: 1.5 }), [3, 0, 3], 0.05))

  it('wedge 2×3×4', () => near(makeWedge({ width: 2, height: 3, depth: 4 }), [2, 3, 4]))

  it('pyramid 2×3×4', () => near(makePyramid({ width: 2, height: 3, depth: 4 }), [2, 3, 4]))

  it('prism 正方形截面 2×2 拉伸 5', () =>
    near(
      makePrism({
        points: [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ],
        height: 5,
      }),
      [2, 5, 2],
    ))

  it('tube 外径 2 内径 1.2 高 2', () => near(makeTube({ radius: 1, innerRadius: 0.6, height: 2 }), [2, 2, 2], 0.05))
})

describe('参数守卫', () => {
  it('负尺寸被拒绝', () => {
    expect(() => makeBox({ width: -1, height: 1, depth: 1 })).toThrow(/positive/)
  })
  it('零高度被拒绝', () => {
    expect(() => makeCylinder({ radius: 1, height: 0 })).toThrow(/positive/)
  })
  it('胶囊高度小于直径被拒绝', () => {
    expect(() => makeCapsule({ radius: 1, height: 1 })).toThrow(/2\*radius/)
  })
  it('管壁内径不小于外径被拒绝', () => {
    expect(() => makeTube({ radius: 1, innerRadius: 1.2, height: 1 })).toThrow(/innerRadius/)
  })
  it('棱柱点数不足被拒绝', () => {
    expect(() => makePrism({ points: [[0, 0]], height: 1 })).toThrow(/3 vertices/)
  })
})
