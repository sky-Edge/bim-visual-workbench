/**
 * C6 时间轴的纯逻辑层。
 *
 * 只做「时间怎么走」：夹取、循环、步进、刻度换算。
 * 关键帧插值归引擎（A 线 sample.ts），这里绝不重复采样。
 */

export interface AdvanceOptions {
  /** 动画总时长（秒） */
  duration: number
  /** 是否循环播放 */
  loop: boolean
}

export interface AdvanceResult {
  time: number
  /** 非循环动画走到终点时为 true */
  ended: boolean
}

/** 把任意时间夹到 [0, duration] */
export function clampTime(time: number, duration: number): number {
  const d = Number.isFinite(duration) && duration > 0 ? duration : 0
  if (!Number.isFinite(time)) return 0
  return Math.min(Math.max(time, 0), d)
}

/** 推进一帧时间：循环动画取模，非循环动画到终点即停 */
export function advanceTime(current: number, delta: number, opts: AdvanceOptions): AdvanceResult {
  const duration = Number.isFinite(opts.duration) && opts.duration > 0 ? opts.duration : 0
  const start = clampTime(current, duration)
  if (duration <= 0) return { time: 0, ended: true }

  const step = Number.isFinite(delta) ? Math.max(delta, 0) : 0
  const next = start + step
  if (!opts.loop) {
    return next >= duration ? { time: duration, ended: true } : { time: next, ended: false }
  }
  return { time: next % duration, ended: false }
}

/** 秒 → `分:秒.十分位`，如 0:12.3 / 1:05.0 */
export function formatClock(time: number): string {
  const t = Number.isFinite(time) ? Math.max(time, 0) : 0
  const minutes = Math.floor(t / 60)
  const seconds = t - minutes * 60
  return `${minutes}:${seconds.toFixed(1).padStart(4, '0')}`
}

/** 关键帧时间点去重并排序，用于刻度上的菱形标记 */
export function keyframeTimes(keyframes: ReadonlyArray<{ time: number }>): number[] {
  const seen = new Set<number>()
  for (const kf of keyframes) {
    if (Number.isFinite(kf.time)) seen.add(Math.round(kf.time * 1000) / 1000)
  }
  return [...seen].sort((a, b) => a - b)
}

/** 当前时间在整段动画里的百分比（0–100） */
export function timePercent(time: number, duration: number): number {
  const d = Number.isFinite(duration) && duration > 0 ? duration : 0
  if (d <= 0) return 0
  return (clampTime(time, d) / d) * 100
}

/** 点击刻度比例 → 时间 */
export function ratioToTime(ratio: number, duration: number): number {
  const d = Number.isFinite(duration) && duration > 0 ? duration : 0
  return clampTime((Number.isFinite(ratio) ? ratio : 0) * d, d)
}

/** 按帧步进（direction=±1），默认 30fps */
export function stepTime(time: number, direction: 1 | -1, fps: number, duration: number): number {
  const f = Number.isFinite(fps) && fps > 0 ? fps : 30
  return clampTime(time + direction / f, duration)
}

/** 标记时间点去重并排序，顶栏旗标用 */
export function markerTimes(markers: ReadonlyArray<{ time: number }>): number[] {
  return keyframeTimes(markers)
}

/**
 * 跳到相邻关键帧：严格早于 / 晚于当前播放头。
 * 返回 null 表示这一侧已经没有关键帧了。
 */
export function nearestKeyframeTime(
  keyframes: ReadonlyArray<{ time: number }>,
  current: number,
  direction: 1 | -1,
): number | null {
  const times = keyframeTimes(keyframes)
  if (!Number.isFinite(current)) return times[0] ?? null
  const eps = 1e-6
  if (direction < 0) {
    for (let i = times.length - 1; i >= 0; i--) {
      if (times[i] < current - eps) return times[i]
    }
    return null
  }
  for (const t of times) {
    if (t > current + eps) return t
  }
  return null
}

/**
 * 轨道分组：同一对象 + 同一属性路径归为一条轨。
 * 只做分组，不排序、不采样；返回值按 key 插入顺序。
 */
export function groupKeyframesByPath<T extends { targetId: string; path: string }>(
  keyframes: ReadonlyArray<T>,
): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const keyframe of keyframes) {
    const key = `${keyframe.targetId}::${keyframe.path}`
    const group = groups.get(key) ?? []
    group.push(keyframe)
    groups.set(key, group)
  }
  return groups
}

export * from './clips'
