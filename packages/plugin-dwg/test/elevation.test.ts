/**
 * 桥梁结构变标高单测：
 * 1. clusterPiers 空间聚墩、桥轴线排序与图面墩号抓取
 * 2. parseElevationTable（Excel Tab / CSV / 无表头 / 承台顶&墩顶&桩底反算）与 matchElevationRows
 * 3. createPierElevationResolver + buildScene 按墩上下咬合、相对标高归零、按墩分子组
 * 4. createGradeElevationResolver 沿线纵坡控制点插值
 */

import { describe, expect, it } from 'vitest'
import { createSceneApi } from '@bimvz/scene-core'
import {
  buildScene,
  clusterPiers,
  createGradeElevationResolver,
  createManualPierCluster,
  createPierElevationResolver,
  evaluateGradeProfile,
  fitBridgeAxis,
  gradePointsFromSlope,
  matchElevationRows,
  mergePierClusters,
  parseElevationTable,
  reversePierClusters,
  supportsSlopeForRole,
  pierShaftComponent,
  pileCapComponent,
  type DrawShape,
  type Drawing,
  type Pt,
} from '../src/index.js'

function rect(x: number, y: number, w: number, h: number): Pt[] {
  return [
    { x: x - w / 2, y: y - h / 2 },
    { x: x + w / 2, y: y - h / 2 },
    { x: x + w / 2, y: y + h / 2 },
    { x: x - w / 2, y: y + h / 2 },
  ]
}

/** 构造一座 3 墩桥梁图纸（沿 X 方向每隔 30m 一座墩：垫层+4桩+承台+墩柱） */
function makeThreePierBridge(): Drawing {
  const shapes: DrawShape[] = []
  let id = 1
  const xs = [0, 30, 60]
  for (const x of xs) {
    // 4 根桩
    for (const [dx, dy] of [[-2, -1], [2, -1], [-2, 1], [2, 1]]) {
      shapes.push({
        id: id++,
        layer: '桩基',
        kind: 'circle',
        pts: [],
        center: { x: x + dx, y: dy },
        r: 0.75,
        area: Math.PI * 0.75 * 0.75,
        bbox: [x + dx - 0.75, dy - 0.75, x + dx + 0.75, dy + 0.75],
      })
    }
    // 承台垫层
    shapes.push({
      id: id++,
      layer: '承台垫层',
      kind: 'poly',
      pts: rect(x, 0, 6.4, 4.4),
      area: 6.4 * 4.4,
      bbox: [x - 3.2, -2.2, x + 3.2, 2.2],
    })
    // 承台
    shapes.push({
      id: id++,
      layer: '承台',
      kind: 'poly',
      pts: rect(x, 0, 6, 4),
      area: 24,
      bbox: [x - 3, -2, x + 3, 2],
    })
    // 墩柱
    shapes.push({
      id: id++,
      layer: '墩柱',
      kind: 'poly',
      pts: rect(x, 0, 2, 2),
      area: 4,
      bbox: [x - 1, -1, x + 1, 1],
    })
  }

  return {
    fileName: 'three-pier.dwg',
    fileSize: 2048,
    format: 'dwg',
    version: 'AC1032',
    bbox: [-5, -5, 65, 5],
    core: [-5, -5, 65, 5],
    layers: [
      { name: '桩基', entities: 12, closedPolys: 0, openPolys: 0, lines: 0, hatches: 0, circles: 12, texts: 0, inserts: 0, bbox: [-5, -5, 65, 5] },
      { name: '承台垫层', entities: 3, closedPolys: 3, openPolys: 0, lines: 0, hatches: 0, circles: 0, texts: 0, inserts: 0, bbox: [-5, -5, 65, 5] },
      { name: '承台', entities: 3, closedPolys: 3, openPolys: 0, lines: 0, hatches: 0, circles: 0, texts: 0, inserts: 0, bbox: [-5, -5, 65, 5] },
      { name: '墩柱', entities: 3, closedPolys: 3, openPolys: 0, lines: 0, hatches: 0, circles: 0, texts: 0, inserts: 0, bbox: [-5, -5, 65, 5] },
    ],
    shapes,
    opens: [],
    points: [],
    texts: [
      { layer: '标注', text: '0#台', at: { x: 0.5, y: 4 }, h: 1 },
      { layer: '标注', text: '1#墩', at: { x: 30, y: 4.5 }, h: 1 },
      { layer: '标注', text: '2#墩', at: { x: 60, y: 3.8 }, h: 1 },
    ],
    entityCount: 24,
    expandedCount: 24,
    parseMs: 2,
    sizeM: { m: { w: 70, h: 10 }, mm: { w: 0.07, h: 0.01 }, cm: { w: 0.7, h: 0.1 } },
    guess: { unit: 'm', reason: 'test' },
    warnings: [],
    layerNames: ['桩基', '承台垫层', '承台', '墩柱'],
  }
}

