import { app, ipcMain } from 'electron'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

/**
 * 磁盘插件：脱离项目源码的第三方插件。
 * 目录约定：`<插件根目录>/<插件id>/manifest.json + <entry>`，entry 默认 index.js。
 *
 * 主进程只负责扫描目录 + 读文件，把 manifest 文本与入口源码原样交给渲染进程；
 * 校验、能力裁剪、执行都在渲染进程（ext-host + 受控加载器）。
 */

export interface DiskPluginScanItem {
  /** 插件目录名 */
  dir: string
  /** manifest.json 原文（渲染进程解析校验） */
  manifestText: string
  /** 入口文件源码；找不到入口为 null */
  entryText: string | null
  /** 扫描期错误（manifest 缺失/损坏、入口缺失等），有值则渲染进程跳过 */
  error?: string
}

/** 解析插件根目录：环境变量优先，否则项目根 plugins/ */
function resolvePluginsDir(): string {
  const env = process.env['BIMVZ_PLUGINS_DIR']
  if (env) return resolve(env)

  if (app.isPackaged) {
    const resPlugins = join(process.resourcesPath, 'plugins')
    if (existsSync(resPlugins)) return resPlugins
  }

  // 从 app 目录往上找含 pnpm-workspace.yaml 的目录（即仓库根），拼 plugins/
  let dir = resolve(app.getAppPath())
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) {
      return join(dir, 'plugins')
    }
    const parent = resolve(dir, '..')
    if (parent === dir) break
    dir = parent
  }
  // 兜底：app 目录下 plugins/
  return join(app.getAppPath(), 'plugins')
}

function isInside(child: string, parent: string): boolean {
  const c = resolve(child)
  const p = resolve(parent)
  return c === p || c.startsWith(p + sep)
}

function scanPluginsDir(): DiskPluginScanItem[] {
  const root = resolvePluginsDir()
  if (!existsSync(root)) return []

  const out: DiskPluginScanItem[] = []
  let names: string[] = []
  try {
    names = readdirSync(root)
  } catch {
    return out
  }

  for (const name of names) {
    const dir = join(root, name)
    let st
    try {
      st = statSync(dir)
    } catch {
      continue
    }
    if (!st.isDirectory()) continue

    const manifestPath = join(dir, 'manifest.json')
    if (!existsSync(manifestPath)) continue

    let manifestText = ''
    try {
      manifestText = readFileSync(manifestPath, 'utf8')
    } catch (e) {
      out.push({ dir: name, manifestText: '', entryText: null, error: `manifest.json 读取失败：${(e as Error).message}` })
      continue
    }

    // 从 manifest 里取 entry 字段，决定入口文件名（默认 index.js）
    let entryRel = 'index.js'
    try {
      const m = JSON.parse(manifestText) as { entry?: string }
      if (typeof m.entry === 'string' && m.entry) entryRel = m.entry
    } catch {
      out.push({ dir: name, manifestText, entryText: null, error: 'manifest.json 不是合法 JSON' })
      continue
    }

    const entryPath = join(dir, entryRel)
    // 防目录逃逸：entry 必须落在插件目录内
    if (!isInside(entryPath, dir)) {
      out.push({ dir: name, manifestText, entryText: null, error: 'entry 跳出插件目录' })
      continue
    }
    if (!existsSync(entryPath)) {
      out.push({ dir: name, manifestText, entryText: null, error: `找不到入口文件 ${entryRel}` })
      continue
    }

    try {
      const entryText = readFileSync(entryPath, 'utf8')
      out.push({ dir: name, manifestText, entryText })
    } catch (e) {
      out.push({ dir: name, manifestText, entryText: null, error: `入口读取失败：${(e as Error).message}` })
    }
  }

  return out
}

/** C9 磁盘插件：扫描目录 + 读文件，交给渲染进程装载 */
export function registerPluginIpc(): void {
  ipcMain.handle('plugin:scan', () => scanPluginsDir())
}
