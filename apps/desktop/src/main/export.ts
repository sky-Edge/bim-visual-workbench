/**
 * C7 导出的主进程侧：文件落盘、批量写入、视频任务与 FFmpeg 编码。
 *
 * 渲染都在渲染进程的离屏 WebGL 完成；主进程只负责 IO、队列和编码。
 */

import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import ffmpegStatic from 'ffmpeg-static'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import type {
  ImageFormat,
  VideoEncoder,
  VideoJobProgress,
  VideoJobSettings,
  VideoJobStatus,
  VideoJobSummary,
} from '@bimvz/render-export'

const JOBS_DIR = 'bimvz-render-jobs'

interface StoredJob {
  id: string
  status: VideoJobStatus
  totalFrames: number
  width: number
  height: number
  fps: number
  outputPath: string
  createdAt: string
  updatedAt: string
  error?: string
  settings: VideoJobSettings
}

const activeEncoders = new Map<string, ReturnType<typeof spawn>>()
const cancelFlags = new Set<string>()
let nvencCache: boolean | null = null
let getWindow: () => BrowserWindow | null = () => null

export function registerExportIpc(windowProvider: () => BrowserWindow | null): void {
  getWindow = windowProvider

  ipcMain.handle('export:choose-folder', async () => {
    try {
      const win = getWindow()
      const options = {
        title: '选择导出文件夹',
        defaultPath: app.getPath('pictures'),
        properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[],
      }
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true }
      return { ok: true, folderPath: result.filePaths[0] }
    } catch (e) {
      return { ok: false, error: `选择文件夹失败：${(e as Error).message}` }
    }
  })

  ipcMain.handle(
    'export:save-image',
    async (_event, payload: { data: ArrayBuffer; defaultName: string; format: ImageFormat }) => {
      try {
        const win = getWindow()
        const format = payload.format === 'jpeg' ? 'jpeg' : 'png'
        const ext = format === 'jpeg' ? 'jpg' : 'png'
        const options = {
          title: '保存出图',
          defaultPath: join(app.getPath('pictures'), payload.defaultName),
          filters: [
            format === 'jpeg'
              ? { name: 'JPG 图片', extensions: ['jpg', 'jpeg'] }
              : { name: 'PNG 图片', extensions: ['png'] },
          ],
        }
        const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
        if (result.canceled || !result.filePath) return { ok: false, canceled: true }
        const target = extname(result.filePath) ? result.filePath : `${result.filePath}.${ext}`
        await writeFile(target, Buffer.from(payload.data))
        return { ok: true, path: target }
      } catch (e) {
        return { ok: false, error: `写入图片失败：${(e as Error).message}` }
      }
    }
  )

  ipcMain.handle(
    'export:save-pdf',
    async (_event, payload: { data: ArrayBuffer; defaultName: string }) => {
      try {
        const win = getWindow()
        const options = {
          title: '保存工程图纸 PDF',
          defaultPath: join(app.getPath('documents'), payload.defaultName),
          filters: [{ name: 'PDF 工程图纸', extensions: ['pdf'] }],
        }
        const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
        if (result.canceled || !result.filePath) return { ok: false, canceled: true }
        const target = extname(result.filePath).toLowerCase() === '.pdf' ? result.filePath : `${result.filePath}.pdf`
        await writeFile(target, Buffer.from(payload.data))
        return { ok: true, path: target }
      } catch (e) {
        return { ok: false, error: `写入 PDF 失败：${(e as Error).message}` }
      }
    }
  )

  ipcMain.handle(
    'export:write-file',
    async (_event, payload: { folderPath: string; fileName: string; data: ArrayBuffer }) => {
      try {
        const target = safeTarget(payload.folderPath, payload.fileName)
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, Buffer.from(payload.data))
        return { ok: true, path: target }
      } catch (e) {
        return { ok: false, error: `写入文件失败：${(e as Error).message}` }
      }
    }
  )

  ipcMain.handle(
    'export:write-text',
    async (_event, payload: { folderPath: string; fileName: string; text: string }) => {
      try {
        const target = safeTarget(payload.folderPath, payload.fileName)
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, payload.text, 'utf8')
        return { ok: true, path: target }
      } catch (e) {
        return { ok: false, error: `写入清单失败：${(e as Error).message}` }
      }
    }
  )

  ipcMain.handle('export:show-in-folder', (_event, path: string) => {
    try {
      shell.showItemInFolder(path)
      return { ok: true }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })

  ipcMain.handle(
    'export:pick-model-path',
    async (_event, payload: { defaultName: string; ext: string; filterLabel: string }) => {
      try {
        const win = getWindow()
        const cleanExt = payload.ext.replace(/^\./, '').toLowerCase() || 'glb'
        const defaultName = extname(payload.defaultName) ? payload.defaultName : `${payload.defaultName}.${cleanExt}`
        const options: Electron.SaveDialogOptions = {
          title: '导出三维模型 / 场景',
          defaultPath: join(app.getPath('documents'), defaultName),
          filters: [
            { name: payload.filterLabel || `${cleanExt.toUpperCase()} 模型`, extensions: [cleanExt] },
            { name: '所有文件', extensions: ['*'] },
          ],
          properties: ['createDirectory', 'showOverwriteConfirmation'],
        }
        const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
        if (result.canceled || !result.filePath) return { ok: false, canceled: true }
        const target =
          extname(result.filePath).toLowerCase() === `.${cleanExt}` ? result.filePath : `${result.filePath}.${cleanExt}`
        const stem = basename(target, extname(target))
        return { ok: true, path: target, stem }
      } catch (e) {
        return { ok: false, error: `选择模型导出路径失败：${(e as Error).message}` }
      }
    }
  )

  ipcMain.handle(
    'export:write-model',
    async (
      _event,
      payload: {
        filePath: string
        data: Uint8Array | ArrayBuffer
        sidecar?: { fileName: string; data: Uint8Array | ArrayBuffer }
        sidecars?: Array<{ fileName: string; data: Uint8Array | ArrayBuffer }>
      }
    ) => {
      try {
        const target = payload.filePath
        const targetDir = dirname(target)
        await mkdir(targetDir, { recursive: true })
        const mainBuf =
          payload.data instanceof Uint8Array ? Buffer.from(payload.data) : Buffer.from(payload.data)
        await writeFile(target, mainBuf)

        const sidecarList =
          payload.sidecars && payload.sidecars.length > 0
            ? payload.sidecars
            : payload.sidecar
              ? [payload.sidecar]
              : []
        const sidecarPaths: string[] = []
        for (const item of sidecarList) {
          const sp = join(targetDir, basename(item.fileName))
          const sBuf =
            item.data instanceof Uint8Array ? Buffer.from(item.data) : Buffer.from(item.data)
          await writeFile(sp, sBuf)
          sidecarPaths.push(sp)
        }
        const sidecarPath = sidecarPaths[0]
        return {
          ok: true,
          path: target,
          ...(sidecarPath ? { sidecarPath } : {}),
          ...(sidecarPaths.length > 0 ? { sidecarPaths } : {}),
        }
      } catch (e) {
        return { ok: false, error: `写入模型文件失败：${(e as Error).message}` }
      }
    }
  )

  ipcMain.handle('export:create-job', async (_event, payload: { settings: VideoJobSettings; totalFrames: number }) => {
    try {
      if (!payload.settings.outputPath) return { ok: false, error: '输出路径为空' }
      if (payload.totalFrames <= 0) return { ok: false, error: '总帧数为 0，检查时间段和帧率' }
      const id = `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`
      const now = new Date().toISOString()
      const job: StoredJob = {
        id,
        status: 'rendering',
        totalFrames: payload.totalFrames,
        width: payload.settings.width,
        height: payload.settings.height,
        fps: payload.settings.fps,
        outputPath: payload.settings.outputPath,
        createdAt: now,
        updatedAt: now,
        settings: payload.settings,
      }
      await mkdir(join(jobsRoot(), id, 'frames'), { recursive: true })
      await writeJob(job)
      return { ok: true, id, job: await summaryOf(job) }
    } catch (e) {
      return { ok: false, error: `创建出片任务失败：${(e as Error).message}` }
    }
  })

  ipcMain.handle('export:pick-video-path', async (_event, payload: { defaultName: string }) => {
    try {
      const win = getWindow()
      const options = {
        title: '保存出片',
        defaultPath: join(app.getPath('videos'), payload.defaultName),
        filters: [{ name: 'MP4 视频', extensions: ['mp4'] }],
      }
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) return { ok: false, canceled: true }
      return { ok: true, path: extname(result.filePath) ? result.filePath : `${result.filePath}.mp4` }
    } catch (e) {
      return { ok: false, error: `选择输出路径失败：${(e as Error).message}` }
    }
  })

  ipcMain.handle('export:write-frame', async (_event, payload: { jobId: string; index: number; data: ArrayBuffer }) => {
    try {
      const job = await loadJob(payload.jobId)
      if (!job) return { ok: false, error: '出片任务不存在' }
      if (payload.index < 0 || payload.index >= job.totalFrames) return { ok: false, error: '帧索引超出范围' }
      await writeFile(framePath(job.id, payload.index), Buffer.from(payload.data))
      job.status = 'rendering'
      job.updatedAt = new Date().toISOString()
      await writeJob(job)
      return { ok: true, path: framePath(job.id, payload.index) }
    } catch (e) {
      return { ok: false, error: `写入帧失败：${(e as Error).message}` }
    }
  })

  ipcMain.handle('export:pause-job', async (_event, jobId: string) => {
    try {
      const job = await loadJob(jobId)
      if (!job) return { ok: false, error: '出片任务不存在' }
      cancelFlags.add(jobId)
      activeEncoders.get(jobId)?.kill()
      job.status = 'paused'
      job.updatedAt = new Date().toISOString()
      await writeJob(job)
      emit({ jobId, phase: 'paused', message: '已暂停，帧已保留，可继续' })
      return { ok: true, job: await summaryOf(job) }
    } catch (e) {
      return { ok: false, error: `暂停失败：${(e as Error).message}` }
    }
  })

  ipcMain.handle('export:list-jobs', async () => {
    try {
      const folders = await readdir(jobsRoot(), { withFileTypes: true }).catch(() => [])
      const jobs: VideoJobSummary[] = []
      for (const f of folders) {
        if (!f.isDirectory()) continue
        const job = await loadJob(f.name)
        if (!job || job.status === 'done') continue
        jobs.push(await summaryOf(job))
      }
      jobs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      return { ok: true, jobs }
    } catch (e) {
      return { ok: false, error: `读取任务列表失败：${(e as Error).message}`, jobs: [] }
    }
  })

  ipcMain.handle('export:get-job', async (_event, jobId: string) => {
    try {
      const job = await loadJob(jobId)
      if (!job) return { ok: false, error: '出片任务不存在' }
      return { ok: true, job: await summaryOf(job) }
    } catch (e) {
      return { ok: false, error: `读取任务失败：${(e as Error).message}` }
    }
  })

  ipcMain.handle('export:discard-job', async (_event, jobId: string) => {
    try {
      await rm(join(jobsRoot(), jobId), { recursive: true, force: true })
      return { ok: true }
    } catch (e) {
      return { ok: false, error: `丢弃任务失败：${(e as Error).message}` }
    }
  })

  ipcMain.handle('export:encode-job', async (_event, jobId: string) => {
    try {
      const job = await loadJob(jobId)
      if (!job) return { ok: false, error: '出片任务不存在' }
      const scan = await scanFrames(job)
      if (scan.nextFrame < job.totalFrames) {
        return { ok: false, error: `还缺 ${job.totalFrames - scan.nextFrame} 帧，不能编码` }
      }
      if (scan.writtenFrames === 0) return { ok: false, error: '还没有渲染任何帧' }
      cancelFlags.delete(jobId)
      job.status = 'encoding'
      job.error = undefined
      job.updatedAt = new Date().toISOString()
      await writeJob(job)

      const runOne = async (encoder: VideoEncoder): Promise<void> => {
        const args = ['-progress', 'pipe:1', '-nostats', ...buildArgsForJob(job, encoder)]
        await runFfmpeg(jobId, args, (frameNo) => {
          emit({
            jobId,
            phase: 'encoding',
            frame: frameNo,
            totalFrames: job.totalFrames,
            percent: job.totalFrames ? Math.min(100, (frameNo / job.totalFrames) * 100) : 0,
            message: `${encoder === 'libx264' ? '软件编码' : 'NVENC 编码'}中…`,
          })
        })
      }

      if (await detectNvenc()) {
        try {
          await runOne('h264_nvenc')
        } catch (err) {
          if (cancelFlags.has(jobId)) throw err
          await rm(job.outputPath, { force: true })
          emit({ jobId, phase: 'encoding', message: 'NVENC 失败，回落 libx264 软编…' })
          await runOne('libx264')
        }
      } else {
        await runOne('libx264')
      }

      if (cancelFlags.has(jobId)) {
        job.status = 'paused'
        job.updatedAt = new Date().toISOString()
        await writeJob(job)
        return { ok: false, error: '已暂停' }
      }
      const outStat = await stat(job.outputPath).catch(() => null)
      if (!outStat || outStat.size < 1024) throw new Error('编码输出为空，检查 FFmpeg 是否可用')

      job.status = 'done'
      job.updatedAt = new Date().toISOString()
      job.error = undefined
      await writeJob(job)
      await rm(join(jobsRoot(), job.id, 'frames'), { recursive: true, force: true })
      emit({ jobId, phase: 'done', percent: 100, message: '出片完成' })
      return { ok: true, path: job.outputPath, job: await summaryOf(job) }
    } catch (e) {
      const job = await loadJob(jobId).catch(() => null)
      if (job) {
        job.status = cancelFlags.has(jobId) ? 'paused' : 'failed'
        job.error = (e as Error).message
        job.updatedAt = new Date().toISOString()
        await writeJob(job)
      }
      const message = (e as Error).message
      emit({ jobId, phase: cancelFlags.has(jobId) ? 'paused' : 'failed', message })
      return { ok: false, error: message }
    } finally {
      activeEncoders.delete(jobId)
    }
  })
}