describe('A1 桥梁变标高：聚墩、Excel 标高表、上下咬合与纵坡', () => {
  it('clusterPiers 准确聚出 3 座墩台，按桥轴线排序并抓出图面墩号', () => {
    const d = makeThreePierBridge()
    const { clusters, axis } = clusterPiers(d, { radius: 8 })
    expect(clusters).toHaveLength(3)
    expect(axis.length).toBeCloseTo(60, 1)
    expect(clusters.map((c) => c.label)).toEqual(['0#台', '1#墩', '2#墩'])
    expect(clusters[0]!.shapeIds).toHaveLength(7) // 4桩+1垫层+1承台+1墩柱
    expect(clusters[1]!.stationM).toBeCloseTo(30, 1)
    expect(clusters[2]!.ratio).toBeCloseTo(1, 3)
  })

  it('parseElevationTable 支持 Excel 粘贴带表头（含承台顶/墩顶/桩底反算）与无表头', () => {
    const excelTsv = [
      '墩号\t承台顶标高\t承台厚\t墩顶标高\t桩底标高',
      '0#\t102.0\t2.0\t108.5\t85.0',
      '1#墩\t105.5\t2.5\t116.0\t80.0',
      '2#\t103.0\t2.0\t110.0\t86.0',
    ].join('\n')

    const parsed = parseElevationTable(excelTsv)
    expect(parsed).toHaveLength(3)
    expect(parsed[1]!.capTopY).toBe(105.5)
    expect(parsed[1]!.pierTopY).toBe(116)
    expect(parsed[1]!.pileBottomY).toBe(80)

    const d = makeThreePierBridge()
    const { clusters } = clusterPiers(d, { radius: 8 })
    const matched = matchElevationRows(clusters, parsed)
    expect(matched.exactMatched).toBe(3)
    expect(matched.unmatchedClusters).toBe(0)

    // 1#墩：承台顶 105.5 - 厚 2.5 = 承台底 103.0；墩高 = 116 - 105.5 = 10.5；桩长 = 103 - 80 = 23
    const p1 = matched.specs[1]!
    expect(p1.capBaseY).toBeCloseTo(103, 3)
    expect(p1.pierHeight).toBeCloseTo(10.5, 3)
    expect(p1.pileLength).toBeCloseTo(23, 3)

    // 无表头 CSV 兼容
    const noHeader = '0#台,10.0,2,6,15\n1#墩,12.5,2.5,8,20'
    const parsed2 = parseElevationTable(noHeader)
    expect(parsed2).toHaveLength(2)
    expect(parsed2[1]!.capBaseY).toBe(12.5)
    expect(parsed2[1]!.pileLength).toBe(20)
  })

  it('createPierElevationResolver + buildScene 保证同墩上下严密咬合并按墩分子组', () => {
    const d = makeThreePierBridge()
    const { clusters } = clusterPiers(d, { radius: 8 })
    const rows = parseElevationTable(
      ['墩号\t承台底标高\t承台厚\t墩顶标高\t桩长', '0#台\t100.0\t2.0\t108.0\t15', '1#墩\t103.0\t2.5\t115.5\t22', '2#墩\t101.0\t2.0\t109.0\t18'].join('\n')
    )
    const { specs } = matchElevationRows(clusters, rows)
    const { resolver, datumOffset } = createPierElevationResolver(clusters, specs, { normalizeToZero: true })
    expect(datumOffset).toBe(100)

    const api = createSceneApi()
    const res = buildScene(api, d, {
      origin: { x: 0, y: 0 },
      groupName: '翻模 · three-pier.dwg',
      groupByPier: true,
      resolveElevation: resolver,
      layers: [
        {
          layer: '桩基',
          role: 'pile',
          component: { kind: 'pile', params: (s) => ({ diameter: (s.r ?? 0.75) * 2, length: 12 }) },
        },
        { layer: '承台垫层', role: 'cushion', height: 0.2 },
        { layer: '承台', role: 'pileCap', height: 2, component: pileCapComponent(2) },
        { layer: '墩柱', role: 'pierShaft', height: 6, component: pierShaftComponent(6) },
      ],
    })

    // 3 座墩各自建了子组
    expect(Object.keys(res.pierGroupIds ?? {})).toHaveLength(3)
    const p1GroupId = res.pierGroupIds!['1#墩']!
    const p1Objs = api.listObjects().filter((o) => o.parentId === p1GroupId)
    expect(p1Objs).toHaveLength(7)

    // 查 1#墩（相对基准：承台底 = 103 - 100 = 3.0，承台厚 2.5 → 承台顶 5.5，墩顶 15.5 → 墩高 10.0，桩长 22 → 桩底 -19.0）
    const p1Cap = p1Objs.find((o) => o.tags.includes('承台'))!
    const p1Pier = p1Objs.find((o) => o.tags.includes('墩柱'))!
    const p1Pile = p1Objs.find((o) => o.tags.includes('桩基'))!
    const p1Cushion = p1Objs.find((o) => o.tags.includes('承台垫层'))!

    expect(p1Cap.transform.position[1]).toBeCloseTo(3.0, 3)
    expect(p1Cap.component?.params.height).toBeCloseTo(2.5, 3)
    expect(p1Cap.userData?.absoluteBaseY).toBeCloseTo(103.0, 3)

    // 墩底精确落在承台顶（5.5），墩高 = 10.0
    expect(p1Pier.transform.position[1]).toBeCloseTo(5.5, 3)
    expect(p1Pier.component?.params.height).toBeCloseTo(10.0, 3)

    // 桩底 = 3.0 - 22 = -19.0，桩长 = 22 → 桩顶精确抵承台底 3.0
    expect(p1Pile.transform.position[1]).toBeCloseTo(-19.0, 3)
    expect(p1Pile.component?.params.length).toBeCloseTo(22, 3)

    // 垫层为挤出几何，包围盒顶面精确抵承台底 3.0，底面 2.8
    const cushionGeo = api.getGeometry(p1Cushion.id)!
    expect(cushionGeo.bounds.min[1]).toBeCloseTo(2.8, 3)
    expect(cushionGeo.bounds.max[1]).toBeCloseTo(3.0, 3)
  })

  it('createGradeElevationResolver 按桥轴线纵坡控制点正确插值起伏标高', () => {
    const d = makeThreePierBridge()
    const axis = fitBridgeAxis(d.shapes.map((s) => (s.center ? s.center : { x: (s.bbox[0] + s.bbox[2]) / 2, y: (s.bbox[1] + s.bbox[3]) / 2 })))
    // 含边桩中心范围 [-2, 62]，总长 64 m，+5% 纵坡在中点处抬升 1.6 m → 11.6 m
    const pts = gradePointsFromSlope(10, 5, axis.length)
    expect(evaluateGradeProfile(0.5, pts)).toBeCloseTo(11.6, 2)

    // 只按承台中心拟合轴线时，三座承台正好位于 ratio = 0 / 0.5 / 1
    const capAxis = fitBridgeAxis(
      d.shapes
        .filter((s) => s.layer === '承台')
        .map((s) => ({ x: (s.bbox[0] + s.bbox[2]) / 2, y: (s.bbox[1] + s.bbox[3]) / 2 }))
    )
    const { resolver } = createGradeElevationResolver(capAxis, [
      { ratio: 0, elevation: 0 },
      { ratio: 0.5, elevation: 4 },
      { ratio: 1, elevation: 1 },
    ])

    const api = createSceneApi()
    const res = buildScene(api, d, {
      origin: { x: 0, y: 0 },
      resolveElevation: resolver,
      layers: [{ layer: '承台', role: 'pileCap', height: 2, baseY: 0, component: pileCapComponent(2) }],
    })

    const ys = res.objects.map((id) => api.getObject(id)!.transform.position[1]).sort((a, b) => a - b)
    expect(ys[0]).toBeCloseTo(0, 1)
    expect(ys[1]).toBeCloseTo(1, 1)
    expect(ys[2]).toBeCloseTo(4, 1)
  })

  it('双幅桥 + 孤立钢板桩杂件：默认合并左右幅并过滤孤立杂件，精确聚出 5 座墩并靠桩位名投票识别墩号', () => {
    const shapes: DrawShape[] = []
    const texts: { layer: string; text: string; at: Pt; h: number }[] = []
    let id = 1

    // 5 座双幅桥墩：沿 X 每 28 m 一跨；左幅 y=-10 m、右幅 y=+10 m（横向中心距 20 m）
    for (let p = 0; p < 5; p++) {
      const x = p * 28
      for (const y of [-10, 10]) {
        shapes.push({
          id: id++,
          layer: '承台',
          kind: 'poly',
          pts: rect(x, y, 6, 4),
          area: 24,
          bbox: [x - 3, y - 2, x + 3, y + 2],
        })
        shapes.push({
          id: id++,
          layer: '桩基',
          kind: 'circle',
          pts: [],
          center: { x: x - 1.5, y },
          r: 0.75,
          area: 1.77,
          bbox: [x - 2.25, y - 0.75, x - 0.75, y + 0.75],
        })
        shapes.push({
          id: id++,
          layer: '桩基',
          kind: 'circle',
          pts: [],
          center: { x: x + 1.5, y },
          r: 0.75,
          area: 1.77,
          bbox: [x + 0.75, y - 0.75, x + 2.25, y + 0.75],
        })
        // 只有桩位名标注，没有直接墩号文字
        texts.push({ layer: '桩位名', text: `P${p + 1}-1`, at: { x: x - 1.5, y }, h: 0.5 })
        texts.push({ layer: '桩位名', text: `P${p + 1}-2`, at: { x: x + 1.5, y }, h: 0.5 })
      }
    }

    // 远离桥墩的 3 段孤立钢板桩（不应被当成假墩！）
    for (let k = 0; k < 3; k++) {
      const gx = k * 40 + 10
      const gy = 48
      shapes.push({
        id: id++,
        layer: '钢板桩',
        kind: 'poly',
        pts: rect(gx, gy, 8, 1),
        area: 8,
        bbox: [gx - 4, gy - 0.5, gx + 4, gy + 0.5],
      })
    }

    const twinBridge: Drawing = {
      ...makeThreePierBridge(),
      shapes,
      texts,
    }

    // 1) 默认合并左右幅：精确聚出 5 座墩，3 段孤立钢板桩安全进入 unassignedShapeIds
    const res = clusterPiers(twinBridge)
    expect(res.clusters).toHaveLength(5)
    expect(res.unassignedShapeIds).toHaveLength(3)
    expect(res.clusters.map((c) => c.label)).toEqual(['P1#', 'P2#', 'P3#', 'P4#', 'P5#'])
    // 每座墩包含左右幅全部 2 承台 + 4 桩 = 6 个轮廓
    expect(res.clusters[0]!.shapeIds).toHaveLength(6)

    // 2) 关闭合并左右幅时：精确拆出 10 个独立承台墩位
    const splitRes = clusterPiers(twinBridge, { mergeTwinDecks: false, longitudinalRadius: 4 })
    expect(splitRes.clusters).toHaveLength(10)

    // 3) 若用户明确给出目标墩数（例如 5），即使横向容差设得很小，层次凝聚仍精确聚成 5 座墩
    const targetRes = clusterPiers(twinBridge, {
      mergeTwinDecks: true,
      transverseRadius: 10,
      targetPierCount: 5,
    })
    expect(targetRes.clusters).toHaveLength(5)

    // 4) 手动合并相邻两墩
    const manualMerged = mergePierClusters(splitRes.clusters, 0, 1)
    expect(manualMerged).toHaveLength(9)
    expect(manualMerged[0]!.shapeIds).toHaveLength(6)

    // 5) 跨径、周边文字依据、来源标记与起终点反转
    expect(res.clusters[0]!.spanFromPrevM).toBeNull()
    expect(res.clusters[1]!.spanFromPrevM).toBeCloseTo(28, 1)
    expect(res.clusters[0]!.labelSource).toBe('pile-vote')
    expect(res.clusters[0]!.nearbyTexts).toContain('P1-1')

    const rev = reversePierClusters(res.clusters)
    expect(rev.map((c) => c.label)).toEqual(['P5#', 'P4#', 'P3#', 'P2#', 'P1#'])
    expect(rev[0]!.stationM).toBeCloseTo(0, 1)
    expect(rev[1]!.spanFromPrevM).toBeCloseTo(28, 1)

    // 6) createPierLabels 在每座墩顶生成「墩号 + 标高」三维核对标注
    const { specs } = matchElevationRows(res.clusters, parseElevationTable('P1#\t100\t2\t6\t15\nP2#\t102\t2\t7\t18'))
    const { resolver } = createPierElevationResolver(res.clusters, specs, { normalizeToZero: true })
    const api = createSceneApi()
    buildScene(api, twinBridge, {
      origin: { x: 0, y: 0 },
      groupName: '翻模 · twin',
      groupByPier: true,
      createPierLabels: true,
      resolveElevation: resolver,
      layers: [
        { layer: '承台', role: 'pileCap', height: 2, component: pileCapComponent(2) },
        { layer: '桩基', role: 'pile', component: { kind: 'pile', params: (s) => ({ diameter: (s.r ?? 0.75) * 2, length: 12 }) } },
      ],
    })
    const annots = api.listObjects({ kind: 'annotation' })
    expect(annots).toHaveLength(5)
    expect(annots.some((a) => a.annotation?.text?.includes('P1#') && a.annotation?.text?.includes('承台底100.0'))).toBe(true)
  })

  it('shapeOverrides 单构件覆写（底标高/顶标高/横坡/纵坡）精确生效且局部居中倾斜', () => {
    const d = makeThreePierBridge()
    const targetCap = d.shapes.find((s) => s.layer === '承台')!
    const targetCushion = d.shapes.find((s) => s.layer === '承台垫层')!
    const api = createSceneApi()
    const res = buildScene(api, d, {
      origin: { x: 0, y: 0 },
      datumOffset: 100,
      shapeOverrides: {
        [targetCap.id]: { baseY: 105, topY: 108.5, crossSlopePct: 2, longSlopePct: 1.5, note: '0#定制承台' },
        [targetCushion.id]: { baseY: 104.7, height: 0.3, crossSlopePct: -2 },
      },
      layers: [
        { layer: '承台', role: 'pileCap', height: 2, component: pileCapComponent(2) },
        { layer: '承台垫层', role: 'cushion', height: 0.2 },
      ],
    })

    const capObj = api.listObjects().find((o) => o.name === '0#定制承台')!
    expect(capObj).toBeDefined()
    expect(capObj.transform.position[1]).toBeCloseTo(5, 3) // 105 - datumOffset(100)
    expect(capObj.component?.params.height).toBeCloseTo(3.5, 3) // 108.5 - 105
    // 横坡 2% 使四元数 X 分量非零
    expect(Math.abs(capObj.transform.rotation[0])).toBeGreaterThan(0.005)
    expect(capObj.userData?.crossSlopePct).toBe(2)

    // 挤出垫层因带横坡自动局部居中到自身位置，避免绕全桥原点甩飞
    const cushionObj = res.objects
      .map((id) => api.getObject(id)!)
      .find((o) => o.tags.includes('承台垫层') && o.userData?.crossSlopePct === -2)!
    expect(cushionObj).toBeDefined()
    expect(cushionObj.transform.position[1]).toBeCloseTo(4.7, 3)
    const cGeo = api.getGeometry(cushionObj.id)!
    expect(cGeo.bounds.min[1]).toBeCloseTo(0, 3)
    expect(cGeo.bounds.max[1]).toBeCloseTo(0.3, 3)
  })

  it('supportsSlopeForRole 隐藏桩基/承台/垫层/墩柱的横纵坡，仅对盖梁/箱梁等上部结构开放；createManualPierCluster 支持手动框选划定墩位', () => {
    expect(supportsSlopeForRole('桩基', 'pile', 'pile')).toBe(false)
    expect(supportsSlopeForRole('承台', 'pileCap', 'pileCap')).toBe(false)
    expect(supportsSlopeForRole('承台垫层', 'cushion')).toBe(false)
    expect(supportsSlopeForRole('墩柱', 'pierShaft', 'pierShaft')).toBe(false)
    expect(supportsSlopeForRole('钢板桩', 'other')).toBe(false)
    expect(supportsSlopeForRole('盖梁', 'other', 'pierCap')).toBe(true)
    expect(supportsSlopeForRole('箱梁', 'other', 'boxGirder')).toBe(true)

    const d = makeThreePierBridge()
    const { clusters, axis } = clusterPiers(d, { radius: 8 })
    expect(clusters).toHaveLength(3)
    // 把中间墩的轮廓手动重划并命名为 "主跨1#特大桥墩"
    const midIds = clusters[1]!.shapeIds
    const { clusters: updated, insertedIndex } = createManualPierCluster(clusters, d, midIds, '主跨1#墩', axis)
    expect(updated).toHaveLength(3)
    expect(insertedIndex).toBe(1)
    expect(updated[1]!.label).toBe('主跨1#墩')
    expect(updated[1]!.labelSource).toBe('manual')
    expect(updated[1]!.shapeIds).toEqual(midIds)
  })
})
