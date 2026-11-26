/**
 * 装载验收：fixture 能不能被读进来、层级对不对、世界矩阵算得准不准。
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createSceneApi } from '../src/index.js'
import type { ObjectId, SceneDocument } from '@bimvz/core-types'

const load = (): SceneDocument =>
  JSON.parse(readFileSync(new URL('../../../fixtures/sample-scene.json', import.meta.url), 'utf8')) as SceneDocument

const oid = (s: string): ObjectId => s as ObjectId

describe('fixture 装载', () => {
  it('对象数、机位、关键帧与契约一致（2 个动画共 5 帧）', () => {
    const api = createSceneApi(load())
    const st = api.getStats()
    expect(st.objects).toBe(24)
    expect(st.meshes).toBe(18)
    expect(st.cameras).toBe(2)
    expect(st.materials).toBe(4)
    expect(st.keyframes).toBe(5)
  })

  it('根对象顺序固定', () => {
    const api = createSceneApi(load())
    expect(api.getDocument().rootIds).toEqual([
      'grp-sub', 'grp-sup', 'road-1', 'fence-1', 'gantry-1',
      'cam-main', 'cam-aerial', 'obj-light-sun', 'obj-light-ambient',
    ])
  })

  it('父子关系双向一致', () => {
    const api = createSceneApi(load())
    const sub = api.getObject(oid('grp-sub'))!
    expect(sub.children).toHaveLength(9)
    const girder = api.getObject(oid('girder-1'))!
    expect(girder.parentId).toBe('grp-sup')
  })

  it('路径从根到叶子', () => {
    const api = createSceneApi(load())
    expect(api.getPath(oid('girder-1'))).toEqual(['grp-sup', 'girder-1'])
    expect(api.getPath(oid('road-1'))).toEqual(['road-1'])
  })

  it('世界矩阵等于自身变换（父级在原点）', () => {
    const api = createSceneApi(load())
    const m = api.getWorldMatrix(oid('girder-1'))
    expect(m[12]).toBeCloseTo(12.5, 5)
    expect(m[13]).toBeCloseTo(9.5, 5)
    expect(m[14]).toBeCloseTo(0, 5)
  })

  it('父级有位移时子对象世界矩阵随之累积', () => {
    const api = createSceneApi(load())
    const subId = oid('grp-sub')
    api.updateObject(subId, { transform: { position: [100, 0, 0] } })
    const m = api.getWorldMatrix(oid('shaft-1'))
    expect(m[12]).toBeCloseTo(100, 5)
    expect(m[13]).toBeCloseTo(2, 5)
  })

  it('按条件筛选', () => {
    const api = createSceneApi(load())
    expect(api.listObjects({ kind: 'camera' })).toHaveLength(2)
    expect(api.listObjects({ tags: ['桩基'] })).toHaveLength(4)
    expect(api.listObjects({ nameContains: '箱梁' })).toHaveLength(3)
  })

  it('坏文档被拒绝，且不改动当前状态', () => {
    const api = createSceneApi(load())
    const bad = load() as unknown as Record<string, unknown>
    delete bad.objects
    expect(() => api.deserialize(JSON.stringify(bad))).toThrow()
    expect(api.getStats().objects).toBe(24)
  })
})
