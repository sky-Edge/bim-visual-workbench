/**
 * 磁盘插件加载器：把主进程读到的入口源码，执行成一个 activate 工厂。
 *
 * 约定插件入口是 CommonJS 风格：`module.exports = { activate(ctx) { ... } }`。
 * 这里只提供 module / exports 两个变量，取回 module.exports，再抽出 activate。
 *
 * 这不是安全沙箱——磁盘插件是用户主动放进 plugins/ 目录的信任代码，
 * 与宿主同进程执行（ext-host 的定位就是「防无意越权，不防恶意」）。
 */
import type { PluginFactory } from '@bimvz/ext-host'

export interface LoadedDiskModule {
  activate?: PluginFactory
}

/** 执行磁盘插件入口源码，返回其中的 activate 工厂（没有则为 undefined） */
export function runPluginModule(source: string): LoadedDiskModule {
  const module = { exports: {} as Record<string, unknown> }
  const fn = new Function('module', 'exports', source)
  fn(module, module.exports)
  const ex = module.exports
  const m = ex && typeof ex === 'object' ? (ex as Record<string, unknown>) : {}
  return {
    activate: typeof m.activate === 'function' ? (m.activate as PluginFactory) : undefined,
  }
}
