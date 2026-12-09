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

  it('updateAnimation 支持改名、改时长、改循环开关并完整支持撤销重做', () => {
    const api = createSceneApi(load())
    const anim = api.createAnimation('初始动画', 10)
    api.updateAnimation!(anim, { name: '全桥巡航', duration: 24, loop: true })
    expect(api.getAnimation(anim)).toMatchObject({ name: '全桥巡航', duration: 24, loop: true })

    api.undo()
    expect(api.getAnimation(anim)).toMatchObject({ name: '初始动画', duration: 10, loop: false })

    api.redo()
    expect(api.getAnimation(anim)).toMatchObject({ name: '全桥巡航', duration: 24, loop: true })

    expect(() => api.updateAnimation!(anim, { duration: 0 })).toThrow()
  })

  it('deleteAnimation 支持删除整条动画且 Ctrl+Z 完整恢复关键帧与标记', () => {
    const api = createSceneApi(load())
    const anim = api.createAnimation('待删方案', 12)
    api.setKeyframe(anim, { time: 0, targetId: oid('cam-main'), path: 'camera.position', value: [0, 10, 40], easing: 'easeInOut' })
    api.setMarker(anim, { time: 2, label: '关键节点', color: '#38bdf8' })

    api.deleteAnimation!(anim)
    expect(api.getAnimation(anim)).toBeNull()
    expect(api.listAnimations().some((a) => a.id === anim)).toBe(false)

    api.undo()
    const restored = api.getAnimation(anim)
    expect(restored).not.toBeNull()
    expect(restored!.keyframes).toHaveLength(1)
    expect(restored!.markers).toHaveLength(1)

    api.redo()
    expect(api.getAnimation(anim)).toBeNull()
  })

  it('兴善公路全桥模型预置的机位巡航与 4D 建造动画通过文档校验并可正常采样', () => {
    const raw = JSON.parse(
      readFileSync(new URL('../../../scenes/兴善公路全桥模型.esscene', import.meta.url), 'utf8')
    ) as SceneDocument
    const api = createSceneApi(raw)
    const tour = api.getAnimation('anim-cam-tour' as AnimationId)
    const build4d = api.getAnimation('anim-4d-build' as AnimationId)
    expect(tour).not.toBeNull()
    expect(tour!.loop).toBe(true)
    expect(tour!.markers?.length).toBeGreaterThanOrEqual(6)
    expect(build4d).not.toBeNull()
    expect(build4d!.keyframes.length).toBeGreaterThan(1000)

    // 巡航机位在 0s 和 5s 采样出不同视角
    const f0 = api.buildFrameState({ width: 1280, height: 720, time: 0, animationId: tour!.id, cameraObjectId: oid('obj-cam-tour-cine') })
    const f5 = api.buildFrameState({ width: 1280, height: 720, time: 5, animationId: tour!.id, cameraObjectId: oid('obj-cam-tour-cine') })
    expect(f0.camera.position).not.toEqual(f5.camera.position)

    // 4D 建造动画在 t=0 仅保留既有环境，在 t=18 全部桥梁构件显形
    const s0 = api.buildFrameState({ width: 1280, height: 720, time: 0, animationId: build4d!.id })
    const sMid = api.buildFrameState({ width: 1280, height: 720, time: 8, animationId: build4d!.id })
    const sEnd = api.buildFrameState({ width: 1280, height: 720, time: 18, animationId: build4d!.id })
    expect(s0.items.length).toBeGreaterThan(0)
    expect(sMid.items.length).toBeGreaterThan(s0.items.length)
    expect(sEnd.items.length).toBeGreaterThan(sMid.items.length)
  })
})
