/**
 * 挤出验收：形状对、尺寸对、法线朝外、凹多边形不破面。
 */

import { describe, expect, it } from 'vitest'
import { boundsSize, validateGeometry } from '@bimvz/core-types'
import { triangulate, signedArea } from '../src/triangulate.js'
import { extrudeShape } from '../src/extrude.js'
import type { DrawShape, Pt } from '../src/types.js'

const poly = (pts: [number, number][], layer = '承台'): DrawShape => {
  const p: Pt[] = pts.map(([x, y]) => ({ x, y }))
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const q of p) { minX = Math.min(minX, q.x); minY = Math.min(minY, q.y); maxX = Math.max(maxX, q.x); maxY = Math.max(maxY, q.y) }
  return { id: 1, layer, kind: 'poly', pts: p, area: Math.abs(signedArea(p)), bbox: [minX, minY, maxX, maxY] }
}

describe('三角化', () => {
  it('正方形切成 2 个三角形', () => {
    const t = triangulate([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }])
    expect(t.length).toBe(6)
  })

  it('顺时针输入也能切（自动反转）', () => {
    const t = triangulate([{ x: 0, y: 0 }, { x: 0, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 0 }])
    expect(t.length).toBe(6)
  })

  it('L 形凹多边形：切成 4 个三角形，覆盖面积对得上', () => {
    const L = [
      { x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 2 },
      { x: 2, y: 2 }, { x: 2, y: 6 }, { x: 0, y: 6 },
    ]
    const t = triangulate(L)
    expect(t.length).toBe(12) // 6 边形 → 4 个三角形
    // 面积核对：三角形面积之和 = 多边形面积
    let sum = 0
    for (let i = 0; i < t.length; i += 3) {
      const a = L[t[i]], b = L[t[i + 1]], c = L[t[i + 2]]
      sum += Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2
    }
    expect(sum).toBeCloseTo(20, 4) // 6×2 + 2×4 = 20
  })

  it('重复点自动去掉', () => {
    const t = triangulate([
      { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }, { x: 0, y: 4 },
    ])
    expect(t.length).toBe(6)
  })
})

describe('挤出', () => {
  it('6×6 承台挤出 2 米，包围盒对', () => {
    const g = extrudeShape(poly([[0, 0], [6, 0], [6, 6], [0, 6]]), { height: 2 })!
    const s = boundsSize(g.bounds)
    expect(s[0]).toBeCloseTo(6, 3)
    expect(s[1]).toBeCloseTo(2, 3)
    expect(s[2]).toBeCloseTo(6, 3)
    expect(validateGeometry(g)).toEqual([])
  })

  it('底面标高生效', () => {
    const g = extrudeShape(poly([[0, 0], [4, 0], [4, 4], [0, 4]]), { height: 3, baseY: 5 })!
    expect(g.bounds.min[1]).toBeCloseTo(5, 3)
    expect(g.bounds.max[1]).toBeCloseTo(8, 3)
  })

  it('负高度向下长（桩）', () => {
    const g = extrudeShape(poly([[0, 0], [2, 0], [2, 2], [0, 2]]), { height: -12 })!
    expect(g.bounds.min[1]).toBeCloseTo(-12, 3)
    expect(g.bounds.max[1]).toBeCloseTo(0, 3)
  })

  it('圆挤出，直径等于 2r', () => {
    const c: DrawShape = {
      id: 2, layer: '桩基', kind: 'circle', pts: [], center: { x: 10, y: 10 }, r: 0.75,
      area: Math.PI * 0.75 * 0.75, bbox: [9.25, 9.25, 10.75, 10.75],
    }
    const g = extrudeShape(c, { height: 12, baseY: -12 })!
    const s = boundsSize(g.bounds)
    expect(s[0]).toBeCloseTo(1.5, 2)
    expect(s[2]).toBeCloseTo(1.5, 2)
    expect(validateGeometry(g)).toEqual([])
  })

  it('L 形挤出不破面，体积合理', () => {
    const g = extrudeShape(poly([[0, 0], [6, 0], [6, 2], [2, 2], [2, 6], [0, 6]]), { height: 1 })!
    expect(validateGeometry(g)).toEqual([])
    // 顶面 4 个三角形 + 底面 4 个 + 6 个侧面四边形 = 4+4+12 个三角形
    expect(g.indices.length / 3).toBe(4 + 4 + 6 * 2)
  })

  it('退化轮廓返回 null', () => {
    expect(extrudeShape(poly([[0, 0], [1, 0], [2, 0]]), { height: 1 })).toBeNull()
    expect(extrudeShape(poly([[0, 0], [4, 0], [4, 4], [0, 4]]), { height: 0 })).toBeNull()
  })
})
