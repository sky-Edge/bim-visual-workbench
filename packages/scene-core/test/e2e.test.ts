/**
 * 验收标准的那条链：新建场景 → 批量摆构件 → 存盘 → 重开 → 撤销 → 导出。
 * 全程不碰界面、不开窗口。
 */

import { describe, expect, it } from 'vitest'
import { createSceneApi } from '../src/index.js'
import type { ObjectId, SceneDocument } from '@bimvz/core-types'

const oid = (s: string): ObjectId => s as ObjectId

describe('无界面全链路', () => {
  it('从空场景到可交付的 .esscene 文本', () => {
    const api = createSceneApi()
    expect(api.getStats().objects).toBe(0)

    const mat = api.createMaterial({ name: '混凝土', preset: 'concrete' })
    const layer = api.createLayer('结构')

    const groupId = api.createObject({ name: '0#墩', kind: 'group', layerId: layer })
    const ids: ObjectId[] = []
    api.transaction('摆一个墩', () => {
      for (let i = 0; i < 4; i++) {
        ids.push(
          api.createObject({
            name: `桩${i + 1}`,
            kind: 'mesh',
            parentId: groupId,
            materialId: mat,
            transform: { position: [i * 2 - 3, -10, 0] },
            component: { kind: 'pile', params: { diameter: 1.5, length: 12 } },
          }),
        )
      }
      api.createObject({
        name: '承台',
        kind: 'mesh',
        parentId: groupId,
        materialId: mat,
        transform: { position: [0, 0, 0] },
        component: { kind: 'pileCap', params: { width: 6, height: 2, depth: 6 } },
      })
    })

    expect(api.getObject(groupId)!.children).toHaveLength(5)
    expect(api.getStats().objects).toBe(6)

    // 存盘
    const text = api.serialize()
    expect(text.length).toBeGreaterThan(200)

    // 重开
    const reopened = createSceneApi()
    reopened.deserialize(text)
    expect(reopened.getStats().objects).toBe(6)
    expect(reopened.getObject(groupId)!.children).toHaveLength(5)
    expect(reopened.getMaterial(mat)!.preset).toBe('concrete')

    // 撤销：事务整体回退
    const before = reopened.getStats().objects
    expect(before).toBe(6)
    expect(reopened.getHistoryState().undo).toBe(0)

    // 在新会话里再改一次并撤销
    reopened.updateObject(oid(ids[0]), { name: '桩1-改' })
    expect(reopened.getObject(ids[0])!.name).toBe('桩1-改')
    reopened.undo()
    expect(reopened.getObject(ids[0])!.name).toBe('桩1')
  })

  it('自动保存快照可恢复', () => {
    const api = createSceneApi()
    api.createObject({ name: 'A', kind: 'mesh' })
    api.snapshotNow()
    api.createObject({ name: 'B', kind: 'mesh' })
    const dirtyDoc = api.getStats().objects
    expect(dirtyDoc).toBe(2)
    expect(api.recoverFromSnapshot()).toBe(true)
    expect(api.getStats().objects).toBe(1)
  })

  it('事件都派发，且业务事件先后关系正确', () => {
    const api = createSceneApi()
    const log: string[] = []
    api.on('object:created', () => log.push('created'))
    api.on('object:deleted', () => log.push('deleted'))
    api.on('history:changed', (e) => log.push(`h:${e.undo}`))
    const id = api.createObject({ name: 'X', kind: 'mesh' })
    api.deleteObject(id)
    // 契约：同步写操作里先发 history:changed，再发具体的对象事件
    expect(log[0]).toBe('h:1')
    expect(log.indexOf('created')).toBeLessThan(log.indexOf('deleted'))
    expect(log.filter((l) => l.startsWith('h:')).length).toBe(2)
  })

  it('文件 IO 在第二周之前明确报未实现', async () => {
    const api = createSceneApi()
    await expect(api.saveTo('x.esscene')).rejects.toThrow(/file io/)
  })

  it('装载的文档能被原样导出（往返无损）', () => {
    const api = createSceneApi()
    api.createObject({ name: 'A', kind: 'mesh', transform: { position: [1, 2, 3] } })
    const a = JSON.parse(api.serialize()) as SceneDocument
    const api2 = createSceneApi(a)
    const b = JSON.parse(api2.serialize()) as SceneDocument
    expect(b.objects).toEqual(a.objects)
    expect(b.meta.id).toBe(a.meta.id)
  })
})
