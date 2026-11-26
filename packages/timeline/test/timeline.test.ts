import { describe, expect, it } from 'vitest'
import {
  advanceTime,
  clampTime,
  formatClock,
  groupKeyframesByPath,
  keyframeTimes,
  markerTimes,
  nearestKeyframeTime,
  ratioToTime,
  stepTime,
  timePercent,
} from '../src/index'

describe('clampTime', () => {
  it('夹到 0 与时长之间', () => {
    expect(clampTime(-1, 12)).toBe(0)
    expect(clampTime(20, 12)).toBe(12)
    expect(clampTime(5, 12)).toBe(5)
  })
  it('非法值归零', () => {
    expect(clampTime(Number.NaN, 12)).toBe(0)
    expect(clampTime(5, Number.NaN)).toBe(0)
  })
})

describe('advanceTime', () => {
  it('非循环动画到终点停止', () => {
    const r = advanceTime(11.9, 0.2, { duration: 12, loop: false })
    expect(r.time).toBe(12)
    expect(r.ended).toBe(true)
  })
  it('非循环动画中途继续', () => {
    const r = advanceTime(3, 0.5, { duration: 12, loop: false })
    expect(r.time).toBeCloseTo(3.5)
    expect(r.ended).toBe(false)
  })
  it('循环动画取模回绕', () => {
    const r = advanceTime(11.9, 0.3, { duration: 12, loop: true })
    expect(r.time).toBeCloseTo(0.2)
    expect(r.ended).toBe(false)
  })
  it('零时长直接结束', () => {
    expect(advanceTime(1, 1, { duration: 0, loop: false })).toEqual({ time: 0, ended: true })
  })
})

describe('formatClock', () => {
  it('分秒格式', () => {
    expect(formatClock(0)).toBe('0:00.0')
    expect(formatClock(12.34)).toBe('0:12.3')
    expect(formatClock(65.2)).toBe('1:05.2')
  })
  it('负数与非法值归零', () => {
    expect(formatClock(-3)).toBe('0:00.0')
    expect(formatClock(Number.NaN)).toBe('0:00.0')
  })
})

describe('keyframeTimes', () => {
  it('去重并升序', () => {
    expect(keyframeTimes([{ time: 6 }, { time: 0 }, { time: 6.0004 }, { time: 3.5 }])).toEqual([0, 3.5, 6])
  })
  it('过滤非法时间', () => {
    expect(keyframeTimes([{ time: Number.NaN }, { time: 2 }])).toEqual([2])
  })
})

describe('刻度换算', () => {
  it('百分比与比例互算', () => {
    expect(timePercent(6, 12)).toBe(50)
    expect(timePercent(99, 12)).toBe(100)
    expect(ratioToTime(0.25, 12)).toBe(3)
    expect(ratioToTime(2, 12)).toBe(12)
  })
})

describe('stepTime', () => {
  it('按 30fps 前后步进', () => {
    expect(stepTime(1, 1, 30, 12)).toBeCloseTo(1 + 1 / 30)
    expect(stepTime(0, -1, 30, 12)).toBe(0)
  })
  it('非法 fps 回退 30', () => {
    expect(stepTime(1, 1, 0, 12)).toBeCloseTo(1 + 1 / 30)
  })
})

describe('markers / adjacent keyframes', () => {
  it('标记时间去重并升序', () => {
    expect(markerTimes([{ time: 6 }, { time: 0 }, { time: 6 }, { time: 2.5 }])).toEqual([0, 2.5, 6])
  })
  it('跳到前后关键帧，不把当前帧算作下一帧', () => {
    const keys = [{ time: 0 }, { time: 3 }, { time: 6 }, { time: 12 }]
    expect(nearestKeyframeTime(keys, 4, -1)).toBe(3)
    expect(nearestKeyframeTime(keys, 4, 1)).toBe(6)
    expect(nearestKeyframeTime(keys, 6, -1)).toBe(3)
    expect(nearestKeyframeTime(keys, 6, 1)).toBe(12)
  })
  it('端点没有相邻帧时返回 null', () => {
    expect(nearestKeyframeTime([{ time: 1 }, { time: 3 }], 0, -1)).toBeNull()
    expect(nearestKeyframeTime([{ time: 1 }, { time: 3 }], 3, 1)).toBeNull()
  })
})

describe('groupKeyframesByPath', () => {
  it('按对象 + 属性路径分轨，空列表为空 Map', () => {
    const groups = groupKeyframesByPath([
      { targetId: 'a', path: 'transform.position', time: 0 },
      { targetId: 'a', path: 'transform.scale', time: 0 },
      { targetId: 'b', path: 'transform.position', time: 0 },
      { targetId: 'a', path: 'transform.position', time: 2 },
    ])
    expect(groups.get('a::transform.position')?.length).toBe(2)
    expect(groups.get('a::transform.scale')?.length).toBe(1)
    expect(groups.get('b::transform.position')?.length).toBe(1)
    expect(groupKeyframesByPath([]).size).toBe(0)
  })
})
