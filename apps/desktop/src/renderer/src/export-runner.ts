/**
 * 渲染进程的导出执行器：把 scene 帧交给 viewport 离屏渲染，再交给主进程落盘。
 * UI 只负责参数和进度，重活都在这里，避免面板组件里塞满循环。
 */

import type {
  BatchCsvRow,
  BatchImageOptions,
  ImageFormat,
  PptSlideSpec,
  SheetSizeId,
  VideoJobSettings,
  VideoJobSummary,
} from '@bimvz/render-export'
import {
  batchImageFileName,
  buildBatchCsv,
  buildPptDeck,
  computeSheetLayout,
  estimateProgress,
  frameCountForRange,
  frameTimeFor,
  imageExtension,
  pptxFileName,
  resolutionOf,
  sanitizeFilePart,
  sheetSpecOf,
  singleImageFileName,
  timestampForFile,
} from '@bimvz/render-export'
import { sceneCounts, sceneMeta } from './scene'
import { buildExportFrameWithViewport, captureFramedSheetBytes, captureImageBytes } from './viewport-bridge'

export interface ImageRenderOptions {
  cameraObjectId: string
  cameraName: string
  time: number
  animationId: string | null
  resolutionId: string
}

export interface RenderProgress {
  done: number
  total: number
  percent: number
  message: string
}

export async function renderImageBytes(
  options: ImageRenderOptions & { format: ImageFormat; background: 'scene' | 'white' | 'transparent'; quality: number }
): Promise<ArrayBuffer> {
  const size = resolutionOf(options.resolutionId)
  const frame = buildExportFrameWithViewport(
    size.width,
    size.height,
    options.cameraObjectId,
    options.time,
    options.animationId
  )
  return captureImageBytes({
    frame,
    width: size.width,
    height: size.height,
    background: options.background,
    format: options.format,
    quality: options.quality,
  })
}

export interface SheetExportOption {
  size: SheetSizeId
  drawingNo: string
  scaleText: string
  asPdf: boolean
}

export async function exportSingleImage(
  options: ImageRenderOptions & {
    format: ImageFormat
    background: 'scene' | 'white' | 'transparent'
    quality: number
    sheet?: SheetExportOption
  }
): Promise<string> {
  const projectName = sceneMeta.projectName || sceneMeta.name
  if (options.sheet) {
    const spec = sheetSpecOf(options.sheet.size)
    const layout = computeSheetLayout(spec.widthPx, spec.heightPx)
    const frame = buildExportFrameWithViewport(
      layout.viewport.w,
      layout.viewport.h,
      options.cameraObjectId,
      options.time,
      options.animationId
    )
    const dateText = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
    const data = await captureFramedSheetBytes({
      frame,
      sheetSize: options.sheet.size,
      titleInfo: {
        projectName,
        drawingTitle: options.cameraName,
        drawingNo: options.sheet.drawingNo || 'BIM-01',
        scaleText: options.sheet.scaleText || '示意',
        dateText,
        sheetSize: options.sheet.size,
      },
      background: options.background,
      outputFormat: options.sheet.asPdf ? 'pdf' : options.format,
      quality: options.quality,
    })
    if (options.sheet.asPdf) {
      const pdfName = `${sanitizeFilePart(projectName, '项目')}_${sanitizeFilePart(options.cameraName, '机位')}_${options.sheet.size}.pdf`
      const res = await window.bimvz.savePdf(data, pdfName)
      if (!res.ok) {
        if (res.canceled) throw new Error('已取消保存')
        throw new Error(res.error ?? 'PDF 保存失败')
      }
      return res.path ?? pdfName
    }
    const imgName = singleImageFileName({
      projectName,
      cameraName: `${options.cameraName}_${options.sheet.size}`,
      format: options.format,
    })
    const res = await window.bimvz.saveImage(data, imgName, options.format)
    if (!res.ok) {
      if (res.canceled) throw new Error('已取消保存')
      throw new Error(res.error ?? '保存失败：检查目标文件夹是否可写')
    }
    return res.path ?? imgName
  }

  const data = await renderImageBytes(options)
  const name = singleImageFileName({
    projectName,
    cameraName: options.cameraName,
    format: options.format,
  })
  const result = await window.bimvz.saveImage(data, name, options.format)
  if (!result.ok) {
    if (result.canceled) throw new Error('已取消保存')
    throw new Error(result.error ?? '保存失败：检查目标文件夹是否可写')
  }
  return result.path ?? name
}

