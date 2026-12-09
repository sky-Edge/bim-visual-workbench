/**
 * plugin-temporary-road 单测：
 * - 多边形耳切挤出（三角形、L 形凹多边形、U 形凹多边形、梯形、不规则五边形、CW/CCW 归一、共线去重）
 * - 连续折线 / 闭环带状扫掠（90° 拐角无缝斜接、锐角斜切防尖刺、无矩形伸出角）
 * - 环几何（含 yawDeg 右手系朝向校验）、坐标解析、场景写入、.esscene 序列化恢复、撤销/重做、CAD 提取、宿主三件套
 */

import { describe, expect, it } from 'vitest'
import { createSceneApi } from '@bimvz/scene-core'
import { PluginHost } from '@bimvz/ext-host'
import {
  quatFromEulerDeg,
  SceneError,
  validateGeometry,
  type GeometryData,
} from '@bimvz/core-types'
import type { Drawing } from '@bimvz/plugin-dwg'
import {
  activate,
  buildRoad,
  buildRoadFromDrawing,
  buildRoadPath,
  buildRoads,
  cleanPolygon,
  closeRing,
  extrudeRoadPolygon,
  extrudeRoadRibbon,
  manifest,
  parseCoordinates,
  planRoad,
  ringPerimeter,
  ringsFromDrawing,
  ringSegments,
  signedArea,
  type Ring2D,
} from '../src/index.js'

const RECT: Ring2D = [
  [0, 0],
  [40, 0],
  [40, 20],
  [0, 20],
]

const TRIANGLE: Ring2D = [
  [0, 0],
  [18, 2],
  [7, 14],
]

/** L 形凹多边形（面积 = 20*16 - 12*10 = 200） */
const L_SHAPE: Ring2D = [
  [0, 0],
  [20, 0],
  [20, 6],
  [8, 6],
  [8, 16],
  [0, 16],
]

/** U 形多凹角多边形（面积 = 24*18 - 10*10 = 332） */
const U_SHAPE: Ring2D = [
  [0, 0],
  [24, 0],
  [24, 18],
  [17, 18],
  [17, 8],
  [7, 8],
  [7, 18],
  [0, 18],
]

/** 梯形（面积 = (10 + 22) * 9 / 2 = 144） */
const TRAPEZOID: Ring2D = [
  [0, 0],
  [22, 0],
  [16, 9],
  [6, 9],
]

/** 不规则五边形（含凹/斜边） */
const IRREGULAR_PENTAGON: Ring2D = [
  [2, 1],
  [15, 0],
  [21, 8],
  [11, 14],
  [0, 9],
]

/** 断言 fn 抛出 E_INVALID_ARGUMENT 的 SceneError */
function expectInvalidArg(fn: () => unknown): void {
  let caught: unknown = null
  try {
    fn()
  } catch (e) {
    caught = e
  }
  expect(caught).toBeInstanceOf(SceneError)
  expect((caught as SceneError).code).toBe('E_INVALID_ARGUMENT')
}

interface MeshAudit {
  topArea: number
  bottomArea: number
  sideArea: number
  minTriArea: number
  minNormalDot: number
  topVerticesWorld: Array<[number, number]>
}

