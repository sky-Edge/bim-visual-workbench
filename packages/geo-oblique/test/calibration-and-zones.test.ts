import { describe, expect, it } from 'vitest'
import {
  applyCalibrationToPoint,
  createAutoBoxZone,
  distanceToPolygonEdgeXZ,
  getPolygonBoundsXZ,
  pointInPolygonXZ,
  solveCalibration,
  validatePolygonXZ,
  type CalibrationPair,
  type Vec2,
  type Vec3,
} from '../src'

describe('solveCalibration (1-point & 2+-point rigid registration)', () => {
  it('solves 1-pair pure translation exactly', () => {
    const sol = solveCalibration([
      { obliquePoint: [10, 5, -20], modelPoint: [22.5, 8.2, -14.5] },
    ])
    expect(sol.mode).toBe('translation-only')
    expect(sol.rotationDeg).toBe(0)
    expect(sol.offsetX).toBeCloseTo(12.5, 9)
    expect(sol.offsetY).toBeCloseTo(3.2, 9)
    expect(sol.offsetZ).toBeCloseTo(5.5, 9)
    expect(sol.rmsErrorM).toBe(0)
  })

  it('recovers known translation + Y-rotation + elevation offset from 2 pairs within < 1e-6', () => {
    const cases = [
      { offsetX: 15.3, offsetY: -4.25, offsetZ: -28.7, rotationDeg: 23.5 },
      { offsetX: -120.4, offsetY: 36.8, offsetZ: 88.2, rotationDeg: -67.25 },
      { offsetX: 5.0, offsetY: 0.5, offsetZ: 12.0, rotationDeg: 142.0 },
    ]

    const obliquePts: Vec3[] = [
      [-45.2, 12.3, 30.8],
      [82.7, 18.9, -54.1],
    ]

    for (const truth of cases) {
      const pairs: CalibrationPair[] = obliquePts.map((p) => ({
        obliquePoint: p,
        modelPoint: applyCalibrationToPoint(p, truth),
      }))

      const sol = solveCalibration(pairs)
      expect(sol.mode).toBe('rigid-2d-plus-y')
      expect(Math.abs(sol.offsetX - truth.offsetX)).toBeLessThan(1e-6)
      expect(Math.abs(sol.offsetY - truth.offsetY)).toBeLessThan(1e-6)
      expect(Math.abs(sol.offsetZ - truth.offsetZ)).toBeLessThan(1e-6)
      expect(Math.abs(sol.rotationDeg - truth.rotationDeg)).toBeLessThan(1e-6)
      expect(sol.rmsErrorM).toBeLessThan(1e-6)
    }
  })

  it('computes accurate least-squares fit and residuals for noisy 4-point pairs', () => {
    const truth = { offsetX: 10, offsetY: -2, offsetZ: 5, rotationDeg: 15 }
    const obliquePts: Vec3[] = [
      [0, 0, 0],
      [100, 1, 0],
      [100, 2, -100],
      [0, 3, -100],
    ]
    const noise: Vec3[] = [
      [0.05, 0.02, -0.04],
      [-0.05, -0.02, 0.04],
      [0.05, 0.02, -0.04],
      [-0.05, -0.02, 0.04],
    ]
    const pairs: CalibrationPair[] = obliquePts.map((p, i) => {
      const target = applyCalibrationToPoint(p, truth)
      return {
        obliquePoint: p,
        modelPoint: [target[0] + noise[i][0], target[1] + noise[i][1], target[2] + noise[i][2]],
      }
    })

    const sol = solveCalibration(pairs)
    expect(sol.pairCount).toBe(4)
    expect(Math.abs(sol.rotationDeg - truth.rotationDeg)).toBeLessThan(0.1)
    expect(sol.rmsErrorM).toBeGreaterThan(0)
    expect(sol.rmsErrorM).toBeLessThan(0.1)
    expect(sol.residualsM).toHaveLength(4)
  })

  it('falls back gracefully to translation-only when horizontal points coincide', () => {
    const sol = solveCalibration([
      { obliquePoint: [5, 1, 5], modelPoint: [10, 3, 15] },
      { obliquePoint: [5, 4, 5], modelPoint: [10, 6, 15] },
    ])
    expect(sol.mode).toBe('translation-only')
    expect(sol.rotationDeg).toBe(0)
    expect(sol.offsetX).toBeCloseTo(5, 9)
    expect(sol.offsetY).toBeCloseTo(2, 9)
    expect(sol.offsetZ).toBeCloseTo(10, 9)
  })
})