/* ---------------- 内部：路径、任务、编码 ---------------- */

function jobsRoot(): string {
  return join(app.getPath('userData'), JOBS_DIR)
}

function safeTarget(folderPath: string, fileName: string): string {
  if (!folderPath) throw new Error('未选择导出文件夹')
  if (!fileName || fileName === '.' || fileName === '..' || basename(fileName) !== fileName) {
    throw new Error('文件名不能包含路径')
  }
  return join(folderPath, fileName)
}

function jobDir(id: string): string {
  return join(jobsRoot(), id)
}

function framePath(id: string, index: number): string {
  return join(jobDir(id), 'frames', `frame-${String(index).padStart(6, '0')}.jpg`)
}

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch {
    return null
  }
}

async function loadJob(id: string): Promise<StoredJob | null> {
  if (!/^[a-zA-Z0-9-]+$/.test(id)) return null
  return readJson<StoredJob>(join(jobDir(id), 'job.json'))
}

async function writeJob(job: StoredJob): Promise<void> {
  await mkdir(jobDir(job.id), { recursive: true })
  await writeFile(join(jobDir(job.id), 'job.json'), JSON.stringify(job, null, 2), 'utf8')
}

async function scanFrames(job: StoredJob): Promise<{ nextFrame: number; writtenFrames: number }> {
  const files = await readdir(join(jobDir(job.id), 'frames')).catch(() => [] as string[])
  const present = new Set(files)
  let nextFrame = job.totalFrames
  let writtenFrames = 0
  for (let i = 0; i < job.totalFrames; i++) {
    const has = present.has(`frame-${String(i).padStart(6, '0')}.jpg`)
    if (has) writtenFrames++
    else if (nextFrame === job.totalFrames) nextFrame = i
  }
  return { nextFrame, writtenFrames }
}

