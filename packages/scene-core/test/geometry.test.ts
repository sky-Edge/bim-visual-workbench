/**
 * 几何集成：sceneApi 按对象的 component 参数生成 GeometryData，
 * B 线的视口只要调 getGeometry 就能拿到形状，不用认识构件库。
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { boundsSize, validateGeometry, type ObjectId, type SceneDocument } from '@bimvz/core-types'
import { createSceneApi } from '../src/index.js'

const load = (): SceneDocument =>
  JSON.parse(readFileSync(new URL('../../../fixtures/sample-scene.json', import.meta.url), 'utf8')) as SceneDocument
const oid = (s: string): ObjectId => s as ObjectId

describe('几何生成', () => {
  it('桩按参数出圆柱，包围盒对得上', () => {
    const api = createSceneApi(load())
    const g = api.getGeometry(oid('pile-1'))!
    expect(g).not.toBeNull()
    const s = boundsSize(g.bounds)
    expect(s[0]).toBeCloseTo(1.5, 1)
    expect(s[1]).toBeCloseTo(12, 1)
    expect(s[2]).toBeCloseTo(1.5, 1)
    expect(validateGeometry(g)).toEqual([])
  })

  it('承台六米见方、两米厚', () => {
    const api = createSceneApi(load())
    const s = boundsSize(api.getGeometry(oid('cap-1'))!.bounds)
    expect(s[0]).toBeCloseTo(6, 1)
    expect(s[1]).toBeCloseTo(2, 1)
    expect(s[2]).toBeCloseTo(6, 1)
  })

  it('箱梁 25 米长、8 米宽', () => {
    const api = createSceneApi(load())
    const s = boundsSize(api.getGeometry(oid('girder-1'))!.bounds)
    expect(s[0]).toBeCloseTo(25, 1)
    expect(s[2]).toBeCloseTo(8, 1)
  })

  it('分组对象没有几何', () => {
    const api = createSceneApi(load())
    expect(api.getGeometry(oid('grp-sub'))).toBeNull()
  })

  it('相机对象没有几何', () => {
    const api = createSceneApi(load())
    expect(api.getGeometry(oid('cam-main'))).toBeNull()
  })

  it('改参数后几何跟着变', () => {
    const api = createSceneApi(load())
    api.setComponent(oid('pile-1'), { kind: 'pile', params: { diameter: 2, length: 20 } })
    const s = boundsSize(api.getGeometry(oid('pile-1'))!.bounds)
    expect(s[0]).toBeCloseTo(2, 1)
    expect(s[1]).toBeCloseTo(20, 1)
  })

  it('参数不合法时返回 null，不抛错拖垮整场渲染', () => {
    const api = createSceneApi(load())
    api.setComponent(oid('pile-1'), { kind: 'pile', params: { diameter: -1, length: 12 } })
    expect(api.getGeometry(oid('pile-1'))).toBeNull()
  })

  it('未注册的类别返回 null', () => {
    const api = createSceneApi(load())
    api.setComponent(oid('pile-1'), { kind: 'nonexistent' as never, params: {} })
    expect(api.getGeometry(oid('pile-1'))).toBeNull()
  })

  it('三角形数不再是 0', () => {
    const api = createSceneApi(load())
    expect(api.getStats().triangles).toBeGreaterThan(1000)
  })

  it('同一对象重复取几何返回同一份（缓存生效）', () => {
    const api = createSceneApi(load())
    const a = api.getGeometry(oid('girder-1'))
    const b = api.getGeometry(oid('girder-1'))
    expect(a).toBe(b)
  })
})