/** 严格审计任意 3D 挤出网格：拓扑自检、无退化三角、几何法线与顶点法线同向朝外、面积分解 */
function auditSolidMesh(geo: GeometryData, origin: [number, number], thickness: number): MeshAudit {
  expect(validateGeometry(geo)).toEqual([])
  expect(geo.indices.length).toBeGreaterThan(0)
  expect(geo.indices.length % 3).toBe(0)

  const { positions, normals, indices } = geo
  let topArea = 0
  let bottomArea = 0
  let sideArea = 0
  let minTriArea = Infinity
  let minNormalDot = Infinity

  for (let t = 0; t < indices.length; t += 3) {
    const i0 = indices[t]!
    const i1 = indices[t + 1]!
    const i2 = indices[t + 2]!

    const x0 = positions[i0 * 3]!
    const y0 = positions[i0 * 3 + 1]!
    const z0 = positions[i0 * 3 + 2]!
    const x1 = positions[i1 * 3]!
    const y1 = positions[i1 * 3 + 1]!
    const z1 = positions[i1 * 3 + 2]!
    const x2 = positions[i2 * 3]!
    const y2 = positions[i2 * 3 + 1]!
    const z2 = positions[i2 * 3 + 2]!

    const ux = x1 - x0
    const uy = y1 - y0
    const uz = z1 - z0
    const vx = x2 - x0
    const vy = y2 - y0
    const vz = z2 - z0

    // 3D 叉积 (v1 - v0) × (v2 - v0)
    const cx = uy * vz - uz * vy
    const cy = uz * vx - ux * vz
    const cz = ux * vy - uy * vx
    const crossLen = Math.hypot(cx, cy, cz)
    const triArea = crossLen * 0.5
    if (triArea < minTriArea) minTriArea = triArea

    expect(triArea).toBeGreaterThan(1e-7)

    const gnx = cx / crossLen
    const gny = cy / crossLen
    const gnz = cz / crossLen

    // 校验三个顶点的存储法线均与真实几何外法线一致（dot > 0.999）
    for (const vi of [i0, i1, i2]) {
      const nx = normals[vi * 3]!
      const ny = normals[vi * 3 + 1]!
      const nz = normals[vi * 3 + 2]!
      const nLen = Math.hypot(nx, ny, nz)
      expect(nLen).toBeCloseTo(1, 4)
      const dot = gnx * nx + gny * ny + gnz * nz
      if (dot < minNormalDot) minNormalDot = dot
      expect(dot).toBeGreaterThan(0.999)
    }

    if (gny > 0.99) {
      topArea += triArea
      expect(y0).toBeCloseTo(thickness, 4)
      expect(y1).toBeCloseTo(thickness, 4)
      expect(y2).toBeCloseTo(thickness, 4)
    } else if (gny < -0.99) {
      bottomArea += triArea
      expect(y0).toBeCloseTo(0, 4)
      expect(y1).toBeCloseTo(0, 4)
      expect(y2).toBeCloseTo(0, 4)
    } else {
      expect(Math.abs(gny)).toBeLessThan(1e-4)
      sideArea += triArea
    }
  }

  // 收集顶面去重后的世界 XZ 顶点
  const topVerticesWorld: Array<[number, number]> = []
  for (let i = 0; i < positions.length; i += 3) {
    const ny = normals[i + 1]!
    if (ny > 0.99) {
      topVerticesWorld.push([positions[i]! + origin[0], positions[i + 2]! + origin[1]])
    }
  }

  return { topArea, bottomArea, sideArea, minTriArea, minNormalDot, topVerticesWorld }
}

/** 校验生成网格的顶面边界点集与输入多边形点集严格一一对应 */
function expectSameVertexSet(actual: Array<[number, number]>, expected: Ring2D, tol = 1e-4): void {
  expect(actual).toHaveLength(expected.length)
  for (const [ex, ez] of expected) {
    const matched = actual.some(([ax, az]) => Math.hypot(ax - ex, az - ez) < tol)
    expect(matched).toBe(true)
  }
}

