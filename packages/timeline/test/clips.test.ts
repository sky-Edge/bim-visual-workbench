import { describe, expect, it } from 'vitest'
import {
  buildCameraClips,
  buildObjectMotionTracks,
  buildObjectVisibilitySpans,
  buildStage4DClips,
  computeCameraMovePose,
  computeRulerStep,
  OBJECT_ACTION_PRESETS,
  snapTime,
  type MinimalKeyframe,
  type MinimalMarker,
} from '../src/index'

describe('剪映风格片段投影与编辑数学纯函数', () => {
  it('相机关键帧按相邻时间投影为镜头主轨片段，并自动识别定格停顿与标记命名', () => {
    const keyframes: MinimalKeyframe[] = [
      { id: 'k1', time: 0, targetId: 'cam-1', targetName: '漫游机位', targetKind: 'camera', path: 'camera.position', value: [0, 30, 80], easing: 'easeInOut' },
      { id: 'k2', time: 0, targetId: 'cam-1', targetName: '漫游机位', targetKind: 'camera', path: 'camera.target', value: [0, 5, 0], easing: 'easeInOut' },
      { id: 'k3', time: 0, targetId: 'cam-1', targetName: '漫游机位', targetKind: 'camera', path: 'camera.fov', value: 38, easing: 'easeInOut' },

      { id: 'k4', time: 4, targetId: 'cam-1', targetName: '漫游机位', targetKind: 'camera', path: 'camera.position', value: [60, 25, 40], easing: 'easeInOut' },
      { id: 'k5', time: 4, targetId: 'cam-1', targetName: '漫游机位', targetKind: 'camera', path: 'camera.target', value: [10, 5, 0], easing: 'easeInOut' },
      { id: 'k6', time: 4, targetId: 'cam-1', targetName: '漫游机位', targetKind: 'camera', path: 'camera.fov', value: 36, easing: 'easeInOut' },

      // 4s -> 6s 相同机位，应自动识别为定格停顿
      { id: 'k7', time: 6, targetId: 'cam-1', targetName: '漫游机位', targetKind: 'camera', path: 'camera.position', value: [60, 25, 40], easing: 'linear' },
      { id: 'k8', time: 6, targetId: 'cam-1', targetName: '漫游机位', targetKind: 'camera', path: 'camera.target', value: [10, 5, 0], easing: 'linear' },
      { id: 'k9', time: 6, targetId: 'cam-1', targetName: '漫游机位', targetKind: 'camera', path: 'camera.fov', value: 36, easing: 'linear' },
    ]
    const markers: MinimalMarker[] = [
      { id: 'm1', time: 0, label: '全桥鸟瞰', color: '#38bdf8' },
    ]

    const clips = buildCameraClips(keyframes, markers, 6)
    expect(clips).toHaveLength(2)
    expect(clips[0]!.label).toBe('全桥鸟瞰')
    expect(clips[0]!.duration).toBe(4)
    expect(clips[0]!.isFreeze).toBe(false)
    expect(clips[1]!.duration).toBe(2)
    expect(clips[1]!.isFreeze).toBe(true)
    expect(clips[1]!.easing).toBe('linear')
  })

  it('同一构件的位置/旋转/缩放关键帧自动合并为单条构件动作轨', () => {
    const keyframes: MinimalKeyframe[] = [
      { id: 'o1', time: 1, targetId: 'crane-1', targetName: '架桥机', targetKind: 'mesh', path: 'transform.position', value: [0, 10, 0], easing: 'easeInOut' },
      { id: 'o2', time: 1, targetId: 'crane-1', targetName: '架桥机', targetKind: 'mesh', path: 'transform.rotation', value: [0, 0, 0, 1], easing: 'easeInOut' },
      { id: 'o3', time: 5, targetId: 'crane-1', targetName: '架桥机', targetKind: 'mesh', path: 'transform.position', value: [35, 10, 0], easing: 'linear' },
      { id: 'o4', time: 5, targetId: 'crane-1', targetName: '架桥机', targetKind: 'mesh', path: 'transform.rotation', value: [0, 0, 0, 1], easing: 'linear' },
    ]
    const tracks = buildObjectMotionTracks(keyframes)
    expect(tracks).toHaveLength(1)
    expect(tracks[0]!.targetName).toBe('架桥机')
    expect(tracks[0]!.keyTimes).toEqual([1, 5])
    expect(tracks[0]!.segments).toHaveLength(1)
    expect(tracks[0]!.segments[0]!.duration).toBe(4)
  })

  it('4D 施工显隐关键帧按标记聚合成彩色施工阶段积木块', () => {
    const keyframes: MinimalKeyframe[] = [
      { id: 'v1', time: 0.5, targetId: 'pile-1', path: 'visible', value: true, easing: 'step' },
      { id: 'v2', time: 1.5, targetId: 'pile-2', path: 'visible', value: true, easing: 'step' },
      { id: 'v3', time: 5.0, targetId: 'cap-1', path: 'visible', value: true, easing: 'step' },
      { id: 'v4', time: 9.0, targetId: 'pier-1', path: 'visible', value: true, easing: 'step' },
    ]
    const markers: MinimalMarker[] = [
      { id: 'm1', time: 0, label: '桩基施工', color: '#10b981' },
      { id: 'm2', time: 4, label: '承台施工', color: '#06b6d4' },
      { id: 'm3', time: 8, label: '墩柱施工', color: '#3b82f6' },
    ]
    const stages = buildStage4DClips(keyframes, markers, 12)
    expect(stages).toHaveLength(3)
    expect(stages[0]!.meshCount).toBe(2)
    expect(stages[1]!.meshCount).toBe(1)
    expect(stages[2]!.meshCount).toBe(1)
    expect(stages[2]!.endTime).toBe(12)
  })

  it('磁吸吸附在阈值内精准吸合，关闭磁吸时自由落点', () => {
    const hit = snapTime(3.94, [0, 4, 8], 0.15, true)
    expect(hit.snapped).toBe(true)
    expect(hit.time).toBe(4)

    const off = snapTime(3.94, [0, 4, 8], 0.15, false)
    expect(off.snapped).toBe(false)
    expect(off.time).toBe(3.94)
  })

  it('一键运镜算法：推近缩距、拉远增距、左右环绕保半径、定格不变、缩放刻度自适应', () => {
    const base = { position: [0, 20, 100] as [number, number, number], target: [0, 0, 0] as [number, number, number], fov: 38 }
    const push = computeCameraMovePose(base, 'pushIn')
    expect(Math.hypot(...push.position)).toBeLessThan(Math.hypot(...base.position))

    const pull = computeCameraMovePose(base, 'pullOut')
    expect(Math.hypot(...pull.position)).toBeGreaterThan(Math.hypot(...base.position))

    const orb = computeCameraMovePose(base, 'orbitRight')
    expect(Math.hypot(orb.position[0], orb.position[2])).toBeCloseTo(100, 1)
    expect(orb.position[1]).toBe(20)

    const freeze = computeCameraMovePose(base, 'freeze')
    expect(freeze.position).toEqual(base.position)

    expect(computeRulerStep(24, 1).major).toBe(5)
    expect(computeRulerStep(24, 5).major).toBe(1)
  })

  it('在场显隐区间严格对应出现、消失、窗口与闪烁采样语义', () => {
    // 1) 无显隐键：全程可见
    expect(buildObjectVisibilitySpans([], 12, 'beam-1')).toEqual([
      { id: 'vis-beam-1-all', startTime: 0, endTime: 12, startPinned: false, endPinned: false },
    ])

    // 2) 3s 出现
    const appear = buildObjectVisibilitySpans(
      [
        { time: 0, value: false },
        { time: 3, value: true },
      ],
      10,
      'beam-2',
    )
    expect(appear).toHaveLength(1)
    expect(appear[0]!.startTime).toBe(3)
    expect(appear[0]!.endTime).toBe(10)

    // 3) 6s 消失
    const disappear = buildObjectVisibilitySpans(
      [
        { time: 0, value: true },
        { time: 6, value: false },
      ],
      10,
      'beam-3',
    )
    expect(disappear).toHaveLength(1)
    expect(disappear[0]!.startTime).toBe(0)
    expect(disappear[0]!.endTime).toBe(6)

    // 4) 仅 2s..7s 显示
    const windowSpan = buildObjectVisibilitySpans(
      [
        { time: 0, value: false },
        { time: 2, value: true },
        { time: 7, value: false },
      ],
      12,
      'beam-4',
    )
    expect(windowSpan).toHaveLength(1)
    expect(windowSpan[0]!.startTime).toBe(2)
    expect(windowSpan[0]!.endTime).toBe(7)
  })

  it('单个消失构件与选中置顶构件直出轨，同时不让大批量 4D 施工网格刷屏', () => {
    const kfs: MinimalKeyframe[] = []
    // 模拟 20 个纯 4D 渐现构件
    for (let i = 0; i < 20; i++) {
      kfs.push({ id: `v0-${i}`, time: 0, targetId: `m-${i}`, targetName: `桩基${i}`, targetKind: 'mesh', path: 'visible', value: false, easing: 'step' })
      kfs.push({ id: `v1-${i}`, time: 2 + i * 0.2, targetId: `m-${i}`, targetName: `桩基${i}`, targetKind: 'mesh', path: 'visible', value: true, easing: 'step' })
    }
    // 1 个中途消失的临时支架
    kfs.push({ id: 'tmp-0', time: 0, targetId: 'temp-1', targetName: '临时支架', targetKind: 'mesh', path: 'visible', value: true, easing: 'step' })
    kfs.push({ id: 'tmp-1', time: 6.5, targetId: 'temp-1', targetName: '临时支架', targetKind: 'mesh', path: 'visible', value: false, easing: 'step' })

    const tracks = buildObjectMotionTracks(kfs, { duration: 12, pinnedTargetIds: ['m-3'] })
    const ids = tracks.map((t) => t.targetId)
    expect(ids).toContain('temp-1')
    expect(ids).toContain('m-3')
    expect(ids).not.toContain('m-0')
    expect(OBJECT_ACTION_PRESETS.some((p) => p.id === 'hoistDrop')).toBe(true)
    expect(OBJECT_ACTION_PRESETS.some((p) => p.id === 'disappearOut')).toBe(true)
  })
})
