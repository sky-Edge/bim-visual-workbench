import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  buildContourRibbonGeometry,
  buildCurtainGeometry,
  buildDraftCalloutGroup,
  buildDraftZoneGroup,
  buildFloorGeometry,
  buildHighlightZoneGroup,
  computePolygonArea,
  computePolygonBounds2D,
  computePolygonCentroid,
  computePolygonPerimeter,
  computePolygonSignedArea,
  disposeZoneObject,
  findBestContainingZone,
  findOverlappingZones,
  isPolygonContainedIn,
  isValidZonePolygon,
  pointInPolygon2D,
  polygonsOverlap2D,
  rectPointsFromCorners,
  resolveHighlightZoneLayouts,
  type HighlightZoneItem,
} from '../src/index'

describe('highlight-zone 纯几何工具', () => {
  it('rectPointsFromCorners 无论对角顺序均生成有序 4 顶点矩形', () => {
    const pts = rectPointsFromCorners([10, 20], [-5, 4])
    expect(pts).toEqual([
      [-5, 4],
      [10, 4],
      [10, 20],
      [-5, 20],
    ])
    expect(computePolygonArea(pts)).toBeCloseTo(15 * 16, 6)
    expect(computePolygonPerimeter(pts)).toBeCloseTo(2 * (15 + 16), 6)
    expect(computePolygonCentroid(pts)).toEqual([2.5, 12])
  })

  it('computePolygonArea 与 computePolygonCentroid 正确处理三角形与凹多边形', () => {
    const tri: Array<[number, number]> = [
      [0, 0],
      [6, 0],
      [0, 9],
    ]
    expect(computePolygonArea(tri)).toBeCloseTo(27, 6)
    const [tx, tz] = computePolygonCentroid(tri)
    expect(tx).toBeCloseTo(2, 6)
    expect(tz).toBeCloseTo(3, 6)

    // L 形凹多边形：10x10 减去右上角 5x5 -> 面积 75
    const lShape: Array<[number, number]> = [
      [0, 0],
      [10, 0],
      [10, 5],
      [5, 5],
      [5, 10],
      [0, 10],
    ]
    expect(computePolygonArea(lShape)).toBeCloseTo(75, 6)
    expect(Math.abs(computePolygonSignedArea(lShape))).toBeCloseTo(75, 6)
    const [lx, lz] = computePolygonCentroid(lShape)
    // 3 个 5x5 方块中心分别为 (2.5,2.5), (7.5,2.5), (2.5,7.5) -> 均值 (4.1667, 4.1667)
    expect(lx).toBeCloseTo(25 / 6, 5)
    expect(lz).toBeCloseTo(25 / 6, 5)
  })

  it('退化/共线/少点多边形安全降级与过滤', () => {
    expect(computePolygonArea([])).toBe(0)
    expect(computePolygonArea([[1, 2], [3, 4]])).toBe(0)
    expect(computePolygonCentroid([])).toEqual([0, 0])
    expect(computePolygonCentroid([[0, 0], [4, 0], [8, 0]])).toEqual([4, 0])

    expect(isValidZonePolygon([[0, 0], [1, 0]])).toBe(false)
    expect(isValidZonePolygon([[0, 0], [0.1, 0], [0.1, 0.1], [0, 0.1]])).toBe(false)
    expect(isValidZonePolygon([[0, 0], [5, 0], [10, 0]])).toBe(false)
    expect(isValidZonePolygon([[0, 0], [Number.NaN, 0], [0, 5]])).toBe(false)
    expect(isValidZonePolygon(rectPointsFromCorners([0, 0], [0.3, 0.3]))).toBe(true)
    expect(isValidZonePolygon(rectPointsFromCorners([0, 0], [12, 8]))).toBe(true)

    const b = computePolygonBounds2D([[2, -4], [12, 6]])
    expect(b.width).toBe(10)
    expect(b.depth).toBe(10)
    expect(b.radius).toBeCloseTo(Math.hypot(10, 10) * 0.5, 6)
  })
})

