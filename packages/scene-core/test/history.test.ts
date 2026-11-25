/**
 * 历史验收：每个写操作都能撤销，撤销后状态与操作前完全一致。
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createSceneApi } from '../src/index.js'
import type { ObjectId, SceneDocument } from '@bimvz/core-types'

const load = (): SceneDocument =>
  JSON.parse(readFileSync(new URL('../../../fixtures/sample-scene.json', import.meta.url), 'utf8')) as SceneDocument
const oid = (s: string): ObjectId => s as ObjectId

describe('撤销与重做', () => {
  it('创建后可撤销、可重做', () => {
    const api = createSceneApi(load())
    const before = api.getStats().objects
    const id = api.createObject({ name: '测试柱', kind: 'mesh' })
    expect(api.getStats().objects).toBe(before + 1)
    expect(api.canUndo()).toBe(true)
    expect(api.undo()).toBe(true)
    expect(api.getStats().objects).toBe(before)
    expect(api.getObject(id)).toBeNull()
    expect(api.redo()).toBe(true)
    expect(api.getObject(id)).not.toBeNull()
  })

  it('删除子树后撤销能整棵恢复', () => {
    const api = createSceneApi(load())
    const before = api.getStats().objects
    const subChildren = api.getObject(oid('grp-sub'))!.children.length
    api.deleteObject(oid('grp-sub'))
    expect(api.getStats().objects).toBe(before - 1 - subChildren)
    api.undo()
    expect(api.getStats().objects).toBe(before)
    expect(api.getObject(oid('grp-sub'))!.children).toHaveLength(subChildren)
    expect(api.getObject(oid('pile-1'))!.parentId).toBe('grp-sub')
  })

  it('修改后可撤销回到原值', () => {
    const api = createSceneApi(load())
    const id = oid('girder-1')
    api.updateObject(id, { name: '改过的梁', transform: { position: [1, 2, 3] } })
    expect(api.getObject(id)!.transform.position).toEqual([1, 2, 3])
    api.undo()
    expect(api.getObject(id)!.name).toBe('第1孔箱梁')
    expect(api.getObject(id)!.transform.position).toEqual([12.5, 9.5, 0])
  })

  it('事务把多条命令合成一次撤销', () => {
    const api = createSceneApi(load())
    const before = api.getStats().objects
    api.transaction('批量摆桩', () => {
      for (let i = 0; i < 10; i++) {
        api.createObject({ name: `批量桩${i}`, kind: 'mesh' })
      }
    })
    expect(api.getStats().objects).toBe(before + 10)
    const depth = api.getHistoryState().undo
    api.undo()
    expect(api.getStats().objects).toBe(before)
    expect(api.getHistoryState().undo).toBe(depth - 1)
  })

  it('复制子树后撤销，副本全部消失', () => {
    const api = createSceneApi(load())
    const before = api.getStats().objects
    const copies = api.duplicateObject(oid('grp-sub'))
    expect(copies.length).toBe(10)
    expect(api.getStats().objects).toBe(before + 10)
    api.undo()
    expect(api.getStats().objects).toBe(before)
  })

  it('改父级后撤销回到原位置', () => {
    const api = createSceneApi(load())
    api.reparent(oid('girder-1'), oid('grp-sub'))
    expect(api.getObject(oid('girder-1'))!.parentId).toBe('grp-sub')
    api.undo()
    expect(api.getObject(oid('girder-1'))!.parentId).toBe('grp-sup')
    expect(api.getObject(oid('grp-sup'))!.children).toContain('girder-1')
  })

  it('不允许把对象挂到自己的后代下', () => {
    const api = createSceneApi(load())
    expect(() => api.reparent(oid('grp-sub'), oid('pile-1'))).toThrow(/descendant/)
  })

  it('历史深度不超过 200', () => {
    const api = createSceneApi(load(), { historyLimit: 5 })
    for (let i = 0; i < 8; i++) api.createObject({ name: `n${i}`, kind: 'mesh' })
    expect(api.getHistoryState().undo).toBe(5)
  })
})
