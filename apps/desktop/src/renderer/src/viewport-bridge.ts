import type { CaptureSize, ViewportSurface } from '@bimvz/viewport'
import { captureSizeFor } from '@bimvz/viewport'

/** Viewport 组件挂载时把 surface 交出来，供工具栏出图 */
let surface: ViewportSurface | null = null

export function bindSurface(next: ViewportSurface | null): void {
  surface = next
}

/** 当前机位出 PNG（离屏渲染与视口共用同一个适配器） */
export async function exportCurrentImage(
  kind: 'hd' | 'a4' = 'hd',
  save: typeof window.bimvz.savePng = window.bimvz.savePng
): Promise<string> {
  if (!surface) throw new Error('视口还没准备好，请等界面加载完再出图')

  const size = captureSizeFor(kind)
  if (size === 'viewport') throw new Error('出图尺寸无效')

  const bitmap = await surface.capture(size as CaptureSize)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建 2D 画布：显卡驱动或浏览器环境不支持')
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('PNG 编码失败：请重试，或换更小的出图尺寸')

  const data = await blob.arrayBuffer()
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace('T', '_')
    .slice(0, 15)
  const defaultName = `BIM出图_${kind.toUpperCase()}_${stamp}.png`
  const result = await save(data, defaultName)
  if (!result.ok) {
    if (result.canceled) throw new Error('已取消保存')
    throw new Error(result.error ?? '保存失败：检查目标文件夹是否可写')
  }
  return result.path ?? defaultName
}
