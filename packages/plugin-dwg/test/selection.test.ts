import { describe, expect, it } from 'vitest'
import {
  applySelectionOp,
  selectShapesByPolygon,
  selectShapesByRect,
  type DrawShape,
} from '../src/index.js'

function makeRectShape(id: number, layer: string, x0: number, y0: number, x1: number, y1: number): DrawShape {
  return {
    id,
    layer,
    kind: 'poly',
    pts: [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ],
    bbox: [x0, y0, x1, y1],
    area: (x1 - x0) * (y1 - y0),
  }
}

function makeCircleShape(id: number, layer: string, cx: number, cy: number, r: number): DrawShape {
  return {
    id,
    layer,
    kind: 'circle',
    pts: [],
    center: { x: cx, y: cy },
    r,
    bbox: [cx - r, cy - r, cx + r, cy + r],
    area: Math.PI * r * r,
  }
}

describe('CAD 2D 选区几何与加减选', () => {
  const cap = makeRectShape(1, '承台', 0, 0, 12, 8)
  const pile1 = makeCircleShape(2, '桩基', 2, 2, 0.75)
  const pile2 = makeCircleShape(3, '桩基', 2, 6, 0.75)
  const pile3 = makeCircleShape(4, '桩基', 10, 2, 0.75)
  const pile4 = makeCircleShape(5, '桩基', 10, 6, 0.75)
  const neighborCap = makeRectShape(6, '承台', 18, 12, 30, 20)
  const shapes = [cap, pile1, pile2, pile3, pile4, neighborCap]

  it('矩形左→右窗选（全包）只选完全落在框内的桩基，不误选外围大承台', () => {
    const windowHits = selectShapesByRect(shapes, 0.5, 0.5, 4, 7.5, false)
    expect(windowHits.map((s) => s.id)).toEqual([2, 3])
  })

  it('矩形右→左交叉窗选（碰边即选）会同时选中被框边穿过的承台', () => {
    const crossingHits = selectShapesByRect(shapes, 0.5, 0.5, 4, 7.5, true)
    expect(crossingHits.map((s) => s.id)).toEqual([1, 2, 3])
  })

  it('自由套索 / 多边形在斜向选区下精准框出目标桩基，不误选隔壁承台与外围承台', () => {
    // 沿对角线斜向圈住 pile2(2,6) 和 pile3(10,2)
    const diagonalPoly = [
      { x: 0.5, y: 7.5 },
      { x: 4.0, y: 7.5 },
      { x: 11.5, y: 2.5 },
      { x: 9.0, y: 0.5 },
      { x: 0.5, y: 4.5 },
    ]
    const strictHits = selectShapesByPolygon(shapes, diagonalPoly, false)
    expect(strictHits.map((s) => s.id)).toEqual([3, 4])

    const crossingHits = selectShapesByPolygon(shapes, diagonalPoly, true)
    expect(crossingHits.map((s) => s.id)).toContain(1)
    expect(crossingHits.map((s) => s.id)).not.toContain(6)
  })

  it('Ctrl 加选与 Shift 减选布尔运算准确无误', () => {
    let sel = applySelectionOp([], [1, 2, 3], 'replace')
    expect(sel).toEqual([1, 2, 3])

    // Ctrl 加选 4, 5（含重复 3 不重复添加）
    sel = applySelectionOp(sel, [3, 4, 5], 'add')
    expect(sel).toEqual([1, 2, 3, 4, 5])

    // Shift 减选把误框的承台 1 减去
    sel = applySelectionOp(sel, [1], 'subtract')
    expect(sel).toEqual([2, 3, 4, 5])
  })
})
