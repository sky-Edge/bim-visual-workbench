import { BrowserWindow, dialog, ipcMain } from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { buildPptx, type PptSlideSpec } from '@bimvz/render-export'

export interface PptSaveResult {
  ok: boolean
  path?: string
  canceled?: boolean
  error?: string
}

function defaultPptxPath(): string {
  return join(process.cwd(), 'BIM汇报.pptx')
}

async function savePptx(
  getWindow: () => BrowserWindow | null,
  slides: PptSlideSpec[],
  defaultName?: string
): Promise<PptSaveResult> {
  const win = getWindow()
  const options: Electron.SaveDialogOptions = {
    title: '导出 PPT',
    defaultPath: defaultName || defaultPptxPath(),
    filters: [{ name: 'PowerPoint 演示文稿', extensions: ['pptx'] }],
    properties: ['createDirectory', 'showOverwriteConfirmation'],
  }
  try {
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    const bytes = await buildPptx(slides)
    await mkdir(dirname(result.filePath), { recursive: true })
    await writeFile(result.filePath, bytes)
    return { ok: true, path: result.filePath }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

export function registerPptIpc(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('ppt:save', (_event, slides: PptSlideSpec[], defaultName?: string) =>
    savePptx(getWindow, slides, defaultName)
  )
}
