import { detectChineseCrsFromCoords, isGeographicCrs, normalizeCrsString, parseEnuCrs, transformPoint } from './crs'
import { parseMetadataXml, parseTilesetJsonHeader, parseWorldFile } from './parsers'
import type {
  DetectedDjiCandidate,
  DetectedDjiSource,
  DjiScanFileEntry,
  DjiScanInput,
  OsgbGuidanceInfo,
  ParsedMetadataXml,
  ParsedTilesetHeader,
  Vec3,
  WorldFileAffine,
} from './types'

function normalizeRelPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
}

function getDirName(relPath: string): string {
  const idx = relPath.lastIndexOf('/')
  return idx >= 0 ? relPath.slice(0, idx) : ''
}

function getBaseName(relPath: string): string {
  const idx = relPath.lastIndexOf('/')
  return idx >= 0 ? relPath.slice(idx + 1) : relPath
}

function getStem(relPath: string): string {
  const base = getBaseName(relPath)
  const dot = base.lastIndexOf('.')
  return dot >= 0 ? base.slice(0, dot) : base
}

function getExtLower(relPath: string): string {
  const base = getBaseName(relPath)
  const dot = base.lastIndexOf('.')
  return dot >= 0 ? base.slice(dot).toLowerCase() : ''
}

function pathDepth(relPath: string): number {
  if (!relPath) return 0
  return relPath.split('/').length
}

function isInSubtree(relPath: string, dirPrefix: string): boolean {
  if (!dirPrefix) return true
  return relPath === dirPrefix || relPath.startsWith(`${dirPrefix}/`)
}

function isDsmFilename(baseName: string): boolean {
  const lower = baseName.toLowerCase()
  return /(?:^|[_\-.]|gsd)(dsm|dem|elevation|height|terrain)(?:[_\-.]|$)/.test(lower)
}

function dsmNamePriority(baseName: string): number {
  const lower = baseName.toLowerCase()
  if (lower === 'dsm.tif' || lower === 'dsm.tiff') return 30
  if (lower === 'dem.tif' || lower === 'dem.tiff') return 25
  if (/gsddsm/i.test(lower)) return 5
  return 15
}

function isIgnoredTiffFilename(baseName: string): boolean {
  const lower = baseName.toLowerCase()
  if (lower.endsWith('.ovr')) return true
  return /(?:^|[_\-.])(thumbnail|preview|overview|quality|report|mask|alpha)(?:[_\-.]|$)/.test(lower)
}

function domNameScore(baseName: string): number {
  const lower = baseName.toLowerCase()
  if (lower === 'result.tif' || lower === 'result.tiff') return 30
  if (lower.startsWith('result')) return 25
  if (/(?:^|[_\-.])(dom|ortho|orthophoto|mosaic)(?:[_\-.]|$)/.test(lower)) return 20
  return 10
}

function inferCenterFromMetadata(meta: ParsedMetadataXml): [number, number, number] | undefined {
  try {
    if (meta.enuOrigin) {
      return [meta.enuOrigin.lonDeg, meta.enuOrigin.latDeg, meta.enuOrigin.heightM + meta.srsOrigin[2]]
    }
    if (!meta.crs) return undefined
    if (isGeographicCrs(meta.crs)) {
      return [meta.srsOrigin[0], meta.srsOrigin[1], meta.srsOrigin[2]]
    }
    const [lon, lat, h] = transformPoint(
      meta.srsOrigin[0],
      meta.srsOrigin[1],
      meta.srsOrigin[2],
      meta.crs,
      'EPSG:4326',
    )
    if (Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90) {
      return [lon, lat, h]
    }
  } catch {
    // 未知自定义 WKT 时静默降级
  }
  return undefined
}

/** 找出给定目录向上最近的 metadata.xml 相对路径 */
function findNearestMetadataXml(
  startDir: string,
  metadataPaths: readonly string[],
): string | undefined {
  let dir = startDir
  while (true) {
    const target = dir ? `${dir}/metadata.xml` : 'metadata.xml'
    const found = metadataPaths.find((p) => p.toLowerCase() === target.toLowerCase())
    if (found) return found
    if (!dir) break
    const idx = dir.lastIndexOf('/')
    dir = idx >= 0 ? dir.slice(0, idx) : ''
  }
  return undefined
}

