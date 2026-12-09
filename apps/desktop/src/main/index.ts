import { app, BrowserWindow, ipcMain, Menu, screen, session, shell } from 'electron'
import { join } from 'node:path'
import { buildMenu } from './menu'
import { cleanupExportJobs, registerExportIpc } from './export'
import { registerDocumentIpc } from './document'
import { registerPptIpc } from './ppt'
import { registerPluginIpc } from './plugins'
import { registerObliqueProtocolHandler, registerObliqueProtocolScheme } from './geo-protocol'
import { registerObliqueIpc } from './oblique-ipc'
import { extractSceneFileFromArgv, registerWindowsEssSceneAssociation } from './file-association'

// 必须在 app.whenReady() 之前注册自定义流式协议特权（支持 fetch/CORS/Range 206）
registerObliqueProtocolScheme()

const APP_NAME = 'BIM 可视化工作台'

let mainWindow: BrowserWindow | null = null
let pendingLaunchScenePath: string | null = extractSceneFileFromArgv(process.argv)

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
}

function deliverSceneOpenToWindow(filePath: string): void {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoadingMainFrame()) {
    mainWindow.webContents.send('scene:open-file', filePath)
  } else {
    pendingLaunchScenePath = filePath
  }
}

app.on('second-instance', (_event, commandLine, workingDirectory) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
  const filePath = extractSceneFileFromArgv(commandLine, workingDirectory)
  if (filePath) {
    deliverSceneOpenToWindow(filePath)
  }
})

app.on('open-file', (event, filePath) => {
  event.preventDefault()
  if (/\.esscene$/i.test(filePath)) {
    deliverSceneOpenToWindow(filePath)
  }
})

// 低配与集显笔记本优化：开启 GPU 栅格化并避免高负载下渲染器假死
app.commandLine.appendSwitch('enable-gpu-rasterization')

function createWindow(): void {
  // 自动适配小屏/低分办公本（如 1366×768 125% 缩放），避免窗口溢出屏幕边缘
  const work = screen.getPrimaryDisplay().workAreaSize
  const width = Math.min(1480, Math.max(960, Math.round(work.width * 0.92)))
  const height = Math.min(920, Math.max(600, Math.round(work.height * 0.90)))

  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#0d1117',
    title: APP_NAME,
    autoHideMenuBar: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // 出片/批量出图可能持续几十秒，最小化后不能把渲染进程降到 1fps
      backgroundThrottling: false,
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

if (gotSingleInstanceLock) {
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

  ipcMain.handle('app:consume-pending-scene-file', () => {
    const filePath = pendingLaunchScenePath
    pendingLaunchScenePath = null
    return filePath
  })

  ipcMain.handle('app:register-esscene-association', () => registerWindowsEssSceneAssociation())

  /** C7 导出：出图落盘、批量写入、视频任务与 FFmpeg 编码 */
  await cleanupExportJobs()
  registerExportIpc(() => mainWindow)

  /** 场景文件：保存/打开对话框 + 渲染进程可注入的 FileIo */
  registerDocumentIpc(() => mainWindow)

  /** C7 PPT：渲染进程送页面与图片，主进程排版并落盘 */
  registerPptIpc(() => mainWindow)

  /** C9 磁盘插件：扫描 plugins/ 目录并把 manifest 与入口源码交给渲染进程 */
  registerPluginIpc()

  /** 倾斜摄影 / 正射地面贴图：自定义流式协议处理器与大疆智图目录扫描 IPC */
  registerObliqueProtocolHandler()
  registerObliqueIpc(() => mainWindow)

  Menu.setApplicationMenu(buildMenu(() => mainWindow, APP_NAME))
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
