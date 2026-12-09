import type PptxGenJS from 'pptxgenjs'

export {
  SHEET_SPECS,
  sheetSpecOf,
  computeSheetLayout,
  mmToPdfPoints,
  wrapJpegAsPdf,
  type SheetSizeId,
  type SheetSpec,
  type SheetTitleInfo,
  type RectPx,
  type SheetLayout,
} from './sheet'

/**
 * C7 导出内核：纯函数，不碰 DOM、Three.js、Electron。
 *
 * 图片/批量的命名、分辨率、CSV，视频的帧数、时间点、FFmpeg 参数都放这里，
 * 主进程与渲染进程共用，单测直接覆盖。
 */

export type ImageFormat = 'png' | 'jpeg'
export type BackgroundMode = 'scene' | 'white' | 'transparent'
export type ResolutionId = 'hd' | '2k' | '4k' | 'a4'
export type VideoResolutionId = '720p' | '1080p' | '2k' | '4k'

export interface Resolution {
  id: ResolutionId | VideoResolutionId
  label: string
  width: number
  height: number
}

export const IMAGE_RESOLUTIONS: readonly Resolution[] = [
  { id: 'hd', label: '1080p · 1920×1080', width: 1920, height: 1080 },
  { id: '2k', label: '2K · 2560×1440', width: 2560, height: 1440 },
  { id: '4k', label: '4K · 3840×2160', width: 3840, height: 2160 },
  { id: 'a4', label: 'A4 300dpi · 3508×2480', width: 3508, height: 2480 },
]

export const VIDEO_RESOLUTIONS: readonly Resolution[] = [
  { id: '720p', label: '720p · 1280×720', width: 1280, height: 720 },
  { id: '1080p', label: '1080p · 1920×1080', width: 1920, height: 1080 },
  { id: '2k', label: '2K · 2560×1440', width: 2560, height: 1440 },
  { id: '4k', label: '4K · 3840×2160', width: 3840, height: 2160 },
]

const RESOLUTION_FALLBACK: Resolution = { id: 'hd', label: '1080p · 1920×1080', width: 1920, height: 1080 }

export function resolutionOf(id: string): Resolution {
  return (
    IMAGE_RESOLUTIONS.find((r) => r.id === id) ??
    VIDEO_RESOLUTIONS.find((r) => r.id === id) ??
    RESOLUTION_FALLBACK
  )
}

export function imageExtension(format: ImageFormat): string {
  return format === 'png' ? 'png' : 'jpg'
}

export function mimeTypeOf(format: ImageFormat): string {
  return format === 'png' ? 'image/png' : 'image/jpeg'
}

/** Windows 文件名不能出现这些字符；同时压掉连续空格和首尾点号 */
export function sanitizeFilePart(value: string, fallback = '未命名'): string {
  const cleaned = value
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .trim()
  const limited = cleaned.slice(0, 40).replace(/[. ]+$/g, '')
  return limited || fallback
}

export interface BatchImageOptions {
  projectName: string
  partName: string
  cameraObjectIds: string[]
  time: number
  resolutionId: ResolutionId
  format: ImageFormat
  background: BackgroundMode
  quality: number
}

export interface BatchFileNameInput {
  projectName: string
  partName: string
  cameraName: string
  index: number
  format: ImageFormat
}

/** 项目_部位_机位_序号，序号从 1 开始 */
export function batchImageFileName(input: BatchFileNameInput): string {
  const project = sanitizeFilePart(input.projectName, '项目')
  const part = sanitizeFilePart(input.partName, '全场')
  const camera = sanitizeFilePart(input.cameraName, '机位')
  const seq = String(Math.max(1, Math.round(input.index))).padStart(2, '0')
  return `${project}_${part}_${camera}_${seq}.${imageExtension(input.format)}`
}

export interface SingleImageNameInput {
  projectName: string
  cameraName: string
  format: ImageFormat
  stamp?: string
}

export function singleImageFileName(input: SingleImageNameInput): string {
  const project = sanitizeFilePart(input.projectName, '项目')
  const camera = sanitizeFilePart(input.cameraName, '机位')
  const stamp = sanitizeFilePart(input.stamp ?? timestampForFile(new Date()), '00000000_000000')
  return `${project}_${camera}_${stamp}.${imageExtension(input.format)}`
}