export interface PptRenderOptions {
  cameras: Array<{ id: string; name: string }>
  partName: string
  time: number
  animationId: string | null
  title?: string
  subtitle?: string
  presenter?: string
  summaryLines?: string[]
  includeOverview?: boolean
  includeSinglePages?: boolean
  includeTwoUp?: boolean
  includeQuad?: boolean
  onProgress?: (progress: RenderProgress) => void
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunk = 8192
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/**
 * PPT 导出：先在渲染进程把每个机位出成 1080p JPEG，再交给主进程用 PptxGenJS 排版。
 * 图片跟着数据走，主进程不需要再碰 WebGL，避免两套渲染。
 */
export async function exportPpt(options: PptRenderOptions): Promise<string> {
  if (!options.cameras.length) throw new Error('场景里没有机位，先插一个机位再导出 PPT')
  const projectName = sceneMeta.projectName || sceneMeta.name
  const total = options.cameras.length
  const images: Array<{ name: string; data: string; caption: string }> = []
  for (let i = 0; i < total; i++) {
    const camera = options.cameras[i]!
    options.onProgress?.({
      done: i,
      total,
      percent: (i / total) * 90,
      message: `渲染机位 ${i + 1}/${total}：${camera.name}`,
    })
    const data = await renderImageBytes({
      cameraObjectId: camera.id,
      cameraName: camera.name,
      time: options.time,
      animationId: options.animationId,
      resolutionId: 'hd',
      format: 'jpeg',
      background: 'scene',
      quality: 0.9,
    })
    images.push({
      name: camera.name,
      caption: camera.name,
      data: `data:image/jpeg;base64,${arrayBufferToBase64(data)}`,
    })
  }
  const counts = sceneCounts()
  const slides = buildPptDeck({
    projectName,
    partName: options.partName || '全场',
    dateText: new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }),
    ...(options.title ? { title: options.title } : {}),
    ...(options.subtitle ? { subtitle: options.subtitle } : {}),
    ...(options.presenter ? { presenter: options.presenter } : {}),
    ...(options.summaryLines?.length ? { summaryLines: options.summaryLines } : {}),
    includeOverview: options.includeOverview,
    includeSinglePages: options.includeSinglePages,
    includeTwoUp: options.includeTwoUp,
    includeQuad: options.includeQuad,
    stats: [
      { label: '场景对象', value: String(counts.objects) },
      { label: '网格构件', value: String(counts.meshes) },
      { label: '相机机位', value: String(counts.cameras) },
      { label: '材质', value: String(counts.materials) },
    ],
    cameras: images,
  })
  options.onProgress?.({ done: total, total, percent: 95, message: '排版 PPT…' })
  const name = pptxFileName(projectName, options.partName || '全场', timestampForFile(new Date()))
  const result = await window.bimvz.savePptx(slides as PptSlideSpec[], name)
  if (!result.ok) {
    if (result.canceled) throw new Error('已取消保存')
    throw new Error(result.error ?? 'PPT 保存失败')
  }
  return result.path ?? name
}

export interface BatchRunOptions extends BatchImageOptions {
  cameras: Array<{ id: string; name: string }>
  folderPath: string
  animationId?: string | null
  onProgress?: (progress: RenderProgress) => void
  shouldCancel?: () => boolean
}

export interface BatchRunResult {
  canceled: boolean
  files: string[]
  csvPath: string | null
  rows: BatchCsvRow[]
}

/** 批量机位逐张渲染；单张失败不拖垮整批，最后写 CSV */
export async function runBatchImages(options: BatchRunOptions): Promise<BatchRunResult> {
  const size = resolutionOf(options.resolutionId)
  const files: string[] = []
  const rows: BatchCsvRow[] = []
  let canceled = false
  for (let i = 0; i < options.cameras.length; i++) {
    if (options.shouldCancel?.()) {
      canceled = true
      break
    }
    const camera = options.cameras[i]
    if (!camera) continue
    const data = await renderImageBytes({
      cameraObjectId: camera.id,
      cameraName: camera.name,
      time: options.time,
      animationId: options.animationId ?? null,
      resolutionId: options.resolutionId,      format: options.format,
      background: options.background,
      quality: options.quality,
    })
    const fileName = batchImageFileName({
      projectName: options.projectName,
      partName: options.partName,
      cameraName: camera.name,
      index: i + 1,
      format: options.format,
    })
    const result = await window.bimvz.writeExportFile(options.folderPath, fileName, data)
    if (!result.ok) throw new Error(`写入「${camera.name}」失败：${result.error ?? '未知错误'}`)
    files.push(fileName)
    rows.push({
      index: i + 1,
      cameraName: camera.name,
      time: options.time,
      width: size.width,
      height: size.height,
      format: options.format,
      file: fileName,
    })
    options.onProgress?.({
      done: i + 1,
      total: options.cameras.length,
      percent: ((i + 1) / options.cameras.length) * 100,
      message: `已出图「${camera.name}」`,
    })
  }

  let csvPath: string | null = null
  if (rows.length) {
    const csvName = `${sanitizeFilePart(options.projectName, '项目')}_${sanitizeFilePart(
      options.partName,
      '全场'
    )}_批量出图清单.csv`
    const result = await window.bimvz.writeExportText(options.folderPath, csvName, buildBatchCsv(rows))
    if (result.ok) csvPath = result.path ?? null
  }
  return { canceled, files, csvPath, rows }
}

