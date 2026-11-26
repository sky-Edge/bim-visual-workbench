/**
 * 回应 B 线 W6 同步的三个问题：灯光强度采样、布尔端点、setKeyframe 时长回滚。
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { AnimationId, ObjectId, SceneDocument } from '@bimvz/core-types'
import { createSceneApi } from '../src/index.js'

const load = (): SceneDocument =>
  JSON.parse(readFileSync(new URL('../../../fixtures/sample-scene.json', import.meta.url), 'utf8')) as SceneDocument
const oid = (s: string): ObjectId => s as ObjectId

describe('P0 灯光强度关键帧', () => {
  it('采样值覆盖记录值，且不污染文档', () => {
    const api = createSceneApi(load())
    const anim = api.createAnimation('调光', 4)
    api.setKeyframe(anim, { time: 0, targetId: oid('obj-light-sun'), path: 'light.intensity', value: 1, easing: 'linear' })
    api.setKeyframe(anim, { time: 4, targetId: oid('obj-light-sun'), path: 'light.intensity', value: 4, easing: 'linear' })

    const at2 = api.buildFrameState({ width: 800, height: 600, time: 2, animationId: anim })
    const sun = at2.lights.find((l) => l.id === 'light-sun')!
    expect(sun.intensity).toBeCloseTo(2.5, 4)

    const at4 = api.buildFrameState({ width: 800, height: 600, time: 4, animationId: anim })
    expect(at4.lights.find((l) => l.id === 'light-sun')!.intensity).toBeCloseTo(4, 4)

    // 文档里的记录值不动
    expect(api.getLight(oid('light-sun') as never)!.intensity).toBeCloseTo(2.3, 3)
  })

  it('没打关键帧的灯光保持记录值', () => {
    const api = createSceneApi(load())
    const anim = api.createAnimation('只动一盏', 4)
    api.setKeyframe(anim, { time: 0, targetId: oid('obj-light-sun'), path: 'light.intensity', value: 1, easing: 'linear' })
    const f = api.buildFrameState({ width: 800, height: 600, time: 0, animationId: anim })
    expect(f.lights.find((l) => l.id === 'light-ambient')!.intensity).toBeCloseTo(0.35, 3)
  })
})

describe('P1 布尔端点采样', () => {
  it('单帧 visible=false 在它自己的时刻仍是 false', () => {
    const api = createSceneApi(load())
    const anim = api.createAnimation('隐藏', 4)
    api.setKeyframe(anim, { time: 2, targetId: oid('girder-1'), path: 'visible', value: false, easing: 'step' })

    const at2 = api.buildFrameState({ width: 800, height: 600, time: 2, animationId: anim })
    expect(at2.items.some((i) => i.objectId === 'girder-1')).toBe(false)
  })

  it('两帧之间按 step 保持起点值，到末端才切', () => {
    const api = createSceneApi(load())
    const anim = api.createAnimation('显隐', 4)
    api.setKeyframe(anim, { time: 0, targetId: oid('girder-1'), path: 'visible', value: true, easing: 'step' })
    api.setKeyframe(anim, { time: 4, targetId: oid('girder-1'), path: 'visible', value: false, easing: 'step' })

    // 3.9 秒仍在起点段，应该是可见
    const mid = api.buildFrameState({ width: 800, height: 600, time: 3.9, animationId: anim })
    expect(mid.items.some((i) => i.objectId === 'girder-1')).toBe(true)

    const end = api.buildFrameState({ width: 800, height: 600, time: 4, animationId: anim })
    expect(end.items.some((i) => i.objectId === 'girder-1')).toBe(false)
  })
})

describe('P2 setKeyframe 时长回滚', () => {
  it('关键帧顶大时长后撤销，时长回原值', () => {
    const api = createSceneApi(load())
    const anim = oid('anim-dolly') as AnimationId
    expect(api.getAnimation(anim)!.duration).toBe(8)

    api.setKeyframe(anim, { time: 20, targetId: oid('cam-main'), path: 'camera.fov', value: 50, easing: 'linear' })
    expect(api.getAnimation(anim)!.duration).toBe(20)

    api.undo()
    expect(api.getAnimation(anim)!.duration).toBe(8)
    expect(api.getAnimation(anim)!.keyframes.some((k) => k.time === 20)).toBe(false)
  })

  it('在时长内打键不动时长', () => {
    const api = createSceneApi(load())
    const anim = oid('anim-dolly') as AnimationId
    api.setKeyframe(anim, { time: 3, targetId: oid('cam-main'), path: 'camera.fov', value: 50, easing: 'linear' })
    expect(api.getAnimation(anim)!.duration).toBe(8)
  })
})