describe('highlight-zone 3D 几何与光幕构建', () => {
  const rect = rectPointsFromCorners([0, 0], [10, 6])

  it('buildCurtainGeometry 生成合法顶点、高度范围与 UV（u 沿周长累积，v ∈ [0, 1]）', () => {
    const baseY = 2.5
    const height = 12
    const geo = buildCurtainGeometry(rect, baseY, height)
    const pos = geo.getAttribute('position') as THREE.BufferAttribute
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute
    const idx = geo.getIndex()

    // 4 条边，每边 4 个顶点、2 个三角形（6 个索引）
    expect(pos.count).toBe(16)
    expect(uv.count).toBe(16)
    expect(idx?.count).toBe(24)

    let minY = Infinity
    let maxY = -Infinity
    let minV = Infinity
    let maxV = -Infinity
    let maxU = 0
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
      const u = uv.getX(i)
      const v = uv.getY(i)
      minV = Math.min(minV, v)
      maxV = Math.max(maxV, v)
      maxU = Math.max(maxU, u)
      expect(Number.isFinite(pos.getX(i))).toBe(true)
      expect(Number.isFinite(pos.getZ(i))).toBe(true)
      expect(v === 0 || v === 1).toBe(true)
    }

    expect(minY).toBeCloseTo(baseY, 5)
    expect(maxY).toBeCloseTo(baseY + height, 5)
    expect(minV).toBe(0)
    expect(maxV).toBe(1)
    expect(maxU).toBeCloseTo(32, 5) // 周长 2*(10+6)=32

    geo.dispose()
  })

  it('buildFloorGeometry 与 buildContourRibbonGeometry 精确落在指定标高', () => {
    const floorGeo = buildFloorGeometry(rect, 3, 0.03)
    const floorPos = floorGeo.getAttribute('position') as THREE.BufferAttribute
    expect(floorPos.count).toBeGreaterThanOrEqual(4)
    for (let i = 0; i < floorPos.count; i++) {
      expect(floorPos.getY(i)).toBeCloseTo(3.03, 5)
    }

    const ribbonGeo = buildContourRibbonGeometry(rect, 3.05, 0.2)
    const ribbonPos = ribbonGeo.getAttribute('position') as THREE.BufferAttribute
    const ribbonUv = ribbonGeo.getAttribute('uv') as THREE.BufferAttribute
    expect(ribbonPos.count).toBe(16)
    for (let i = 0; i < ribbonPos.count; i++) {
      expect(ribbonPos.getY(i)).toBeCloseTo(3.05, 5)
      expect(ribbonUv.getY(i)).toBeGreaterThanOrEqual(0)
      expect(ribbonUv.getY(i)).toBeLessThanOrEqual(1)
    }

    floorGeo.dispose()
    ribbonGeo.dispose()
  })

  it('buildHighlightZoneGroup 正确挂载拾取标识、skipAO、光幕材质属性与文字牌开关', () => {
    const timeUniform = { value: 1.5 }
    const item: HighlightZoneItem = {
      objectId: 'zone-1',
      shape: 'rect',
      points: rect,
      baseY: 1,
      height: 8,
      color: '#00f5d4',
      label: 'A区主体施工范围',
      opacity: 0.75,
      glowIntensity: 1.6,
      selected: true,
    }

    const grp = buildHighlightZoneGroup(item, timeUniform)
    expect(grp.userData.skipAO).toBe(true)
    expect(grp.userData.objectId).toBe('zone-1')

    const floor = grp.getObjectByName('zone-floor') as THREE.Mesh
    const curtain = grp.getObjectByName('zone-curtain') as THREE.Mesh
    const label = grp.getObjectByName('zone-label') as THREE.Sprite

    expect(floor).toBeTruthy()
    expect(floor.userData.objectId).toBe('zone-1')
    expect(floor.userData.zonePickable).toBe(true)
    expect(floor.userData.skipAO).toBe(true)

    expect(curtain).toBeTruthy()
    const curtainMat = curtain.material as THREE.ShaderMaterial
    expect(curtainMat.transparent).toBe(true)
    expect(curtainMat.depthWrite).toBe(false)
    expect(curtainMat.side).toBe(THREE.DoubleSide)
    expect(curtainMat.blending).toBe(THREE.AdditiveBlending)
    expect(curtainMat.uniforms.uTime).toBe(timeUniform)

    expect(label).toBeTruthy()
    expect(label.renderOrder).toBe(999)
    expect(label.material.depthTest).toBe(false)
    expect(label.userData.objectId).toBe('zone-1')

    expect(() => disposeZoneObject(grp)).not.toThrow()

    // showLabel: false 时不生成悬浮牌
    const noLabelGrp = buildHighlightZoneGroup({ ...item, showLabel: false }, timeUniform)
    expect(noLabelGrp.getObjectByName('zone-label')).toBeUndefined()
    disposeZoneObject(noLabelGrp)
  })

  it('buildDraftZoneGroup 正常构建矩形与多边形草图并支持完整释放', () => {
    const timeUniform = { value: 0.5 }
    const rectDraft = buildDraftZoneGroup(
      {
        mode: 'rect',
        points: [[0, 0]],
        cursor: [12, 8],
        baseY: 0,
      },
      timeUniform
    )
    expect(rectDraft.children.length).toBeGreaterThan(0)
    expect(() => disposeZoneObject(rectDraft)).not.toThrow()

    const polyDraft = buildDraftZoneGroup(
      {
        mode: 'polygon',
        points: [
          [0, 0],
          [8, 0],
          [6, 6],
        ],
        cursor: [0.1, 0.1],
        baseY: 0,
        snapToStart: true,
      },
      timeUniform
    )
    expect(polyDraft.children.length).toBeGreaterThan(0)
    expect(() => disposeZoneObject(polyDraft)).not.toThrow()

    const calloutDraft = buildDraftCalloutGroup([10, 2, 5], '#ffd166')
    expect(calloutDraft.children.length).toBe(3)
    expect(() => disposeZoneObject(calloutDraft)).not.toThrow()
  })
})

