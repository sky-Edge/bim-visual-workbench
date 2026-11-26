/**
 * 权限裁剪：给插件的 sceneApi 只留它声明过的口子。
 *
 * 用 Proxy 而不是子集对象：插件拿到的仍然是同一个 api 引用，
 * 宿主后续加方法不用改这里；没授权的方法调用时当场抛 E_PLUGIN_DENIED，
 * 比"方法不存在"更好定位。
 */

import { SceneError, type SceneApi } from '@bimvz/core-types'
import type { PluginCapability } from './manifest.js'

/** 每项能力放行的方法 */
const ALLOWED: Record<PluginCapability, string[]> = {
  'scene:read': [
    'getDocument',
    'getStats',
    'isDirty',
    'getObject',
    'listObjects',
    'getChildren',
    'getPath',
    'getWorldMatrix',
    'getGeometry',
    'getCamera',
    'getLight',
    'getMaterial',
    'listMaterials',
    'getAtmosphere',
    'listLayers',
    'getAnimation',
    'listAnimations',
    'buildFrameState',
    'canUndo',
    'canRedo',
    'getHistoryState',
  ],
  'scene:write': [
    'createObject',
    'updateObject',
    'deleteObject',
    'reparent',
    'duplicateObject',
    'setComponent',
    'updateObjects',
    'deleteObjects',
    'undo',
    'redo',
    'transaction',
    'createLayer',
    'updateLayer',
    'deleteLayer',
  ],
  'material:write': ['createMaterial', 'updateMaterial', 'deleteMaterial', 'assignMaterial'],
  'animation:write': ['createAnimation', 'setKeyframe', 'removeKeyframe', 'updateAnimationDuration'],
  'file:read': ['loadFrom', 'recoverFromDisk'],
  'file:write': ['saveTo', 'serialize', 'deserialize', 'startAutoSave', 'snapshotNow'],
  'ui:panel': [],
  exporter: [],
}

/** 所有插件都允许的：事件订阅与取消，只读不改 */
const ALWAYS = ['on', 'off']

export function allowedMethods(caps: PluginCapability[]): Set<string> {
  const out = new Set<string>(ALWAYS)
  for (const c of caps) {
    for (const m of ALLOWED[c] ?? []) out.add(m)
  }
  return out
}

/**
 * 返回一个受限的 sceneApi。
 * 注意：这不是安全沙箱 —— 同一进程里的 JS 可以绕过 Proxy。
 * 它的作用是「防止插件无意越权」，不是「防止恶意插件」。
 */
export function restrictApi(api: SceneApi, caps: PluginCapability[], pluginId = 'unknown'): SceneApi {
  const allowed = allowedMethods(caps)
  return new Proxy(api, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && prop in target && !allowed.has(prop)) {
        return () => {
          throw new SceneError('E_PLUGIN_DENIED', 'capability not granted', {
            pluginId,
            method: prop,
            granted: caps,
          })
        }
      }
      return Reflect.get(target, prop, receiver)
    },
  })
}
