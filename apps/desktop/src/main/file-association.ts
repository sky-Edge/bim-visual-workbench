import { app } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export const ESS_SCENE_EXTENSION = '.esscene'
export const ESS_SCENE_PROG_ID = 'BimVz.EssScene.1'
export const ESS_SCENE_FRIENDLY_NAME = 'BIM 可视化工程场景 (.esscene)'
export const ESS_SCENE_APP_NAME = 'BIM 可视化工作台'

/**
 * 从命令行参数中提取真实存在的 `.esscene` 工程文件绝对路径。
 * 兼容开发期/非打包启动（argv[1] 为 app 目录 `.`）与打包后 EXE 双击直开（argv[1] 为文件路径）。
 */
export function extractSceneFileFromArgv(argv: readonly string[], workingDir?: string): string | null {
  for (let i = 1; i < argv.length; i++) {
    const raw = argv[i]?.trim()
    if (!raw || raw.startsWith('-')) continue
    const unquoted = raw.replace(/^"+|"+$/g, '')
    if (!unquoted || !/\.esscene$/i.test(unquoted)) continue
    try {
      const candidate = workingDir ? resolve(workingDir, unquoted) : resolve(unquoted)
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        return candidate
      }
    } catch {
      // 忽略无效路径参数
    }
  }
  return null
}

/** 构造 Windows 注册表 shell\\open\\command 命令字符串 */
export function buildWindowsEssSceneCommand(
  isPackaged: boolean,
  execPath: string,
  appPath: string
): string {
  if (isPackaged) {
    return `"${execPath}" "%1"`
  }
  return `"${execPath}" "${appPath}" "%1"`
}

async function regAdd(key: string, args: string[]): Promise<void> {
  await execFileAsync('reg.exe', ['add', key, ...args, '/f'], { windowsHide: true })
}

export interface FileAssociationResult {
  ok: boolean
  progId?: string
  command?: string
  error?: string
}

/**
 * 在 Windows 当前用户注册表（HKCU\Software\Classes，无需管理员权限）绑定 `.esscene` 后缀：
 * 双击任意 `.esscene` 文件即拉起本软件并直接打开该场景。
 */
export async function registerWindowsEssSceneAssociation(options?: {
  isPackaged?: boolean
  execPath?: string
  appPath?: string
}): Promise<FileAssociationResult> {
  if (process.platform !== 'win32') {
    return { ok: false, error: '当前仅支持在 Windows 上自动写入注册表文件关联。' }
  }

  const isPackaged = options?.isPackaged ?? app.isPackaged
  const execPath = options?.execPath ?? process.execPath
  const appPath = options?.appPath ?? app.getAppPath()
  const command = buildWindowsEssSceneCommand(isPackaged, execPath, appPath)
  const iconValue = `"${execPath}",0`

  try {
    await regAdd(`HKCU\\Software\\Classes\\${ESS_SCENE_EXTENSION}`, ['/ve', '/t', 'REG_SZ', '/d', ESS_SCENE_PROG_ID])
    await regAdd(`HKCU\\Software\\Classes\\${ESS_SCENE_EXTENSION}\\OpenWithProgids`, [
      '/v',
      ESS_SCENE_PROG_ID,
      '/t',
      'REG_NONE',
      '/d',
      '',
    ])
    await regAdd(`HKCU\\Software\\Classes\\${ESS_SCENE_PROG_ID}`, ['/ve', '/t', 'REG_SZ', '/d', ESS_SCENE_FRIENDLY_NAME])
    await regAdd(`HKCU\\Software\\Classes\\${ESS_SCENE_PROG_ID}\\DefaultIcon`, ['/ve', '/t', 'REG_SZ', '/d', iconValue])
    await regAdd(`HKCU\\Software\\Classes\\${ESS_SCENE_PROG_ID}\\Application`, [
      '/v',
      'ApplicationName',
      '/t',
      'REG_SZ',
      '/d',
      ESS_SCENE_APP_NAME,
    ])
    await regAdd(`HKCU\\Software\\Classes\\${ESS_SCENE_PROG_ID}\\Application`, [
      '/v',
      'ApplicationDescription',
      '/t',
      'REG_SZ',
      '/d',
      ESS_SCENE_FRIENDLY_NAME,
    ])
    await regAdd(`HKCU\\Software\\Classes\\${ESS_SCENE_PROG_ID}\\shell`, ['/ve', '/t', 'REG_SZ', '/d', 'open'])
    await regAdd(`HKCU\\Software\\Classes\\${ESS_SCENE_PROG_ID}\\shell\\open`, [
      '/ve',
      '/t',
      'REG_SZ',
      '/d',
      `用 ${ESS_SCENE_APP_NAME} 打开`,
    ])
    await regAdd(`HKCU\\Software\\Classes\\${ESS_SCENE_PROG_ID}\\shell\\open`, [
      '/v',
      'FriendlyAppName',
      '/t',
      'REG_SZ',
      '/d',
      ESS_SCENE_APP_NAME,
    ])
    await regAdd(`HKCU\\Software\\Classes\\${ESS_SCENE_PROG_ID}\\shell\\open\\command`, [
      '/ve',
      '/t',
      'REG_SZ',
      '/d',
      command,
    ])

    // 通知资源管理器刷新文件关联与图标缓存（失败不影响注册表生效）
    try {
      await execFileAsync('ie4uinit.exe', ['-show'], { windowsHide: true })
    } catch {
      /* ignore */
    }

    return { ok: true, progId: ESS_SCENE_PROG_ID, command }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '写入 .esscene 注册表关联失败',
    }
  }
}
