/**
 * 相机、灯光、氛围。
 * 相机是"机位"——三击出图里选中的对象就是它。
 */

import type { CameraId, LightId } from './ids.js'
import type { ColorRGB, Vec3 } from './math.js'

export type ProjectionType = 'perspective' | 'orthographic'

export interface Camera {
  id: CameraId
  name: string
  projection: ProjectionType
  position: Vec3
  /** 看向的点 */
  target: Vec3
  /** 垂直视场角（度），透视相机用 */
  fov: number
  /** 正交相机的高度（米），正交相机用 */
  orthoHeight: number
  near: number
  far: number
}

export const CAMERA_DEFAULTS: Omit<Camera, 'id' | 'name'> = {
  projection: 'perspective',
  position: [60, 35, 60],
  target: [0, 5, 0],
  fov: 38,
  orthoHeight: 80,
  near: 0.5,
  far: 3000,
}

export type LightKind = 'directional' | 'ambient' | 'hemisphere' | 'point'

export interface Light {
  id: LightId
  name: string
  kind: LightKind
  color: ColorRGB
  intensity: number
  /** 平行光/点光的位置；环境光忽略 */
  position: Vec3
  /** 平行光/点光的目标点 */
  target: Vec3
  /** 点光的衰减半径 */
  range?: number
  /** 半球光的地面色 */
  groundColor?: ColorRGB
  /** 是否投射阴影（平行光有效） */
  castShadow: boolean
}

export const LIGHT_DEFAULTS: Omit<Light, 'id' | 'name' | 'kind'> = {
  color: [1, 0.95, 0.88],
  intensity: 2.2,
  position: [120, 180, 90],
  target: [0, 0, 0],
  castShadow: true,
}

/**
 * 氛围：一组光照预设。
 * B 线的界面只出「晴天 / 多云 / 阴 / 黄昏 / 夜景 / 白模 / 线框 / 蓝图」这几个词，
 * 具体数值在这里由 A 线或模板库给。
 */
/** 技术表达模式：白模 / 线框 / 蓝图各是一种渲染方式，不是一个布尔能表达的 */
export type RenderMode = 'pbr' | 'white' | 'wireframe' | 'blueprint'

export interface AtmosphereState {
  id: string
  /** 天空顶部颜色 */
  skyTop: ColorRGB
  /** 地平线颜色 */
  skyHorizon: ColorRGB
  /** 地面颜色 */
  skyGround: ColorRGB
  /** 太阳方向（单位向量，指向太阳） */
  sunDir: Vec3
  sunColor: ColorRGB
  sunIntensity: number
  /** 环境光强度 */
  ambientIntensity: number
  /** 雾：起点、终点距离（米）；null 表示无雾 */
  fog: { color: ColorRGB; near: number; far: number } | null
  exposure: number
  /** 旧字段：true 表示不是 PBR。保留兼容，判断请用 renderMode */
  technical: boolean
  /** 渲染模式；缺省按 technical 推断（false→pbr，true→white） */
  renderMode?: RenderMode
}
