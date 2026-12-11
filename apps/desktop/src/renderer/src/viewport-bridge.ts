import type {
  CameraView,
  ObliqueLayerRuntimeStatus,
  SceneExportRealityMesh,
  ViewportFrame,
  ViewportSurface,
} from '@bimvz/viewport'
import type { BackgroundMode, ImageFormat, SheetSizeId, SheetTitleInfo } from '@bimvz/render-export'
import {
  computeSheetLayout,
  imageExtension,
  mimeTypeOf,
  resolutionOf,
  sheetSpecOf,
  singleImageFileName,
  wrapJpegAsPdf,
} from '@bimvz/render-export'
import { buildExportFrame, getSceneTargetGroundY, initialView, sceneApi, sceneMeta } from './scene'
import { computeSceneModelBounds, type SceneModelBounds } from './oblique-store'

/** 特殊虚拟机位 ID：代表「当前三维视口所见画面（所见即所得）」 */
export const VIEWPORT_CAMERA_ID = '__viewport__'

/** Viewport 组件挂载时把 surface 交出来，供导出与工具栏使用 */
let surface: ViewportSurface | null = null

export function bindSurface(next: ViewportSurface | null): void {
  surface = next
}

/** 调试/验收用：拿当前视口外壳，不参与业务渲染 */
export function getViewportSurface(): ViewportSurface | null {
  return surface
}

/** 新建/打开场景后重取景；不传则按当前场包围球自动取景 */
export function resetViewportView(): void {
  if (!surface) return
  surface.setCameraView(initialView())
}

/** 图纸翻模完成后的“框选全部”：按当前视口里真实网格的包围球重新取景 */
export function frameViewportAll(): void {
  surface?.frameAll()
}

/** 飞行到沙盘展板标准鸟瞰视角 */
export function frameSandtableBoard(durationMs = 760): void {
  surface?.frameSandtableBoard(durationMs)
}

/** 精准聚焦一批对象（如刚翻模的构件或当前选中对象），失败时回退到全场 */
export function frameViewportObjects(ids: readonly string[]): boolean {
  if (!surface) return false
  if (ids.length && surface.frameObjects(ids)) return true
  return surface.frameAll()
}

export function pickObliquePointNdc(nx: number, ny: number): [number, number, number] | null {
  return surface ? surface.pickObliquePoint(nx, ny) : null
}

export function pickModelPointNdc(nx: number, ny: number): [number, number, number] | null {
  return surface ? surface.pickModelPoint(nx, ny) : null
}

export function getObliqueLayerStatuses(): ObliqueLayerRuntimeStatus[] {
  return surface ? surface.getObliqueLayerStatuses() : []
}

export function getObliqueExportMeshes(): SceneExportRealityMesh[] {
  return surface ? surface.getObliqueExportMeshes() : []
}

export function focusObliqueLayerInViewport(layerId: string): boolean {
  return surface ? surface.focusObliqueLayer(layerId) : false
}

export function getSceneModelBoundsInViewport(): SceneModelBounds | null {
  if (!surface) return null
  return computeSceneModelBounds(sceneApi, (id) => surface?.getObjectBox(id) ?? null)
}

export function getSceneGroundTargetInViewport(): { y: number; sourceLabel: string } | null {
  return getSceneTargetGroundY((id) => surface?.getObjectBox(id) ?? null)
}

export interface CaptureOptions {
  frame: ViewportFrame
  width: number
  height: number
  background: BackgroundMode
  format: ImageFormat
  quality: number
  supersample?: boolean
}

/**
 * 离屏出图 → 编码字节。
 * 白底先按透明渲染再铺白，避免天空盒盖住纯白背景；透明底只允许 PNG（UI 已限）。
 */
export async function captureImageBytes(options: CaptureOptions): Promise<ArrayBuffer> {
  if (!surface) throw new Error('视口还没准备好，请等界面加载完再出图')
  const w = Math.max(1, Math.round(options.width))
  const h = Math.max(1, Math.round(options.height))
  const transparent = options.background === 'transparent' || options.background === 'white'
  const bitmap = await surface.capture({ width: w, height: h, transparent, supersample: options.supersample ?? true }, options.frame)

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    bitmap.close()
    throw new Error('无法创建 2D 画布：显卡驱动或浏览器环境不支持')
  }
  if (options.background !== 'transparent' || options.format === 'jpeg') {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, w, h)
  }
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()

  const mime = mimeTypeOf(options.format)
  const quality = options.format === 'jpeg' ? Math.min(1, Math.max(0.5, options.quality)) : undefined
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality))
  if (!blob) throw new Error(`${options.format === 'png' ? 'PNG' : 'JPG'} 编码失败：请重试或换更小尺寸`)
  return blob.arrayBuffer()
}

