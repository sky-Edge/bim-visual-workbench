/**
 * 品牌化的 ID 类型。
 * 用普通 string 也能跑，但场景里对象、材质、相机、灯光的 ID 混用是高频事故，
 * 这里用「品牌类型」在编译期隔开，运行时仍然是字符串，序列化不受影响。
 */

declare const brand: unique symbol

type Brand<T, B extends string> = T & { readonly [brand]: B }

export type ObjectId = Brand<string, 'ObjectId'>
export type MaterialId = Brand<string, 'MaterialId'>
export type CameraId = Brand<string, 'CameraId'>
export type LightId = Brand<string, 'LightId'>
export type AnimationId = Brand<string, 'AnimationId'>
export type LayerId = Brand<string, 'LayerId'>
export type PluginId = Brand<string, 'PluginId'>

/** 运行时构造（不做校验，校验留给 sceneApi 的入参守卫） */
export const ObjectId = (v: string): ObjectId => v as ObjectId
export const MaterialId = (v: string): MaterialId => v as MaterialId
export const CameraId = (v: string): CameraId => v as CameraId
export const LightId = (v: string): LightId => v as LightId
export const AnimationId = (v: string): AnimationId => v as AnimationId
export const LayerId = (v: string): LayerId => v as LayerId
export const PluginId = (v: string): PluginId => v as PluginId

/** 生成带前缀的 ID。时间戳 + 随机后缀，单机场景足够，不需要 UUID v4 的开销。 */
export function makeId(prefix: string): string {
  const t = Date.now().toString(36)
  const r = Math.random().toString(36).slice(2, 8)
  return `${prefix}-${t}-${r}`
}

export const newObjectId = (): ObjectId => makeId('obj') as ObjectId
export const newMaterialId = (): MaterialId => makeId('mat') as MaterialId
export const newCameraId = (): CameraId => makeId('cam') as CameraId
export const newLightId = (): LightId => makeId('lit') as LightId
export const newAnimationId = (): AnimationId => makeId('anim') as AnimationId
export const newLayerId = (): LayerId => makeId('lay') as LayerId
