import type {
  ImageFormat,
  PptSlideSpec,
  VideoJobProgress,
  VideoJobSettings,
  VideoJobSummary,
} from '@bimvz/render-export'
import type { DetectedDjiSource, ObliqueFormat } from '@bimvz/geo-oblique'

export interface AppInfo {
  name: string
  version: string
  electron: string
  chrome: string
  platform: string
}

export type BridgeResult<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; canceled?: boolean; error?: string }

export interface DiskPluginScanItem {
  /** 插件目录名 */
  dir: string
  /** manifest.json 原文 */
  manifestText: string
  /** 入口文件源码；找不到入口为 null */
  entryText: string | null
  /** 扫描期错误 */
  error?: string
}

export interface BimvzBridge {
  /** 订阅主进程菜单命令，返回取消订阅函数 */
  onMenuCommand: (callback: (commandId: string) => void) => () => void
  /** 双击 .esscene 文件唤醒已运行实例时触发 */
  onOpenSceneFile: (callback: (filePath: string) => void) => () => void
  /** 冷启动时拉取命令行传入的 .esscene 路径（仅消费一次） */
  consumePendingSceneFile: () => Promise<string | null>
  /** 在 Windows 当前用户注册表绑定 .esscene 后缀关联 */
  registerEssSceneAssociation: () => Promise<{
    ok: boolean
    progId?: string
    command?: string
    error?: string
  }>
  getAppInfo: () => Promise<AppInfo>
  /** 出片编码进度 */
  onExportProgress: (callback: (progress: VideoJobProgress) => void) => () => void

  saveSceneDialog: (currentPath?: string) => Promise<BridgeResult<{ path: string }>>
  openSceneDialog: () => Promise<BridgeResult<{ path: string }>>
  /** 选 DWG/DXF 并在主进程读字节；返回的 data 交给渲染进程 readDrawing 解析 */
  openDrawingDialog: () => Promise<BridgeResult<{ path: string; name: string; data: Uint8Array }>>
  /** 选三维模型（GLB/GLTF/OBJ/STL/FBX/PLY）并在主进程读字节 */
  openModelDialog: () => Promise<BridgeResult<{ path: string; name: string; data: Uint8Array; mtlText?: string }>>
  confirmDiscard: () => Promise<boolean>
  /** 启动时发现 .autosave：recover=载入自动保存，open=打开原文件，null=稍后处理 */
  recoverSceneDialog: (path: string) => Promise<'recover' | 'open' | null>

  /** scene-core FileIo 的渲染进程实现，全部转发主进程 fs */
  readSceneFile: (path: string) => Promise<string>
  writeSceneFile: (path: string, data: string) => Promise<void>
  sceneFileExists: (path: string) => Promise<boolean>
  renameSceneFile: (from: string, to: string) => Promise<void>
  removeSceneFile: (path: string) => Promise<void>

  saveImage: (data: ArrayBuffer, defaultName: string, format: ImageFormat) => Promise<BridgeResult<{ path: string }>>
  savePdf: (data: ArrayBuffer, defaultName: string) => Promise<BridgeResult<{ path: string }>>
  savePptx: (slides: PptSlideSpec[], defaultName: string) => Promise<BridgeResult<{ path: string }>>
  chooseExportFolder: () => Promise<BridgeResult<{ folderPath: string }>>
  writeExportFile: (folderPath: string, fileName: string, data: ArrayBuffer) => Promise<BridgeResult<{ path: string }>>
  writeExportText: (folderPath: string, fileName: string, text: string) => Promise<BridgeResult<{ path: string }>>
  pickVideoPath: (defaultName: string) => Promise<BridgeResult<{ path: string }>>
  pickModelExportPath: (
    defaultName: string,
    ext: string,
    filterLabel: string
  ) => Promise<BridgeResult<{ path: string; stem: string }>>
  writeModelExportFile: (
    filePath: string,
    data: Uint8Array,
    sidecar?: { fileName: string; data: Uint8Array },
    sidecars?: Array<{ fileName: string; data: Uint8Array }>
  ) => Promise<BridgeResult<{ path: string; sidecarPath?: string; sidecarPaths?: string[] }>>

  createVideoJob: (
    settings: VideoJobSettings,
    totalFrames: number
  ) => Promise<BridgeResult<{ id: string; job: VideoJobSummary }>>
  writeVideoFrame: (jobId: string, index: number, data: ArrayBuffer) => Promise<BridgeResult<{ path: string }>>
  pauseVideoJob: (jobId: string) => Promise<BridgeResult<{ job: VideoJobSummary }>>
  encodeVideoJob: (jobId: string) => Promise<BridgeResult<{ path: string; job: VideoJobSummary }>>
  listVideoJobs: () => Promise<{ ok: boolean; jobs: VideoJobSummary[]; error?: string }>
  getVideoJob: (jobId: string) => Promise<BridgeResult<{ job: VideoJobSummary }>>
  discardVideoJob: (jobId: string) => Promise<{ ok: boolean; error?: string }>

  showInFolder: (path: string) => Promise<{ ok: boolean; error?: string }>

  /** C9 磁盘插件：扫描 plugins/ 目录，返回 manifest 与入口源码 */
  scanPlugins: () => Promise<DiskPluginScanItem[]>

  /** 大疆倾斜摄影 / 实景地面贴图：目录扫描、安全流式协议授权与真实拖放路径提取 */
  oblique: {
    pickDirectory: () => Promise<BridgeResult<{ path: string }>>
    pickFiles: () => Promise<BridgeResult<{ paths: string[] }>>
    scanSource: (inputPath: string) => Promise<
      | {
          ok: true
          source: DetectedDjiSource
          rootToken: string
          rootDir: string
          metaTexts: Record<string, string>
        }
      | { ok: false; error?: string }
    >
    resolveAndAuthorize: (req: {
      sourceRootPath?: string
      entryFilePath: string
      dsmFilePath?: string
      metadataPath?: string
      relativeEntryPath?: string
      relativeDsmPath?: string
      sceneFilePath?: string
      format?: ObliqueFormat
    }) => Promise<
      | {
          ok: true
          token: string
          rootDir: string
          entryFilePath: string
          dsmFilePath?: string
          metadataPath?: string
          entryUrl: string
          dsmUrl?: string
          worldFileText?: string
          prjText?: string
          metadataXmlText?: string
          meshUrls?: string[]
        }
      | { ok: false; missingPath?: string; error?: string }
    >
    getPathForFile: (file: File) => string
  }
}

declare global {
  interface Window {
    bimvz: BimvzBridge
  }
}

export {}
