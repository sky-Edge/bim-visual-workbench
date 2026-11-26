/**
 * 回应 B 线 W4/W5 同步的四个接口问题。
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { DEFAULT_ATMOSPHERE, type AnimationId, type MaterialId, type ObjectId, type SceneDocument } from '@bimvz/core-types'
import { createSceneApi } from '../src/index.js'

const load = (): SceneDocument =>
  JSON.parse(readFileSync(new URL('../../../fixtures/sample-scene.json', import.meta.url), 'utf8')) as SceneDocument
const oid = (s: string): ObjectId => s as ObjectId

describe('删除默认材质', () => {
  it('删默认材质时自动顶替，不留悬空 id', () => {
    const api = createSceneApi(load())
    expect(api.getDocument().settings.defaultMaterialId).toBe('mat-concrete')
    api.deleteMaterial(oid('mat-concrete') as never as MaterialId)
    const fallback = api.getDocument().settings.defaultMaterialId
    expect(fallback).not.toBe('mat-concrete')
    expect(fallback).toBeTruthy()
    expect(api.getMaterial(fallback!)).not.toBeNull()
  })

  it('删非默认材质时默认材质不动', () => {
    const api = createSceneApi(load())
    api.deleteMaterial(oid('mat-paint') as never as MaterialId)
    expect(api.getDocument().settings.defaultMaterialId).toBe('mat-concrete')
  })

  it('撤销能把默认材质恢复回去', () => {
    const api = createSceneApi(load())
    api.deleteMaterial(oid('mat-concrete') as never as MaterialId)
    api.undo()
    expect(api.getDocument().settings.defaultMaterialId).toBe('mat-concrete')
    expect(api.getMaterial(oid('mat-concrete') as never as MaterialId)).not.toBeNull()
  })

  it('删到只剩一个材质再删，默认材质变 null 而不是悬空', () => {
    const api = createSceneApi()
    const only = api.createMaterial({ name: '唯一' })
    expect(api.getDocument().settings.defaultMaterialId).toBeNull()
    api.deleteMaterial(only)
    expect(api.getDocument().settings.defaultMaterialId).toBeNull()
  })
})

describe('相机/灯光记录名与对象名同步', () => {
  it('改机位名，对象名跟着变', () => {
    const api = createSceneApi(load())
    api.updateCamera(oid('camera-main') as never, { name: '汇报主视角' })
    expect(api.getObject(oid('cam-main'))!.name).toBe('汇报主视角')
  })

  it('改灯光名，对象名跟着变', () => {
    const api = createSceneApi(load())
    api.updateLight(oid('light-sun') as never, { name: '夕阳' })
    expect(api.getObject(oid('obj-light-sun'))!.name).toBe('夕阳')
  })

  it('改名可撤销，记录名与对象名一起回滚', () => {
    const api = createSceneApi(load())
    api.updateCamera(oid('camera-main') as never, { name: '临时名' })
    api.undo()
    expect(api.getCamera(oid('camera-main') as never)!.name).toBe('主视角')
    expect(api.getObject(oid('cam-main'))!.name).toBe('主视角')
  })

  it('只改 fov 不动名字', () => {
    const api = createSceneApi(load())
    api.updateCamera(oid('camera-main') as never, { fov: 55 })
    expect(api.getObject(oid('cam-main'))!.name).toBe('主视角')
  })
})

describe('时间轴标记', () => {
  // fixture 的 anim-crane 自带 2 个标记，断言按相对数量走，不写死
  it('加标记、改标记、删标记', () => {
    const api = createSceneApi(load())
    const anim = oid('anim-crane') as AnimationId
    const before = api.getAnimation(anim)!.markers?.length ?? 0
    const mid = api.setMarker(anim, { time: 2, label: '封锁开始', color: '#E60012' })
    expect(api.getAnimation(anim)!.markers).toHaveLength(before + 1)

    api.setMarker(anim, { id: mid, time: 3, label: '改过' })
    const edited = api.getAnimation(anim)!.markers!.find((m) => m.id === mid)!
    expect(edited.label).toBe('改过')
    expect(edited.time).toBe(3)

    api.removeMarker(anim, mid)
    expect(api.getAnimation(anim)!.markers).toHaveLength(before)
  })

  it('删标记可撤销', () => {
    const api = createSceneApi(load())
    const anim = oid('anim-crane') as AnimationId
    const before = api.getAnimation(anim)!.markers?.length ?? 0
    const mid = api.setMarker(anim, { time: 2, label: '列车通过' })
    api.removeMarker(anim, mid)
    api.undo()
    expect(api.getAnimation(anim)!.markers).toHaveLength(before + 1)
  })

  it('标记进得了序列化', () => {
    const api = createSceneApi(load())
    const anim = oid('anim-crane') as AnimationId
    const mid = api.setMarker(anim, { time: 5, label: '落梁' })
    const text = api.serialize()
    const reopened = createSceneApi()
    reopened.deserialize(text)
    expect(reopened.getAnimation(anim)!.markers!.find((m) => m.id === mid)!.label).toBe('落梁')
  })
})

describe('渲染模式字段', () => {
  it('默认是 pbr，且 technical 仍为 false', () => {
    const a = DEFAULT_ATMOSPHERE
    expect(a.renderMode).toBe('pbr')
    expect(a.technical).toBe(false)
  })

  it('切到白模后帧里带得出去', () => {
    const api = createSceneApi(load())
    api.setAtmosphere({ ...api.getAtmosphere(), technical: true, renderMode: 'white' })
    expect(api.buildFrameState({ width: 800, height: 600 }).atmosphere.renderMode).toBe('white')
  })
})
