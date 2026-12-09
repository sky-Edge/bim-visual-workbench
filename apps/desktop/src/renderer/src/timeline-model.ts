import type { AnimatablePath, Easing, Keyframe } from '@bimvz/core-types'

export type TimelineTargetKind = 'mesh' | 'group' | 'camera' | 'light'

export type KeyframeValue = Keyframe['value']

export interface TimelineKeyframeView {
  id: string
  time: number
  targetId: string
  targetName: string
  targetKind: TimelineTargetKind
  path: AnimatablePath
  pathLabel: string
  value: KeyframeValue
  easing: Easing
  bezier?: [number, number, number, number]
}

export interface TimelineTrackView {
  key: string
  targetId: string
  targetName: string
  targetKind: TimelineTargetKind
  path: AnimatablePath
  pathLabel: string
  keys: TimelineKeyframeView[]
}

export interface TimelineMarkerView {
  id: string
  time: number
  label: string
  color: string
}

export interface TimelineAnimationView {
  id: string
  name: string
  duration: number
  loop: boolean
  keyframes: TimelineKeyframeView[]
  tracks: TimelineTrackView[]
  markers: TimelineMarkerView[]
}

export interface AnimationOptionView {
  id: string
  name: string
  duration: number
  loop: boolean
  keyframeCount: number
  markerCount: number
}

export const PATH_LABEL: Record<AnimatablePath, string> = {
  'transform.position': '位置',
  'transform.rotation': '旋转',
  'transform.scale': '缩放',
  visible: '显隐',
  'material.opacity': '不透明度',
  'material.baseColor': '基础色',
  'camera.position': '机位位置',
  'camera.target': '看向点',
  'camera.fov': '视场角',
  'light.intensity': '光照强度',
}

export const EASING_LABEL: Record<Easing, string> = {
  linear: '线性',
  easeIn: '缓入',
  easeOut: '缓出',
  easeInOut: '缓入缓出',
  step: '阶梯',
  bezier: '贝塞尔',
}

export const EASING_OPTIONS: Easing[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'step', 'bezier']

/** 按对象类型给可打关键帧的属性；材质类留给后续材质轨，不在本轮暴露 */
export function pathsForTargetKind(kind: TimelineTargetKind): AnimatablePath[] {
  if (kind === 'camera') return ['camera.position', 'camera.target', 'camera.fov']
  if (kind === 'light') return ['light.intensity']
  // A 线已修布尔端点采样；只有 mesh 对象吃 sampled.visible，分组/相机/灯光暂不暴露
  if (kind === 'mesh') return ['transform.position', 'transform.rotation', 'transform.scale', 'visible']
  return ['transform.position', 'transform.rotation', 'transform.scale']
}

export function defaultPathForKind(kind: TimelineTargetKind): AnimatablePath {
  return pathsForTargetKind(kind)[0]
}

export function isBoolValue(value: KeyframeValue): value is boolean {
  return typeof value === 'boolean'
}

export function isNumberValue(value: KeyframeValue): value is number {
  return typeof value === 'number'
}

export function isVec3Value(value: KeyframeValue): value is [number, number, number] {
  return Array.isArray(value) && value.length === 3
}

export function isQuatValue(value: KeyframeValue): value is [number, number, number, number] {
  return Array.isArray(value) && value.length === 4
}

export function formatValue(value: KeyframeValue): string {
  if (typeof value === 'boolean') return value ? '显示' : '隐藏'
  if (typeof value === 'number') return Number(value.toFixed(3)).toString()
  if (Array.isArray(value)) return value.map((v) => Number(v.toFixed(3))).join(', ')
  return String(value)
}

export function valueWithIndex(value: KeyframeValue, index: number, next: number): KeyframeValue {
  if (Array.isArray(value)) {
    const copy = [...value] as number[]
    copy[index] = next
    if (copy.length === 4) return copy as [number, number, number, number]
    return copy as [number, number, number]
  }
  return value
}