async function summaryOf(job: StoredJob): Promise<VideoJobSummary> {
  const scan = await scanFrames(job)
  return {
    id: job.id,
    status: job.status,
    totalFrames: job.totalFrames,
    writtenFrames: scan.writtenFrames,
    nextFrame: scan.nextFrame,
    width: job.width,
    height: job.height,
    fps: job.fps,
    outputPath: job.outputPath,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...(job.error ? { error: job.error } : {}),
    settings: job.settings,
  }
}

function emit(progress: VideoJobProgress): void {
  const win = getWindow() ?? BrowserWindow.getAllWindows()[0] ?? null
  win?.webContents.send('render:progress', progress)
}

function buildArgsForJob(job: StoredJob, encoder: VideoEncoder): string[] {
  return buildFfmpegArgs({
    inputPattern: join(jobDir(job.id), 'frames', 'frame-%06d.jpg'),
    outputPath: job.outputPath,
    fps: job.fps,
    encoder,
    quality: encoder === 'libx264' ? 18 : 19,
  })
}

/** 与 @bimvz/render-export 的 buildFfmpegArgs 保持同一参数顺序 */
function buildFfmpegArgs(input: {
  inputPattern: string
  outputPath: string
  fps: number
  encoder: VideoEncoder
  quality: number
}): string[] {
  const q = Math.max(0, Math.min(51, Math.round(input.quality)))
  const codec =
    input.encoder === 'h264_nvenc'
      ? ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', String(q), '-b:v', '0']
      : ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(q)]
  return [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-framerate',
    String(input.fps),
    '-start_number',
    '0',
    '-i',
    input.inputPattern,
    ...codec,
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-r',
    String(input.fps),
    input.outputPath,
  ]
}