export interface FramedSheetCaptureOptions {
  frame: ViewportFrame
  sheetSize: SheetSizeId
  titleInfo: SheetTitleInfo
  background: BackgroundMode
  outputFormat: 'png' | 'jpeg' | 'pdf'
  quality?: number
}

/**
 * C8 带国标图框离屏出图：
 * 先按图框内绘图区像素尺寸从同一套 RenderAdapter 离屏渲染，再在 2D Canvas 合成外框、内框、装订边和右下角标题栏；
 * outputFormat === 'pdf' 时自动封装为标准 A1/A3/A4 毫米尺寸 PDF 1.4。
 */
export async function captureFramedSheetBytes(options: FramedSheetCaptureOptions): Promise<ArrayBuffer> {
  if (!surface) throw new Error('视口还没准备好，请等界面加载完再出图')
  const spec = sheetSpecOf(options.sheetSize)
  const layout = computeSheetLayout(spec.widthPx, spec.heightPx)
  const vpW = layout.viewport.w
  const vpH = layout.viewport.h
  const transparent = options.background === 'white' || options.background === 'transparent'
  const bitmap = await surface.capture({ width: vpW, height: vpH, transparent, supersample: true }, options.frame)

  const canvas = document.createElement('canvas')
  canvas.width = layout.width
  canvas.height = layout.height
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    bitmap.close()
    throw new Error('无法创建 2D 画布以合成工程图框')
  }

  // 图纸白底
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, layout.width, layout.height)

  // 贴入渲染画面
  ctx.drawImage(bitmap, layout.viewport.x, layout.viewport.y, vpW, vpH)
  bitmap.close()

  // 外细框与内粗框
  const strokeThin = Math.max(2, Math.round(layout.width * 0.0009))
  const strokeThick = Math.max(4, Math.round(layout.width * 0.0018))
  ctx.strokeStyle = '#1f2937'
  ctx.lineWidth = strokeThin
  ctx.strokeRect(layout.outer.x, layout.outer.y, layout.outer.w, layout.outer.h)
  ctx.lineWidth = strokeThick
  ctx.strokeRect(layout.inner.x, layout.inner.y, layout.inner.w, layout.inner.h)

  // 右下角标题栏
  const tb = layout.titleBlock
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)'
  ctx.fillRect(tb.x, tb.y, tb.w, tb.h)
  ctx.strokeStyle = '#111827'
  ctx.lineWidth = strokeThick
  ctx.strokeRect(tb.x, tb.y, tb.w, tb.h)

  // 标题栏三行网格
  const r1 = tb.y + Math.round(tb.h * 0.36)
  const r2 = tb.y + Math.round(tb.h * 0.68)
  const cMid = tb.x + Math.round(tb.w * 0.52)
  ctx.lineWidth = strokeThin
  ctx.beginPath()
  ctx.moveTo(tb.x, r1)
  ctx.lineTo(tb.x + tb.w, r1)
  ctx.moveTo(tb.x, r2)
  ctx.lineTo(tb.x + tb.w, r2)
  ctx.moveTo(cMid, r2)
  ctx.lineTo(cMid, tb.y + tb.h)
  ctx.stroke()

  const pad = Math.round(tb.h * 0.08)
  const fontLg = Math.max(18, Math.round(tb.h * 0.16))
  const fontMd = Math.max(15, Math.round(tb.h * 0.13))
  const fontSm = Math.max(13, Math.round(tb.h * 0.11))
  ctx.fillStyle = '#0f172a'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'

  ctx.font = `700 ${fontLg}px "Microsoft YaHei", sans-serif`
  ctx.fillText(options.titleInfo.projectName || '未命名工程', tb.x + pad, tb.y + (r1 - tb.y) / 2, tb.w - pad * 2)

  ctx.font = `600 ${fontMd}px "Microsoft YaHei", sans-serif`
  ctx.fillText(
    `图名：${options.titleInfo.drawingTitle || '三维工程示意图'}`,
    tb.x + pad,
    r1 + (r2 - r1) / 2,
    tb.w - pad * 2
  )

  ctx.font = `500 ${fontSm}px "Microsoft YaHei", sans-serif`
  ctx.fillText(
    `图号：${options.titleInfo.drawingNo || 'BIM-01'}  比例：${options.titleInfo.scaleText || '示意'}`,
    tb.x + pad,
    r2 + (tb.y + tb.h - r2) / 2,
    cMid - tb.x - pad * 1.5
  )
  ctx.fillText(
    `${options.titleInfo.sheetSize} · ${options.titleInfo.dateText}`,
    cMid + pad,
    r2 + (tb.y + tb.h - r2) / 2,
    tb.x + tb.w - cMid - pad * 1.5
  )

  if (options.outputFormat === 'pdf') {
    const jpegBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', Math.min(1, Math.max(0.7, options.quality ?? 0.92)))
    )
    if (!jpegBlob) throw new Error('PDF 内部图像编码失败')
    const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer())
    const pdfBytes = wrapJpegAsPdf(jpegBytes, layout.width, layout.height, spec.widthMm, spec.heightMm)
    return pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength) as ArrayBuffer
  }

  const mime = mimeTypeOf(options.outputFormat)
  const quality = options.outputFormat === 'jpeg' ? Math.min(1, Math.max(0.6, options.quality ?? 0.95)) : undefined
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality))
  if (!blob) throw new Error('图框图片编码失败')
  return blob.arrayBuffer()
}

