import { describe, expect, it } from 'vitest'
import {
  calloutPointForBox,
  clipPlaneEquation,
  computeAdaptiveLabelWorldHeight,
  computeAdaptiveZoneLabelHeight,
  computeViewHeightAtLabel,
  DEFAULT_ANNOTATION_SIZE,
  dimensionForBox,
  heightDimensionForBox,
  leaderForBox,
} from '../src/annotation'

describe('dimensionForBox', () => {
  it('取 X 方向最长边并向下偏移', () => {
    const spec = dimensionForBox({ min: [0, 2, 0], max: [25, 10, 4] })
    expect(spec).not.toBeNull()
    expect(spec!.axis).toBe('x')
    expect(spec!.length).toBe(25)
    expect(spec!.from).toEqual([0, 1.1, 2])
    expect(spec!.to).toEqual([25, 1.1, 2])
  })

  it('Z 方向更长时取 Z 轴，且保持水平尺寸线', () => {
    const spec = dimensionForBox({ min: [-2, 3, -8], max: [2, 9, 8] })
    expect(spec!.axis).toBe('z')
    expect(spec!.length).toBe(16)
    expect(spec!.from[1]).toBe(spec!.to[1])
    expect(spec!.from[0]).toBe(spec!.to[0])
    expect(spec!.from[2]).toBe(-8)
    expect(spec!.to[2]).toBe(8)
  })

  it('退化包围盒返回 null', () => {
    expect(dimensionForBox({ min: [5, 5, 5], max: [5, 5, 5] })).toBeNull()
  })

  it('可自定义外移距离', () => {
    const spec = dimensionForBox({ min: [0, 0, 0], max: [6, 2, 1] }, 2)
    expect(spec!.from[1]).toBe(-2)
    expect(spec!.to[1]).toBe(-2)
  })
})

describe('C8 扩充标注与剖切方程', () => {
  it('heightDimensionForBox 取 Y 轴高度并向 +X 外移', () => {
    const spec = heightDimensionForBox({ min: [0, 2, -3], max: [4, 10, 3] }, 1.2)
    expect(spec).not.toBeNull()
    expect(spec!.axis).toBe('y')
    expect(spec!.length).toBe(8)
    expect(spec!.from).toEqual([5.2, 2, 0])
    expect(spec!.to).toEqual([5.2, 10, 0])
  })

  it('leaderForBox 与 calloutPointForBox 从顶面中心引出', () => {
    const box = { min: [0, 0, 0] as [number, number, number], max: [4, 6, 2] as [number, number, number] }
    const leader = leaderForBox(box, 2, 3)
    expect(leader.from).toEqual([2, 6, 1])
    expect(leader.to).toEqual([5, 8, 1])
    expect(calloutPointForBox(box, 1.5)).toEqual([2, 7.5, 1])
  })

  it('clipPlaneEquation 生成正确的法线与偏移（正反方向）', () => {
    const eqY = clipPlaneEquation({ enabled: true, axis: 'y', position: 6, flipped: false })
    expect(eqY.normal).toEqual([0, -1, 0])
    expect(eqY.constant).toBe(6)
    const eqXFlip = clipPlaneEquation({ enabled: true, axis: 'x', position: 10, flipped: true })
    expect(eqXFlip.normal).toEqual([1, 0, 0])
    expect(eqXFlip.constant).toBe(-10)
  })
})

describe('标注文字随视角缩放与自定义大小', () => {
  it('透视模式下随视距线性放大缩小，屏幕占比恒定清晰', () => {
    const nearH = computeAdaptiveLabelWorldHeight({
      labelWorldPos: [0, 0, 0],
      cameraPos: [0, 0, 20],
      cameraForward: [0, 0, -1],
      projection: 'perspective',
      fovDeg: 40,
      orthoHeight: 60,
      baseSize: DEFAULT_ANNOTATION_SIZE,
      globalScale: 1,
    })
    const farH = computeAdaptiveLabelWorldHeight({
      labelWorldPos: [0, 0, 0],
      cameraPos: [0, 0, 1000],
      cameraForward: [0, 0, -1],
      projection: 'perspective',
      fovDeg: 40,
      orthoHeight: 60,
      baseSize: DEFAULT_ANNOTATION_SIZE,
      globalScale: 1,
    })
    expect(farH / nearH).toBeCloseTo(50, 4)
  })

  it('正交模式下随 orthoHeight 与 zoom 缩放', () => {
    const viewH1 = computeViewHeightAtLabel({
      labelWorldPos: [10, 5, 0],
      cameraPos: [10, 100, 0],
      cameraForward: [0, -1, 0],
      projection: 'orthographic',
      fovDeg: 40,
      orthoHeight: 200,
      cameraZoom: 1,
    })
    const viewH2 = computeViewHeightAtLabel({
      labelWorldPos: [10, 5, 0],
      cameraPos: [10, 100, 0],
      cameraForward: [0, -1, 0],
      projection: 'orthographic',
      fovDeg: 40,
      orthoHeight: 200,
      cameraZoom: 2,
    })
    expect(viewH1).toBe(200)
    expect(viewH2).toBe(100)
  })

  it('支持单条字号与全局倍率叠加调节，并钳制极端值', () => {
    const base = computeAdaptiveLabelWorldHeight({
      labelWorldPos: [0, 0, 0],
      cameraPos: [0, 0, 100],
      cameraForward: [0, 0, -1],
      projection: 'perspective',
      fovDeg: 38,
      orthoHeight: 60,
      baseSize: 0.48,
      globalScale: 1.0,
    })
    const doubled = computeAdaptiveLabelWorldHeight({
      labelWorldPos: [0, 0, 0],
      cameraPos: [0, 0, 100],
      cameraForward: [0, 0, -1],
      projection: 'perspective',
      fovDeg: 38,
      orthoHeight: 60,
      baseSize: 0.96,
      globalScale: 1.0,
    })
    const globalScaled = computeAdaptiveLabelWorldHeight({
      labelWorldPos: [0, 0, 0],
      cameraPos: [0, 0, 100],
      cameraForward: [0, 0, -1],
      projection: 'perspective',
      fovDeg: 38,
      orthoHeight: 60,
      baseSize: 0.48,
      globalScale: 1.5,
    })
    expect(doubled / base).toBeCloseTo(2, 4)
    expect(globalScaled / base).toBeCloseTo(1.5, 4)
  })

  it('computeAdaptiveZoneLabelHeight 远景保底清晰、近景不遮屏', () => {
    expect(computeAdaptiveZoneLabelHeight(1200, 3.5, 1)).toBeGreaterThan(25)
    expect(computeAdaptiveZoneLabelHeight(15, 3.5, 1)).toBeLessThan(2)
    expect(computeAdaptiveZoneLabelHeight(100, 4.0, 1)).toBeCloseTo(4.0, 4)
  })
})
