/**
 * 关键帧动画。
 *
 * 设计约束来自原则 5：所有对象都能打关键帧，包括相机和灯光。
 * 所以关键帧的 target 是任意对象 ID，path 是对象上的属性路径，
 * 引擎只存不解释，采样由时间轴（C6）做。
 */

import type { AnimationId, ObjectId } from './ids.js'

export type Easing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'step' | 'bezier'

/** 可打关键帧的属性路径 */
export type AnimatablePath =
  | 'transform.position'
  | 'transform.rotation'
  | 'transform.scale'
  | 'visible'
  | 'material.opacity'
  | 'material.baseColor'
  /** 相机眼睛位置（世界坐标） */
  | 'camera.position'
  /** 相机看向的点（世界坐标） */
  | 'camera.target'
  | 'camera.fov'
  | 'light.intensity'

export interface Keyframe {
  id: string
  /** 秒 */
  time: number
  targetId: ObjectId
  path: AnimatablePath
  /** 值：数字、三维向量、四元数、布尔，按 path 决定 */
  value: number | [number, number, number] | [number, number, number, number] | boolean
  easing: Easing
  /** bezier 的四个控制参数，其它 easing 忽略 */
  bezier?: [number, number, number, number]
}

/** 时间轴标记：只用来标注事件（封锁开始、列车通过），不参与采样 */
export interface AnimationMarker {
  id: string
  /** 秒 */
  time: number
  label: string
  /** 十六进制色，如 #E60012；不填由界面决定 */
  color?: string
}

export interface Animation {
  id: AnimationId
  name: string
  /** 总时长（秒），至少覆盖最后一个关键帧 */
  duration: number
  /** 是否循环 */
  loop: boolean
  keyframes: Keyframe[]
  /** 时间轴标记；可选，老文档没有 */
  markers?: AnimationMarker[]
}

export const ANIMATION_DEFAULTS: Omit<Animation, 'id' | 'name'> = {
  duration: 10,
  loop: false,
  keyframes: [],
}

/** 按 target 分组取关键帧，时间轴采样用 */
export function groupKeyframes(anim: Animation): Map<ObjectId, Keyframe[]> {
  const m = new Map<ObjectId, Keyframe[]>()
  for (const kf of anim.keyframes) {
    const arr = m.get(kf.targetId) ?? []
    arr.push(kf)
    m.set(kf.targetId, arr)
  }
  for (const arr of m.values()) arr.sort((a, b) => a.time - b.time)
  return m
}