describe('extrudeRoadPolygon 多边形保真挤出几何', () => {
  const cases: Array<{ name: string; pts: Ring2D }> = [
    { name: '三角形', pts: TRIANGLE },
    { name: 'L 形凹多边形', pts: L_SHAPE },
    { name: 'U 形多凹角多边形', pts: U_SHAPE },
    { name: '梯形', pts: TRAPEZOID },
    { name: '不规则五边形', pts: IRREGULAR_PENTAGON },
  ]

  for (const { name, pts } of cases) {
    it(`${name}：边界顶点严格一致、法线朝外、无退化三角、面积精确相等`, () => {
      const thickness = 0.2
      const expectedArea = Math.abs(signedArea(pts))
      const expectedPerimeter = ringPerimeter(pts)

      const res = extrudeRoadPolygon(pts, { thickness })
      const audit = auditSolidMesh(res.geometry, res.origin, thickness)

      // 边界顶点 100% 吻合（绝不是矩形或外接盒）
      expectSameVertexSet(audit.topVerticesWorld, pts)
      // 顶面与底面面积精确等于多边形面积（误差 < 1e-4）
      expect(Math.abs(audit.topArea - expectedArea)).toBeLessThan(1e-4)
      expect(Math.abs(audit.bottomArea - expectedArea)).toBeLessThan(1e-4)
      expect(Math.abs(res.area - expectedArea)).toBeLessThan(1e-4)
      // 侧面面积精确等于周长 × 厚度
      expect(Math.abs(audit.sideArea - expectedPerimeter * thickness)).toBeLessThan(1e-4)
      expect(Math.abs(res.perimeter - expectedPerimeter)).toBeLessThan(1e-4)
    })

    it(`${name}（反向绕序输入）：自动归一化且几何面积与法线完全一致`, () => {
      const reversed = [...pts].reverse()
      const res = extrudeRoadPolygon(reversed, { thickness: 0.15 })
      const audit = auditSolidMesh(res.geometry, res.origin, 0.15)
      expectSameVertexSet(audit.topVerticesWorld, pts)
      expect(Math.abs(audit.topArea - Math.abs(signedArea(pts)))).toBeLessThan(1e-4)
    })
  }

  it('自动清洗首尾重合点、相邻重复点与边上共线点', () => {
    const noisy: Ring2D = [
      [0, 0],
      [10, 0], // 共线中点
      [20, 0],
      [20, 0], // 重复点
      [20, 6],
      [8, 6],
      [8, 11], // 共线中点
      [8, 16],
      [0, 16],
      [0, 0], // 首尾重合
    ]
    const cleaned = cleanPolygon(noisy)
    expect(cleaned).toHaveLength(6)
    const res = extrudeRoadPolygon(noisy, { thickness: 0.15 })
    const audit = auditSolidMesh(res.geometry, res.origin, 0.15)
    expectSameVertexSet(audit.topVerticesWorld, L_SHAPE)
    expect(Math.abs(audit.topArea - 200)).toBeLessThan(1e-4)
  })

  it('180° 折返毛刺与嵌套毛刺：保留拐角单份顶点、不把正方形裁成三角形', () => {
    const withSpike: Ring2D = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
      [5, 5],
      [0, 10],
    ]
    const cleaned = cleanPolygon(withSpike)
    expect(cleaned).toHaveLength(4)
    const res = extrudeRoadPolygon(withSpike, { thickness: 0.2 })
    const audit = auditSolidMesh(res.geometry, res.origin, 0.2)
    expect(Math.abs(audit.topArea - 100)).toBeLessThan(1e-4)
    expectSameVertexSet(audit.topVerticesWorld, [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ])

    const nestedSpike: Ring2D = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
      [3, 7],
      [5, 5],
      [3, 7],
      [0, 10],
    ]
    const res2 = extrudeRoadPolygon(nestedSpike, { thickness: 0.2 })
    expect(Math.abs(res2.area - 100)).toBeLessThan(1e-4)
    expect(res2.vertices).toHaveLength(4)
  })

  it('首尾极近点（< 1e-6）安全去重并完整生成', () => {
    const nearClosed: Ring2D = [
      [0, 0],
      [18, 2],
      [7, 14],
      [1e-8, -1e-8],
    ]
    const res = extrudeRoadPolygon(nearClosed, { thickness: 0.15 })
    const audit = auditSolidMesh(res.geometry, res.origin, 0.15)
    expect(res.vertices).toHaveLength(3)
    expect(Math.abs(audit.topArea - Math.abs(signedArea(TRIANGLE)))).toBeLessThan(1e-4)
  })

  it('对称与非对称 8 字自相交、非相邻边接触多边形均拒绝并抛 E_INVALID_ARGUMENT', () => {
    // 对称 8 字（有向面积 0）
    const symBowtie: Ring2D = [
      [0, 0],
      [10, 0],
      [0, 10],
      [10, 10],
    ]
    expectInvalidArg(() => extrudeRoadPolygon(symBowtie, { thickness: 0.2 }))

    // 非对称 8 字（|signedArea| = 75，绝不可静默产出残缺破面）
    const asymBowtie: Ring2D = [
      [0, 0],
      [20, 0],
      [0, 15],
      [30, 15],
    ]
    expectInvalidArg(() => extrudeRoadPolygon(asymBowtie, { thickness: 0.2 }))

    // 非相邻边顶点接触（pinched / T 型自触）
    const pinched: Ring2D = [
      [0, 0],
      [20, 0],
      [20, 10],
      [10, 0],
      [0, 10],
    ]
    expectInvalidArg(() => extrudeRoadPolygon(pinched, { thickness: 0.2 }))
  })

  it('非法 uvTileMeters（<=0 或 NaN）抛出 E_INVALID_ARGUMENT', () => {
    expectInvalidArg(() => extrudeRoadPolygon(TRIANGLE, { thickness: 0.2, uvTileMeters: 0 }))
    expectInvalidArg(() => extrudeRoadPolygon(TRIANGLE, { thickness: 0.2, uvTileMeters: -2 }))
    expectInvalidArg(() => extrudeRoadPolygon(TRIANGLE, { thickness: 0.2, uvTileMeters: Number.NaN }))
    expectInvalidArg(() =>
      extrudeRoadRibbon(
        [
          [0, 0],
          [10, 0],
        ],
        { width: 4, thickness: 0.2, uvTileMeters: 0 },
      ),
    )
  })
})

