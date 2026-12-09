import { describe, expect, it } from 'vitest'
import { MAT4_IDENTITY, composeMatrix, quatFromEulerDeg } from '@bimvz/core-types'
import {
  applyWorldDeltaMatrix,
  composePivotDeltaMatrix,
  eulerDegToQuat,
  quatToEulerDeg,
  worldToLocalTransform,
} from '../src/transform'

describe('worldToLocalTransform', () => {
  it('identity stays identity', () => {
    const t = worldToLocalTransform(MAT4_IDENTITY)
    expect(t.position).toEqual([0, 0, 0])
    expect(t.rotation).toEqual([0, 0, 0, 1])
    expect(t.scale).toEqual([1, 1, 1])
  })

  it('subtracts the parent translation', () => {
    const parent = composeMatrix([10, 0, 0], [0, 0, 0, 1], [1, 1, 1])
    const world = composeMatrix([15, 2, -3], [0, 0, 0, 1], [1, 1, 1])
    const t = worldToLocalTransform(world, parent)
    expect(t.position[0]).toBeCloseTo(5)
    expect(t.position[1]).toBeCloseTo(2)
    expect(t.position[2]).toBeCloseTo(-3)
  })

  it('keeps rotation and scale when only the parent is translated', () => {
    const parent = composeMatrix([-4, 8, 2], [0, 0, 0, 1], [1, 1, 1])
    const world = composeMatrix([6, 9, 7], quatFromEulerDeg(90, 0, 0), [2, 3, 0.5])
    const t = worldToLocalTransform(world, parent)
    expect(t.position).toEqual([10, 1, 5])
    expect(t.scale[0]).toBeCloseTo(2)
    expect(t.scale[1]).toBeCloseTo(3)
    expect(t.scale[2]).toBeCloseTo(0.5)
    expect(Math.abs(t.rotation[1])).toBeCloseTo(Math.SQRT1_2)
    expect(Math.abs(t.rotation[3])).toBeCloseTo(Math.SQRT1_2)
  })

  it('rejects a singular parent instead of producing NaN', () => {
    const parent = composeMatrix([0, 0, 0], [0, 0, 0, 1], [0, 0, 0])
    const world = composeMatrix([1, 2, 3], [0, 0, 0, 1], [1, 1, 1])
    expect(() => worldToLocalTransform(world, parent)).toThrow('父级变换不可逆')
  })
})

describe('多选整体变换矩阵（composePivotDeltaMatrix + applyWorldDeltaMatrix）', () => {
  it('批量平移：多个构件同步施加相同位移增量', () => {
    const aWorld = composeMatrix([0, 0, 0], [0, 0, 0, 1], [1, 1, 1])
    const bWorld = composeMatrix([10, 2, -4], [0, 0, 0, 1], [1, 1, 1])
    const delta = composePivotDeltaMatrix([5, 1, -2], { translation: [3, -1, 6] })

    const aNext = worldToLocalTransform(applyWorldDeltaMatrix(aWorld, delta))
    const bNext = worldToLocalTransform(applyWorldDeltaMatrix(bWorld, delta))

    expect(aNext.position[0]).toBeCloseTo(3)
    expect(aNext.position[1]).toBeCloseTo(-1)
    expect(aNext.position[2]).toBeCloseTo(6)
    expect(bNext.position[0]).toBeCloseTo(13)
    expect(bNext.position[1]).toBeCloseTo(1)
    expect(bNext.position[2]).toBeCloseTo(2)
  })

  it('批量绕联合中心旋转 90°：所有构件公转与自转同步生效', () => {
    const aWorld = composeMatrix([0, 0, 0], [0, 0, 0, 1], [1, 1, 1])
    const bWorld = composeMatrix([10, 0, 0], [0, 0, 0, 1], [1, 1, 1])
    // 联合中心在 (5, 0, 0)，绕 Y 轴正向旋转 +90°（右手定则：+X 转到 -Z，-X 转到 +Z）
    const delta = composePivotDeltaMatrix([5, 0, 0], { rotationEulerDeg: [0, 90, 0] })

    const aNext = worldToLocalTransform(applyWorldDeltaMatrix(aWorld, delta))
    const bNext = worldToLocalTransform(applyWorldDeltaMatrix(bWorld, delta))

    expect(aNext.position[0]).toBeCloseTo(5)
    expect(aNext.position[1]).toBeCloseTo(0)
    expect(aNext.position[2]).toBeCloseTo(5)

    expect(bNext.position[0]).toBeCloseTo(5)
    expect(bNext.position[1]).toBeCloseTo(0)
    expect(bNext.position[2]).toBeCloseTo(-5)

    // 两个构件自身朝向也同步旋转了 90°
    expect(quatToEulerDeg(aNext.rotation)[1]).toBeCloseTo(90)
    expect(quatToEulerDeg(bNext.rotation)[1]).toBeCloseTo(90)
  })

  it('批量绕联合中心缩放 2 倍：距中心距离与自身尺寸同步放大', () => {
    const aWorld = composeMatrix([2, 0, 0], [0, 0, 0, 1], [1, 1, 1])
    const bWorld = composeMatrix([6, 0, 0], [0, 0, 0, 1], [1, 2, 1])
    // 中心 (4, 0, 0)
    const delta = composePivotDeltaMatrix([4, 0, 0], { scale: [2, 2, 2] })

    const aNext = worldToLocalTransform(applyWorldDeltaMatrix(aWorld, delta))
    const bNext = worldToLocalTransform(applyWorldDeltaMatrix(bWorld, delta))

    expect(aNext.position[0]).toBeCloseTo(0)
    expect(bNext.position[0]).toBeCloseTo(8)
    expect(aNext.scale[0]).toBeCloseTo(2)
    expect(bNext.scale[1]).toBeCloseTo(4)
  })

  it('欧拉角与四元数往返换算保持精度', () => {
    const deg: [number, number, number] = [15, -60, 25]
    const q = eulerDegToQuat(deg)
    const back = quatToEulerDeg(q)
    expect(back[0]).toBeCloseTo(15, 4)
    expect(back[1]).toBeCloseTo(-60, 4)
    expect(back[2]).toBeCloseTo(25, 4)
  })
})