/** 推断 OBJ / OSGB 分块目录的逻辑根目录（去掉 Block/Data/Tile_* 层级） */
function inferModelGroupRoot(relPath: string, metadataPaths: readonly string[]): string {
  const dir = getDirName(relPath)
  const nearMeta = findNearestMetadataXml(dir, metadataPaths)
  if (nearMeta) {
    return getDirName(nearMeta)
  }
  const parts = dir ? dir.split('/') : []
  while (parts.length > 0) {
    const last = parts[parts.length - 1]
    if (/^(data|block|blocks|tile[_+\-]?.*|tiles)$/i.test(last)) {
      parts.pop()
    } else {
      break
    }
  }
  return parts.join('/')
}

/**
 * 智能识别大疆智图（DJI Terra）或通用倾斜摄影目录结构，给出傻瓜式导入推荐。
 *
 * 支持两种调用形式：
 * - `classifyDjiFiles({ rootPath, files, textContents })`
 * - `classifyDjiFiles(files, { rootPath, textContents })`
 */
export function classifyDjiFiles(input: DjiScanInput): DetectedDjiSource
export function classifyDjiFiles(
  files: DjiScanFileEntry[],
  options?: { rootPath?: string; textContents?: Record<string, string> },
): DetectedDjiSource
export function classifyDjiFiles(
  inputOrFiles: DjiScanInput | DjiScanFileEntry[],
  options?: { rootPath?: string; textContents?: Record<string, string> },
): DetectedDjiSource {
  const input: DjiScanInput = Array.isArray(inputOrFiles)
    ? {
        rootPath: options?.rootPath ?? '',
        files: inputOrFiles,
        textContents: options?.textContents,
      }
    : inputOrFiles

  const normalizedFiles = input.files.map((f) => ({
    relativePath: normalizeRelPath(f.relativePath),
    sizeBytes: Number.isFinite(f.sizeBytes) && f.sizeBytes > 0 ? f.sizeBytes : 0,
  }))

  const totalSizeBytes = normalizedFiles.reduce((acc, f) => acc + f.sizeBytes, 0)

  // 建立大小写无关的文本查找表
  const textMap = new Map<string, string>()
  if (input.textContents) {
    for (const [k, v] of Object.entries(input.textContents)) {
      textMap.set(normalizeRelPath(k).toLowerCase(), v)
    }
  }
  const getText = (relPath: string | undefined): string | undefined =>
    relPath ? textMap.get(relPath.toLowerCase()) : undefined

  const warnings: string[] = []
  const candidates: DetectedDjiCandidate[] = []

  const metadataPaths = normalizedFiles
    .filter((f) => getBaseName(f.relativePath).toLowerCase() === 'metadata.xml')
    .map((f) => f.relativePath)

  const parsedMetadataCache = new Map<string, ParsedMetadataXml>()
  const getParsedMetadata = (metaRelPath: string | undefined): ParsedMetadataXml | undefined => {
    if (!metaRelPath) return undefined
    const cached = parsedMetadataCache.get(metaRelPath)
    if (cached) return cached
    const xml = getText(metaRelPath)
    if (!xml) return undefined
    try {
      const parsed = parseMetadataXml(xml)
      parsedMetadataCache.set(metaRelPath, parsed)
      return parsed
    } catch {
      warnings.push(`解析 ${metaRelPath} 失败，将回退为手动坐标系设置`)
      return undefined
    }
  }

  // ── 1. 识别 3D Tiles (tileset.json) ─────────────────────────────────
  const allTilesetJsons = normalizedFiles
    .filter((f) => getBaseName(f.relativePath).toLowerCase() === 'tileset.json')
    .sort((a, b) => pathDepth(a.relativePath) - pathDepth(b.relativePath))

  const rootTilesetDirs: string[] = []
  const rootTilesetEntries: typeof allTilesetJsons = []
  for (const entry of allTilesetJsons) {
    const dir = getDirName(entry.relativePath)
    // 若上级目录已经存在根 tileset.json，则跳过子瓦片 tileset.json
    const coveredByParent = rootTilesetDirs.some((parentDir) => isInSubtree(dir, parentDir))
    if (!coveredByParent) {
      rootTilesetDirs.push(dir)
      rootTilesetEntries.push(entry)
    }
  }

  for (const tsEntry of rootTilesetEntries) {
    const dir = getDirName(tsEntry.relativePath)
    const subtreeFiles = normalizedFiles.filter((f) => isInSubtree(f.relativePath, dir))
    const subtreeSize = subtreeFiles.reduce((acc, f) => acc + f.sizeBytes, 0)
    const tileCount = subtreeFiles.filter((f) => {
      const ext = getExtLower(f.relativePath)
      return ext === '.b3dm' || ext === '.glb' || ext === '.cmpt' || ext === '.i3dm' || ext === '.pnts'
    }).length

    let tilesetHeader: ParsedTilesetHeader | undefined
    const rawJson = getText(tsEntry.relativePath)
    if (rawJson) {
      try {
        tilesetHeader = parseTilesetJsonHeader(rawJson)
      } catch {
        warnings.push(`解析 ${tsEntry.relativePath} 头部 JSON 失败`)
      }
    }

    const metaPath = findNearestMetadataXml(dir, metadataPaths)
    const metadata = getParsedMetadata(metaPath)

    const sourceCrs = tilesetHeader?.hasGeoReference
      ? 'EPSG:4978'
      : metadata?.crs || undefined
    const sourceOrigin: Vec3 | undefined = tilesetHeader?.centerEcef ?? metadata?.srsOrigin
    const centerGeographic =
      tilesetHeader?.centerGeographic ?? (metadata ? inferCenterFromMetadata(metadata) : undefined)

    const folderLabel = dir ? dir.split('/').pop()! : '3D Tiles'
    candidates.push({
      format: '3dtiles',
      label: `3D Tiles 实景三维 (${folderLabel})`,
      reason: tilesetHeader?.hasGeoReference
        ? '自带 ECEF 地理参考与流式分块 LOD，最适合几 GB 级实景三维秒开加载'
        : '支持流式分块 LOD 加载，推荐作为大疆智图实景三维首选格式',
      priority: tilesetHeader?.hasGeoReference ? 105 : 100,
      loadable: true,
      entryRelativePath: tsEntry.relativePath,
      metadataRelativePath: metaPath,
      tileCount,
      totalSizeBytes: subtreeSize,
      sourceCrs,
      sourceOrigin,
      centerGeographic,
      metadata,
      tilesetHeader,
    })
  }

  // ── 2. 识别 GeoTIFF DOM + DSM ───────────────────────────────────────
  const tiffFiles = normalizedFiles.filter((f) => {
    const ext = getExtLower(f.relativePath)
    return (ext === '.tif' || ext === '.tiff') && !isIgnoredTiffFilename(getBaseName(f.relativePath))
  })

  const dsmFiles = tiffFiles
    .filter((f) => isDsmFilename(getBaseName(f.relativePath)))
    .sort((a, b) => dsmNamePriority(getBaseName(b.relativePath)) - dsmNamePriority(getBaseName(a.relativePath)))
  const domFiles = tiffFiles
    .filter((f) => !isDsmFilename(getBaseName(f.relativePath)))
    .sort((a, b) => {
      const scoreDiff = domNameScore(getBaseName(b.relativePath)) - domNameScore(getBaseName(a.relativePath))
      if (scoreDiff !== 0) return scoreDiff
      return b.sizeBytes - a.sizeBytes
    })

  const worldFiles = normalizedFiles.filter((f) => {
    const ext = getExtLower(f.relativePath)
    return ext === '.tfw' || ext === '.tifw' || ext === '.jgw' || ext === '.pgw' || ext === '.wld'
  })

  const prjFiles = normalizedFiles.filter((f) => getExtLower(f.relativePath) === '.prj')

  for (const dom of domFiles) {
    const dir = getDirName(dom.relativePath)
    const stem = getStem(dom.relativePath).toLowerCase()

    // 优先匹配同目录最高优先级 DSM（dsm.tif > gsddsm.tif），其次全局唯一 DSM
    const matchedDsm =
      dsmFiles.find((d) => getDirName(d.relativePath) === dir) ??
      (dsmFiles.length === 1 ? dsmFiles[0] : undefined)

    // 匹配同名 .tfw / .wld
    const matchedWf = worldFiles.find(
      (w) => getDirName(w.relativePath) === dir && getStem(w.relativePath).toLowerCase() === stem,
    )

    // 匹配同名 .prj（回退同目录唯一 .prj）
    const dirPrjs = prjFiles.filter((p) => getDirName(p.relativePath) === dir)
    const matchedPrj =
      dirPrjs.find((p) => getStem(p.relativePath).toLowerCase() === stem) ??
      (dirPrjs.length === 1 ? dirPrjs[0] : undefined)

    let worldFile: WorldFileAffine | undefined
    let sourceCrs: string | undefined
    let sourceOrigin: Vec3 | undefined
    let centerGeographic: [number, number, number] | undefined

    // 优先从 .prj WKT 提取精确 CRS（可准确识别 6 位不含带号的 EPSG:4549 等投影或自定义中央子午线）
    const prjText = getText(matchedPrj?.relativePath)
    if (prjText && prjText.trim().length > 0) {
      const normPrj = normalizeCrsString(prjText)
      if (normPrj.length > 0) {
        sourceCrs = normPrj
      }
    }

    const wfText = getText(matchedWf?.relativePath)
    if (wfText) {
      try {
        worldFile = parseWorldFile(wfText)
        sourceOrigin = [worldFile.originX, worldFile.originY, 0]
        if (!sourceCrs) {
          const det = detectChineseCrsFromCoords(worldFile.originX, worldFile.originY)
          if (det.detected && det.suggestedCrs) {
            sourceCrs = det.suggestedCrs
          }
        }
        if (sourceCrs) {
          if (isGeographicCrs(sourceCrs)) {
            centerGeographic = [worldFile.originX, worldFile.originY, 0]
          } else {
            try {
              const [lon, lat] = transformPoint(
                worldFile.originX,
                worldFile.originY,
                0,
                sourceCrs,
                'EPSG:4326',
              )
              if (Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90) {
                centerGeographic = [lon, lat, 0]
              }
            } catch {
              // ignore
            }
          }
        }
      } catch {
        warnings.push(`解析 World File ${matchedWf?.relativePath} 失败`)
      }
    }

    const pairSize = dom.sizeBytes + (matchedDsm?.sizeBytes ?? 0)
    const baseName = getBaseName(dom.relativePath)
    candidates.push({
      format: 'geotiff-dom',
      label: matchedDsm
        ? `GeoTIFF 正射影像 + DSM 地形 (${baseName})`
        : `GeoTIFF 二维正射贴图 (${baseName})`,
      reason: matchedDsm
        ? '已自动配对高程 DSM，可生成带真实地形起伏的高清正射地面底图'
        : '轻量高清正射影像贴图，适合建筑总平与道路场地底图',
      priority: (matchedDsm ? 90 : 80) + Math.min(5, Math.floor(domNameScore(baseName) / 10)),
      loadable: true,
      entryRelativePath: dom.relativePath,
      dsmRelativePath: matchedDsm?.relativePath,
      worldFileRelativePath: matchedWf?.relativePath,
      totalSizeBytes: pairSize,
      sourceCrs,
      sourceOrigin,
      centerGeographic,
      worldFile,
    })
  }

  // ── 3. 识别独立 GLB / glTF 网格（排除已在 3D Tiles 子树内的瓦片）───
  const standaloneGlbFiles = normalizedFiles.filter((f) => {
    const ext = getExtLower(f.relativePath)
    if (ext !== '.glb' && ext !== '.gltf') return false
    return !rootTilesetDirs.some((tsDir) => isInSubtree(f.relativePath, tsDir))
  })

  if (standaloneGlbFiles.length > 0) {
    const glbGroups = new Map<string, DjiScanFileEntry[]>()
    for (const f of standaloneGlbFiles) {
      const root = inferModelGroupRoot(f.relativePath, metadataPaths)
      const list = glbGroups.get(root) ?? []
      list.push(f)
      glbGroups.set(root, list)
    }

    for (const [groupRoot, groupFiles] of glbGroups) {
      const sorted = [...groupFiles].sort((a, b) => b.sizeBytes - a.sizeBytes)
      const entry = sorted[0]
      const metaPath = findNearestMetadataXml(groupRoot, metadataPaths)
      const metadata = getParsedMetadata(metaPath)
      const subtreeSize = normalizedFiles
        .filter((f) => isInSubtree(f.relativePath, groupRoot))
        .reduce((acc, f) => acc + f.sizeBytes, 0)

      candidates.push({
        format: 'glb-mesh',
        label: `GLB/glTF 实景网格 (${getBaseName(entry.relativePath)})`,
        reason: metadata
          ? 'GLB 网格（含 metadata.xml 坐标原点），可直接原生渲染'
          : 'GLB/glTF 网格，可直接渲染（若无地理参考可使用 2 点配准对齐）',
        priority: metadata ? 75 : 70,
        loadable: true,
        entryRelativePath: entry.relativePath,
        metadataRelativePath: metaPath,
        tileCount: groupFiles.length,
        totalSizeBytes: subtreeSize,
        sourceCrs: metadata?.crs || undefined,
        sourceOrigin: metadata?.srsOrigin,
        centerGeographic: metadata ? inferCenterFromMetadata(metadata) : undefined,
        metadata,
      })
    }
  }

  // ── 4. 识别 OBJ + metadata.xml 网格 ─────────────────────────────────
  const objFiles = normalizedFiles.filter((f) => getExtLower(f.relativePath) === '.obj')
  if (objFiles.length > 0) {
    const objGroups = new Map<string, DjiScanFileEntry[]>()
    for (const f of objFiles) {
      const root = inferModelGroupRoot(f.relativePath, metadataPaths)
      const list = objGroups.get(root) ?? []
      list.push(f)
      objGroups.set(root, list)
    }

    for (const [groupRoot, groupFiles] of objGroups) {
      const sorted = [...groupFiles].sort((a, b) => b.sizeBytes - a.sizeBytes)
      const entry = sorted[0]
      const metaPath = findNearestMetadataXml(groupRoot, metadataPaths)
      const metadata = getParsedMetadata(metaPath)
      const subtreeSize = normalizedFiles
        .filter((f) => isInSubtree(f.relativePath, groupRoot))
        .reduce((acc, f) => acc + f.sizeBytes, 0)

      const folderLabel = groupRoot ? groupRoot.split('/').pop()! : getBaseName(entry.relativePath)
      candidates.push({
        format: 'obj-mesh',
        label: `OBJ 倾斜网格 (${folderLabel}${groupFiles.length > 1 ? `, ${groupFiles.length} 块` : ''})`,
        reason: metadata
          ? `已读取 metadata.xml（${metadata.crs || '局部坐标'}），支持自动定位加载`
          : '带贴图 OBJ 三维网格（未发现 metadata.xml，可手动绑定原点或 2 点配准）',
        priority: metadata ? 65 : 60,
        loadable: true,
        entryRelativePath: entry.relativePath,
        metadataRelativePath: metaPath,
        tileCount: groupFiles.length,
        totalSizeBytes: subtreeSize,
        sourceCrs: metadata?.crs || undefined,
        sourceOrigin: metadata?.srsOrigin,
        centerGeographic: metadata ? inferCenterFromMetadata(metadata) : undefined,
        metadata,
      })
    }
  }

  // ── 5. 识别 OSGB 目录并生成友好引导 ─────────────────────────────────
  const osgbFiles = normalizedFiles.filter((f) => getExtLower(f.relativePath) === '.osgb')
  const hasLoadableSibling = candidates.some((c) => c.loadable)
  let osgbGuidance: OsgbGuidanceInfo | undefined

  if (osgbFiles.length > 0) {
    const firstOsgb = osgbFiles[0]
    const groupRoot = inferModelGroupRoot(firstOsgb.relativePath, metadataPaths)
    const metaPath = findNearestMetadataXml(groupRoot, metadataPaths)
    const metadata = getParsedMetadata(metaPath)
    const osgbSize = normalizedFiles
      .filter((f) => isInSubtree(f.relativePath, groupRoot))
      .reduce((acc, f) => acc + f.sizeBytes, 0)

    const crsSummary = metadata?.crs
      ? `（已自动识别源坐标系：${metadata.crs}，原点：[${metadata.srsOrigin.join(', ')}]）`
      : ''

    osgbGuidance = {
      detectedOsgbCount: osgbFiles.length,
      metadataRelativePath: metaPath,
      sourceCrs: metadata?.crs || undefined,
      sourceOrigin: metadata?.srsOrigin,
      hasLoadableSibling,
      message: hasLoadableSibling
        ? `检测到同级目录包含 ${osgbFiles.length} 个 OSGB 瓦片${crsSummary}，已自动为您选用更适合工作台直读的 3D Tiles / GeoTIFF 成果。`
        : `检测到纯 OSGB 倾斜摄影目录（共 ${osgbFiles.length} 个瓦片）${crsSummary}。OSGB 为 OpenSceneGraph 私有二进制格式，建议在大疆智图中直接勾选输出 B3DM (3D Tiles) 或 GeoTIFF 正射影像后重新导入。`,
      steps: hasLoadableSibling
        ? ['直接点击导入推荐的 3D Tiles 或 GeoTIFF 图层即可，无需转换 OSGB。']
        : [
            '在大疆智图（DJI Terra）对应重建任务中打开「三维模型」导出选项；',
            '勾选「B3DM（3D Tiles）」（最推荐，支持几 GB 级流畅分块加载）或勾选二维「GeoTIFF（DOM + DSM）」；',
            '等待输出完成后，直接选择包含 tileset.json 或 result.tif 的成果文件夹导入即可。',
          ],
    }

    candidates.push({
      format: 'osgb-unsupported',
      label: `OSGB 倾斜摄影 (${osgbFiles.length} 个瓦片，需导出 B3DM/DOM)`,
      reason: osgbGuidance.message,
      priority: 0,
      loadable: false,
      entryRelativePath: metaPath ?? firstOsgb.relativePath,
      metadataRelativePath: metaPath,
      tileCount: osgbFiles.length,
      totalSizeBytes: osgbSize,
      sourceCrs: metadata?.crs || undefined,
      sourceOrigin: metadata?.srsOrigin,
      centerGeographic: metadata ? inferCenterFromMetadata(metadata) : undefined,
      metadata,
    })
  }

  // 排序：优先级高优先，其次体量更大优先
  candidates.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority
    return b.totalSizeBytes - a.totalSizeBytes
  })

  const recommended = candidates[0]

  // 汇总元数据（优先采用推荐项，其次任何含坐标信息的候选项）
  const firstWithCrs = candidates.find((c) => Boolean(c.sourceCrs))
  const firstWithOrigin = candidates.find((c) => Boolean(c.sourceOrigin))
  const firstWithCenter = candidates.find((c) => Boolean(c.centerGeographic))

  // 若 ENU 存在且未推导出 centerGeographic，补充推算
  let detectedCenterGeographic = recommended?.centerGeographic ?? firstWithCenter?.centerGeographic
  const detectedCrs = recommended?.sourceCrs ?? firstWithCrs?.sourceCrs
  const detectedOrigin = recommended?.sourceOrigin ?? firstWithOrigin?.sourceOrigin
  if (!detectedCenterGeographic && detectedCrs) {
    const enu = parseEnuCrs(detectedCrs)
    if (enu) {
      detectedCenterGeographic = [enu.lonDeg, enu.latDeg, enu.heightM]
    }
  }

  // 同级可切换格式提示
  const loadableFormats = new Set(candidates.filter((c) => c.loadable).map((c) => c.format))
  const siblingFormatHints: string[] = []
  if (loadableFormats.size > 1 && recommended) {
    const others = candidates
      .filter((c) => c.loadable && c !== recommended)
      .map((c) => c.label)
    if (others.length > 0) {
      siblingFormatHints.push(`同级目录还发现可切换格式：${others.slice(0, 3).join('、')}`)
    }
  }
  if (osgbGuidance?.hasLoadableSibling) {
    siblingFormatHints.push('已自动跳过同级 OSGB 目录，优先使用可直接流式加载的格式')
  }

  // 判断是否为典型大疆智图目录特征
  const isDjiTerraStructure = normalizedFiles.some((f) => {
    const lower = f.relativePath.toLowerCase()
    return (
      /(?:^|\/)(terra_b3dms|terra_objs|terra_osgbs|b3dms|osgbs|objs)\//.test(lower) ||
      /(?:^|\/)map\/result[^/]*\.tiff?$/.test(lower) ||
      /(?:^|\/)data\/tile_/.test(lower) ||
      /(?:^|\/)block\/tile_/.test(lower)
    )
  })

  if (candidates.length === 0) {
    warnings.push('未在所选目录中发现 tileset.json、GeoTIFF (.tif)、OBJ/GLB 或 OSGB 文件')
  } else if (recommended?.loadable && !detectedCrs && !detectedCenterGeographic) {
    warnings.push('未能自动识别源坐标系，导入后可使用「绑定大地原点」或「图上 2 点配准」快速对齐')
  }

  return {
    rootPath: input.rootPath,
    isDjiTerraStructure,
    candidates,
    recommended,
    detectedCrs,
    detectedOrigin,
    detectedCenterGeographic,
    totalSizeBytes,
    siblingFormatHints,
    osgbGuidance,
    warnings,
  }
}