describe('FlattenCutoutZone geometry helpers', () => {
  it('creates auto box zone with margin for cutout and flatten modes', () => {
    const cutout = createAutoBoxZone([-10, -20], [30, 40], 5, 'cutout')
    expect(cutout.mode).toBe('cutout')
    expect(cutout.enabled).toBe(true)
    expect(cutout.polygonXZ).toEqual([
      [-15, -25],
      [35, -25],
      [35, 45],
      [-15, 45],
    ])
    expect(getPolygonBoundsXZ(cutout.polygonXZ)).toEqual([-15, -25, 35, 45])

    const flatten = createAutoBoxZone([30, 40], [-10, -20], 2, 'flatten', 12.5, { featherM: 1.5 })
    expect(flatten.mode).toBe('flatten')
    expect(flatten.targetY).toBe(12.5)
    expect(flatten.featherM).toBe(1.5)
    expect(validatePolygonXZ(flatten.polygonXZ).valid).toBe(true)
    expect(validatePolygonXZ(flatten.polygonXZ).areaM2).toBeCloseTo(44 * 64, 6)
  })

  it('evaluates pointInPolygonXZ and distanceToPolygonEdgeXZ on concave polygon', () => {
    // L 形凹多边形
    const lShape: Vec2[] = [
      [0, 0],
      [10, 0],
      [10, 4],
      [4, 4],
      [4, 10],
      [0, 10],
    ]
    expect(pointInPolygonXZ(2, 2, lShape)).toBe(true)   // 内部
    expect(pointInPolygonXZ(2, 8, lShape)).toBe(true)   // 内部上臂
    expect(pointInPolygonXZ(8, 2, lShape)).toBe(true)   // 内部右臂
    expect(pointInPolygonXZ(7, 7, lShape)).toBe(false)  // 凹槽外部
    expect(pointInPolygonXZ(-1, 5, lShape)).toBe(false) // 外部
    expect(pointInPolygonXZ(0, 5, lShape)).toBe(true)   // 边上
    expect(pointInPolygonXZ(4, 4, lShape)).toBe(true)   // 凹角顶点

    expect(distanceToPolygonEdgeXZ(2, 2, lShape)).toBeCloseTo(2, 9)
    expect(distanceToPolygonEdgeXZ(0, 5, lShape)).toBeCloseTo(0, 9)
  })

  it('validates polygon topology: rejects <3 points, collinear, duplicate consecutive, and self-intersecting bowtie', () => {
    expect(validatePolygonXZ([[0, 0], [1, 1]]).valid).toBe(false)
    expect(validatePolygonXZ([[0, 0], [5, 0], [10, 0]]).valid).toBe(false)
    expect(validatePolygonXZ([[0, 0], [0, 0], [5, 0], [5, 5]]).valid).toBe(false)

    // 蝴蝶结自相交四边形
    const bowtie: Vec2[] = [
      [0, 0],
      [10, 10],
      [10, 0],
      [0, 10],
    ]
    const bowRes = validatePolygonXZ(bowtie)
    expect(bowRes.valid).toBe(false)
    expect(bowRes.selfIntersects).toBe(true)

    // 合法闭合（首尾重复）也应被容错接受
    const closedValid: Vec2[] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
      [0, 0],
    ]
    const validRes = validatePolygonXZ(closedValid)
    expect(validRes.valid).toBe(true)
    expect(validRes.areaM2).toBeCloseTo(100, 6)
  })
})