describe('extrudeRoadRibbon 折线与闭环连续扫掠几何', () => {
  it('90° 折线拐角：无缝斜接、面积精确、无多余矩形伸出角', () => {
    const path: Ring2D = [
      [0, 0],
      [20, 0],
      [20, 15],
    ]
    const width = 6
    const thickness = 0.15
    const res = extrudeRoadRibbon(path, { width, thickness, closed: false })
    const audit = auditSolidMesh(res.geometry, res.origin, thickness)

    // 连续斜接 L 形道路面积 = (20 + 15) * 6 = 210（无外角缺口、无内角双层重叠）
    expect(Math.abs(audit.topArea - 210)).toBeLessThan(1e-4)
    expect(Math.abs(audit.bottomArea - 210)).toBeLessThan(1e-4)
    expect(res.segmentCount).toBe(2)

    // 拐角精确落在内角 (17, 3) 与外角 (23, -3)，包围盒严丝合缝无伸出角
    const minX = res.geometry.bounds.min[0] + res.origin[0]
    const maxX = res.geometry.bounds.max[0] + res.origin[0]
    const minZ = res.geometry.bounds.min[2] + res.origin[1]
    const maxZ = res.geometry.bounds.max[2] + res.origin[1]
    expect(minX).toBeCloseTo(0, 4)
    expect(maxX).toBeCloseTo(23, 4)
    expect(minZ).toBeCloseTo(-3, 4)
    expect(maxZ).toBeCloseTo(15, 4)

    // 检查内角与外角精确共点（无断开）
    expect(res.leftBoundary[1]![0]).toBeCloseTo(17, 4)
    expect(res.leftBoundary[1]![1]).toBeCloseTo(3, 4)
    expect(res.rightBoundary[1]![0]).toBeCloseTo(23, 4)
    expect(res.rightBoundary[1]![1]).toBeCloseTo(-3, 4)
  })

  it('Z 形多转角折线：左右连续拐弯无断开、法线全朝外', () => {
    const zPath: Ring2D = [
      [0, 0],
      [15, 0],
      [25, 10],
      [40, 10],
    ]
    const res = extrudeRoadRibbon(zPath, { width: 4, thickness: 0.2, closed: false })
    const audit = auditSolidMesh(res.geometry, res.origin, 0.2)
    expect(Math.abs(audit.topArea - audit.bottomArea)).toBeLessThan(1e-4)
    expect(audit.topArea).toBeGreaterThan(0)
    expect(res.segmentCount).toBe(3)
  })

  it('锐角发卡弯（~150° 转折）：自动斜切 bevel 防尖刺伸出、法线朝外无退化', () => {
    const hairpin: Ring2D = [
      [0, 0],
      [20, 0],
      [2, 10],
    ]
    const halfW = 3
    const res = extrudeRoadRibbon(hairpin, { width: halfW * 2, thickness: 0.2, closed: false, miterLimit: 2.0 })
    const audit = auditSolidMesh(res.geometry, res.origin, 0.2)
    expect(audit.topArea).toBeGreaterThan(0)

    // 斜切后外角顶点距转角 (20, 0) 的距离不超过 halfW（无尖刺伸出）
    for (const [rx, rz] of res.rightBoundary) {
      if (rx > 18) {
        expect(Math.hypot(rx - 20, rz - 0)).toBeLessThanOrEqual(halfW + 1e-4)
      }
    }
  })

  it('闭环带状便道（closed: true）：整圈无缝闭合、外侧与内侧法线严格朝外', () => {
    const res = extrudeRoadRibbon(RECT, { width: 4, thickness: 0.3, closed: true })
    const audit = auditSolidMesh(res.geometry, res.origin, 0.3)
    // 40×20 闭环、宽 4m：外框 44×24 = 1056，内框 36×16 = 576，环形面积 = 480
    expect(Math.abs(audit.topArea - 480)).toBeLessThan(1e-4)
    expect(Math.abs(audit.bottomArea - 480)).toBeLessThan(1e-4)
  })
})

