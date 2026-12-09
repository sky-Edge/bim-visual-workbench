import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { access, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

export type SceneRecoveryChoice = 'recover' | 'open' | null

export interface SceneFileDialogResult {
  ok: boolean
  path?: string
  canceled?: boolean
  error?: string
}

export interface DrawingOpenResult {
  ok: boolean
  path?: string
  name?: string
  data?: Uint8Array
  canceled?: boolean
  error?: string
}

export interface ModelOpenResult {
  ok: boolean
  path?: string
  name?: string
  data?: Uint8Array
  /** OBJ 同目录同名 .mtl 材质库内容（存在时自动附带） */
  mtlText?: string
  canceled?: boolean
  error?: string
}

function defaultScenePath(): string {
  return join(app.getPath('documents'), '未命名场景.esscene')
}

function sceneFilters(): Electron.FileFilter[] {
  return [
    { name: 'BIM 场景 (*.esscene, *.json)', extensions: ['esscene', 'json'] },
    { name: '工程场景文件 (*.esscene)', extensions: ['esscene'] },
    { name: 'JSON 场景文件 (*.json)', extensions: ['json'] },
    { name: '所有文件', extensions: ['*'] },
  ]
}

async function showSave(
  getWindow: () => BrowserWindow | null,
  currentPath?: string
): Promise<SceneFileDialogResult> {
  const win = getWindow()
  const options: Electron.SaveDialogOptions = {
    title: '保存 BIM 场景',
    defaultPath: currentPath || defaultScenePath(),
    filters: sceneFilters(),
    properties: ['createDirectory', 'showOverwriteConfirmation'],
  }
  try {
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    return { ok: true, path: result.filePath }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

async function showOpen(getWindow: () => BrowserWindow | null): Promise<SceneFileDialogResult> {
  const win = getWindow()
  const options: Electron.OpenDialogOptions = {
    title: '打开 BIM 场景',
    properties: ['openFile'],
    filters: sceneFilters(),
  }
  try {
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true }
    return { ok: true, path: result.filePaths[0] }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

async function showOpenDrawing(getWindow: () => BrowserWindow | null): Promise<DrawingOpenResult> {
  const win = getWindow()
  const options: Electron.OpenDialogOptions = {
    title: '导入 CAD 图纸',
    properties: ['openFile'],
    filters: [
      { name: 'CAD 图纸', extensions: ['dwg', 'dxf'] },
      { name: '所有文件', extensions: ['*'] },
    ],
  }
  try {
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true }
    const path = result.filePaths[0]
    // 主进程只选文件 + 读字节；DWG 解析在渲染进程，避免阻塞 Electron 主线程。
    const data = new Uint8Array(await readFile(path))
    return { ok: true, path, name: basename(path), data }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

async function showOpenModel(getWindow: () => BrowserWindow | null): Promise<ModelOpenResult> {
  const win = getWindow()
  const options: Electron.OpenDialogOptions = {
    title: '导入三维模型',
    properties: ['openFile'],
    filters: [
      { name: '三维模型 (GLB/GLTF/OBJ/STL/FBX/PLY)', extensions: ['glb', 'gltf', 'obj', 'stl', 'fbx', 'ply'] },
      { name: 'glTF 二进制/文本', extensions: ['glb', 'gltf'] },
      { name: 'OBJ / STL / FBX / PLY', extensions: ['obj', 'stl', 'fbx', 'ply'] },
      { name: '所有文件', extensions: ['*'] },
    ],
  }
  try {
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true }
    const filePath = result.filePaths[0]
    const data = new Uint8Array(await readFile(filePath))
    let mtlText: string | undefined
    if (/\.obj$/i.test(filePath)) {
      const mtlPath = filePath.replace(/\.obj$/i, '.mtl')
      try {
        mtlText = await readFile(mtlPath, 'utf8')
      } catch {
        /* 无同名 .mtl 忽略 */
      }
    }
    return { ok: true, path: filePath, name: basename(filePath), data, ...(mtlText ? { mtlText } : {}) }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

async function confirmDiscard(getWindow: () => BrowserWindow | null): Promise<boolean> {
  const win = getWindow()
  const options: Electron.MessageBoxOptions = {
    type: 'warning',
    title: '未保存的场景改动',
    message: '当前场景有未保存的改动，继续会丢失这些改动。',
    detail: '建议先保存，再新建或打开其他场景。',
    buttons: ['继续，不保存', '取消'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  }
  const result = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
  return result.response === 0
}

async function chooseRecovery(
  getWindow: () => BrowserWindow | null,
  path: string
): Promise<SceneRecoveryChoice> {
  const win = getWindow()
  const options: Electron.MessageBoxOptions = {
    type: 'warning',
    title: '发现自动保存的场景',
    message: `上次未正常关闭，发现「${basename(path)}」的自动保存。`,
    detail: '恢复会载入自动保存里的最新改动；也可以打开原文件，或先把自动保存留着。',
    buttons: ['恢复自动保存', '打开原文件', '稍后处理'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  }
  const result = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
  if (result.response === 0) return 'recover'
  if (result.response === 1) return 'open'
  return null
}

async function readSceneFile(path: string): Promise<string> {
  return readFile(path, 'utf8')
}

async function writeSceneFile(path: string, data: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, data, 'utf8')
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function renameSceneFile(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true })
  await rename(from, to)
}

async function removeSceneFile(path: string): Promise<void> {
  try {
    await unlink(path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
}

/** C2 文件四件套：主进程只负责对话框与文件系统，场景校验/原子写仍在 scene-core。 */
export function registerDocumentIpc(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('dialog:save-scene', (_event, currentPath?: string) => showSave(getWindow, currentPath))
  ipcMain.handle('dialog:open-scene', () => showOpen(getWindow))
  ipcMain.handle('dialog:open-drawing', () => showOpenDrawing(getWindow))
  ipcMain.handle('dialog:open-model', () => showOpenModel(getWindow))
  ipcMain.handle('dialog:confirm-discard', () => confirmDiscard(getWindow))
  ipcMain.handle('dialog:recover-scene', (_event, path: string) => chooseRecovery(getWindow, path))

  ipcMain.handle('scene-file:read', (_event, path: string) => readSceneFile(path))
  ipcMain.handle('scene-file:write', (_event, path: string, data: string) => writeSceneFile(path, data))
  ipcMain.handle('scene-file:exists', (_event, path: string) => fileExists(path))
  ipcMain.handle('scene-file:rename', (_event, from: string, to: string) => renameSceneFile(from, to))
  ipcMain.handle('scene-file:remove', (_event, path: string) => removeSceneFile(path))
}
