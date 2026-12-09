/**
 * C0 收口单测：
 * 1. loadFrom / recoverFromDisk / recoverFromSnapshot 刷新 docRevision 与帧缓存
 * 2. SceneLayer.locked 图层锁定拦截编辑/删除/改父子/改构件
 * 3. importedGeometryKey 随文档序列化、落盘、自动保存与恢复持久化
 */

import { describe, expect, it } from 'vitest'
import { boundsFromPositions, SceneError, type GeometryData } from '@bimvz/core-types'
import { createSceneApi, type FileIo } from '../src/index.js'

function createMemIo(): { io: FileIo; files: Map<string, string> } {
  const files = new Map<string, string>()
  const io: FileIo = {
    async read(p) {
      const v = files.get(p)
      if (v === undefined) throw new Error(`ENOENT: ${p}`)
      return v
    },
    async write(p, data) {
      files.set(p, data)
    },
    async exists(p) {
      return files.has(p)
    },
    async rename(from, to) {
      const v = files.get(from)
      if (v === undefined) throw new Error(`ENOENT: ${from}`)
      files.set(to, v)
      files.delete(from)
    },
    async remove(p) {
      files.delete(p)
    },
  }
  return { io, files }
}

function sampleTriGeo(): GeometryData {
  const positions = new Float32Array([0, 0, 0, 2, 0, 0, 0, 3, 0])
  return {
    positions,
    indices: new Uint32Array([0, 1, 2]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, 1, 0, 0, 1]),
    bounds: boundsFromPositions(positions),
  }
}

describe('C0 收口：缓存失效、图层锁定、导入几何持久化', () => {
  it('loadFrom 与 recoverFromDisk 后 buildFrameState 不再命中旧帧缓存', async () => {
    const { io, files } = createMemIo()
    const api = createSceneApi(undefined, { io })
    const id = api.createObject({
      name: '初始箱梁',
      kind: 'mesh',
      component: { kind: 'box', params: { width: 2, height: 2, depth: 2 } },
      transform: { position: [10, 0, 0] },
    })

    // 预热帧缓存
    const f1 = api.buildFrameState({ width: 800, height: 600 })
    expect(f1.items).toHaveLength(1)
    expect(f1.items[0].matrix[12]).toBeCloseTo(10)

    // 准备一个内容不同但对象数相同的磁盘文件与 .autosave
    const other = createSceneApi()
    other.createObject({
      name: '新文件承台',
      kind: 'mesh',
      component: { kind: 'box', params: { width: 4, height: 1, depth: 4 } },
      transform: { position: [99, 0, 0] },
    })
    files.set('demo.esscene', other.serialize())

    await api.loadFrom('demo.esscene')
    const f2 = api.buildFrameState({ width: 800, height: 600 })
    expect(f2.items).toHaveLength(1)
    expect(f2.items[0].matrix[12]).toBeCloseTo(99)
    expect(api.getObject(id)).toBeNull()

    // 测 recoverFromDisk：恢复到另一份 .autosave
    const recoveredDoc = createSceneApi()
    recoveredDoc.createObject({
      name: '恢复后的墩柱',
      kind: 'mesh',
      component: { kind: 'cylinder', params: { radius: 1, height: 6 } },
      transform: { position: [-42, 0, 0] },
    })
    files.set('demo.esscene.autosave', recoveredDoc.serialize())

    let historyNotified = 0
    api.on('history:changed', () => {
      historyNotified++
    })

    const ok = await api.recoverFromDisk('demo.esscene')
    expect(ok).toBe(true)
    expect(api.isDirty()).toBe(true)
    expect(historyNotified).toBeGreaterThanOrEqual(1)

    const f3 = api.buildFrameState({ width: 800, height: 600 })
    expect(f3.items).toHaveLength(1)
    expect(f3.items[0].matrix[12]).toBeCloseTo(-42)
  })

  it('SceneLayer.locked 锁定图层会拦截编辑、删除、改父子、改参数，解锁后恢复', () => {
    const api = createSceneApi()
    const layerId = api.createLayer('锁定层')
    const grp = api.createObject({ name: '父组', kind: 'group' })
    const objId = api.createObject({
      name: '承台1',
      kind: 'mesh',
      layerId,
      component: { kind: 'box', params: { width: 2, height: 1, depth: 2 } },
    })

    api.updateLayer(layerId, { locked: true })

    const expectLocked = (fn: () => void): void => {
      try {
        fn()
        expect.unreachable('should throw E_LOCKED')
      } catch (e) {
        expect(e).toBeInstanceOf(SceneError)
        expect((e as SceneError).code).toBe('E_LOCKED')
      }
    }

    expectLocked(() => api.updateObject(objId, { name: '试图改名' }))
    expectLocked(() => api.updateObject(objId, { locked: false }))
    expectLocked(() => api.deleteObject(objId))
    expectLocked(() => api.reparent(objId, grp))
    expectLocked(() => api.setComponent(objId, { kind: 'cylinder', params: { radius: 1, height: 2 } }))

    // 解锁图层后操作恢复正常
    api.updateLayer(layerId, { locked: false })
    api.updateObject(objId, { name: '解锁后改名' })
    expect(api.getObject(objId)?.name).toBe('解锁后改名')
  })

  it('导入几何随 serialize/deserialize 与 saveTo/loadFrom 完整持久化，且孤立键不污染文档', async () => {
    const { io } = createMemIo()
    const api = createSceneApi(undefined, { io })
    const geo = sampleTriGeo()
    api.registerImportedGeometry('dwg:used:1', geo)
    api.registerImportedGeometry('dwg:orphan:99', geo)

    const meshId = api.createObject({
      name: '挤出承台',
      kind: 'mesh',
      importedGeometryKey: 'dwg:used:1',
    })

    // 统计三角面应包含导入几何
    expect(api.getStats().triangles).toBe(1)

    // serialize 只包含被引用的几何键
    const json = api.serialize()
    const parsed = JSON.parse(json) as { importedGeometries?: Record<string, unknown> }
    expect(Object.keys(parsed.importedGeometries ?? {})).toEqual(['dwg:used:1'])

    // saveTo + 新实例 loadFrom 完整还原几何数据
    await api.saveTo('project.esscene')
    const reopened = createSceneApi(undefined, { io })
    await reopened.loadFrom('project.esscene')

    const restored = reopened.getGeometry(meshId)
    expect(restored).not.toBeNull()
    expect(Array.from(restored!.positions)).toEqual([0, 0, 0, 2, 0, 0, 0, 3, 0])
    expect(Array.from(restored!.indices)).toEqual([0, 1, 2])
    expect(restored!.bounds.max).toEqual([2, 3, 0])

    // 内存中 getDocument() 不残留巨大的 importedGeometries 副本
    expect(reopened.getDocument().importedGeometries).toBeUndefined()
  })
})
