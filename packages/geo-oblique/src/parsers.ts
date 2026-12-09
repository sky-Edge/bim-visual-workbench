import {
  ecefToGeodetic,
  extractTopLevelEpsgFromWkt,
  geodeticToEcef,
  normalizeCrsString,
  parseEnuCrs,
  transformPointByMatrix4,
} from './crs'
import type {
  Mat4Float64,
  ParsedMetadataXml,
  ParsedTilesetHeader,
  Vec2,
  Vec3,
  WorldFileAffine,
} from './types'

const RAD2DEG = 180 / Math.PI
const EARTH_RADIUS_M = 6378137.0

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

function stripXmlCommentsAndCdata(xml: string): string {
  return xml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
}

function extractXmlTagText(xml: string, tagName: string): string | undefined {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i')
  const m = xml.match(re)
  if (!m) return undefined
  return decodeXmlEntities(m[1]).trim()
}

/**
 * 解析大疆智图（DJI Terra）或 ContextCapture 导出的 `metadata.xml`
 * 提取 `<SRS>`（支持 EPSG:xxxx、ENU:lat,lon、WKT、Proj4）与 `<SRSOrigin>`（x,y,z）。
 */
export function parseMetadataXml(xml: string): ParsedMetadataXml {
  const cleaned = stripXmlCommentsAndCdata(xml)

  const versionMatch = cleaned.match(/<ModelMetadata\b[^>]*\bversion\s*=\s*["']([^"']+)["']/i)
  const version = versionMatch?.[1]

  const srsRaw = extractXmlTagText(cleaned, 'SRS') ?? ''
  const originRaw = extractXmlTagText(cleaned, 'SRSOrigin') ?? '0,0,0'

  // 解析 SRSOrigin: 支持逗号或空白分隔（如 "500000,3350000,0" 或 "0,0,0"）
  const originParts = originRaw
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number)

  const srsOrigin: Vec3 = [
    Number.isFinite(originParts[0]) ? originParts[0] : 0,
    Number.isFinite(originParts[1]) ? originParts[1] : 0,
    Number.isFinite(originParts[2]) ? originParts[2] : 0,
  ]

  let srsKind: ParsedMetadataXml['srsKind'] = 'unknown'
  let crs = srsRaw
  let enuOrigin: ParsedMetadataXml['enuOrigin']

  if (/^EPSG:\d+$/i.test(srsRaw)) {
    srsKind = 'epsg'
    crs = srsRaw.toUpperCase()
  } else {
    const enu = parseEnuCrs(srsRaw)
    if (enu) {
      srsKind = 'enu'
      crs = normalizeCrsString(srsRaw)
      enuOrigin = enu
    } else if (/^\+proj=/i.test(srsRaw)) {
      srsKind = 'proj4'
      crs = srsRaw
    } else if (/^(PROJCS|GEOGCS|PROJCRS|GEOGCRS|COMPD_CS|GEOCCS)\s*\[/i.test(srsRaw)) {
      const topEpsg = extractTopLevelEpsgFromWkt(srsRaw)
      if (topEpsg) {
        srsKind = 'epsg'
        crs = normalizeCrsString(srsRaw)
      } else {
        srsKind = 'wkt'
        crs = srsRaw
      }
    }
  }

  return {
    srsRaw,
    crs,
    srsKind,
    enuOrigin,
    srsOrigin,
    version,
  }
}

/**
 * 解析 ESRI World File（`.tfw` / `.jgw` / `.pgw` / `.wld`）6 参数仿射变换。
 *
 * 行序：
 * 1: A - X 方向像元大小
 * 2: D - 行旋转项
 * 3: B - 列旋转项
 * 4: E - Y 方向像元大小（通常为负）
 * 5: C - 左上角像元中心 X 坐标
 * 6: F - 左上角像元中心 Y 坐标
 */