describe('ring 环几何', () => {
  it('closeRing 去掉首尾重复点', () => {
    const ring = closeRing([
      [0, 0],
      [40, 0],
      [40, 20],
      [0, 20],
      [0, 0],
    ])
    expect(ring).toHaveLength(4)
  })

  it('closeRing 去掉相邻重复点', () => {
    const ring = closeRing([
      [0, 0],
      [40, 0],
      [40, 0],
      [40, 20],
      [0, 20],
    ])
    expect(ring).toHaveLength(4)
  })

  it('少于 3 个点抛错', () => {
    expectInvalidArg(() => closeRing([[0, 0], [10, 0]]))
  })

  it('三点共线（退化环）抛错', () => {
    expectInvalidArg(() =>
      closeRing([
        [0, 0],
        [10, 0],
        [20, 0],
      ]),
    )
  })

  it('signedArea 与 planRoad 分段及 yawDeg 右手系对齐', () => {
    expect(Math.abs(signedArea(RECT))).toBeCloseTo(800)
    expect(planRoad(RECT)).toHaveLength(4)
    expect(planRoad(RECT, { segmentLength: 10 })).toHaveLength(12)

    // 验证斜边 (0,0)->(3,4) 经 quatFromEulerDeg(yawDeg, 0, 0) 旋转 +X 后精确指向 (0.6, 0, 0.8)
    const seg = ringSegments(TRIANGLE)[0]!
    const q = quatFromEulerDeg(seg.yawDeg, 0, 0)
    // q = [0, sin(θ/2), 0, cos(θ/2)] 作用于 (1,0,0) 得到 (1 - 2y^2, 0, -2wy)
    const dirX = 1 - 2 * q[1] * q[1]
    const dirZ = -2 * q[3] * q[1]
    const expectedDx = (seg.to[0] - seg.from[0]) / seg.length
    const expectedDz = (seg.to[1] - seg.from[1]) / seg.length
    expect(dirX).toBeCloseTo(expectedDx, 5)
    expect(dirZ).toBeCloseTo(expectedDz, 5)
  })
})

