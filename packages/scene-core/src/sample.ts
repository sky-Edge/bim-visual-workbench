/**
 * 关键帧采样。
 *
 * 归属写死在引擎：时间轴界面（C6）只负责给时间，插值、缓动、四元数球面插值
 * 全在这里做。这样离线渲染（C7）和预览走同一套采样，不会出现"预览和成片不一样"。
 */

import type { Animation, Easing, Keyframe, Quat, Vec3 } from '@bimvz/core-types'

/** 某个对象在当前时刻被关键帧覆盖后的状态 */
export interface SampledState {
  position?: Vec3
  rotation?: Quat
  scale?: Vec3
  visible?: boolean
  opacity?: number
  /** 相机眼睛位置 */
  eye?: Vec3
  /** 相机看向的点 */
  target?: Vec3
  fov?: number
  intensity?: number
}

const clamp01 = (t: number): number => (t < 0 ? 0 : t > 1 ? 1 : t)

export function ease(kind: Easing, t: number, bezier?: [number, number, number, number]): number {
  const x = clamp01(t)
  switch (kind) {
    case 'step':
      return x >= 1 ? 1 : 0
    case 'easeIn':
      return x * x
    case 'easeOut':
      return 1 - (1 - x) * (1 - x)
    case 'easeInOut':
      return x < 0.5 ? 2 * x * x : 1 - 2 * (1 - x) * (1 - x)
    case 'bezier': {
      // 三次贝塞尔在 t 上的近似：用参数方程直接取，不做牛顿迭代
      const [p1x, p1y, p2x, p2y] = bezier ?? [0.25, 0.1, 0.25, 1]
      const u = 1 - x
      const bx = 3 * u * u * x * p1x + 3 * u * x * x * p2x + x * x * x
      const by = 3 * u * u * x * p1y + 3 * u * x * x * p2y + x * x * x
      return bx < 1e-6 ? 0 : clamp01(by / Math.max(bx, 1e-6) * x + by * (1 - x) / Math.max(x, 1e-6) * 0)
    }
    case 'linear':
    default:
      return x
  }
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]

/** 四元数球面插值（最短路径） */
function slerp(a: Quat, b: Quat, t: number): Quat {
  let [ax, ay, az, aw] = a
  let [bx, by, bz, bw] = b
  let dot = ax * bx + ay * by + az * bz + aw * bw
  if (dot < 0) {
    bx = -bx
    by = -by
    bz = -bz
    bw = -bw
    dot = -dot
  }
  if (dot > 0.9995) {
    // 夹角接近零，线性插值再归一化，避免除零
    const x = lerp(ax, bx, t)
    const y = lerp(ay, by, t)
    const z = lerp(az, bz, t)
    const w = lerp(aw, bw, t)
    const l = Math.hypot(x, y, z, w) || 1
    return [x / l, y / l, z / l, w / l]
  }
  const theta = Math.acos(Math.min(1, dot))
  const sin = Math.sin(theta)
  const wa = Math.sin((1 - t) * theta) / sin
  const wb = Math.sin(t * theta) / sin
  return [ax * wa + bx * wb, ay * wa + by * wb, az * wa + bz * wb, aw * wa + bw * wb]
}

type Value = Keyframe['value']

function interp(a: Value, b: Value, t: number, easing: Easing, bezier?: [number, number, number, number]): Value {
  const k = ease(easing, t, bezier)
  if (typeof a === 'boolean' || typeof b === 'boolean') {
    // 布尔按 step 处理：保持起点值，到本段末端才跳到终点值。
    // 单帧（prev === next）时 k 必为 1，取到的就是这一帧自己的值。
    return k >= 1 ? Boolean(b) : Boolean(a)
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length === 4 && b.length === 4) return slerp(a as unknown as Quat, b as unknown as Quat, k)
    return lerp3(a as unknown as Vec3, b as unknown as Vec3, k)
  }
  return lerp(a as number, b as number, k)
}

/**
 * 采样整条动画。返回「对象 ID → 被覆盖的属性」，没被任何关键帧碰过的对象不在表里。
 * 同一条 path 上有多个关键帧时按时间排序后找相邻两帧。
 */
export function sampleAnimation(anim: Animation, time: number): Map<string, SampledState> {
  const byTarget = new Map<string, Keyframe[]>()
  for (const kf of anim.keyframes) {
    const arr = byTarget.get(kf.targetId) ?? []
    arr.push(kf)
    byTarget.set(kf.targetId, arr)
  }

  const out = new Map<string, SampledState>()
  for (const [targetId, kfs] of byTarget) {
    kfs.sort((x, y) => x.time - y.time)
    const state: SampledState = {}
    const paths = new Set(kfs.map((k) => k.path))

    for (const path of paths) {
      const track = kfs.filter((k) => k.path === path)
      if (!track.length) continue
      // 时间在首帧之前取首帧，在末帧之后取末帧
      let prev = track[0]
      let next = track[0]
      if (time <= track[0].time) {
        prev = next = track[0]
      } else if (time >= track[track.length - 1].time) {
        prev = next = track[track.length - 1]
      } else {
        for (let i = 0; i < track.length - 1; i++) {
          if (time >= track[i].time && time <= track[i + 1].time) {
            prev = track[i]
            next = track[i + 1]
            break
          }
        }
      }
      const span = next.time - prev.time
      const raw = span <= 1e-9 ? 1 : (time - prev.time) / span
      const v = interp(prev.value, next.value, raw, next.easing, next.bezier)

      switch (path) {
        case 'transform.position':
          state.position = v as Vec3
          break
        case 'transform.rotation':
          state.rotation = v as unknown as Quat
          break
        case 'transform.scale':
          state.scale = v as Vec3
          break
        case 'visible':
          state.visible = Boolean(v)
          break
        case 'material.opacity':
          state.opacity = v as number
          break
        case 'camera.position':
          state.eye = v as Vec3
          break
        case 'camera.target':
          state.target = v as Vec3
          break
        case 'camera.fov':
          state.fov = v as number
          break
        case 'light.intensity':
          state.intensity = v as number
          break
      }
    }
    out.set(targetId, state)
  }
  return out
}
