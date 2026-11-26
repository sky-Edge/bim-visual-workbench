export interface AppInfo {
  name: string
  version: string
  electron: string
  chrome: string
  platform: string
}

export interface BimvzBridge {
  /** 订阅主进程菜单命令，返回取消订阅函数 */
  onMenuCommand: (callback: (commandId: string) => void) => () => void
  getAppInfo: () => Promise<AppInfo>
  /** 出图保存：PNG 字节 → 主进程保存对话框 */
  savePng: (data: ArrayBuffer, defaultName: string) => Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }>
}

declare global {
  interface Window {
    bimvz: BimvzBridge
  }
}

export {}