describe('coords 坐标解析', () => {
  it('逗号分隔 xy', () => {
    const r = parseCoordinates('10, 0\n20, 0\n20, 10\n10, 10')
    expect(r.points).toEqual([
      [10, 0],
      [20, 0],
      [20, 10],
      [10, 10],
    ])
    expect(r.layout).toBe('xy')
  })

  it('空格分隔 + 注释行 + 空行', () => {
    const r = parseCoordinates('# 走线点\n\n10.5 20.5\n30.5 40.5\n')
    expect(r.points).toEqual([
      [10.5, 20.5],
      [30.5, 40.5],
    ])
    expect(r.skipped).toBe(0)
  })

  it('带序号列 ixy 自动识别', () => {
    const r = parseCoordinates('1 100 50\n2 120 50\n3 120 70\n4 100 70')
    expect(r.layout).toBe('ixy')
    expect(r.points[0]).toEqual([100, 50])
  })

  it('带标高 xyz，标高一致时给出建议 baseY', () => {
    const r = parseCoordinates('100, 50, 3.5\n120, 50, 3.5\n120, 70, 3.5\n100, 70, 3.5')
    expect(r.layout).toBe('xyz')
    expect(r.baseY).toBeCloseTo(3.5)
  })

  it('空文本抛错', () => {
    expectInvalidArg(() => parseCoordinates('   \n# 只有注释\n'))
  })
})

describe('buildRoad / buildRoadPath 场景生成与持久化', () => {
  it('L 形多边形生成单个精确自定义几何体，支持 .esscene 持久化与撤销/重做', () => {
    const api = createSceneApi()
    const r = buildRoad(api, L_SHAPE, { thickness: 0.2, baseY: 1.5, name: 'L形便道' })
    expect(r.mode).toBe('polygon')
    expect(r.objects).toHaveLength(1)
    expect(r.vertexCount).toBe(6)
    expect(r.area).toBeCloseTo(200, 4)
    expect(r.geometryKey).toBeTruthy()

    const obj = api.getObject(r.objects[0]!)!
    expect(obj.importedGeometryKey).toBe(r.geometryKey)
    expect(obj.component).toBeUndefined()
    expect(obj.transform.position[1]).toBeCloseTo(1.5)
    expect(obj.materialId).toBeTruthy()
    expect(api.getMaterial(obj.materialId!)?.name).toBe('施工便道沥青路面')

    const geo = api.getGeometry(obj.id)!
    const audit = auditSolidMesh(geo, [obj.transform.position[0], obj.transform.position[2]], 0.2)
    expectSameVertexSet(audit.topVerticesWorld, L_SHAPE)
    expect(Math.abs(audit.topArea - 200)).toBeLessThan(1e-4)

    // 序列化 -> 新 SceneApi 反序列化后几何数据完整保留（.esscene 兼容）
    const json = api.serialize()
    const reloaded = createSceneApi()
    reloaded.deserialize(json)
    const reloadedGeo = reloaded.getGeometry(obj.id)!
    expect(reloadedGeo).not.toBeNull()
    expect(reloadedGeo.positions.length).toBe(geo.positions.length)
    expect(reloadedGeo.indices.length).toBe(geo.indices.length)

    // 一次撤销彻底移除，重做恢复
    api.undo()
    expect(api.listObjects({ tags: ['施工便道'] })).toHaveLength(0)
    api.redo()
    expect(api.listObjects({ tags: ['施工便道'] })).toHaveLength(1)
    expect(api.getGeometry(obj.id)).not.toBeNull()
  })

  it('buildRoadPath 折线带转角生成单个连续无缝实体，可一次撤销', () => {
    const api = createSceneApi()
    const path: Ring2D = [
      [0, 0],
      [20, 0],
      [20, 15],
    ]
    const r = buildRoadPath(api, path, { width: 6, thickness: 0.15 })
    expect(r.mode).toBe('ribbon')
    expect(r.objects).toHaveLength(1)
    expect(r.segmentCount).toBe(2)
    expect(r.area).toBeCloseTo(210, 4)

    const geo = api.getGeometry(r.objects[0]!)!
    expect(validateGeometry(geo)).toEqual([])

    api.undo()
    expect(api.listObjects({ tags: ['施工便道'] })).toHaveLength(0)
  })

  it('buildRoads 多环建总组 + 子组，每环一个保真网格对象', () => {
    const api = createSceneApi()
    const r = buildRoads(
      api,
      [
        { points: L_SHAPE, label: '便道A' },
        { points: TRAPEZOID.map(([x, z]) => [x + 100, z] as [number, number]), label: '便道B' },
      ],
      { groupName: '便道总组' },
    )
    expect(r.ringCount).toBe(2)
    expect(r.objects).toHaveLength(2)
    expect(r.area).toBeCloseTo(200 + 144, 4)
    expect(r.groupId).toBeTruthy()
    expect(r.ringGroupIds).toHaveLength(2)
    expect(api.listObjects({ tags: ['施工便道'] })).toHaveLength(2)
  })
})

