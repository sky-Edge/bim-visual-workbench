/**
 * 相机运动：关键帧能改眼睛位置和目标点，且不依赖对象 transform。
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { AnimationId, ObjectId, SceneDocument } from '@bimvz/core-types'
import { createSceneApi } from '../src/index.js'

const load = (): SceneDocument =>
  JSON.parse(readFileSync(new URL('../../../fixtures/sample-scene.json', import.meta.url), 'utf8')) as SceneDocument
const oid = (s: string): ObjectId => s as ObjectId

describe('相机动画', () => {
  it('camera.position 打关键帧后，眼睛位置随时间变', () => {
    const api = createSceneApi(load())
    const anim = api.createAnimation('推镜', 10)
    api.setKeyframe(anim, { time: 0, targetId: oid('cam-main'), path: 'camera.position', value: [0, 10, 50], easing: 'linear' })
    api.setKeyframe(anim, { time: 10, targetId: oid('cam-main'), path: 'camera.position', value: [0, 10, 10], easing: 'linear' })

    const a = api.buildFrameState({ width: 800, height: 600, time: 0, animationId: anim })
    const b = api.buildFrameState({ width: 800, height: 600, time: 10, animationId: anim })
    const m = api.buildFrameState({ width: 800, height: 600, time: 5, animationId: anim })

    expect(a.camera.position[2]).toBeCloseTo(50, 4)
    expect(b.camera.position[2]).toBeCloseTo(10, 4)
    expect(m.camera.position[2]).toBeCloseTo(30, 4) // 线性插值
  })

  it('camera.target 打关键帧后，视线跟着转', () => {
    const api = createSceneApi(load())
    const anim = api.createAnimation('摇镜', 10)
    api.setKeyframe(anim, { time: 0, targetId: oid('cam-main'), path: 'camera.target', value: [0, 8, 0], easing: 'easeInOut' })
    api.setKeyframe(anim, { time: 10, targetId: oid('cam-main'), path: 'camera.target', value: [75, 8, 0], easing: 'easeInOut' })

    const a = api.buildFrameState({ width: 800, height: 600, time: 0, animationId: anim })
    const b = api.buildFrameState({ width: 800, height: 600, time: 10, animationId: anim })
    // 视图矩阵不同 = 视线真的转了
    expect(a.camera.viewMatrix).not.toEqual(b.camera.viewMatrix)
  })

  it('眼睛和目标同时动，视图矩阵连续变化', () => {
    const api = createSceneApi(load())
    const anim = api.createAnimation('环绕', 4)
    api.setKeyframe(anim, { time: 0, targetId: oid('cam-main'), path: 'camera.position', value: [30, 10, 40], easing: 'linear' })
    api.setKeyframe(anim, { time: 4, targetId: oid('cam-main'), path: 'camera.position', value: [-30, 10, 40], easing: 'linear' })

    const v = [0, 1, 2, 3, 4].map((t) =>
      api.buildFrameState({ width: 800, height: 600, time: t, animationId: anim }).camera.viewMatrix[12],
    )
    for (let i = 1; i < v.length; i++) expect(v[i]).not.toBe(v[i - 1])
  })

  it('相机对象的 transform 不参与取景（契约规定）', () => {
    const api = createSceneApi(load())
    api.updateObject(oid('cam-main'), { transform: { position: [999, 999, 999] } })
    const f = api.buildFrameState({ width: 800, height: 600 })
    // 仍然读记录里的 [-30, 14, 48]
    expect(f.camera.position).toEqual([-30, 14, 48])
  })

  it('给 transform.position 打关键帧不影响相机（只影响物体）', () => {
    const api = createSceneApi(load())
    const anim = api.createAnimation('误操作', 10)
    api.setKeyframe(anim, { time: 0, targetId: oid('cam-main'), path: 'transform.position', value: [0, 0, 0], easing: 'linear' })
    api.setKeyframe(anim, { time: 10, targetId: oid('cam-main'), path: 'transform.position', value: [100, 0, 0], easing: 'linear' })
    const f = api.buildFrameState({ width: 800, height: 600, time: 10, animationId: anim })
    expect(f.camera.position).toEqual([-30, 14, 48])
  })

  it('采样结果不污染相机记录', () => {
    const api = createSceneApi(load())
    const anim = api.createAnimation('推镜2', 10)
    api.setKeyframe(anim, { time: 0, targetId: oid('cam-main'), path: 'camera.position', value: [0, 0, 0], easing: 'linear' })
    api.buildFrameState({ width: 800, height: 600, time: 0, animationId: anim })
    expect(api.getCamera(oid('camera-main') as never)!.position).toEqual([-30, 14, 48])
  })
})
