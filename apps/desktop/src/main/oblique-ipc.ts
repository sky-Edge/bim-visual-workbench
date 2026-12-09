import { BrowserWindow, dialog, ipcMain } from 'electron'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import {
  classifyDjiFiles,
  type DetectedDjiSource,
  type DjiScanFileEntry,
  type ObliqueFormat,
} from '@bimvz/geo-oblique'
import { authorizeObliqueRoot, buildObliqueUrl, isPathInsideRoot } from './geo-protocol'

const MAX_SCAN_DEPTH = 4
const MAX_SCAN_FILES = 5000
const MAX_META_READ_BYTES = 5 * 1024 * 1024 // 5 MB
const MAX_TILESET_META_FILES = 12
const MAX_MESH_URLS = 256

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.svn',
  '$recycle.bin',
  'system volume information',
  '__pycache__',
  '.vscode',
  '.idea',
])

const TEXT_META_EXTS = new Set(['.prj', '.tfw', '.jgw', '.pgw'])

export interface ObliquePickDirResult {
  ok: boolean
  path?: string
  canceled?: boolean
  error?: string
}

export interface ObliquePickFilesResult {
  ok: boolean
  paths?: string[]
  canceled?: boolean
  error?: string
}

export interface ObliqueScanResult {
  ok: boolean
  source?: DetectedDjiSource
  rootToken?: string
  rootDir?: string
  metaTexts?: Record<string, string>
  error?: string
}

export interface ObliqueResolveRequest {
  sourceRootPath?: string
  entryFilePath: string
  dsmFilePath?: string
  metadataPath?: string
  relativeEntryPath?: string
  relativeDsmPath?: string
  sceneFilePath?: string
  format?: ObliqueFormat
}

export interface ObliqueResolveResult {
  ok: boolean
  token?: string
  rootDir?: string
  entryFilePath?: string
  dsmFilePath?: string
  metadataPath?: string
  entryUrl?: string
  dsmUrl?: string
  worldFileText?: string
  prjText?: string
  metadataXmlText?: string
  meshUrls?: string[]
  missingPath?: string
  error?: string
}

async function fileExists(p: string): Promise<boolean> {
  try {
    const s = await stat(p)
    return s.isFile()
  } catch {
    return false
  }
}

async function dirExists(p: string): Promise<boolean> {
  try {
    const s = await stat(p)
    return s.isDirectory()
  } catch {
    return false
  }
}

async function readSmallText(filePath: string): Promise<string | undefined> {
  try {
    const s = await stat(filePath)
    if (!s.isFile() || s.size > MAX_META_READ_BYTES) return undefined
    return await readFile(filePath, 'utf8')
  } catch {
    return undefined
  }
}

/**
 * 传入文件时自动决定扫描根目录：
 * 若文件位于典型的子块目录（如 Data / Block / tiles）且上级存在 metadata.xml 或 tileset.json，
 * 则自动上提一层，确保完整识别大疆智图元数据。
 */
async function resolveScanRoot(inputPath: string): Promise<string> {
  const abs = resolve(inputPath)
  const s = await stat(abs)
  if (s.isDirectory()) return abs

  const parent = dirname(abs)
  const parentName = basename(parent).toLowerCase()
  const grandParent = dirname(parent)
  if (
    grandParent &&
    grandParent !== parent &&
    (parentName === 'data' || parentName === 'block' || parentName === 'tiles' || parentName === 'models')
  ) {
    if (
      (await fileExists(join(grandParent, 'metadata.xml'))) ||
      (await fileExists(join(grandParent, 'tileset.json')))
    ) {
      return grandParent
    }
  }
  return parent
}

