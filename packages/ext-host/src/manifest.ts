/**
 * 插件清单：校验比执行更重要。
 *
 * 插件是外部代码，清单写错不该让宿主崩 —— 所有问题都收集成列表一次报回来，
 * 而不是遇到第一个就抛。
 */

import { SceneError } from '@bimvz/core-types'

/** 宿主认的能力。插件要什么写什么，没写的调不动。 */
export type PluginCapability =
  /** 读场景：对象、材质、相机、灯光、动画、渲染帧 */
  | 'scene:read'
  /** 改场景：增删改对象、父子、批量、撤销 */
  | 'scene:write'
  /** 读写材质 */
  | 'material:write'
  /** 写动画（关键帧） */
  | 'animation:write'
  /** 读写文件（saveTo / loadFrom / 导入导出） */
  | 'file:read'
  | 'file:write'
  /** 在界面上挂面板（宿主决定放哪） */
  | 'ui:panel'
  /** 注册导出器（mp4 / pptx / 自定义格式） */
  | 'exporter'

export const ALL_CAPABILITIES: readonly PluginCapability[] = [
  'scene:read',
  'scene:write',
  'material:write',
  'animation:write',
  'file:read',
  'file:write',
  'ui:panel',
  'exporter',
]

export interface PluginContribution {
  commands?: { id: string; title: string }[]
  panels?: { id: string; title: string; slot: 'left' | 'right' | 'bottom' }[]
  exporters?: { id: string; title: string; extension: string }[]
}

export interface PluginManifest {
  /** 反域名式唯一标识，如 com.bimvz.railway */
  id: string
  name: string
  /** 语义化版本 */
  version: string
  /** 要求的最低宿主契约版本，如 1.0 */
  apiVersion: string
  description?: string
  author?: string
  capabilities: PluginCapability[]
  /** 入口文件相对路径，不能是绝对路径、不能跳出插件目录 */
  entry: string
  contributes?: PluginContribution
}

export interface ManifestIssue {
  field: string
  message: string
}

const ID_RE = /^[a-z][a-z0-9]*(\.[a-z0-9-]+)+$/
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const API_VERSION_RE = /^\d+\.\d+$/

/** 校验清单；返回空数组表示通过 */
export function checkManifest(m: unknown): ManifestIssue[] {
  const issues: ManifestIssue[] = []
  const add = (field: string, message: string): void => {
    issues.push({ field, message })
  }

  if (!m || typeof m !== 'object') {
    return [{ field: '', message: 'manifest 必须是对象' }]
  }
  const p = m as Partial<PluginManifest>

  if (!p.id || typeof p.id !== 'string') add('id', '缺少 id')
  else if (!ID_RE.test(p.id)) add('id', 'id 必须是小写反域名式，如 com.bimvz.railway')

  if (!p.name || typeof p.name !== 'string') add('name', '缺少 name')

  if (!p.version || typeof p.version !== 'string') add('version', '缺少 version')
  else if (!SEMVER_RE.test(p.version)) add('version', 'version 必须是 x.y.z 形式')

  if (!p.apiVersion || typeof p.apiVersion !== 'string') add('apiVersion', '缺少 apiVersion')
  else if (!API_VERSION_RE.test(p.apiVersion)) add('apiVersion', 'apiVersion 必须是 x.y 形式')

  if (!Array.isArray(p.capabilities)) add('capabilities', '必须是数组')
  else {
    if (!p.capabilities.length) add('capabilities', '至少声明一项能力')
    for (const c of p.capabilities) {
      if (!ALL_CAPABILITIES.includes(c as PluginCapability)) {
        add('capabilities', `未知能力：${String(c)}`)
      }
    }
    // 只有写权限没有读权限的插件几乎必然是写错了
    if (p.capabilities.includes('scene:write') && !p.capabilities.includes('scene:read')) {
      add('capabilities', '声明了 scene:write 就必须同时声明 scene:read')
    }
  }

  if (!p.entry || typeof p.entry !== 'string') add('entry', '缺少 entry')
  else {
    if (p.entry.startsWith('/') || /^[A-Za-z]:/.test(p.entry)) add('entry', 'entry 不能是绝对路径')
    if (p.entry.split(/[\\/]/).includes('..')) add('entry', 'entry 不能跳出插件目录')
    if (p.entry.includes('\0')) add('entry', 'entry 含非法字符')
  }

  if (p.contributes) {
    const c = p.contributes
    for (const cmd of c.commands ?? []) {
      if (!cmd.id) add('contributes.commands', '命令缺少 id')
      if (!cmd.title) add('contributes.commands', `命令 ${cmd.id} 缺少 title`)
    }
    for (const panel of c.panels ?? []) {
      if (!['left', 'right', 'bottom'].includes(panel.slot)) {
        add('contributes.panels', `面板 ${panel.id} 的 slot 不合法`)
      }
    }
  }

  if (typeof p.description === 'string' && p.description.length > 500) {
    add('description', '描述不要超过 500 字')
  }

  return issues
}

/** 校验并抛错 */
export function assertManifest(m: unknown): asserts m is PluginManifest {
  const issues = checkManifest(m)
  if (issues.length) {
    throw new SceneError('E_PLUGIN_MANIFEST', 'plugin manifest is invalid', { issues })
  }
}

/** 宿主契约版本；插件的 apiVersion 必须与它主版本一致 */
export const HOST_API_VERSION = '1.0'

/** apiVersion 兼容性：主版本相同即可 */
export function isApiCompatible(apiVersion: string, host = HOST_API_VERSION): boolean {
  const [pm] = apiVersion.split('.')
  const [hm] = host.split('.')
  return pm === hm
}
