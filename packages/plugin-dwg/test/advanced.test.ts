/**
 * A1 深化能力单测：
 * 1. chainOpens 散线串接成环
 * 2. groupHoles + triangulateWithHoles + extrudeShape 带洞挤出
 * 3. fitOrientedBox + 承台/墩柱参数化识别 + 异形自动回落挤出
 * 4. buildScene 自动编组 + 挤出几何跨存盘持久化
 */

import { describe, expect, it } from 'vitest'
import { validateGeometry } from '@bimvz/core-types'
import { createSceneApi } from '@bimvz/scene-core'
import {
  buildScene,
  chainOpens,
  extrudeShape,
  fitOrientedBox,
  groupHoles,
  pierShaftComponent,
  pileCapComponent,
  triangulateWithHoles,
  type Drawing,
  type Pt,
} from '../src/index.js'

function mockDrawing(partial: Partial<Drawing>): Drawing {
  return {
    fileName: 'test.dwg',
    fileSize: 1024,
    format: 'dwg',
    version: 'AC1032',
    bbox: [0, 0, 20, 20],
    core: [0, 0, 20, 20],
    layers: [],
    shapes: [],
    opens: [],
    points: [],
    texts: [],
    entityCount: 0,
    expandedCount: 0,
    parseMs: 1,
    sizeM: { m: { w: 20, h: 20 }, mm: { w: 0.02, h: 0.02 }, cm: { w: 0.2, h: 0.2 } },
    guess: { unit: 'm', reason: 'test' },
    warnings: [],
    layerNames: [],
    ...partial,
  }
}

function rectPts(x0: number, y0: number, x1: number, y1: number): Pt[] {
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ]
}