async function scanDirectoryTree(
  rootDir: string,
): Promise<{ files: DjiScanFileEntry[]; metaTexts: Record<string, string> }> {
  const files: DjiScanFileEntry[] = []
  const metaTexts: Record<string, string> = {}

  interface QueueItem {
    absDir: string
    relDir: string
    depth: number
  }

  const queue: QueueItem[] = [{ absDir: rootDir, relDir: '', depth: 0 }]
  const tilesetCandidates: Array<{ relPath: string; absPath: string; depth: number; size: number }> = []

  while (queue.length > 0 && files.length < MAX_SCAN_FILES) {
    const current = queue.shift()!
    let entries
    try {
      entries = await readdir(current.absDir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries) {
      if (files.length >= MAX_SCAN_FILES) break
      const name = entry.name
      const lower = name.toLowerCase()
      const absChild = join(current.absDir, name)
      const relChild = current.relDir ? `${current.relDir}/${name}` : name

      if (entry.isDirectory()) {
        if (current.depth < MAX_SCAN_DEPTH && !SKIP_DIRS.has(lower)) {
          queue.push({ absDir: absChild, relDir: relChild, depth: current.depth + 1 })
        }
        continue
      }

      if (!entry.isFile()) continue

      let sizeBytes = 0
      try {
        const st = await stat(absChild)
        sizeBytes = st.size
      } catch {
        continue
      }

      files.push({ relativePath: relChild, sizeBytes })

      const ext = extname(lower)
      if (lower === 'metadata.xml' || TEXT_META_EXTS.has(ext)) {
        if (sizeBytes <= MAX_META_READ_BYTES) {
          const text = await readSmallText(absChild)
          if (text !== undefined) {
            metaTexts[relChild] = text
          }
        }
      } else if (lower === 'tileset.json' && sizeBytes <= MAX_META_READ_BYTES) {
        tilesetCandidates.push({
          relPath: relChild,
          absPath: absChild,
          depth: current.depth,
          size: sizeBytes,
        })
      }
    }
  }

  // 按深度升序仅读取最顶层若干 tileset.json，避免海量分块子瓦片拖慢扫描
  tilesetCandidates.sort((a, b) => a.depth - b.depth || a.relPath.length - b.relPath.length)
  for (const item of tilesetCandidates.slice(0, MAX_TILESET_META_FILES)) {
    const text = await readSmallText(item.absPath)
    if (text !== undefined) {
      metaTexts[item.relPath] = text
    }
  }

  return { files, metaTexts }
}

/** 计算多个文件路径的公共父目录（跨盘符时退回首个文件所在目录） */
function commonAncestorDir(paths: string[]): string {
  const dirs = paths.map((p) => resolve(dirname(p)))
  if (dirs.length === 0) return resolve('.')
  if (dirs.length === 1) return dirs[0]

  let current = dirs[0]
  for (let i = 1; i < dirs.length; i++) {
    const target = dirs[i]
    while (!isPathInsideRoot(current, target)) {
      const parent = dirname(current)
      if (parent === current) {
        // 跨盘符，无法合并，退回主入口所在目录
        return dirs[0]
      }
      current = parent
    }
  }
  return current
}

async function findSiblingWorldFileText(entryFilePath: string): Promise<string | undefined> {
  const dir = dirname(entryFilePath)
  const ext = extname(entryFilePath)
  const stem = basename(entryFilePath, ext)
  const candidates = [
    join(dir, `${stem}.tfw`),
    join(dir, `${stem}.TFW`),
    join(dir, `${stem}.tifw`),
    join(dir, `${stem}.jgw`),
    join(dir, `${stem}.pgw`),
  ]
  for (const c of candidates) {
    const text = await readSmallText(c)
    if (text !== undefined) return text
  }
  // 兜底：若同目录存在唯一 .tfw 文件也一并读取
  try {
    const names = await readdir(dir)
    const tfws = names.filter((n) => /\.(tfw|jgw|pgw)$/i.test(n))
    if (tfws.length === 1) {
      return await readSmallText(join(dir, tfws[0]))
    }
  } catch {
    // ignore
  }
  return undefined
}

async function findSiblingPrjText(entryFilePath: string): Promise<string | undefined> {
  const dir = dirname(entryFilePath)
  const ext = extname(entryFilePath)
  const stem = basename(entryFilePath, ext)
  const candidates = [join(dir, `${stem}.prj`), join(dir, `${stem}.PRJ`)]
  for (const c of candidates) {
    const text = await readSmallText(c)
    if (text !== undefined && text.trim().length > 0) return text
  }
  try {
    const names = await readdir(dir)
    const prjs = names.filter((n) => /\.prj$/i.test(n))
    if (prjs.length === 1) {
      const text = await readSmallText(join(dir, prjs[0]))
      if (text !== undefined && text.trim().length > 0) return text
    }
  } catch {
    // ignore
  }
  return undefined
}

async function findMetadataXml(
  explicitPath: string | undefined,
  entryFilePath: string,
  rootDir: string,
): Promise<{ path?: string; text?: string }> {
  const candidates: string[] = []
  if (explicitPath) candidates.push(resolve(explicitPath))
  const entryDir = dirname(entryFilePath)
  candidates.push(join(entryDir, 'metadata.xml'))
  candidates.push(join(dirname(entryDir), 'metadata.xml'))
  candidates.push(join(rootDir, 'metadata.xml'))

  const seen = new Set<string>()
  for (const c of candidates) {
    const key = process.platform === 'win32' ? c.toLowerCase() : c
    if (seen.has(key)) continue
    seen.add(key)
    const text = await readSmallText(c)
    if (text !== undefined) {
      return { path: c, text }
    }
  }
  return {}
}

async function collectSiblingMeshUrls(
  entryFilePath: string,
  rootDir: string,
  token: string,
  format?: ObliqueFormat,
): Promise<string[] | undefined> {
  const ext = extname(entryFilePath).toLowerCase()
  const targetExts =
    format === 'obj-mesh' || ext === '.obj'
      ? new Set(['.obj'])
      : format === 'glb-mesh' || ext === '.glb' || ext === '.gltf'
        ? new Set(['.glb', '.gltf'])
        : null
  if (!targetExts) return undefined

  const entryDir = dirname(entryFilePath)
  const urls: string[] = []
  const queue: Array<{ dir: string; depth: number }> = [{ dir: entryDir, depth: 0 }]

  while (queue.length > 0 && urls.length < MAX_MESH_URLS) {
    const cur = queue.shift()!
    let entries
    try {
      entries = await readdir(cur.dir, { withFileTypes: true })
    } catch {
      continue
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const e of entries) {
      if (urls.length >= MAX_MESH_URLS) break
      const abs = join(cur.dir, e.name)
      if (e.isDirectory()) {
        if (cur.depth < 1 && !SKIP_DIRS.has(e.name.toLowerCase())) {
          queue.push({ dir: abs, depth: cur.depth + 1 })
        }
        continue
      }
      if (!e.isFile()) continue
      if (!targetExts.has(extname(e.name).toLowerCase())) continue
      if (!isPathInsideRoot(rootDir, abs)) continue
      const rel = relative(rootDir, abs)
      urls.push(buildObliqueUrl(token, rel))
    }
  }

  return urls.length > 0 ? urls : undefined
}

async function resolveWithFallback(
  absPath: string | undefined,
  relPath: string | undefined,
  sceneFilePath: string | undefined,
): Promise<string | undefined> {
  if (absPath && (await fileExists(absPath))) {
    return resolve(absPath)
  }
  if (relPath && sceneFilePath) {
    const candidate = isAbsolute(relPath) ? resolve(relPath) : resolve(dirname(sceneFilePath), relPath)
    if (await fileExists(candidate)) {
      return candidate
    }
  }
  return undefined
}

export function registerObliqueIpc(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('oblique:pick-directory', async (): Promise<ObliquePickDirResult> => {
    const win = getWindow()
    const options: Electron.OpenDialogOptions = {
      title: '选择大疆倾斜摄影 / 实景三维成果目录',
      properties: ['openDirectory'],
    }
    try {
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true }
      return { ok: true, path: result.filePaths[0] }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })

  ipcMain.handle('oblique:pick-files', async (): Promise<ObliquePickFilesResult> => {
    const win = getWindow()
    const options: Electron.OpenDialogOptions = {
      title: '选择倾斜摄影入口或正射影像文件',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: '大疆倾斜摄影 / 地面影像 (tileset.json / GeoTIFF / GLB / OBJ / metadata.xml)',
          extensions: ['json', 'tif', 'tiff', 'glb', 'gltf', 'obj', 'xml'],
        },
        { name: '3D Tiles (tileset.json)', extensions: ['json'] },
        { name: '正射影像 / 高程 (GeoTIFF)', extensions: ['tif', 'tiff'] },
        { name: '实景三维网格 (GLB / GLTF / OBJ)', extensions: ['glb', 'gltf', 'obj'] },
        { name: '大疆元数据 (metadata.xml)', extensions: ['xml'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    }
    try {
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (result.canceled || result.filePaths.length === 0) return { ok: false, canceled: true }
      return { ok: true, paths: result.filePaths }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })

  ipcMain.handle('oblique:scan-source', async (_event, inputPath: string): Promise<ObliqueScanResult> => {
    if (!inputPath || typeof inputPath !== 'string') {
      return { ok: false, error: '未提供有效的目录或文件路径' }
    }
    try {
      const rootDir = await resolveScanRoot(inputPath)
      const { files, metaTexts } = await scanDirectoryTree(rootDir)
      const source = classifyDjiFiles({
        rootPath: rootDir,
        files,
        textContents: metaTexts,
      })
      const { token } = authorizeObliqueRoot(rootDir)
      return {
        ok: true,
        source,
        rootToken: token,
        rootDir,
        metaTexts,
      }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })

  ipcMain.handle(
    'oblique:resolve-and-authorize',
    async (_event, req: ObliqueResolveRequest): Promise<ObliqueResolveResult> => {
      try {
        const resolvedEntry = await resolveWithFallback(
          req.entryFilePath,
          req.relativeEntryPath,
          req.sceneFilePath,
        )
        if (!resolvedEntry) {
          return {
            ok: false,
            missingPath: req.entryFilePath || req.relativeEntryPath || '(未知路径)',
            error: '磁盘上找不到倾斜摄影入口文件，可能已被移动或删除',
          }
        }

        const resolvedDsm = await resolveWithFallback(
          req.dsmFilePath,
          req.relativeDsmPath,
          req.sceneFilePath,
        )

        const pathsToCover = [resolvedEntry]
        if (resolvedDsm) pathsToCover.push(resolvedDsm)

        let effectiveRoot = commonAncestorDir(pathsToCover)
        if (req.sourceRootPath && (await dirExists(req.sourceRootPath))) {
          const candidateRoot = resolve(req.sourceRootPath)
          if (pathsToCover.every((p) => isPathInsideRoot(candidateRoot, p))) {
            effectiveRoot = candidateRoot
          }
        }

        const { token, rootDir } = authorizeObliqueRoot(effectiveRoot)
        const entryRel = relative(rootDir, resolvedEntry)
        const entryUrl = buildObliqueUrl(token, entryRel)
        const dsmUrl =
          resolvedDsm && isPathInsideRoot(rootDir, resolvedDsm)
            ? buildObliqueUrl(token, relative(rootDir, resolvedDsm))
            : undefined

        const worldFileText = await findSiblingWorldFileText(resolvedEntry)
        const prjText = await findSiblingPrjText(resolvedEntry)
        const meta = await findMetadataXml(req.metadataPath, resolvedEntry, rootDir)
        const meshUrls = await collectSiblingMeshUrls(resolvedEntry, rootDir, token, req.format)

        return {
          ok: true,
          token,
          rootDir,
          entryFilePath: resolvedEntry,
          ...(resolvedDsm ? { dsmFilePath: resolvedDsm } : {}),
          ...(meta.path ? { metadataPath: meta.path } : {}),
          entryUrl,
          ...(dsmUrl ? { dsmUrl } : {}),
          ...(worldFileText ? { worldFileText } : {}),
          ...(prjText ? { prjText } : {}),
          ...(meta.text ? { metadataXmlText: meta.text } : {}),
          ...(meshUrls ? { meshUrls } : {}),
        }
      } catch (e) {
        return { ok: false, error: (e as Error).message }
      }
    },
  )
}