export interface BatchCsvRow {
  index: number
  cameraName: string
  time: number
  width: number
  height: number
  format: ImageFormat
  file: string
}

const CSV_HEADER = ['序号', '机位', '时间(s)', '分辨率', '格式', '文件'] as const

function csvCell(value: string | number): string {
  const text = String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** Excel 打开中文 CSV 需要 BOM；行尾用 CRLF */
export function buildBatchCsv(rows: readonly BatchCsvRow[]): string {
  const lines = [CSV_HEADER.join(',')]
  for (const row of rows) {
    lines.push(
      [
        row.index,
        csvCell(row.cameraName),
        row.time.toFixed(3),
        `${row.width}×${row.height}`,
        row.format === 'png' ? 'PNG' : 'JPG',
        csvCell(row.file),
      ].join(',')
    )
  }
  return `\ufeff${lines.join('\r\n')}\r\n`
}

export interface VideoSettings {
  projectName: string
  cameraObjectId: string
  cameraName: string
  animationId: string
  animationName: string
  startTime: number
  endTime: number
  resolutionId: VideoResolutionId
  fps: number
  quality: number
}

export interface VideoJobSettings extends VideoSettings {
  width: number
  height: number
  totalFrames: number
  outputPath: string
}

export type VideoJobStatus = 'rendering' | 'encoding' | 'paused' | 'failed' | 'done'

export interface VideoJobSummary {
  id: string
  status: VideoJobStatus
  totalFrames: number
  writtenFrames: number
  nextFrame: number
  width: number
  height: number
  fps: number
  outputPath: string
  createdAt: string
  updatedAt: string
  error?: string
  settings: VideoJobSettings
}

export interface VideoJobProgress {
  jobId: string
  phase: 'rendering' | 'encoding' | 'done' | 'failed' | 'paused'
  frame?: number
  totalFrames?: number
  percent?: number
  message?: string
}

/** 时间段按 [start,end) 切帧；8s@25fps = 200 帧，末帧 7.96s */
export function frameCountForRange(startTime: number, endTime: number, fps: number): number {
  const duration = Math.max(0, endTime - startTime)
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(fps) || fps <= 0) return 0
  return Math.max(1, Math.round(duration * fps))
}

export function frameTimeFor(index: number, startTime: number, fps: number): number {
  if (!Number.isFinite(index) || !Number.isFinite(startTime) || !Number.isFinite(fps) || fps <= 0) return startTime
  return startTime + Math.max(0, Math.round(index)) / fps
}

