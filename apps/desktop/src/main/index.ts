import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } from 'electron'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buildMenu } from './menu'

const APP_NAME = 'BIM 可视化工作台'

let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1180,
    minHeight: 720,
    backgroundColor: '#0d1117',
    title: APP_NAME,
    autoHideMenuBar: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  // 直接显示窗口：视口首帧要等 WebGL 起来，用 show:false + ready-to-show 在冷启动时可能白等十几秒
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // 外链一律交给系统浏览器，不在应用里开新窗口
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// 开发期可开 CDP 调试端口（仅本地，打包不生效）
if (!app.isPackaged && process.env['BIMVZ_DEBUG_PORT']) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env['BIMVZ_DEBUG_PORT'])
}

app.whenReady().then(async () => {
  // 开发期每次启动清一次 HTTP 缓存，避免改了 fixture/JSON 后仍加载旧模块
  if (process.env['ELECTRON_RENDERER_URL']) {
    await session.defaultSession.clearCache()
  }

  ipcMain.handle('app:info', () => ({
    name: APP_NAME,
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    platform: process.platform,
  }))

  /** 出图保存：渲染进程给 PNG 字节，主进程弹保存框并落盘 */
  ipcMain.handle('render:save-png', async (_event, payload: { data: ArrayBuffer; defaultName: string }) => {
    try {
      const win = BrowserWindow.getFocusedWindow() ?? mainWindow
      const options = {
        title: '保存出图',
        defaultPath: join(app.getPath('pictures'), payload.defaultName),
        filters: [{ name: 'PNG 图片', extensions: ['png'] }],
      }
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) return { ok: false, canceled: true }
      await writeFile(result.filePath, Buffer.from(payload.data))
      return { ok: true, path: result.filePath }
    } catch (e) {
      return { ok: false, error: `写入失败：${(e as Error).message}` }
    }
  })

  Menu.setApplicationMenu(buildMenu(() => mainWindow, APP_NAME))
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
