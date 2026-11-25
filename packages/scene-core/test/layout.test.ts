/**
 * 布置工具：位置算得准不准、批量创建能不能一次撤销。
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { eulerDegFromQuat, type ObjectId, type SceneDocument } from '@bimvz/core-types'
import { createSceneApi, planGrid, planLinear, planPath, planScatter, placeInstances, mirrorObjects } from '../src/index.js'

const load = (): SceneDocument =>
  JSON.parse(readFileSync(new URL('../../../fixtures/sample-scene.json', import.meta.url), 'utf8')) as SceneDocument
const oid = (s: string): ObjectId => s as ObjectId

describe('矩形阵列', () => {
  it('2×3 从原点向正方向排', () => {
    const p = planGrid({ countX: 2, countZ: 3, spacingX: 4, spacingZ: 6 })
    expect(p).toHaveLength(6)
    expect(p[0].position).toEqual([0, 0, 0])
    expect(p[1].position).toEqual([0, 0, 6])
    // 外层是 x、内层是 z，所以第 4 个才换列
    expect(p[2].position).toEqual([0, 0, 12])
    expect(p[3].position).toEqual([4, 0, 0])
    expect(p[5].position).toEqual([4, 0, 12])
  })

  it('centered 时以原点对称', () => {
    const p = planGrid({ countX: 2, countZ: 2, spacingX: 10, spacingZ: 10, centered: true })
    expect(p.map((i) => i.position[0]).sort((a, b) => a - b)).toEqual([-5, -5, 5, 5])
  })

  it('整体朝向带着阵列一起转', () => {
    const p = planGrid({ countX: 2, countZ: 1, spacingX: 10, spacingZ: 1, rotY: 90 })
    expect(p[1].position[0]).toBeCloseTo(0, 6)
    expect(p[1].position[2]).toBeCloseTo(10, 6)
  })
})

describe('沿线', () => {
  it('沿 x 排 4 个、间距 5', () => {
    const p = planLinear({ count: 4, spacing: 5 })
    expect(p.map((i) => i.position[0])).toEqual([0, 5, 10, 15])
    expect(p.every((i) => i.position[2] === 0)).toBe(true)
  })

  it('faceAlong 时朝向跟着转 90°', () => {
    const p = planLinear({ count: 2, spacing: 5, along: 'x', faceAlong: true })
    expect(p[0].rotY).toBe(90)
  })

  it('带起点标高', () => {
    const p = planLinear({ count: 2, spacing: 5, origin: [10, 2.5, 3] })
    expect(p[1].position).toEqual([15, 2.5, 3])
  })
})

describe('沿路径', () => {
  it('直线 0→100，间距 25，出 5 个点', () => {
    const p = planPath({ points: [[0, 0], [100, 0]], spacing: 25 })
    expect(p).toHaveLength(5)
    expect(p[0].position[0]).toBeCloseTo(0, 5)
    expect(p[4].position[0]).toBeCloseTo(100, 5)
  })

  it('折线按弧长等距，不按点数均分', () => {
    const p = planPath({ points: [[0, 0], [10, 0], [10, 30]], spacing: 10 })
    expect(p).toHaveLength(5)
    expect(p[1].position).toEqual([10, 0, 0])
    expect(p[2].position[0]).toBeCloseTo(10, 5)
    expect(p[2].position[2]).toBeCloseTo(10, 5)
  })

  it('跟随切线：沿 x 时朝向 0°，沿 z 时 90°', () => {
    const p = planPath({ points: [[0, 0], [10, 0], [10, 20]], spacing: 10 })
    expect(Math.abs(p[0].rotY)).toBeLessThan(1e-6)
    expect(p[2].rotY).toBeCloseTo(90, 5)
  })

  it('侧向偏移把点推离路径', () => {
    const p = planPath({ points: [[0, 0], [100, 0]], spacing: 50, offset: 5 })
    expect(p[0].position[2]).toBeCloseTo(-5, 5)
  })

  it('点数不足被拒绝', () => {
    expect(() => planPath({ points: [[0, 0]], spacing: 5 })).toThrow(/2 vertices/)
  })
})

describe('随机撒布', () => {
  it('同种子结果可复现', () => {
    const a = planScatter({ min: [0, 0], max: [100, 100], count: 20, seed: 7 })
    const b = planScatter({ min: [0, 0], max: [100, 100], count: 20, seed: 7 })
    expect(a.map((i) => i.position)).toEqual(b.map((i) => i.position))
  })

  it('不同种子结果不同', () => {
    const a = planScatter({ min: [0, 0], max: [100, 100], count: 20, seed: 1 })
    const b = planScatter({ min: [0, 0], max: [100, 100], count: 20, seed: 2 })
    expect(a[0].position).not.toEqual(b[0].position)
  })

  it('全部落在范围内', () => {
    const p = planScatter({ min: [-10, -20], max: [30, 40], count: 50, seed: 3 })
    expect(p).toHaveLength(50)
    for (const i of p) {
      expect(i.position[0]).toBeGreaterThanOrEqual(-10)
      expect(i.position[0]).toBeLessThanOrEqual(30)
      expect(i.position[2]).toBeGreaterThanOrEqual(-20)
      expect(i.position[2]).toBeLessThanOrEqual(40)
    }
  })

  it('最小间距生效', () => {
    const p = planScatter({ min: [0, 0], max: [50, 50], count: 12, seed: 9, minDistance: 8 })
    for (let i = 0; i < p.length; i++) {
      for (let j = i + 1; j < p.length; j++) {
        const d = Math.hypot(p[i].position[0] - p[j].position[0], p[i].position[2] - p[j].position[2])
        expect(d).toBeGreaterThanOrEqual(8 - 1e-9)
      }
    }
  })
})

describe('批量创建', () => {
  it('4 个桩一次建完，名字带序号', () => {
    const api = createSceneApi(load())
    const before = api.getStats().objects
    const plan = planLinear({ count: 4, spacing: 2, origin: [0, -10, 0] })
    const ids = placeInstances(api, plan, {
      name: '试桩',
      kind: 'mesh',
      component: { kind: 'pile', params: { diameter: 1.2, length: 10 } },
    })
    expect(ids).toHaveLength(4)
    expect(api.getStats().objects).toBe(before + 4)
    expect(api.getObject(ids[0])!.name).toBe('试桩-1')
    expect(api.getObject(ids[3])!.transform.position).toEqual([6, -10, 0])
  })

  it('整批只占一步撤销', () => {
    const api = createSceneApi(load())
    const before = api.getStats().objects
    const depth = api.getHistoryState().undo
    placeInstances(api, planGrid({ countX: 3, countZ: 2, spacingX: 5, spacingZ: 5 }), {
      name: '批量',
      kind: 'mesh',
    })
    expect(api.getStats().objects).toBe(before + 6)
    expect(api.getHistoryState().undo).toBe(depth + 1)
    api.undo()
    expect(api.getStats().objects).toBe(before)
  })
})

describe('镜像', () => {
  it('关于 x=0 镜像：位置翻、朝向翻', () => {
    const api = createSceneApi(load())
    const id = api.createObject({
      name: '灯杆',
      kind: 'mesh',
      transform: { position: [10, 0, 5], rotation: [0, 0.7071, 0, 0.7071] }, // yaw 90°
    })
    const copies = mirrorObjects(api, [id], 'x', 0)
    expect(copies).toHaveLength(1)
    const c = api.getObject(copies[0])!
    expect(c.transform.position[0]).toBeCloseTo(-10, 5)
    expect(c.transform.position[2]).toBeCloseTo(5, 5)
    const [yaw] = eulerDegFromQuat(c.transform.rotation)
    expect(yaw).toBeCloseTo(90, 1) // 180 - 90，四元数往返有 0.001° 误差
  })

  it('镜像可撤销', () => {
    const api = createSceneApi(load())
    const before = api.getStats().objects
    mirrorObjects(api, [oid('girder-1')], 'z', 0)
    expect(api.getStats().objects).toBe(before + 1)
    api.undo()
    expect(api.getStats().objects).toBe(before)
  })
})