export function parseWorldFile(text: string): WorldFileAffine {
  const values = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, 6)
    .map(Number)

  if (values.length < 6 || values.some((v) => !Number.isFinite(v))) {
    throw new Error('World File 格式无效：需要至少 6 行合法浮点数 (A, D, B, E, C, F)')
  }

  return {
    pixelSizeX: values[0],
    rotationY: values[1],
    rotationX: values[2],
    pixelSizeY: values[3],
    originX: values[4],
    originY: values[5],
  }
}

/** 使用 World File 仿射参数将像素坐标 (col, row) 映射到大地坐标 [X, Y] */
export function worldFilePixelToGeo(wf: WorldFileAffine, col: number, row: number): Vec2 {
  const x = wf.originX + col * wf.pixelSizeX + row * wf.rotationX
  const y = wf.originY + col * wf.rotationY + row * wf.pixelSizeY
  return [x, y]
}

/** 根据影像宽高与 World File 计算地理包围盒 [minX, minY, maxX, maxY] */
export function computeWorldFileBounds(
  wf: WorldFileAffine,
  widthPx: number,
  heightPx: number,
): [number, number, number, number] {
  // 像元外边界位于 [-0.5, width-0.5] x [-0.5, height-0.5]
  const corners: Vec2[] = [
    worldFilePixelToGeo(wf, -0.5, -0.5),
    worldFilePixelToGeo(wf, widthPx - 0.5, -0.5),
    worldFilePixelToGeo(wf, -0.5, heightPx - 0.5),
    worldFilePixelToGeo(wf, widthPx - 0.5, heightPx - 0.5),
  ]
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [cx, cy] of corners) {
    if (cx < minX) minX = cx
    if (cy < minY) minY = cy
    if (cx > maxX) maxX = cx
    if (cy > maxY) maxY = cy
  }
  return [minX, minY, maxX, maxY]
}

function isFiniteNumberArray(arr: unknown, length: number): arr is number[] {
  return (
    Array.isArray(arr) &&
    arr.length === length &&
    arr.every((v) => typeof v === 'number' && Number.isFinite(v))
  )
}

/**
 * 解析 3D Tiles `tileset.json` 头部信息：
 * 提取 `asset`、`root.transform`、`root.boundingVolume`（region/box/sphere），
 * 推算地理中心 `(lonDeg, latDeg, heightM)`、ECEF 中心及是否自带地理参考。
 */
