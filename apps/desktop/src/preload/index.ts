import { contextBridge, ipcRenderer } from 'electron'

/** 主进程 → 渲染进程的唯一通道。返回值是取消订阅函数，渲染进程卸载时必须调用。 */
function onMenuCommand(callback: (commandId: string) => void): () => void {
  const listener = (_event: unknown, commandId: string): void => callback(commandId)
  ipcRenderer.on('menu:command', listener)
  return () => {
    ipcRenderer.removeListener('menu:command', listener)
  }
}

function getAppInfo(): Promise<{
  name: string
  version: string
  electron: string
  chrome: string
  platform: string
}> {
  return ipcRenderer.invoke('app:info')
}

function savePng(data: ArrayBuffer, defaultName: string): Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }> {
  return ipcRenderer.invoke('render:save-png', { data, defaultName })
}

contextBridge.exposeInMainWorld('bimvz', { onMenuCommand, getAppInfo, savePng })