/** 构造导出帧：当 cameraObjectId === '__viewport__' 时自动采用当前视口所见镜头，按目标宽高比无变形解析 */
export function buildExportFrameWithViewport(
  width: number,
  height: number,
  cameraObjectId: string,
  time: number,
  animationId: string | null,
  viewOverride?: CameraView | null
): ViewportFrame {
  if ((cameraObjectId === VIEWPORT_CAMERA_ID || viewOverride) && surface) {
    const view = viewOverride ?? surface.getCameraView()
    const resolved = surface.resolveCameraForSize(view, width, height)
    return buildExportFrame(width, height, VIEWPORT_CAMERA_ID, time, animationId, resolved)
  }
  return buildExportFrame(width, height, cameraObjectId, time, animationId)
}

/** 轻量离屏缩略图预览（供导出弹窗实时核对所选机位/当前视口构图） */
export async function capturePreviewDataUrl(options: {
  cameraObjectId: string
  time: number
  animationId: string | null
  width?: number
  height?: number
  background?: BackgroundMode
}): Promise<string | null> {
  if (!surface) return null
  const w = Math.max(160, Math.round(options.width ?? 480))
  const h = Math.max(90, Math.round(options.height ?? 270))
  const frame = buildExportFrameWithViewport(w, h, options.cameraObjectId, options.time, options.animationId)
  const bg = options.background ?? 'scene'
  const transparent = bg === 'transparent' || bg === 'white'
  const bitmap = await surface.capture({ width: w, height: h, transparent }, frame)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    bitmap.close()
    return null
  }
  if (bg === 'white') {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, w, h)
  } else if (bg === 'transparent') {
    // 透明棋盘格底纹，方便在预览里确认透明背景效果
    const sq = 12
    for (let y = 0; y < h; y += sq) {
      for (let x = 0; x < w; x += sq) {
        ctx.fillStyle = ((x / sq + y / sq) & 1) === 0 ? '#d7dce3' : '#aeb6c2'
        ctx.fillRect(x, y, sq, sq)
      }
    }
  }
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  return canvas.toDataURL('image/jpeg', 0.85)
}

/** 当前视口快速出图（所见即所得：严格按当前屏幕上看到的画面渲染保存） */
export async function exportCurrentImage(
  kind: 'hd' | 'a4' = 'hd',
  time = 0,
  animationId: string | null = null
): Promise<string> {
  if (!surface) throw new Error('视口还没准备好，请等界面加载完再出图')
  const size = resolutionOf(kind)
  const frame = buildExportFrameWithViewport(size.width, size.height, VIEWPORT_CAMERA_ID, time, animationId)
  const data = await captureImageBytes({
    frame,
    width: size.width,
    height: size.height,
    background: 'scene',
    format: 'png',
    quality: 0.95,
  })
  const defaultName = singleImageFileName({
    projectName: sceneMeta.projectName || sceneMeta.name,
    cameraName: '当前视角',
    format: 'png',
  })
  const result = await window.bimvz.saveImage(data, defaultName, 'png')
  if (!result.ok) {
    if (result.canceled) throw new Error('已取消保存')
    throw new Error(result.error ?? '保存失败：检查目标文件夹是否可写')
  }
  return result.path ?? `${defaultName}.${imageExtension('png')}`
}