describe('highlight-zone 重叠检测与子母级防重叠布局', () => {
  const outer = rectPointsFromCorners([0, 0], [40, 40])
  const innerA = rectPointsFromCorners([10, 10], [30, 30])
  const innerB = rectPointsFromCorners([15, 15], [25, 25])
  const overlapRight = rectPointsFromCorners([30, 10], [55, 35])
  const farZone = rectPointsFromCorners([100, 100], [120, 120])

  it('pointInPolygon2D、polygonsOverlap2D 与 isPolygonContainedIn 正确判定包含与重叠', () => {
    expect(pointInPolygon2D([20, 20], outer)).toBe(true)
    expect(pointInPolygon2D([45, 20], outer)).toBe(false)

    expect(polygonsOverlap2D(outer, innerA)).toBe(true)
    expect(polygonsOverlap2D(outer, overlapRight)).toBe(true)
    expect(polygonsOverlap2D(outer, farZone)).toBe(false)

    expect(isPolygonContainedIn(innerA, outer)).toBe(true)
    expect(isPolygonContainedIn(outer, innerA)).toBe(false)
    expect(isPolygonContainedIn(overlapRight, outer)).toBe(false)

    // 嵌套多级时优先归属面积最小的直接母区
    const best = findBestContainingZone(innerB, [
      { objectId: 'outer', points: outer },
      { objectId: 'innerA', points: innerA },
    ])
    expect(best?.objectId).toBe('innerA')

    const overlaps = findOverlappingZones(overlapRight, [
      { objectId: 'outer', points: outer },
      { objectId: 'far', points: farZone },
    ])
    expect(overlaps.map((o) => o.objectId)).toEqual(['outer'])
  })

  it('resolveHighlightZoneLayouts 自动分配错层高度、图案、实虚线边框与防重叠文字牌偏移', () => {
    const raw: HighlightZoneItem[] = [
      {
        objectId: 'z-parent',
        shape: 'rect',
        points: outer,
        baseY: 0,
        height: 18,
        color: '#00f5d4',
        label: 'A区施工总平面',
      },
      {
        objectId: 'z-child-1',
        shape: 'rect',
        points: innerA,
        baseY: 0,
        height: 7,
        color: '#ffe600',
        label: '基坑开挖区',
        parentZoneId: 'z-parent',
      },
      {
        objectId: 'z-child-2',
        shape: 'rect',
        points: innerB,
        baseY: 0,
        height: 7,
        color: '#ff2e93',
        label: '深基坑核心区',
        parentZoneId: 'z-parent',
      },
    ]

    const resolved = resolveHighlightZoneLayouts(raw)
    const parent = resolved.find((z) => z.objectId === 'z-parent')!
    const c1 = resolved.find((z) => z.objectId === 'z-child-1')!
    const c2 = resolved.find((z) => z.objectId === 'z-child-2')!

    expect(parent.hierarchyRole).toBe('parent')
    expect(parent.childCount).toBe(2)
    expect(parent.pattern).toBe('grid')
    expect(parent.contourStyle).toBe('solid')
    // 母区有子区时锚点自动外移离开中心 [20, 20]
    expect(Math.hypot((parent.anchorXZ?.[0] ?? 20) - 20, (parent.anchorXZ?.[1] ?? 20) - 20)).toBeGreaterThan(5)

    expect(c1.hierarchyRole).toBe('child')
    expect(c1.parentZoneLabel).toBe('A区施工总平面')
    expect(c1.contourStyle).toBe('dashed')
    expect(c2.hierarchyRole).toBe('child')
    expect(c2.contourStyle).toBe('dashed')

    // 重叠三区底面标高偏移严格互不相同，杜绝 Z-fighting
    const offsets = new Set([parent.layerOffsetY, c1.layerOffsetY, c2.layerOffsetY])
    expect(offsets.size).toBe(3)
    expect(c1.layerOffsetY!).toBeGreaterThan(parent.layerOffsetY!)
    expect(c2.layerOffsetY!).toBeGreaterThan(c1.layerOffsetY!)

    // 两个同质心 [20, 20] 同高度的子区文字牌被推开，不再重叠
    expect(c1.pattern).not.toBe(c2.pattern)
    const label1Pos = [
      (c1.anchorXZ?.[0] ?? 20) + (c1.labelOffsetXZ?.[0] ?? 0),
      (c1.anchorXZ?.[1] ?? 20) + (c1.labelOffsetXZ?.[1] ?? 0),
    ]
    const label2Pos = [
      (c2.anchorXZ?.[0] ?? 20) + (c2.labelOffsetXZ?.[0] ?? 0),
      (c2.anchorXZ?.[1] ?? 20) + (c2.labelOffsetXZ?.[1] ?? 0),
    ]
    expect(Math.hypot(label2Pos[0]! - label1Pos[0]!, label2Pos[1]! - label1Pos[1]!)).toBeGreaterThan(1.5)

    // 渲染树包含母区角标立柱与子区归属引导线
    const timeUniform = { value: 0 }
    const pGroup = buildHighlightZoneGroup(parent, timeUniform)
    const cGroup = buildHighlightZoneGroup(c1, timeUniform)
    expect(pGroup.getObjectByName('zone-corner-beacons')).toBeTruthy()
    expect(cGroup.getObjectByName('zone-parent-tether')).toBeTruthy()
    disposeZoneObject(pGroup)
    disposeZoneObject(cGroup)
  })
})
