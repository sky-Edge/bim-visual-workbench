/**
 * 渲染输入验收：B 线接这一份结构就能画，不用回头问场景要东西。
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { ObjectId, SceneDocument } from '@bimvz/core-types'
import { createSceneApi } from '../src/index.js'

const load = (): SceneDocument =>
  JSON.parse(readFileSync(new URL('../../../fixtures/sample-scene.json', import.meta.url), 'utf8')) as SceneDocument
const oid = (s: string): ObjectId => s as ObjectId

describe('buildFrameState', () => {
  it('只收可见的 mesh，分组和机位不进渲染列表', () => {
    const api = createSceneApi(load())
    const f = api.buildFrameState({ width: 1920, height: 1080 })
    expect(f.items).toHaveLength(18) // fixture 里 18 个 mesh
    expect(f.items.every((i) => i.geometryKey === i.objectId)).toBe(true)
  })

  it('隐藏对象后从列表里消失', () => {
    const api = createSceneApi(load())
    api.updateObject(oid('girder-1'), { visible: false })
    const f = api.buildFrameState({ width: 800, height: 600 })
    expect(f.items.some((i) => i.objectId === 'girder-1')).toBe(false)
    expect(f.items).toHaveLength(17)
  })

  it('父级隐藏时子对象也消失', () => {
    const api = createSceneApi(load())
    api.updateObject(oid('grp-sub'), { visible: false })
    const f = api.buildFrameState({ width: 800, height: 600 })
    // 下部 9 个子对象全部隐藏
    expect(f.items).toHaveLength(18 - 9)
  })

  it('图层隐藏时该层对象消失', () => {
    const api = createSceneApi(load())
    api.updateLayer(oid('layer-temp') as never, { visible: false })
    const f = api.buildFrameState({ width: 800, height: 600 })
    expect(f.items.some((i) => i.objectId === 'road-1')).toBe(false)
    expect(f.items.some((i) => i.objectId === 'fence-1')).toBe(false)
    expect(f.items).toHaveLength(16)
  })

  it('世界矩阵带上了父级位移', () => {
    const api = createSceneApi(load())
    api.updateObject(oid('grp-sub'), { transform: { position: [100, 0, 0] } })
    const f = api.buildFrameState({ width: 800, height: 600 })
    const item = f.items.find((i) => i.objectId === 'shaft-1')!
    expect(item.matrix[12]).toBeCloseTo(100, 4)
    expect(item.matrix[13]).toBeCloseTo(2, 4)
  })

  it('相机矩阵按相机对象走', () => {
    const api = createSceneApi(load())
    const f = api.buildFrameState({ cameraObjectId: oid('cam-aerial'), width: 1600, height: 900 })
    expect(f.camera.position).toEqual([37.5, 95, 95])
    // 透视投影的 (3,2) 位是 -1
    expect(f.camera.projectionMatrix[11]).toBeCloseTo(-1, 5)
    expect(f.camera.projection).toBe('perspective')
  })

  it('不指定相机时自动用第一个', () => {
    const api = createSceneApi(load())
    const f = api.buildFrameState({ width: 800, height: 600 })
    expect(f.camera.position).toEqual([-30, 14, 48])
  })

  it('分辨率与画质档透传', () => {
    const api = createSceneApi(load())
    const f = api.buildFrameState({ width: 3840, height: 2160, quality: 'final', transparentBackground: true })
    expect(f.width).toBe(3840)
    expect(f.height).toBe(2160)
    expect(f.quality).toBe('final')
    expect(f.transparentBackground).toBe(true)
  })

  it('灯光全部带出', () => {
    const api = createSceneApi(load())
    const f = api.buildFrameState({ width: 800, height: 600 })
    expect(f.lights).toHaveLength(2)
    expect(f.lights.map((l) => l.kind).sort()).toEqual(['ambient', 'directional'])
  })
})

describe('氛围', () => {
  it('默认是晴天', () => {
    const api = createSceneApi()
    const a = api.getAtmosphere()
    expect(a.id).toBe('clear')
    expect(a.technical).toBe(false)
  })

  it('切氛围后可撤销', () => {
    const api = createSceneApi(load())
    const before = api.getAtmosphere().id
    api.setAtmosphere({ ...api.getAtmosphere(), id: 'dusk', technical: false })
    expect(api.getAtmosphere().id).toBe('dusk')
    api.undo()
    expect(api.getAtmosphere().id).toBe(before)
  })

  it('氛围进得了渲染输入', () => {
    const api = createSceneApi(load())
    api.setAtmosphere({ ...api.getAtmosphere(), id: 'night', sunIntensity: 0.4 })
    const f = api.buildFrameState({ width: 800, height: 600 })
    expect(f.atmosphere.id).toBe('night')
    expect(f.atmosphere.sunIntensity).toBeCloseTo(0.4, 5)
  })
})