export function parseTilesetJsonHeader(jsonOrText: string | Record<string, unknown>): ParsedTilesetHeader {
  const data: Record<string, unknown> =
    typeof jsonOrText === 'string' ? (JSON.parse(jsonOrText) as Record<string, unknown>) : jsonOrText

  const asset = (data.asset ?? {}) as Record<string, unknown>
  const root = (data.root ?? {}) as Record<string, unknown>
  const bv = (root.boundingVolume ?? {}) as Record<string, unknown>

  const assetVersion = typeof asset.version === 'string' ? asset.version : undefined
  const tilesetVersion = typeof asset.tilesetVersion === 'string' ? asset.tilesetVersion : undefined
  const geometricError =
    typeof data.geometricError === 'number' && Number.isFinite(data.geometricError)
      ? data.geometricError
      : typeof root.geometricError === 'number' && Number.isFinite(root.geometricError)
        ? root.geometricError
        : undefined

  let rootTransform: Mat4Float64 | undefined
  if (isFiniteNumberArray(root.transform, 16)) {
    rootTransform = [...root.transform] as Mat4Float64
  }

  let boundingVolumeType: ParsedTilesetHeader['boundingVolumeType']
  let region: ParsedTilesetHeader['region']
  let box: number[] | undefined
  let sphere: [number, number, number, number] | undefined

  let centerEcef: Vec3 | undefined
  let centerGeographic: [number, number, number] | undefined
  let hasGeoReference = false
  let estimatedExtentM: number | undefined

  if (isFiniteNumberArray(bv.region, 6)) {
    boundingVolumeType = 'region'
    region = [bv.region[0], bv.region[1], bv.region[2], bv.region[3], bv.region[4], bv.region[5]]
    const [west, south, east, north, minH, maxH] = region
    const lonDeg = ((west + east) * 0.5) * RAD2DEG
    const latDeg = ((south + north) * 0.5) * RAD2DEG
    const heightM = (minH + maxH) * 0.5
    centerGeographic = [lonDeg, latDeg, heightM]
    centerEcef = geodeticToEcef(lonDeg, latDeg, heightM)
    hasGeoReference = true

    const latSpanM = Math.abs(north - south) * EARTH_RADIUS_M
    const lonSpanM = Math.abs(east - west) * EARTH_RADIUS_M * Math.cos((south + north) * 0.5)
    estimatedExtentM = Math.max(latSpanM, lonSpanM)
  } else if (isFiniteNumberArray(bv.box, 12)) {
    boundingVolumeType = 'box'
    box = [...bv.box]
    const localCenter: Vec3 = [box[0], box[1], box[2]]
    const candidateEcef = rootTransform
      ? transformPointByMatrix4(rootTransform, localCenter[0], localCenter[1], localCenter[2])
      : localCenter

    // 计算盒体三个半轴在变换后的水平跨度估算
    const scaleX = rootTransform ? Math.hypot(rootTransform[0], rootTransform[1], rootTransform[2]) : 1
    const scaleY = rootTransform ? Math.hypot(rootTransform[4], rootTransform[5], rootTransform[6]) : 1
    const scaleZ = rootTransform ? Math.hypot(rootTransform[8], rootTransform[9], rootTransform[10]) : 1
    const ax1 = Math.hypot(box[3] * scaleX, box[4] * scaleY, box[5] * scaleZ) * 2
    const ax2 = Math.hypot(box[6] * scaleX, box[7] * scaleY, box[8] * scaleZ) * 2
    const ax3 = Math.hypot(box[9] * scaleX, box[10] * scaleY, box[11] * scaleZ) * 2
    estimatedExtentM = Math.max(ax1, ax2, ax3)

    // 地球半径约 6.37e6 m，> 1e6 m 说明处于地心 ECEF 坐标系中
    if (Math.hypot(candidateEcef[0], candidateEcef[1], candidateEcef[2]) > 1_000_000) {
      centerEcef = candidateEcef
      centerGeographic = ecefToGeodetic(candidateEcef[0], candidateEcef[1], candidateEcef[2])
      hasGeoReference = true
    }
  } else if (isFiniteNumberArray(bv.sphere, 4)) {
    boundingVolumeType = 'sphere'
    sphere = [bv.sphere[0], bv.sphere[1], bv.sphere[2], bv.sphere[3]]
    const localCenter: Vec3 = [sphere[0], sphere[1], sphere[2]]
    const candidateEcef = rootTransform
      ? transformPointByMatrix4(rootTransform, localCenter[0], localCenter[1], localCenter[2])
      : localCenter

    const scale = rootTransform
      ? Math.max(
          Math.hypot(rootTransform[0], rootTransform[1], rootTransform[2]),
          Math.hypot(rootTransform[4], rootTransform[5], rootTransform[6]),
          Math.hypot(rootTransform[8], rootTransform[9], rootTransform[10]),
        )
      : 1
    estimatedExtentM = sphere[3] * 2 * scale

    if (Math.hypot(candidateEcef[0], candidateEcef[1], candidateEcef[2]) > 1_000_000) {
      centerEcef = candidateEcef
      centerGeographic = ecefToGeodetic(candidateEcef[0], candidateEcef[1], candidateEcef[2])
      hasGeoReference = true
    }
  } else if (rootTransform) {
    const candidateEcef: Vec3 = [rootTransform[12], rootTransform[13], rootTransform[14]]
    if (Math.hypot(candidateEcef[0], candidateEcef[1], candidateEcef[2]) > 1_000_000) {
      centerEcef = candidateEcef
      centerGeographic = ecefToGeodetic(candidateEcef[0], candidateEcef[1], candidateEcef[2])
      hasGeoReference = true
    }
  }

  return {
    assetVersion,
    tilesetVersion,
    geometricError,
    rootTransform,
    boundingVolumeType,
    region,
    box,
    sphere,
    centerGeographic,
    centerEcef,
    hasGeoReference,
    estimatedExtentM,
  }
}