async function detectNvenc(): Promise<boolean> {
  if (nvencCache !== null) return nvencCache
  try {
    const out = await runProcess(ffmpegBin(), ['-hide_banner', '-encoders'])
    nvencCache = /h264_nvenc/.test(out)
  } catch {
    nvencCache = false
  }
  return nvencCache
}

function ffmpegBin(): string {
  if (process.env.FFMPEG_BIN) return process.env.FFMPEG_BIN
  const staticPath = ffmpegStatic as string | null
  if (staticPath) {
    if (staticPath.includes('app.asar')) {
      const unpacked = staticPath.replace('app.asar', 'app.asar.unpacked')
      if (existsSync(unpacked)) return unpacked
    }
    if (existsSync(staticPath)) return staticPath
  }
  const resFfmpeg = join(process.resourcesPath, 'ffmpeg.exe')
  if (app.isPackaged && existsSync(resFfmpeg)) return resFfmpeg
  return staticPath || 'ffmpeg'
}

function runProcess(bin: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += String(d)))
    child.stderr.on('data', (d) => (stderr += String(d)))
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(stdout || stderr)
      else reject(new Error(stderr.trim() || `FFmpeg 退出码 ${code}`))
    })
  })
}

function runFfmpeg(jobId: string, args: string[], onFrame: (frame: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegBin(), args, { windowsHide: true })
    activeEncoders.set(jobId, child)
    let stderr = ''
    let stdoutBuffer = ''
    child.stdout.on('data', (d) => {
      stdoutBuffer += String(d)
      const lines = stdoutBuffer.split(/\r?\n/)
      stdoutBuffer = lines.pop() ?? ''
      for (const line of lines) {
        const m = /^frame=\s*(\d+)/.exec(line.trim())
        if (m) onFrame(Number(m[1]))
      }
    })
    child.stderr.on('data', (d) => (stderr += String(d)))
    child.on('error', (err) => {
      activeEncoders.delete(jobId)
      reject(err)
    })
    child.on('close', (code) => {
      activeEncoders.delete(jobId)
      if (cancelFlags.has(jobId)) reject(new Error('已取消'))
      else if (code === 0) resolve()
      else reject(new Error(stderr.trim() || `FFmpeg 退出码 ${code}`))
    })
  })
}

/** 启动时清掉没有 job.json 的目录；把上次异常退出留下的渲染状态改回可续渲，完成任务的帧目录也清掉 */
export async function cleanupExportJobs(): Promise<void> {
  const root = jobsRoot()
  await mkdir(root, { recursive: true })
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const dir = join(root, entry.name)
    const job = await readJson<StoredJob>(join(dir, 'job.json'))
    if (!job) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
      continue
    }
    if (job.status === 'rendering' || job.status === 'encoding') {
      job.status = 'paused'
      job.updatedAt = new Date().toISOString()
      await writeJob(job)
    }
    if (job.status === 'done') {
      await rm(join(dir, 'frames'), { recursive: true, force: true }).catch(() => undefined)
    }
  }
}