export interface VideoRunOptions {
  jobId: string
  settings: VideoJobSettings
  startFrame: number
  totalFrames: number
  /** 渲染前检查，用户暂停后不再继续 */
  shouldPause: () => boolean
  onProgress?: (progress: RenderProgress) => void
  onPhase?: (message: string) => void
  startedAt?: number
}

export interface VideoRunResult {
  ok: boolean
  paused: boolean
  path?: string
  error?: string
  nextFrame: number
  totalFrames: number
}

/** 逐帧渲染 + 编码；断点续渲从 startFrame 开始 */
export async function runVideoJob(options: VideoRunOptions): Promise<VideoRunResult> {
  const { settings, jobId } = options
  const started = options.startedAt ?? performance.now()
  let nextFrame = Math.max(0, Math.floor(options.startFrame))
  options.onPhase?.('逐帧渲染')
  for (let i = nextFrame; i < options.totalFrames; i++) {
    if (options.shouldPause()) {
      await window.bimvz.pauseVideoJob(jobId)
      return { ok: false, paused: true, nextFrame: i, totalFrames: options.totalFrames, error: '已暂停' }
    }
    const time = frameTimeFor(i, settings.startTime, settings.fps)
    const frame = buildExportFrameWithViewport(
      settings.width,
      settings.height,
      settings.cameraObjectId,
      time,
      settings.animationId
    )
    const data = await captureImageBytes({
      frame,
      width: settings.width,
      height: settings.height,
      background: 'scene',
      format: 'jpeg',
      quality: 0.92,
      supersample: false,
    })
    if (options.shouldPause()) {
      await window.bimvz.pauseVideoJob(jobId)
      return { ok: false, paused: true, nextFrame: i, totalFrames: options.totalFrames, error: '已暂停' }
    }
    const written = await window.bimvz.writeVideoFrame(jobId, i, data)
    if (!written.ok) throw new Error(written.error ?? `写入第 ${i + 1} 帧失败`)
    nextFrame = i + 1
    const estimate = estimateProgress(i + 1, options.totalFrames, performance.now() - started)
    options.onProgress?.({
      done: i + 1,
      total: options.totalFrames,
      percent: ((i + 1) / options.totalFrames) * 100,
      message: `渲染 ${i + 1}/${options.totalFrames}${estimate ? ` · 剩 ${estimate.etaText}` : ''}`,
    })
  }

  if (options.shouldPause()) {
    await window.bimvz.pauseVideoJob(jobId)
    return { ok: false, paused: true, nextFrame, totalFrames: options.totalFrames, error: '已暂停' }
  }

  options.onPhase?.('H.264 编码')
  options.onProgress?.({ done: options.totalFrames, total: options.totalFrames, percent: 100, message: '帧渲染完成，开始编码' })
  const encoded = await window.bimvz.encodeVideoJob(jobId)
  if (!encoded.ok) {
    const paused = encoded.error === '已暂停' || encoded.error === '已取消'
    return { ok: false, paused, nextFrame, totalFrames: options.totalFrames, error: encoded.error ?? '编码失败' }
  }
  return {
    ok: true,
    paused: false,
    path: encoded.path,
    nextFrame,
    totalFrames: options.totalFrames,
  }
}

export function totalFramesFor(start: number, end: number, fps: number): number {
  return frameCountForRange(start, end, fps)
}

export function videoDefaultName(project: string, animation: string, camera: string): string {
  return `${sanitizeFilePart(project, '项目')}_${sanitizeFilePart(animation, '动画')}_${sanitizeFilePart(camera, '机位')}.mp4`
}

export function resumeLabel(job: VideoJobSummary): string {
  return `${job.settings.animationName} · ${job.settings.cameraName} · ${job.width}×${job.height} · ${job.writtenFrames}/${job.totalFrames} 帧`
}

export function csvName(project: string, part: string): string {
  return `${sanitizeFilePart(project, '项目')}_${sanitizeFilePart(part, '全场')}_批量出图清单.csv`
}

export function extOf(format: ImageFormat): string {
  return imageExtension(format)
}