describe('A1 深化：散线串接、带洞挤出、承台/墩柱参数化与编组', () => {
  it('chainOpens 能将乱序且反向的四条散线串接成闭合轮廓，散落未闭线段保持在 opens', () => {
    const d = mockDrawing({
      layers: [
        {
          name: '挡块',
          entities: 5,
          closedPolys: 0,
          openPolys: 0,
          lines: 5,
          hatches: 0,
          circles: 0,
          texts: 0,
          inserts: 0,
          bbox: [0, 0, 10, 10],
        },
      ],
      opens: [
        // 故意打乱顺序且部分反向，带 0.01 m 微小缝隙
        { id: 1, layer: '挡块', pts: [{ x: 0, y: 0 }, { x: 4, y: 0 }] },
        { id: 2, layer: '挡块', pts: [{ x: 4, y: 2 }, { x: 0, y: 2 }] },
        { id: 3, layer: '挡块', pts: [{ x: 4, y: 2 }, { x: 4.005, y: 0 }] },
        { id: 4, layer: '挡块', pts: [{ x: 0, y: 0.005 }, { x: 0, y: 2 }] },
        // 孤立的一条开放线段，不应强行闭合
        { id: 5, layer: '挡块', pts: [{ x: 8, y: 8 }, { x: 10, y: 9 }] },
      ],
    })

    const res = chainOpens(d, { tolerance: 0.05 })
    expect(res.chainedTotal).toBe(1)
    expect(res.chainedByLayer['挡块']).toBe(1)
    expect(res.remainingOpens).toBe(1)
    expect(res.drawing.shapes).toHaveLength(1)
    expect(res.drawing.shapes[0].fromChain).toBe(true)
    expect(res.drawing.shapes[0].area).toBeCloseTo(8, 1)
    expect(res.drawing.layers[0].closedPolys).toBe(1)
  })

  it('groupHoles + triangulateWithHoles + extrudeShape 正确挖空内洞并生成合法闭合体', () => {
    // 10x6 外框 + 4x2 内洞（净面积 60 - 8 = 52）
    const d = mockDrawing({
      shapes: [
        {
          id: 1,
          layer: '涵洞',
          kind: 'poly',
          pts: rectPts(0, 0, 10, 6),
          area: 60,
          bbox: [0, 0, 10, 6],
        },
        {
          id: 2,
          layer: '涵洞',
          kind: 'poly',
          pts: rectPts(3, 2, 7, 4),
          area: 8,
          bbox: [3, 2, 7, 4],
        },
      ],
    })

    const grouped = groupHoles(d)
    expect(grouped.shapes).toHaveLength(1)
    expect(grouped.shapes[0].holes).toHaveLength(1)
    expect(grouped.shapes[0].area).toBeCloseTo(52, 5)

    // 校验三角化后的总面积精确等于 52
    const { ring, indices } = triangulateWithHoles(grouped.shapes[0].pts, grouped.shapes[0].holes!)
    let triArea = 0
    for (let i = 0; i < indices.length; i += 3) {
      const a = ring[indices[i]]
      const b = ring[indices[i + 1]]
      const c = ring[indices[i + 2]]
      triArea += Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2
    }
    expect(triArea).toBeCloseTo(52, 4)

    // 挤出成 3 米高几何体，验证几何自检 0 报错
    const geo = extrudeShape(grouped.shapes[0], { height: 3, baseY: 0 })
    expect(geo).not.toBeNull()
    expect(validateGeometry(geo!)).toEqual([])
    expect(geo!.bounds.max[1] - geo!.bounds.min[1]).toBeCloseTo(3, 5)
  })

  it('fitOrientedBox 与 pileCapComponent / pierShaftComponent 识别斜置矩形并让异形轮廓回落挤出', () => {
    // 绕原点旋转 30° 的 6m x 3m 承台
    const rad = Math.PI / 6
    const rot = (x: number, y: number): Pt => ({
      x: 10 + x * Math.cos(rad) - y * Math.sin(rad),
      y: 5 + x * Math.sin(rad) + y * Math.cos(rad),
    })
    const tiltedCap = [rot(-3, -1.5), rot(3, -1.5), rot(3, 1.5), rot(-3, 1.5)]
    const obb = fitOrientedBox(tiltedCap)
    expect(obb).not.toBeNull()
    expect(obb!.width).toBeCloseTo(6, 2)
    expect(obb!.depth).toBeCloseTo(3, 2)
    expect(obb!.yaw).toBeCloseTo(rad, 2)
    expect(obb!.fillRatio).toBeCloseTo(1, 2)

    // L 型异形承台（fillRatio ≈ 0.52 < 0.72），应回落到挤出
    const lShape: Pt[] = [
      { x: 0, y: 0 },
      { x: 6, y: 0 },
      { x: 6, y: 2 },
      { x: 2, y: 2 },
      { x: 2, y: 6 },
      { x: 0, y: 6 },
    ]

    const d = mockDrawing({
      fileName: 'bridge.dwg',
      shapes: [
        { id: 1, layer: '承台', kind: 'poly', pts: tiltedCap, area: 18, bbox: [6, 1, 14, 9] },
        { id: 2, layer: '承台', kind: 'poly', pts: lShape, area: 20, bbox: [0, 0, 6, 6] },
        { id: 3, layer: '墩柱', kind: 'poly', pts: rectPts(9, 4, 11, 6), area: 4, bbox: [9, 4, 11, 6] },
      ],
    })

    const api = createSceneApi()
    const res = buildScene(api, d, {
      origin: { x: 500000, y: 3400000 },
      groupName: '翻模 · bridge.dwg',
      layers: [
        { layer: '承台', height: 2, baseY: 0, component: pileCapComponent(2) },
        { layer: '墩柱', height: 6, baseY: 2, component: pierShaftComponent(6) },
      ],
    })

    expect(res.groupId).toBeDefined()
    expect(res.objects).toHaveLength(3)

    const capObj = api.getObject(res.objects[0])!
    const lObj = api.getObject(res.objects[1])!
    const pierObj = api.getObject(res.objects[2])!

    expect(capObj.parentId).toBe(res.groupId)
    expect(capObj.component?.kind).toBe('pileCap')
    expect(capObj.component?.params.width).toBeCloseTo(6, 2)
    expect(capObj.component?.params.depth).toBeCloseTo(3, 2)
    // 旋转角正确写入四元数 Y 分量
    expect(capObj.transform.rotation[1]).toBeCloseTo(Math.sin(rad / 2), 3)

    // 异形承台平滑回落为导入挤出几何
    expect(lObj.component).toBeUndefined()
    expect(lObj.importedGeometryKey).toBeTruthy()
    expect(api.getGeometry(lObj.id)).not.toBeNull()
    expect(res.issues.some((i) => i.layer === '承台')).toBe(true)

    // 墩柱转为参数化 pierShaft
    expect(pierObj.component?.kind).toBe('pierShaft')
    expect(pierObj.component?.params.height).toBe(6)

    // 跨存盘重开后，参数化构件与异形挤出构件的几何均完整可用
    const saved = api.serialize()
    const reopened = createSceneApi()
    reopened.deserialize(saved)
    expect(reopened.getGeometry(capObj.id)).not.toBeNull()
    expect(reopened.getGeometry(lObj.id)).not.toBeNull()
    expect(reopened.getGeometry(pierObj.id)).not.toBeNull()
  })
})