export function timestampForFile(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(
    date.getMinutes()
  )}${pad(date.getSeconds())}`
}

export function videoFileName(projectName: string, animationName: string, cameraName: string, stamp?: string): string {
  return `${sanitizeFilePart(projectName, '项目')}_${sanitizeFilePart(animationName, '动画')}_${sanitizeFilePart(
    cameraName,
    '机位'
  )}_${sanitizeFilePart(stamp ?? timestampForFile(new Date()), '00000000_000000')}.mp4`
}

export type VideoEncoder = 'h264_nvenc' | 'libx264'

export interface FfmpegArgsInput {
  inputPattern: string
  outputPath: string
  fps: number
  encoder: VideoEncoder
  quality: number
}

/** 入参都是数组，主进程 spawn 不经过 shell，避免路径空格与注入 */
export function buildFfmpegArgs(input: FfmpegArgsInput): string[] {
  const quality = Math.min(51, Math.max(0, Math.round(input.quality)))
  const encoderArgs =
    input.encoder === 'h264_nvenc'
      ? ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', String(quality), '-b:v', '0']
      : ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(quality)]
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
    ...encoderArgs,
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-r',
    String(input.fps),
    input.outputPath,
  ]
}

export interface RenderEstimate {
  percent: number
  remainingSeconds: number
  etaText: string
}

/** 平均每帧耗时外推剩余时间；第一帧出来前返回 null */
export function estimateProgress(done: number, total: number, elapsedMs: number): RenderEstimate | null {
  if (done <= 0 || total <= 0 || elapsedMs <= 0) return null
  const percent = Math.min(100, (done / total) * 100)
  const msPerFrame = elapsedMs / done
  const remaining = Math.max(0, (total - done) * msPerFrame) / 1000
  return {
    percent,
    remainingSeconds: remaining,
    etaText: remaining >= 60 ? `${Math.floor(remaining / 60)} 分 ${Math.ceil(remaining % 60)} 秒` : `${Math.ceil(remaining)} 秒`,
  }
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 秒'
  if (seconds < 60) return `${seconds.toFixed(1)} 秒`
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds % 60)
  return `${m} 分 ${s} 秒`
}

/**
 * C7 PPT 导出：纯数据 → pptx 字节。
 *
 * 不碰 DOM、不碰 Electron；渲染进程只负责把机位图变成 data URL，
 * 主进程负责对话框和落盘，页面模板与排版全部在这里。
 */


export type PptTemplateKind =
  | 'cover'
  | 'section'
  | 'overview'
  | 'single'
  | 'two-up'
  | 'quad'
  | 'process'
  | 'closing'

/** 八类页面模板：V1 的模板库口径；默认汇报只用其中需要的那几种。 */
export const PPT_TEMPLATE_KINDS: readonly PptTemplateKind[] = [
  'cover',
  'section',
  'overview',
  'single',
  'two-up',
  'quad',
  'process',
  'closing',
]

export interface PptImage {
  /** data:image/jpeg;base64,... */
  data: string
  caption?: string
}

export interface PptStat {
  label: string
  value: string
}

export interface PptSlideSpec {
  kind: PptTemplateKind
  title?: string
  subtitle?: string
  body?: string[]
  images?: PptImage[]
  stats?: PptStat[]
  footer?: string
  pageNo?: number
}

export interface PptCameraInput {
  name: string
  /** data:image/jpeg;base64,... */
  data: string
  caption?: string
}

export interface PptDeckInput {
  projectName: string
  partName: string
  dateText: string
  stats: PptStat[]
  cameras: PptCameraInput[]
  /** 可选自定义封面主标题（支持 {{项目名}} / {{部位}} / {{日期}} / {{汇报人}} 占位符） */
  title?: string
  /** 可选自定义封面副标题 */
  subtitle?: string
  /** 可选汇报人 / 编制单位 */
  presenter?: string
  /** 可选概览页右侧要点 */
  summaryLines?: string[]
  /** 是否包含项目概览页，默认 true */
  includeOverview?: boolean
  /** 是否包含每机位单页，默认 true */
  includeSinglePages?: boolean
  /** 是否将相邻两个机位生成双图对比页（two-up），默认 false */
  includeTwoUp?: boolean
  /** 是否包含四宫格速览页，默认 true */
  includeQuad?: boolean
}

/** 替换文本中的工程汇报占位符 */
export function replacePptPlaceholders(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (match, key: string) => {
    const val = vars[key.trim()]
    return val !== undefined ? val : match
  })
}

/** 对整套页面执行占位符批量替换 */
export function applyPptPlaceholders(
  slides: readonly PptSlideSpec[],
  vars: Record<string, string>
): PptSlideSpec[] {
  return slides.map((s) => ({
    ...s,
    ...(s.title ? { title: replacePptPlaceholders(s.title, vars) } : {}),
    ...(s.subtitle ? { subtitle: replacePptPlaceholders(s.subtitle, vars) } : {}),
    ...(s.footer ? { footer: replacePptPlaceholders(s.footer, vars) } : {}),
    ...(s.body ? { body: s.body.map((line) => replacePptPlaceholders(line, vars)) } : {}),
    ...(s.images
      ? {
          images: s.images.map((img) => ({
            ...img,
            ...(img.caption ? { caption: replacePptPlaceholders(img.caption, vars) } : {}),
          })),
        }
      : {}),
  }))
}

/** 默认汇报结构：封面 → 概览 → 机位分隔 → 机位页 / 双图对比 → 拼图 → 封底。 */
export function buildPptDeck(input: PptDeckInput): PptSlideSpec[] {
  const project = input.projectName || 'BIM 可视化汇报'
  const part = input.partName || '全场'
  const presenter = input.presenter?.trim() || ''
  const vars: Record<string, string> = {
    项目名: project,
    部位: part,
    日期: input.dateText,
    汇报人: presenter || 'BIM 可视化工作台',
    机位数: String(input.cameras.length),
  }

  const cameras = input.cameras.map((c) => ({
    data: c.data,
    caption: c.caption ?? c.name,
  }))
  const footerLine = presenter ? `${presenter} · ${input.dateText}` : input.dateText

  const slides: PptSlideSpec[] = [
    {
      kind: 'cover',
      title: input.title?.trim() || '{{项目名}}',
      subtitle: input.subtitle?.trim() || '{{部位}} · 方案汇报',
      footer: footerLine,
    },
  ]

  if (input.includeOverview !== false) {
    slides.push({
      kind: 'overview',
      title: '项目概览',
      subtitle: `${project} · ${part}`,
      stats: input.stats,
      body: input.summaryLines?.length ? input.summaryLines : undefined,
      images: cameras.slice(0, 1),
      footer: project,
    })
  }

  if (cameras.length > 0) {
    slides.push({
      kind: 'section',
      title: '机位展示',
      subtitle: `${cameras.length} 个机位 · ${input.dateText}`,
      footer: project,
    })
    if (input.includeSinglePages !== false) {
      for (const camera of cameras) {
        slides.push({ kind: 'single', title: camera.caption ?? '机位', images: [camera], footer: project })
      }
    }
    if (input.includeTwoUp && cameras.length >= 2) {
      for (let i = 0; i < cameras.length; i += 2) {
        const pair = cameras.slice(i, i + 2)
        if (pair.length === 2) {
          slides.push({
            kind: 'two-up',
            title: `机位对比 · ${pair[0]!.caption} / ${pair[1]!.caption}`,
            images: pair,
            footer: project,
          })
        }
      }
    }
    if (input.includeQuad !== false && cameras.length >= 2) {
      slides.push({
        kind: 'quad',
        title: '机位速览',
        subtitle: cameras.length > 4 ? '取前四个机位' : `${cameras.length} 个机位`,
        images: cameras.slice(0, 4),
        footer: project,
      })
    }
  } else {
    slides.push({
      kind: 'process',
      title: '出图说明',
      body: ['打开场景与机位', '设置时间与尺寸', '导出图片 / 视频 / PPT'],
      footer: project,
    })
  }

  slides.push({
    kind: 'closing',
    title: '汇报完毕',
    subtitle: presenter ? `${project} · ${presenter}` : project,
    footer: input.dateText,
  })
  return applyPptPlaceholders(slides, vars)
}

const W = 13.333
const H = 7.5
const NAVY = '0D1B2A'
const INK = '17212B'
const MUTED = '6B7785'
const ACCENT = '2F7BD0'
const AMBER = 'F0B429'
const WHITE = 'FFFFFF'
const BG = 'F6F8FB'

function addFooter(slide: PptxGenJS.Slide, footer: string | undefined, pageNo: number | undefined): void {
  if (!footer && pageNo === undefined) return
  if (footer) {
    slide.addText(footer, {
      x: 0.6,
      y: 7.08,
      w: 8.5,
      h: 0.28,
      fontSize: 8.5,
      color: MUTED,
      fontFace: 'Microsoft YaHei',
      margin: 0,
    })
  }
  if (pageNo !== undefined) {
    slide.addText(String(pageNo).padStart(2, '0'), {
      x: 11.9,
      y: 7.05,
      w: 0.7,
      h: 0.3,
      fontSize: 9,
      color: MUTED,
      align: 'right',
      fontFace: 'Consolas',
      margin: 0,
    })
  }
}

function newContentSlide(pptx: PptxGenJS, spec: PptSlideSpec): PptxGenJS.Slide {
  const slide = pptx.addSlide()
  slide.background = { color: BG }
  slide.addShape('rect', { x: 0, y: 0, w: W, h: 0.09, fill: { color: ACCENT }, line: { color: ACCENT } })
  slide.addText(spec.title ?? '', {
    x: 0.6,
    y: 0.35,
    w: 10.8,
    h: 0.5,
    fontSize: 22,
    bold: true,
    color: INK,
    fontFace: 'Microsoft YaHei',
    margin: 0,
  })
  if (spec.subtitle) {
    slide.addText(spec.subtitle, {
      x: 0.62,
      y: 0.86,
      w: 11.8,
      h: 0.28,
      fontSize: 9.5,
      color: MUTED,
      fontFace: 'Microsoft YaHei',
      margin: 0,
    })
  }
  return slide
}

function addImageContain(
  slide: PptxGenJS.Slide,
  image: PptImage,
  box: { x: number; y: number; w: number; h: number }
): void {
  slide.addImage({
    data: image.data,
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    rounding: false,
    transparency: 0,
    altText: image.caption ?? 'BIM 渲染图',
  })
}

function buildCover(pptx: PptxGenJS, spec: PptSlideSpec): void {
  const slide = pptx.addSlide()
  slide.background = { color: NAVY }
  slide.addShape('rect', { x: 0, y: 0, w: 0.18, h: H, fill: { color: ACCENT }, line: { color: ACCENT } })
  slide.addShape('rect', { x: 9.3, y: 0, w: 4.033, h: H, fill: { color: '10263D' }, line: { color: '10263D' } })
  slide.addText('BIM VISUAL REPORT', {
    x: 0.85,
    y: 0.75,
    w: 8,
    h: 0.3,
    fontSize: 10,
    color: '8FC7FF',
    charSpacing: 2,
    fontFace: 'Consolas',
    margin: 0,
  })
  slide.addText(spec.title ?? '', {
    x: 0.8,
    y: 1.45,
    w: 8.1,
    h: 1.9,
    fontSize: 38,
    bold: true,
    color: WHITE,
    fontFace: 'Microsoft YaHei',
    breakLine: false,
    margin: 0,
  })
  slide.addText(spec.subtitle ?? '', {
    x: 0.85,
    y: 3.55,
    w: 8.1,
    h: 0.5,
    fontSize: 16,
    color: 'C9D6E4',
    fontFace: 'Microsoft YaHei',
    margin: 0,
  })
  slide.addShape('rect', { x: 0.85, y: 4.45, w: 1.4, h: 0.05, fill: { color: AMBER }, line: { color: AMBER } })
  slide.addText(spec.footer ?? '', {
    x: 0.85,
    y: 5.0,
    w: 8,
    h: 0.35,
    fontSize: 10,
    color: '8FA3B8',
    fontFace: 'Microsoft YaHei',
    margin: 0,
  })
  slide.addText('BIM 可视化工作台', {
    x: 9.85,
    y: 6.7,
    w: 2.8,
    h: 0.3,
    fontSize: 9,
    color: '6E8BA6',
    align: 'right',
    fontFace: 'Microsoft YaHei',
    margin: 0,
  })
}

function buildSection(pptx: PptxGenJS, spec: PptSlideSpec): void {
  const slide = pptx.addSlide()
  slide.background = { color: NAVY }
  slide.addText('02', {
    x: 8.9,
    y: 1.2,
    w: 3.5,
    h: 2.2,
    fontSize: 78,
    bold: true,
    color: '1D4268',
    align: 'right',
    fontFace: 'Consolas',
    margin: 0,
  })
  slide.addShape('rect', { x: 0.9, y: 2.7, w: 1.25, h: 0.06, fill: { color: AMBER }, line: { color: AMBER } })
  slide.addText(spec.title ?? '', {
    x: 0.85,
    y: 2.95,
    w: 11.5,
    h: 1.0,
    fontSize: 36,
    bold: true,
    color: WHITE,
    fontFace: 'Microsoft YaHei',
    margin: 0,
  })
  slide.addText(spec.subtitle ?? '', {
    x: 0.9,
    y: 4.0,
    w: 11.5,
    h: 0.5,
    fontSize: 13,
    color: 'B7C7D8',
    fontFace: 'Microsoft YaHei',
    margin: 0,
  })
  addFooter(slide, spec.footer, spec.pageNo)
}

function buildOverview(pptx: PptxGenJS, spec: PptSlideSpec): void {
  const slide = newContentSlide(pptx, spec)
  const stats = spec.stats ?? []
  stats.slice(0, 4).forEach((stat, index) => {
    const x = 0.6 + index * 2.45
    slide.addShape('roundRect', {
      x,
      y: 1.55,
      w: 2.2,
      h: 1.05,
      rectRadius: 0.08,
      fill: { color: WHITE },
      line: { color: 'DCE4EE', width: 1 },
    })
    slide.addText(stat.value, {
      x: x + 0.16,
      y: 1.68,
      w: 1.9,
      h: 0.45,
      fontSize: 20,
      bold: true,
      color: ACCENT,
      fontFace: 'Consolas',
      margin: 0,
    })
    slide.addText(stat.label, {
      x: x + 0.16,
      y: 2.15,
      w: 1.9,
      h: 0.25,
      fontSize: 9,
      color: MUTED,
      fontFace: 'Microsoft YaHei',
      margin: 0,
    })
  })
  if (spec.images?.[0]) {
    addImageContain(slide, spec.images[0], { x: 0.6, y: 2.95, w: 7.05, h: 3.965 })
    slide.addText(spec.images[0].caption ?? '', {
      x: 0.6,
      y: 6.94,
      w: 7.05,
      h: 0.24,
      fontSize: 8.5,
      color: MUTED,
      fontFace: 'Microsoft YaHei',
      margin: 0,
    })
  }
  slide.addText((spec.body ?? []).join('\n'), {
    x: 8.0,
    y: 2.95,
    w: 4.7,
    h: 3.6,
    fontSize: 12,
    color: INK,
    fontFace: 'Microsoft YaHei',
    breakLine: true,
    valign: 'top',
    margin: 0.1,
  })
  addFooter(slide, spec.footer, spec.pageNo)
}

function buildSingle(pptx: PptxGenJS, spec: PptSlideSpec): void {
  const slide = newContentSlide(pptx, spec)
  const image = spec.images?.[0]
  if (image) {
    addImageContain(slide, image, { x: 0.6, y: 1.25, w: 12.13, h: 5.65 })
  }
  addFooter(slide, spec.footer, spec.pageNo)
}

function buildTwoUp(pptx: PptxGenJS, spec: PptSlideSpec): void {
  const slide = newContentSlide(pptx, spec)
  const images = (spec.images ?? []).slice(0, 2)
  const boxW = 5.9
  const boxH = 3.32
  images.forEach((image, index) => {
    const x = 0.6 + index * 6.18
    addImageContain(slide, image, { x, y: 1.45, w: boxW, h: boxH })
    slide.addText(image.caption ?? '', {
      x,
      y: 4.85,
      w: boxW,
      h: 0.3,
      fontSize: 10,
      color: INK,
      align: 'center',
      fontFace: 'Microsoft YaHei',
      margin: 0,
    })
  })
  addFooter(slide, spec.footer, spec.pageNo)
}

function buildQuad(pptx: PptxGenJS, spec: PptSlideSpec): void {
  const slide = newContentSlide(pptx, spec)
  const images = (spec.images ?? []).slice(0, 4)
  images.forEach((image, index) => {
    const col = index % 2
    const row = Math.floor(index / 2)
    const x = 0.6 + col * 6.12
    const y = 1.28 + row * 2.65
    addImageContain(slide, image, { x, y, w: 5.95, h: 2.35 })
    slide.addText(image.caption ?? '', {
      x: x + 0.08,
      y: y + 2.38,
      w: 5.7,
      h: 0.24,
      fontSize: 8.5,
      color: MUTED,
      fontFace: 'Microsoft YaHei',
      margin: 0,
    })
  })
  addFooter(slide, spec.footer, spec.pageNo)
}

function buildProcess(pptx: PptxGenJS, spec: PptSlideSpec): void {
  const slide = newContentSlide(pptx, spec)
  const steps = spec.body ?? []
  steps.slice(0, 4).forEach((step, index) => {
    const x = 0.6 + index * 3.08
    slide.addShape('roundRect', {
      x,
      y: 1.7,
      w: 2.8,
      h: 4.2,
      rectRadius: 0.1,
      fill: { color: WHITE },
      line: { color: 'DCE4EE', width: 1 },
    })
    slide.addText(String(index + 1).padStart(2, '0'), {
      x: x + 0.22,
      y: 1.9,
      w: 1.8,
      h: 0.65,
      fontSize: 26,
      bold: true,
      color: ACCENT,
      fontFace: 'Consolas',
      margin: 0,
    })
    slide.addText(step, {
      x: x + 0.22,
      y: 2.75,
      w: 2.35,
      h: 2.2,
      fontSize: 13,
      color: INK,
      fontFace: 'Microsoft YaHei',
      breakLine: true,
      margin: 0,
    })
  })
  addFooter(slide, spec.footer, spec.pageNo)
}

function buildClosing(pptx: PptxGenJS, spec: PptSlideSpec): void {
  const slide = pptx.addSlide()
  slide.background = { color: NAVY }
  slide.addShape('rect', { x: 0, y: 0, w: W, h: 0.09, fill: { color: AMBER }, line: { color: AMBER } })
  slide.addText(spec.title ?? '汇报完毕', {
    x: 0.9,
    y: 2.55,
    w: 11.5,
    h: 1.0,
    fontSize: 38,
    bold: true,
    color: WHITE,
    align: 'center',
    fontFace: 'Microsoft YaHei',
    margin: 0,
  })
  slide.addText(spec.subtitle ?? '', {
    x: 0.9,
    y: 3.7,
    w: 11.5,
    h: 0.5,
    fontSize: 14,
    color: 'B7C7D8',
    align: 'center',
    fontFace: 'Microsoft YaHei',
    margin: 0,
  })
  addFooter(slide, spec.footer, spec.pageNo)
}

/** 根据页面模板逐页排版，返回 pptx 文件字节。按需加载 PptxGenJS，不拖累渲染端首屏包体。 */
export async function buildPptx(slides: readonly PptSlideSpec[]): Promise<Uint8Array> {
  if (slides.length === 0) throw new Error('PPT 没有页面')
  const mod = (await import('pptxgenjs')) as unknown as { default?: new () => PptxGenJS }
  const PptxCtor = mod.default ?? (mod as unknown as new () => PptxGenJS)
  const pptx = new PptxCtor()
  pptx.layout = 'LAYOUT_WIDE'
  pptx.author = 'BIM 可视化工作台'
  pptx.company = 'BIM 可视化工作台'
  pptx.subject = 'BIM 方案汇报'
  pptx.title = slides[0]?.title ?? 'BIM 可视化汇报'
  for (let i = 0; i < slides.length; i++) {
    const spec = slides[i]!
    const withPage = { ...spec, pageNo: spec.pageNo ?? i + 1 }
    switch (withPage.kind) {
      case 'cover':
        buildCover(pptx, withPage)
        break
      case 'section':
        buildSection(pptx, withPage)
        break
      case 'overview':
        buildOverview(pptx, withPage)
        break
      case 'single':
        buildSingle(pptx, withPage)
        break
      case 'two-up':
        buildTwoUp(pptx, withPage)
        break
      case 'quad':
        buildQuad(pptx, withPage)
        break
      case 'process':
        buildProcess(pptx, withPage)
        break
      case 'closing':
      default:
        buildClosing(pptx, withPage)
        break
    }
  }
  const output = await pptx.write({ outputType: 'nodebuffer', compression: true })
  if (!(output instanceof Uint8Array)) throw new Error('PptxGenJS 未返回字节流')
  return output
}

/** 项目_部位_BIM汇报_时间戳.pptx */
export function pptxFileName(projectName: string, partName: string, stamp: string): string {
  const project = sanitizePptPart(projectName, '项目')
  const part = sanitizePptPart(partName, '全场')
  const time = sanitizePptPart(stamp, '00000000_000000')
  return `${project}_${part}_BIM汇报_${time}.pptx`
}

function sanitizePptPart(value: string, fallback: string): string {
  const cleaned = value
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .trim()
  return cleaned.slice(0, 40).replace(/[. ]+$/g, '') || fallback
}

