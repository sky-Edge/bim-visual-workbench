/**
 * C8 工程图框与 PDF 封装（纯函数，无 DOM / Electron / 第三方依赖）。
 *
 * 支持国标横向图幅 A1 / A3 / A4，计算外框、内框、绘图区与右下角标题栏布局；
 * 并提供将带图框 JPEG 字节直接封装为标准 PDF 1.4 文档的能力，打开即按实际毫米尺寸打印。
 */

export type SheetSizeId = 'A1' | 'A3' | 'A4'

export interface SheetSpec {
  id: SheetSizeId
  label: string
  /** 纸张宽（毫米，横向） */
  widthMm: number
  /** 纸张高（毫米，横向） */
  heightMm: number
  /** 推荐导出像素宽（清晰可读且不爆显存） */
  widthPx: number
  /** 推荐导出像素高 */
  heightPx: number
}

export const SHEET_SPECS: readonly SheetSpec[] = [
  { id: 'A4', label: 'A4 横向 · 297×210 mm', widthMm: 297, heightMm: 210, widthPx: 2480, heightPx: 1754 },
  { id: 'A3', label: 'A3 横向 · 420×297 mm', widthMm: 420, heightMm: 297, widthPx: 2970, heightPx: 2100 },
  { id: 'A1', label: 'A1 横向 · 841×594 mm', widthMm: 841, heightMm: 594, widthPx: 3508, heightPx: 2478 },
]

export function sheetSpecOf(id: SheetSizeId): SheetSpec {
  return SHEET_SPECS.find((s) => s.id === id) ?? SHEET_SPECS[0]!
}

export interface SheetTitleInfo {
  projectName: string
  drawingTitle: string
  drawingNo: string
  scaleText: string
  dateText: string
  sheetSize: SheetSizeId
}

export interface RectPx {
  x: number
  y: number
  w: number
  h: number
}

export interface SheetLayout {
  width: number
  height: number
  /** 外边框 */
  outer: RectPx
  /** 内图框（左侧留装订边） */
  inner: RectPx
  /** 三维渲染画面区域 */
  viewport: RectPx
  /** 右下角工程标题栏 */
  titleBlock: RectPx
}

/** 计算工程图框像素布局：左侧留 2.8% 装订边，其余留 1.4% 边距，右下角放标题栏 */
export function computeSheetLayout(widthPx: number, heightPx: number): SheetLayout {
  const w = Math.max(400, Math.round(widthPx))
  const h = Math.max(300, Math.round(heightPx))
  const m = Math.round(Math.min(w, h) * 0.015)
  const bindLeft = Math.round(w * 0.028)
  const innerPad = Math.max(6, Math.round(m * 0.5))

  const outer: RectPx = { x: m, y: m, w: w - m * 2, h: h - m * 2 }
  const inner: RectPx = {
    x: outer.x + bindLeft,
    y: outer.y + innerPad,
    w: outer.w - bindLeft - innerPad,
    h: outer.h - innerPad * 2,
  }
  const tbW = Math.round(inner.w * 0.28)
  const tbH = Math.round(inner.h * 0.14)
  const titleBlock: RectPx = {
    x: inner.x + inner.w - tbW,
    y: inner.y + inner.h - tbH,
    w: tbW,
    h: tbH,
  }
  const viewport: RectPx = {
    x: inner.x + innerPad,
    y: inner.y + innerPad,
    w: inner.w - innerPad * 2,
    h: inner.h - innerPad * 2,
  }
  return { width: w, height: h, outer, inner, viewport, titleBlock }
}

/** 毫米转 PDF 点（1 inch = 25.4 mm = 72 pt） */
export function mmToPdfPoints(mm: number): number {
  return Math.round(((mm * 72) / 25.4) * 100) / 100
}

/**
 * 将一张 JPEG 图像字节封装为标准单页 PDF 1.4 文档（/DCTDecode）。
 * 零外部依赖；页尺寸按工程图幅毫米数精确写入 MediaBox，打印即 1:1 满版。
 */
export function wrapJpegAsPdf(
  jpegBytes: Uint8Array,
  imageWidthPx: number,
  imageHeightPx: number,
  pageWidthMm: number,
  pageHeightMm: number
): Uint8Array {
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    throw new Error('PDF 封装失败：输入不是有效的 JPEG 图像数据')
  }
  const pageW = mmToPdfPoints(pageWidthMm)
  const pageH = mmToPdfPoints(pageHeightMm)

  const enc = new TextEncoder()
  const chunks: Uint8Array[] = []
  let offset = 0
  const pushStr = (s: string): void => {
    const b = enc.encode(s)
    chunks.push(b)
    offset += b.length
  }
  const pushBytes = (b: Uint8Array): void => {
    chunks.push(b)
    offset += b.length
  }

  // PDF 头部（含二进制注释行，确保按二进制传输）
  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')

  const offsets: number[] = [0]

  // 1 0 obj: Catalog
  offsets.push(offset)
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')

  // 2 0 obj: Pages
  offsets.push(offset)
  pushStr('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n')

  // 3 0 obj: Page
  offsets.push(offset)
  pushStr(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  )

  // 4 0 obj: JPEG Image XObject
  offsets.push(offset)
  pushStr(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${Math.round(imageWidthPx)} /Height ${Math.round(
      imageHeightPx
    )} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  )
  pushBytes(jpegBytes)
  pushStr('\nendstream\nendobj\n')

  // 5 0 obj: Page Content Stream（满页铺图）
  const content = `q\n${pageW} 0 0 ${pageH} 0 0 cm\n/Im0 Do\nQ\n`
  const contentBytes = enc.encode(content)
  offsets.push(offset)
  pushStr(`5 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`)
  pushBytes(contentBytes)
  pushStr('endstream\nendobj\n')

  // xref 交叉引用表
  const xrefStart = offset
  pushStr(`xref\n0 ${offsets.length}\n`)
  pushStr('0000000000 65535 f \n')
  for (let i = 1; i < offsets.length; i++) {
    pushStr(`${String(offsets[i]!).padStart(10, '0')} 00000 n \n`)
  }
  pushStr(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`)

  const total = chunks.reduce((sum, c) => sum + c.length, 0)
  const out = new Uint8Array(total)
  let cursor = 0
  for (const c of chunks) {
    out.set(c, cursor)
    cursor += c.length
  }
  return out
}