describe('CAD 提取', () => {
  const fakeDrawing: Drawing = {
    fileName: '便道.dxf',
    fileSize: 0,
    format: 'dxf',
    version: 'R12',
    bbox: [0, 0, 40, 20],
    core: [0, 0, 40, 20],
    layers: [
      {
        name: '便道',
        entities: 1,
        closedPolys: 1,
        openPolys: 0,
        lines: 0,
        hatches: 0,
        circles: 0,
        texts: 0,
        inserts: 0,
        bbox: [0, 0, 40, 20],
      },
    ],
    shapes: [
      {
        id: 0,
        layer: '便道',
        kind: 'poly',
        pts: [
          { x: 0, y: 0 },
          { x: 20, y: 0 },
          { x: 20, y: 6 },
          { x: 8, y: 6 },
          { x: 8, y: 16 },
          { x: 0, y: 16 },
        ],
        area: 200,
        bbox: [0, 0, 20, 16],
      },
    ],
    opens: [],
    points: [],
    texts: [],
    entityCount: 1,
    expandedCount: 1,
    parseMs: 0,
    sizeM: { m: { w: 20, h: 16 }, mm: { w: 20, h: 16 }, cm: { w: 20, h: 16 } },
    guess: { unit: 'm', reason: '' },
    warnings: [],
    layerNames: ['便道'],
  }

  it('ringsFromDrawing 提取闭合轮廓并做 y→-z 映射', () => {
    const rings = ringsFromDrawing(fakeDrawing)
    expect(rings).toHaveLength(1)
    expect(rings[0]!.label).toBe('便道')
    expect(rings[0]!.points[0]).toEqual([0, 0])
    expect(rings[0]!.points[2]).toEqual([20, -6])
  })

  it('buildRoadFromDrawing 一步按真实轮廓生成便道', () => {
    const api = createSceneApi()
    const r = buildRoadFromDrawing(api, fakeDrawing, { thickness: 0.2 })
    expect(r.ringCount).toBe(1)
    expect(r.objects).toHaveLength(1)
    expect(r.area).toBeCloseTo(200, 4)
    const geo = api.getGeometry(r.objects[0]!)!
    expect(validateGeometry(geo)).toEqual([])
  })
})

describe('宿主三件套', () => {
  it('manifest 通过宿主校验', () => {
    const host = new PluginHost(createSceneApi())
    expect(() => host.install(manifest, activate)).not.toThrow()
  })

  it('命令铺便道且可撤销', () => {
    const api = createSceneApi()
    const host = new PluginHost(api)
    host.install(manifest, activate)
    const out = host.runCommand('com.bimvz.temporaryroad', 'road.rectangle') as string
    expect(out).toContain('矩形便道')
    expect(api.listObjects({ tags: ['施工便道'] }).length).toBeGreaterThan(0)
    api.undo()
    expect(api.listObjects({ tags: ['施工便道'] })).toHaveLength(0)
  })
})
