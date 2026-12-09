/**
 * 边界守卫：锁定拦截、可见性同口径。
 * 这两条都是"契约写了、实现漏了"，补测试防止再退回去。
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { ObjectId, SceneDocument } from '@bimvz/core-types'
import { createSceneApi } from '../src/index.js'

const load = (): SceneDocument =>
  JSON.parse(readFileSync(new URL('../../../fixtures/sample-scene.json', import.meta.url), 'utf8')) as SceneDocument
const oid = (s: string): ObjectId => s as ObjectId

describe('锁定', () => {
  it('锁定后改名字被拒', () => {
    const api = createSceneApi(load())
    api.updateObject(oid('girder-1'), { locked: true })
    expect(() => api.updateObject(oid('girder-1'), { name: '改不动' })).toThrow(/locked/)
  })

  it('锁定后改位置被拒', () => {
    const api = createSceneApi(load())
    api.updateObject(oid('girder-1'), { locked: true })
    expect(() => api.updateObject(oid('girder-1'), { transform: { position: [1, 2, 3] } })).toThrow(/locked/)
  })

  it('锁定后还能删除吗——不行', () => {
    const api = createSceneApi(load())
    api.updateObject(oid('girder-1'), { locked: true })
    expect(() => api.deleteObject(oid('girder-1'))).toThrow(/locked/)
  })

  it('解锁本身是允许的，解锁后能改', () => {
    const api = createSceneApi(load())
    api.updateObject(oid('girder-1'), { locked: true })
    api.updateObject(oid('girder-1'), { locked: false })
    api.updateObject(oid('girder-1'), { name: '能改了' })
    expect(api.getObject(oid('girder-1'))!.name).toBe('能改了')
  })
})

describe('可见性口径统一', () => {
  it('父级隐藏时，visibleOnly 列表里不含子对象', () => {
    const api = createSceneApi(load())
    api.updateObject(oid('grp-sub'), { visible: false })
    const visible = api.listObjects({ visibleOnly: true })
    expect(visible.some((o) => o.id === 'pile-1')).toBe(false)
    expect(visible.some((o) => o.id === 'girder-1')).toBe(true)
  })

  it('图层隐藏时同样剔除', () => {
    const api = createSceneApi(load())
    api.updateLayer(oid('layer-temp') as never, { visible: false })
    const visible = api.listObjects({ visibleOnly: true })
    expect(visible.some((o) => o.id === 'road-1')).toBe(false)
  })

  it('与 buildFrameState 的数量对得上', () => {
    const api = createSceneApi(load())
    api.updateObject(oid('grp-sub'), { visible: false })
    const visibleMeshes = api.listObjects({ kind: 'mesh', visibleOnly: true })
    const items = api.buildFrameState({ width: 800, height: 600 }).items
    expect(visibleMeshes.length).toBe(items.length)
  })

  it('动画给父级分组打 visible=false 时，子网格在采样帧中同步隐藏', () => {
    const api = createSceneApi(load())
    const animId = api.createAnimation('分组显隐测试', 6)
    api.setKeyframe(animId, { time: 0, targetId: oid('grp-sub'), path: 'visible', value: true, easing: 'step' })
    api.setKeyframe(animId, { time: 3, targetId: oid('grp-sub'), path: 'visible', value: false, easing: 'step' })

    const frameAt1 = api.buildFrameState({ width: 800, height: 600, time: 1, animationId: animId })
    const frameAt4 = api.buildFrameState({ width: 800, height: 600, time: 4, animationId: animId })
    expect(frameAt1.items.some((i) => i.objectId === 'pile-1')).toBe(true)
    expect(frameAt4.items.some((i) => i.objectId === 'pile-1')).toBe(false)
    expect(frameAt4.items.some((i) => i.objectId === 'girder-1')).toBe(true)
  })
})

describe('导入几何仓库', () => {
  it('对象只存键，几何从仓库取', () => {
    const api = createSceneApi()
    const id = api.createObject({ name: '导入的吊车', kind: 'mesh', importedGeometryKey: 'glb-crane' })
    // 没注册前取不到
    expect(api.getGeometry(id)).toBeNull()

    const geo = {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: new Uint32Array([0, 1, 2]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
      uvs: new Float32Array([0, 0, 1, 0, 0, 1]),
      bounds: { min: [0, 0, 0] as [number, number, number], max: [1, 1, 0] as [number, number, number] },
    }
    api.registerImportedGeometry('glb-crane', geo)
    expect(api.getGeometry(id)?.positions.length).toBe(9)

    api.releaseImportedGeometry('glb-crane')
    expect(api.getGeometry(id)).toBeNull()
  })

  it('带 importedGeometryKey 的对象不会被当成构件生成', () => {
    const api = createSceneApi()
    const id = api.createObject({
      name: '两者都填',
      kind: 'mesh',
      importedGeometryKey: 'k1',
      component: { kind: 'pile', params: { diameter: 1, length: 5 } },
    })
    // 导入优先：仓库里没有就返回 null，不会退回去用构件参数生成
    expect(api.getGeometry(id)).toBeNull()
  })
})
