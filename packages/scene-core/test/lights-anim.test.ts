/**
 * 灯光对象化、相机对象化、级联删除、关键帧采样、材质表。
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { AnimationId, ObjectId, SceneDocument } from '@bimvz/core-types'
import { createSceneApi } from '../src/index.js'

const load = (): SceneDocument =>
  JSON.parse(readFileSync(new URL('../../../fixtures/sample-scene.json', import.meta.url), 'utf8')) as SceneDocument
const oid = (s: string): ObjectId => s as ObjectId

describe('灯光对象化', () => {
  it('灯光只从灯光对象收，隐藏就不发光', () => {
    const api = createSceneApi(load())
    expect(api.buildFrameState({ width: 800, height: 600 }).lights).toHaveLength(2)

    api.updateObject(oid('obj-light-sun'), { visible: false })
    const f = api.buildFrameState({ width: 800, height: 600 })
    expect(f.lights).toHaveLength(1)
    expect(f.lights[0].kind).toBe('ambient')
  })

  it('隐藏父级也能让灯灭', () => {
    const api = createSceneApi(load())
    const g = api.createObject({ name: '灯光组', kind: 'group' })
    api.reparent(oid('obj-light-sun'), g)
    api.updateObject(g, { visible: false })
    expect(api.buildFrameState({ width: 800, height: 600 }).lights).toHaveLength(1)
  })

  it('createLight 同时建出对象，能在大纲里看到', () => {
    const api = createSceneApi(load())
    const before = api.getStats().objects
    const lid = api.createLight({ name: '补光', kind: 'point', position: [10, 20, 10] })
    expect(api.getStats().objects).toBe(before + 1)
    const obj = api.listObjects({ kind: 'light' }).find((o) => o.lightId === lid)
    expect(obj).toBeTruthy()
    expect(api.buildFrameState({ width: 800, height: 600 }).lights).toHaveLength(3)
  })

  it('createCamera 同时建出对象', () => {
    const api = createSceneApi(load())
    const before = api.getStats().cameras
    const cid = api.createCamera({ name: '特写', position: [0, 10, 30], target: [0, 8, 0] })
    expect(api.getStats().cameras).toBe(before + 1)
    expect(api.listObjects({ kind: 'camera' }).some((o) => o.cameraId === cid)).toBe(true)
  })
})

describe('复制与记录', () => {
  it('复制机位会生成独立的相机记录，改副本不影响原件', () => {
    const api = createSceneApi(load())
    const copies = api.duplicateObject(oid('cam-main'))
    const copy = api.getObject(copies[0])!
    const orig = api.getObject(oid('cam-main'))!
    expect(copy.cameraId).toBeTruthy()
    expect(copy.cameraId).not.toBe(orig.cameraId)

    api.updateCamera(copy.cameraId!, { fov: 99 })
    expect(api.getCamera(orig.cameraId!)!.fov).not.toBe(99)
    expect(api.getStats().cameras).toBe(3)
  })

  it('复制灯光同样独立', () => {
    const api = createSceneApi(load())
    const before = api.getStats().lights
    const copies = api.duplicateObject(oid('obj-light-sun'))
    const copy = api.getObject(copies[0])!
    expect(copy.lightId).not.toBe('light-sun')
    expect(api.getStats().lights).toBe(before + 1)
    api.updateLight(copy.lightId!, { intensity: 0.1 })
    expect(api.getLight(oid('light-sun') as never)!.intensity).toBeCloseTo(2.3, 3)
  })

  it('复制后可整体撤销，记录一起回滚', () => {
    const api = createSceneApi(load())
    const cams = api.getStats().cameras
    const lights = api.getStats().lights
    api.duplicateObject(oid('cam-main'))
    api.duplicateObject(oid('obj-light-sun'))
    expect(api.getStats().cameras).toBe(cams + 1)
    expect(api.getStats().lights).toBe(lights + 1)
    api.undo()
    api.undo()
    expect(api.getStats().cameras).toBe(cams)
    expect(api.getStats().lights).toBe(lights)
  })
})

describe('删除级联', () => {
  it('删相机对象会带走相机记录，撤销能一起回来', () => {
    const api = createSceneApi(load())
    expect(api.getCamera(oid('camera-main') as never)).not.toBeNull()
    api.deleteObject(oid('cam-main'))
    expect(api.getCamera(oid('camera-main') as never)).toBeNull()
    api.undo()
    expect(api.getCamera(oid('camera-main') as never)).not.toBeNull()
    expect(api.getObject(oid('cam-main'))).not.toBeNull()
  })

  it('删灯光对象会带走灯光记录', () => {
    const api = createSceneApi(load())
    api.deleteObject(oid('obj-light-sun'))
    expect(api.getLight(oid('light-sun') as never)).toBeNull()
    expect(api.buildFrameState({ width: 800, height: 600 }).lights).toHaveLength(1)
  })
})

describe('关键帧采样（引擎负责）', () => {
  it('t=0 时龙门吊在起点，t=6 在终点', () => {
    const api = createSceneApi(load())
    const anim = oid('anim-crane') as AnimationId
    const at0 = api.buildFrameState({ width: 800, height: 600, time: 0, animationId: anim })
    const at6 = api.buildFrameState({ width: 800, height: 600, time: 6, animationId: anim })
    const g0 = at0.items.find((i) => i.objectId === 'gantry-1')!
    const g6 = at6.items.find((i) => i.objectId === 'gantry-1')!
    expect(g0.matrix[14]).toBeCloseTo(0, 3)
    expect(g6.matrix[14]).toBeCloseTo(14, 3)
  })

  it('中间时刻是插值，不是跳变', () => {
    const api = createSceneApi(load())
    const anim = oid('anim-crane') as AnimationId
    const g3 = api
      .buildFrameState({ width: 800, height: 600, time: 3, animationId: anim })
      .items.find((i) => i.objectId === 'gantry-1')!
    expect(g3.matrix[14]).toBeGreaterThan(0.5)
    expect(g3.matrix[14]).toBeLessThan(13.5)
  })

  it('不传动画时矩阵就是静态位置', () => {
    const api = createSceneApi(load())
    const g = api
      .buildFrameState({ width: 800, height: 600, time: 6 })
      .items.find((i) => i.objectId === 'gantry-1')!
    expect(g.matrix[14]).toBeCloseTo(0, 3)
  })

  it('采样不污染文档', () => {
    const api = createSceneApi(load())
    const anim = oid('anim-crane') as AnimationId
    api.buildFrameState({ width: 800, height: 600, time: 6, animationId: anim })
    expect(api.getObject(oid('gantry-1'))!.transform.position).toEqual([62.5, 0, 0])
  })
})

describe('材质表与快照', () => {
  it('帧里带材质表和默认材质', () => {
    const api = createSceneApi(load())
    const f = api.buildFrameState({ width: 800, height: 600 })
    expect(Object.keys(f.materials).length).toBeGreaterThan(0)
    expect(f.materials['mat-concrete']).toBeTruthy()
    expect(f.defaultMaterialId).toBe('mat-concrete')
  })

  it('getDocument 返回副本，改了不影响场景', () => {
    const api = createSceneApi(load())
    const doc = api.getDocument() as SceneDocument
    doc.objects['girder-1'].name = '被外部改坏了'
    expect(api.getObject(oid('girder-1'))!.name).toBe('第1孔箱梁')
  })
})
