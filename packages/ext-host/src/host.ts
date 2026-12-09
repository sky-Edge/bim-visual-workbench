/**
 * 插件宿主：装载、卸载、能力注册。
 *
 * 这一版只做「清单校验 + 权限裁剪 + 生命周期」，不隔离执行环境 ——
 * 插件和宿主同进程，属于「信任插件作者、防止无意越权」的定位。
 * 真正的沙箱（worker / 独立进程）留给需要跑第三方代码的时候。
 */

import { SceneError, type SceneApi } from '@bimvz/core-types'
import { assertManifest, isApiCompatible, type PluginManifest } from './manifest.js'
import { restrictApi } from './permission.js'

export interface PluginContext {
  /** 受限的 sceneApi：只有清单里声明过的能力 */
  api: SceneApi
  manifest: PluginManifest
  /** 写日志；宿主统一收集，插件不要直接 console */
  log: (message: string) => void
}

/** 插件命令处理器。同步为主；异步返回 Promise 由调用方 await。 */
export type PluginCommand = () => unknown

export interface PluginInstance {
  /** 卸载时调用；抛异常不会阻止卸载 */
  dispose?: () => void
  /** 插件贡献的命令处理器，键对应 contributes.commands[].id */
  commands?: Record<string, PluginCommand>
}

export type PluginFactory = (ctx: PluginContext) => PluginInstance | void

interface Loaded {
  manifest: PluginManifest
  api: SceneApi
  instance: PluginInstance
  /** 卸载后置真，之后所有 API 调用都会被拒 */
  disposed: boolean
}

export interface PluginSummaryCommand {
  id: string
  title: string
}

export interface PluginSummaryPanel {
  id: string
  title: string
  slot: 'left' | 'right' | 'bottom'
}

export interface PluginSummary {
  id: string
  name: string
  version: string
  capabilities: string[]
  commands: PluginSummaryCommand[]
  panels: PluginSummaryPanel[]
}

export class PluginHost {
  private loaded = new Map<string, Loaded>()
  private logs: { pluginId: string; message: string }[] = []

  constructor(private readonly baseApi: SceneApi) {}

  /**
   * 装载插件。工厂函数抛错会整体回滚，不留下半装载的插件。
   * 返回插件 id。
   */
  install(manifest: unknown, factory: PluginFactory): string {
    assertManifest(manifest)
    const m = manifest

    if (!isApiCompatible(m.apiVersion)) {
      throw new SceneError('E_PLUGIN_MANIFEST', 'apiVersion incompatible', {
        required: m.apiVersion,
        host: '1.0',
      })
    }
    if (this.loaded.has(m.id)) {
      throw new SceneError('E_PLUGIN_MANIFEST', 'plugin already installed', { id: m.id })
    }

    const api = restrictApi(this.baseApi, m.capabilities, m.id)
    const ctx: PluginContext = {
      api,
      manifest: m,
      log: (message) => {
        this.logs.push({ pluginId: m.id, message })
        if (this.logs.length > 500) this.logs.shift()
      },
    }

    let instance: PluginInstance
    try {
      instance = (factory(ctx) as PluginInstance) ?? {}
    } catch (e) {
      // 装载失败要彻底：不留记录、不留半截状态
      throw new SceneError('E_PLUGIN_MANIFEST', 'plugin factory threw', {
        id: m.id,
        reason: (e as Error).message,
      })
    }

    this.loaded.set(m.id, { manifest: m, api, instance, disposed: false })
    return m.id
  }

  /** 卸载；先调插件的 dispose，再断开 API。返回是否真的卸掉 */
  uninstall(id: string): boolean {
    const entry = this.loaded.get(id)
    if (!entry) return false
    entry.disposed = true
    try {
      entry.instance.dispose?.()
    } catch {
      // 插件的清理逻辑出错不该阻止卸载
    }
    this.loaded.delete(id)
    return true
  }

  /** 取插件用过的（受限）API，便于宿主做联动 */
  apiOf(id: string): SceneApi | null {
    return this.loaded.get(id)?.api ?? null
  }

  /** 执行插件注册的命令；返回命令的返回值。插件不存在/未注册命令会抛 SceneError。 */
  runCommand(id: string, commandId: string): unknown {
    const entry = this.loaded.get(id)
    if (!entry) {
      throw new SceneError('E_PLUGIN_MANIFEST', 'plugin not installed', { id })
    }
    if (entry.disposed) {
      throw new SceneError('E_PLUGIN_MANIFEST', 'plugin disposed', { id })
    }
    const command = entry.instance.commands?.[commandId]
    if (!command) {
      throw new SceneError('E_PLUGIN_MANIFEST', 'command not found', { id, commandId })
    }
    return command()
  }

  list(): PluginSummary[] {
    return [...this.loaded.values()].map((l) => ({
      id: l.manifest.id,
      name: l.manifest.name,
      version: l.manifest.version,
      capabilities: [...l.manifest.capabilities],
      commands: (l.manifest.contributes?.commands ?? []).map((c) => ({ id: c.id, title: c.title })),
      panels: (l.manifest.contributes?.panels ?? []).map((p) => ({ id: p.id, title: p.title, slot: p.slot })),
    }))
  }

  has(id: string): boolean {
    return this.loaded.has(id)
  }

  /** 插件日志（宿主决定写到哪） */
  drainLogs(): { pluginId: string; message: string }[] {
    const out = this.logs
    this.logs = []
    return out
  }

  dispose(): void {
    for (const id of [...this.loaded.keys()]) this.uninstall(id)
  }
}
