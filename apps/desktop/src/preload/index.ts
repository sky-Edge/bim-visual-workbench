import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  ImageFormat,
  PptSlideSpec,
  VideoJobProgress,
  VideoJobSettings,
  VideoJobSummary,
} from '@bimvz/render-export'
import type { DiskPluginScanItem } from '../main/plugins'
import type {
  ObliquePickDirResult,
  ObliquePickFilesResult,
  ObliqueResolveRequest,
  ObliqueResolveResult,
  ObliqueScanResult,
} from '../main/oblique-ipc'

/** 主进程 → 渲染进程的唯一通道。返回值是取消订阅函数，渲染进程卸载时必须调用。 */
function onMenuCommand(callback: (commandId: string) => void): () => void {
  const listener = (_event: unknown, commandId: string): void => callback(commandId)
  ipcRenderer.on('menu:command', listener)
  return () => {
    ipcRenderer.removeListener('menu:command', listener)
  }
}

function onOpenSceneFile(callback: (filePath: string) => void): () => void {
  const listener = (_event: unknown, filePath: string): void => callback(filePath)
  ipcRenderer.on('scene:open-file', listener)
  return () => {
    ipcRenderer.removeListener('scene:open-file', listener)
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

function onExportProgress(callback: (progress: VideoJobProgress) => void): () => void {
  const listener = (_event: unknown, progress: VideoJobProgress): void => callback(progress)
  ipcRenderer.on('render:progress', listener)
  return () => {
    ipcRenderer.removeListener('render:progress', listener)
  }
}

const api = {
  onMenuCommand,
  onOpenSceneFile,
  consumePendingSceneFile: () => ipcRenderer.invoke('app:consume-pending-scene-file') as Promise<string | null>,
  registerEssSceneAssociation: () =>
    ipcRenderer.invoke('app:register-esscene-association') as Promise<{
      ok: boolean
      progId?: string
      command?: string
      error?: string
    }>,
  getAppInfo,
  onExportProgress,

  saveSceneDialog: (currentPath?: string) =>
    ipcRenderer.invoke('dialog:save-scene', currentPath) as Promise<{
      ok: boolean
      path?: string
      canceled?: boolean
      error?: string
    }>,

  openSceneDialog: () =>
    ipcRenderer.invoke('dialog:open-scene') as Promise<{
      ok: boolean
      path?: string
      canceled?: boolean
      error?: string
    }>,

  openDrawingDialog: () =>
    ipcRenderer.invoke('dialog:open-drawing') as Promise<{
      ok: boolean
      path?: string
      name?: string
      data?: Uint8Array
      canceled?: boolean
      error?: string
    }>,

  openModelDialog: () =>
    ipcRenderer.invoke('dialog:open-model') as Promise<{
      ok: boolean
      path?: string
      name?: string
      data?: Uint8Array
      mtlText?: string
      canceled?: boolean
      error?: string
    }>,

  confirmDiscard: () => ipcRenderer.invoke('dialog:confirm-discard') as Promise<boolean>,
  recoverSceneDialog: (path: string) =>
    ipcRenderer.invoke('dialog:recover-scene', path) as Promise<'recover' | 'open' | null>,

  readSceneFile: (path: string) => ipcRenderer.invoke('scene-file:read', path) as Promise<string>,
  writeSceneFile: (path: string, data: string) =>
    ipcRenderer.invoke('scene-file:write', path, data) as Promise<void>,
  sceneFileExists: (path: string) => ipcRenderer.invoke('scene-file:exists', path) as Promise<boolean>,
  renameSceneFile: (from: string, to: string) => ipcRenderer.invoke('scene-file:rename', from, to) as Promise<void>,
  removeSceneFile: (path: string) => ipcRenderer.invoke('scene-file:remove', path) as Promise<void>,

  saveImage: (data: ArrayBuffer, defaultName: string, format: ImageFormat) =>
    ipcRenderer.invoke('export:save-image', { data, defaultName, format }) as Promise<{
      ok: boolean
      path?: string
      canceled?: boolean
      error?: string
    }>,

  savePdf: (data: ArrayBuffer, defaultName: string) =>
    ipcRenderer.invoke('export:save-pdf', { data, defaultName }) as Promise<{
      ok: boolean
      path?: string
      canceled?: boolean
      error?: string
    }>,

  savePptx: (slides: PptSlideSpec[], defaultName: string) =>
    ipcRenderer.invoke('ppt:save', slides, defaultName) as Promise<{
      ok: boolean
      path?: string
      canceled?: boolean
      error?: string
    }>,

  chooseExportFolder: () =>
    ipcRenderer.invoke('export:choose-folder') as Promise<{
      ok: boolean
      folderPath?: string
      canceled?: boolean
      error?: string
    }>,

  writeExportFile: (folderPath: string, fileName: string, data: ArrayBuffer) =>
    ipcRenderer.invoke('export:write-file', { folderPath, fileName, data }) as Promise<{
      ok: boolean
      path?: string
      error?: string
    }>,

  writeExportText: (folderPath: string, fileName: string, text: string) =>
    ipcRenderer.invoke('export:write-text', { folderPath, fileName, text }) as Promise<{
      ok: boolean
      path?: string
      error?: string
    }>,

  pickVideoPath: (defaultName: string) =>
    ipcRenderer.invoke('export:pick-video-path', { defaultName }) as Promise<{
      ok: boolean
      path?: string
      canceled?: boolean
      error?: string
    }>,

  pickModelExportPath: (defaultName: string, ext: string, filterLabel: string) =>
    ipcRenderer.invoke('export:pick-model-path', { defaultName, ext, filterLabel }) as Promise<{
      ok: boolean
      path?: string
      stem?: string
      canceled?: boolean
      error?: string
    }>,

  writeModelExportFile: (
    filePath: string,
    data: Uint8Array,
    sidecar?: { fileName: string; data: Uint8Array },
    sidecars?: Array<{ fileName: string; data: Uint8Array }>
  ) =>
    ipcRenderer.invoke('export:write-model', { filePath, data, sidecar, sidecars }) as Promise<{
      ok: boolean
      path?: string
      sidecarPath?: string
      sidecarPaths?: string[]
      error?: string
    }>,

  createVideoJob: (settings: VideoJobSettings, totalFrames: number) =>
    ipcRenderer.invoke('export:create-job', { settings, totalFrames }) as Promise<{
      ok: boolean
      id?: string
      job?: VideoJobSummary
      error?: string
    }>,

  writeVideoFrame: (jobId: string, index: number, data: ArrayBuffer) =>
    ipcRenderer.invoke('export:write-frame', { jobId, index, data }) as Promise<{
      ok: boolean
      path?: string
      error?: string
    }>,

  pauseVideoJob: (jobId: string) =>
    ipcRenderer.invoke('export:pause-job', jobId) as Promise<{
      ok: boolean
      job?: VideoJobSummary
      error?: string
    }>,

  encodeVideoJob: (jobId: string) =>
    ipcRenderer.invoke('export:encode-job', jobId) as Promise<{
      ok: boolean
      path?: string
      job?: VideoJobSummary
      error?: string
    }>,

  listVideoJobs: () =>
    ipcRenderer.invoke('export:list-jobs') as Promise<{
      ok: boolean
      jobs: VideoJobSummary[]
      error?: string
    }>,

  getVideoJob: (jobId: string) =>
    ipcRenderer.invoke('export:get-job', jobId) as Promise<{
      ok: boolean
      job?: VideoJobSummary
      error?: string
    }>,

  discardVideoJob: (jobId: string) =>
    ipcRenderer.invoke('export:discard-job', jobId) as Promise<{ ok: boolean; error?: string }>,

  showInFolder: (path: string) =>
    ipcRenderer.invoke('export:show-in-folder', path) as Promise<{ ok: boolean; error?: string }>,

  scanPlugins: () => ipcRenderer.invoke('plugin:scan') as Promise<DiskPluginScanItem[]>,

  oblique: {
    pickDirectory: () => ipcRenderer.invoke('oblique:pick-directory') as Promise<ObliquePickDirResult>,
    pickFiles: () => ipcRenderer.invoke('oblique:pick-files') as Promise<ObliquePickFilesResult>,
    scanSource: (inputPath: string) =>
      ipcRenderer.invoke('oblique:scan-source', inputPath) as Promise<ObliqueScanResult>,
    resolveAndAuthorize: (req: ObliqueResolveRequest) =>
      ipcRenderer.invoke('oblique:resolve-and-authorize', req) as Promise<ObliqueResolveResult>,
    getPathForFile: (file: File): string => {
      try {
        return webUtils.getPathForFile(file)
      } catch {
        return ''
      }
    },
  },
}

contextBridge.exposeInMainWorld('bimvz', api)
