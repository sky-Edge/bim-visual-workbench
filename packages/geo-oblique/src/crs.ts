import proj4 from 'proj4'
import { estimateGeoidUndulationChina } from './geoid'
import type {
  CrsDetectionResult,
  CrsPreset,
  GeoOriginConfig,
  HeightDatum,
  Mat4Float64,
  Vec2,
  Vec3,
} from './types'

const DEG2RAD = Math.PI / 180
const RAD2DEG = 180 / Math.PI

// WGS84 / CGCS2000 椭球常量（CGCS2000 与 WGS84 扁率差在地球表面 < 0.1 mm）
const WGS84_A = 6378137.0
const WGS84_F = 1 / 298.257223563
const WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F

/** 坐标系转换可选参数 */
export interface CoordinateTransformOptions {
  /** 源数据高程基准；省略时对 ECEF/EPSG:4979 自动视为 'ellipsoidal'，其余视为与 geoOrigin 一致 */
  sourceHeightDatum?: HeightDatum
  /** 目标数据高程基准（仅 sceneLocalToProjected 使用） */
  targetHeightDatum?: HeightDatum
  /** 是否启用中国区 EGM96 大地水准面高程补偿（默认 true） */
  applyGeoidCompensation?: boolean
  /** 显式覆盖大地水准面高 N（米） */
  geoidOffsetM?: number
}

/** 局部米制模型到场景局部的偏移与变换结果 */
export interface LocalMetersToSceneResult {
  /** 源模型局部原点 (0,0,0) 在场景局部 Y-up 下的位置 [x, y, z] */
  offset: Vec3
  /** 源网格相对场景局部的绕 +Y 旋转角（度，含子午线收敛角与 northRotationDeg） */
  rotationDeg: number
  /** 16 元素 Float64 列主序矩阵：将源局部 Z-up (E, N, Up) 映射到场景局部 Y-up (X, Y, Z) */
  matrix: Mat4Float64
  /** 实际应用的高程大地水准面补偿量（米） */
  geoidOffsetAppliedM: number
}

// ── 内置中国常用坐标系注册表 ──────────────────────────────────────────

const CRS_REGISTRY = new Map<string, string>()
const CRS_PRESETS_LIST: CrsPreset[] = []

function registerCrs(code: string, def: string, preset?: Omit<CrsPreset, 'code' | 'proj4Def'>): void {
  const upper = code.toUpperCase()
  CRS_REGISTRY.set(upper, def)
  proj4.defs(upper, def)
  if (preset) {
    CRS_PRESETS_LIST.push({
      code: upper,
      proj4Def: def,
      ...preset,
    })
  }
}

let initialized = false

/** 确保内置中国常用坐标系注册表已初始化（幂等） */
export function ensureChineseCrsRegistered(): void {
  if (initialized) return
  initialized = true

  // 地理与地心常用坐标系
  registerCrs(
    'EPSG:4326',
    '+proj=longlat +datum=WGS84 +no_defs',
    { name: 'WGS 84 地理坐标系 (经纬度)', group: 'geographic' },
  )
  registerCrs(
    'EPSG:4979',
    '+proj=longlat +datum=WGS84 +no_defs',
    { name: 'WGS 84 3D 地理坐标系 (经纬度+椭球高)', group: 'geographic' },
  )
  registerCrs(
    'EPSG:4490',
    '+proj=longlat +ellps=GRS80 +no_defs',
    { name: 'CGCS2000 地理坐标系 (经纬度)', group: 'geographic' },
  )
  registerCrs(
    'EPSG:4978',
    '+proj=geocent +datum=WGS84 +units=m +no_defs',
    { name: 'WGS 84 地心空间直角坐标系 (ECEF)', group: 'geographic' },
  )
  registerCrs(
    'EPSG:4479',
    '+proj=geocent +ellps=GRS80 +units=m +no_defs',
    { name: 'CGCS2000 地心空间直角坐标系 (ECEF)', group: 'geographic' },
  )
  registerCrs(
    'EPSG:3857',
    '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs',
    { name: 'WGS 84 / Web Mercator (伪墨卡托)', group: 'geographic' },
  )

  // CGCS2000 3度带（含带号）：EPSG:4513 ~ EPSG:4533（25~45带，中央子午线 75°E~135°E）
  for (let zone = 25; zone <= 45; zone++) {
    const code = `EPSG:${4513 + (zone - 25)}`
    const cm = zone * 3
    const x0 = zone * 1_000_000 + 500_000
    registerCrs(
      code,
      `+proj=tmerc +lat_0=0 +lon_0=${cm} +k=1 +x_0=${x0} +y_0=0 +ellps=GRS80 +units=m +no_defs`,
      {
        name: `CGCS2000 / 3度带 ${zone}带 (含带号, ${cm}°E)`,
        group: 'cgcs2000-3deg',
        zone,
        centralMeridian: cm,
        hasZonePrefix: true,
      },
    )
  }

  // CGCS2000 3度带（不含带号）：EPSG:4534 ~ EPSG:4554（中央子午线 75°E~135°E）
  for (let i = 0; i <= 20; i++) {
    const code = `EPSG:${4534 + i}`
    const zone = 25 + i
    const cm = zone * 3
    registerCrs(
      code,
      `+proj=tmerc +lat_0=0 +lon_0=${cm} +k=1 +x_0=500000 +y_0=0 +ellps=GRS80 +units=m +no_defs`,
      {
        name: `CGCS2000 / 3度带 CM ${cm}°E (不含带号)`,
        group: 'cgcs2000-3deg-nozone',
        zone,
        centralMeridian: cm,
        hasZonePrefix: false,
      },
    )
  }

  // CGCS2000 6度带（含带号）：EPSG:4491 ~ EPSG:4501（13~23带，中央子午线 75°E~135°E）
  for (let zone = 13; zone <= 23; zone++) {
    const code = `EPSG:${4491 + (zone - 13)}`
    const cm = zone * 6 - 3
    const x0 = zone * 1_000_000 + 500_000
    registerCrs(
      code,
      `+proj=tmerc +lat_0=0 +lon_0=${cm} +k=1 +x_0=${x0} +y_0=0 +ellps=GRS80 +units=m +no_defs`,
      {
        name: `CGCS2000 / 6度带 ${zone}带 (含带号, ${cm}°E)`,
        group: 'cgcs2000-6deg',
        zone,
        centralMeridian: cm,
        hasZonePrefix: true,
      },
    )
  }

  // CGCS2000 6度带（不含带号）：EPSG:4502 ~ EPSG:4512（13~23带）
  for (let zone = 13; zone <= 23; zone++) {
    const code = `EPSG:${4502 + (zone - 13)}`
    const cm = zone * 6 - 3
    registerCrs(
      code,
      `+proj=tmerc +lat_0=0 +lon_0=${cm} +k=1 +x_0=500000 +y_0=0 +ellps=GRS80 +units=m +no_defs`,
      {
        name: `CGCS2000 / 6度带 CM ${cm}°E (不含带号)`,
        group: 'cgcs2000-6deg',
        zone,
        centralMeridian: cm,
        hasZonePrefix: false,
      },
    )
  }

  // WGS84 UTM North 43N ~ 54N：EPSG:32643 ~ EPSG:32654
  for (let zone = 43; zone <= 54; zone++) {
    const code = `EPSG:${32600 + zone}`
    const cm = zone * 6 - 183
    registerCrs(
      code,
      `+proj=utm +zone=${zone} +datum=WGS84 +units=m +no_defs`,
      {
        name: `WGS 84 / UTM zone ${zone}N (${cm}°E)`,
        group: 'utm',
        zone,
        centralMeridian: cm,
        hasZonePrefix: false,
      },
    )
  }

  // 西安 80 地理与 3度带（含带号 EPSG:2349~2369，不含带号 EPSG:2370~2390）
  registerCrs('EPSG:4610', '+proj=longlat +a=6378140 +rf=298.257 +no_defs', {
    name: 'Xian 1980 地理坐标系',
    group: 'xian80',
  })
  for (let zone = 25; zone <= 45; zone++) {
    const cm = zone * 3
    const x0 = zone * 1_000_000 + 500_000
    registerCrs(
      `EPSG:${2349 + (zone - 25)}`,
      `+proj=tmerc +lat_0=0 +lon_0=${cm} +k=1 +x_0=${x0} +y_0=0 +a=6378140 +rf=298.257 +units=m +no_defs`,
      {
        name: `Xian 1980 / 3度带 ${zone}带 (含带号, ${cm}°E)`,
        group: 'xian80',
        zone,
        centralMeridian: cm,
        hasZonePrefix: true,
      },
    )
    registerCrs(
      `EPSG:${2370 + (zone - 25)}`,
      `+proj=tmerc +lat_0=0 +lon_0=${cm} +k=1 +x_0=500000 +y_0=0 +a=6378140 +rf=298.257 +units=m +no_defs`,
      {
        name: `Xian 1980 / 3度带 CM ${cm}°E (不含带号)`,
        group: 'xian80',
        zone,
        centralMeridian: cm,
        hasZonePrefix: false,
      },
    )
  }

  // 北京 54 地理与 3度带（含带号 EPSG:2401~2421，不含带号 EPSG:2422~2442）
  registerCrs('EPSG:4214', '+proj=longlat +ellps=krass +no_defs', {
    name: 'Beijing 1954 地理坐标系',
    group: 'beijing54',
  })
  for (let zone = 25; zone <= 45; zone++) {
    const cm = zone * 3
    const x0 = zone * 1_000_000 + 500_000
    registerCrs(
      `EPSG:${2401 + (zone - 25)}`,
      `+proj=tmerc +lat_0=0 +lon_0=${cm} +k=1 +x_0=${x0} +y_0=0 +ellps=krass +units=m +no_defs`,
      {
        name: `Beijing 1954 / 3度带 ${zone}带 (含带号, ${cm}°E)`,
        group: 'beijing54',
        zone,
        centralMeridian: cm,
        hasZonePrefix: true,
      },
    )
    registerCrs(
      `EPSG:${2422 + (zone - 25)}`,
      `+proj=tmerc +lat_0=0 +lon_0=${cm} +k=1 +x_0=500000 +y_0=0 +ellps=krass +units=m +no_defs`,
      {
        name: `Beijing 1954 / 3度带 CM ${cm}°E (不含带号)`,
        group: 'beijing54',
        zone,
        centralMeridian: cm,
        hasZonePrefix: false,
      },
    )
  }
}

// 模块加载时立即注册
ensureChineseCrsRegistered()

/** 获取全部内置中国常用坐标系预设列表（可供 UI 下拉选择） */
export function getChineseCrsPresets(): readonly CrsPreset[] {
  ensureChineseCrsRegistered()
  return CRS_PRESETS_LIST
}

/** 按 EPSG 编码查询内置 proj4 定义 */
export function getRegisteredProj4Def(code: string): string | undefined {
  ensureChineseCrsRegistered()
  return CRS_REGISTRY.get(code.trim().toUpperCase())
}

// ── CRS 字符串识别与辅助 ──────────────────────────────────────────────

export interface ParsedEnuCrs {
  latDeg: number
  lonDeg: number
  heightM: number
}

/** 解析 `ENU:lat,lon` 或 `ENU:lat,lon,height` 字符串 */
export function parseEnuCrs(crs: string): ParsedEnuCrs | null {
  const match = crs
    .trim()
    .match(/^ENU\s*:\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)(?:\s*,\s*([+-]?\d+(?:\.\d+)?))?$/i)
  if (!match) return null
  const latDeg = Number(match[1])
  const lonDeg = Number(match[2])
  const heightM = match[3] !== undefined ? Number(match[3]) : 0
  if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg) || !Number.isFinite(heightM)) {
    return null
  }
  return { latDeg, lonDeg, heightM }
}

/**
 * 从 WKT 顶层（括号深度 1）提取 AUTHORITY["EPSG","xxxx"] 或 ID["EPSG",xxxx]
 * 不会误匹配内层 GEOGCS / DATUM 的 EPSG 编码。
 */
export function extractTopLevelEpsgFromWkt(wkt: string): string | null {
  const trimmed = wkt.trim()
  if (!/^(PROJCS|GEOGCS|PROJCRS|GEOGCRS|COMPD_CS|GEOCCS)\s*\[/i.test(trimmed)) {
    return null
  }
  let depth = 0
  let inQuotes = false
  const topLevelSegments: string[] = []
  let segStart = -1

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]
    if (ch === '"') {
      inQuotes = !inQuotes
      continue
    }
    if (inQuotes) continue

    if (ch === '[') {
      depth++
      if (depth === 1) {
        segStart = i + 1
      } else if (depth === 2 && segStart >= 0) {
        // 检查是否是 AUTHORITY[...] 或 ID[...]
        const prefix = trimmed.slice(segStart, i).trim()
        const tailToken = prefix.split(',').pop()?.trim().toUpperCase() ?? ''
        if (tailToken === 'AUTHORITY' || tailToken === 'ID') {
          // 找对应的 ']'
          let j = i + 1
          let q = false
          while (j < trimmed.length) {
            if (trimmed[j] === '"') q = !q
            else if (!q && trimmed[j] === ']') break
            j++
          }
          topLevelSegments.push(trimmed.slice(i + 1, j))
        }
      }
    } else if (ch === ']') {
      depth--
    }
  }

  // 倒序取最后一个顶层 AUTHORITY/ID
  for (let k = topLevelSegments.length - 1; k >= 0; k--) {
    const seg = topLevelSegments[k]
    const m = seg.match(/"EPSG"\s*,\s*"?(\d+)"?/i)
    if (m) {
      return `EPSG:${m[1]}`
    }
  }
  return null
}

/** 解析工程常见的自定义中央子午线简写（如 `CGCS2000_120d47m` / `CGCS2000_120.783333`）为标准 proj4 定义 */
export function parseCustomCgcsMeridianCrs(crs: string): string | null {
  const m = crs
    .trim()
    .match(/^CGCS2000[_\s-]+(\d+(?:\.\d+)?)(?:d(?:(\d+(?:\.\d+)?)m)?(?:(\d+(?:\.\d+)?)s)?)?$/i)
  if (!m) return null
  const deg = Number(m[1])
  const min = m[2] !== undefined ? Number(m[2]) : 0
  const sec = m[3] !== undefined ? Number(m[3]) : 0
  if (!Number.isFinite(deg) || !Number.isFinite(min) || !Number.isFinite(sec)) return null
  const cm = deg + min / 60 + sec / 3600
  if (cm < 60 || cm > 150) return null
  return `+proj=tmerc +lat_0=0 +lon_0=${cm} +k=1 +x_0=500000 +y_0=0 +ellps=GRS80 +units=m +no_defs`
}

/** 规范化 CRS 输入（EPSG 大小写、顶层 WKT EPSG 映射、ENU 规范化、自定义中央子午线简写） */
export function normalizeCrsString(crs: string): string {
  ensureChineseCrsRegistered()
  const trimmed = crs.trim()
  if (/^EPSG:\d+$/i.test(trimmed)) {
    return trimmed.toUpperCase()
  }
  const enu = parseEnuCrs(trimmed)
  if (enu) {
    return enu.heightM !== 0
      ? `ENU:${enu.latDeg},${enu.lonDeg},${enu.heightM}`
      : `ENU:${enu.latDeg},${enu.lonDeg}`
  }
  const customCgcs = parseCustomCgcsMeridianCrs(trimmed)
  if (customCgcs) {
    return customCgcs
  }
  const topEpsg = extractTopLevelEpsgFromWkt(trimmed)
  if (topEpsg && CRS_REGISTRY.has(topEpsg)) {
    return topEpsg
  }
  return trimmed
}

/** 解析用于 proj4 调用的定义字符串 */
function resolveProj4Target(crs: string): string {
  ensureChineseCrsRegistered()
  const norm = normalizeCrsString(crs)
  const registered = CRS_REGISTRY.get(norm)
  if (registered) return registered
  // 动态支持未预注册的 WGS84 UTM 带 (EPSG:32601..32660, 32701..32760)
  const utmMatch = norm.match(/^EPSG:(326|327)(\d{2})$/)
  if (utmMatch) {
    const south = utmMatch[1] === '327' ? ' +south' : ''
    const zone = Number(utmMatch[2])
    if (zone >= 1 && zone <= 60) {
      const def = `+proj=utm +zone=${zone}${south} +datum=WGS84 +units=m +no_defs`
      registerCrs(norm, def)
      return def
    }
  }
  return norm
}

export function isEcefCrs(crs: string): boolean {
  const norm = normalizeCrsString(crs)
  return norm === 'EPSG:4978' || norm === 'EPSG:4479' || /\+proj=geocent\b/i.test(norm)
}

export function isGeographicCrs(crs: string): boolean {
  const norm = normalizeCrsString(crs)
  if (
    norm === 'EPSG:4326' ||
    norm === 'EPSG:4490' ||
    norm === 'EPSG:4979' ||
    norm === 'EPSG:4610' ||
    norm === 'EPSG:4214'
  ) {
    return true
  }
  if (/\+proj=longlat\b/i.test(norm)) return true
  if (/^(GEOGCS|GEOGCRS)\s*\[/i.test(norm)) return true
  return false
}

export function isEllipsoidalCrs(crs: string): boolean {
  const norm = normalizeCrsString(crs)
  return isEcefCrs(norm) || norm === 'EPSG:4979' || parseEnuCrs(norm) !== null
}

// ── Float64 解析地心 / 大地 / ENU 互转 ────────────────────────────────

/** Float64 大地坐标 (lonDeg, latDeg, heightM) → 地心空间直角坐标 ECEF (X, Y, Z) */
export function geodeticToEcef(lonDeg: number, latDeg: number, heightM = 0): Vec3 {
  const lon = lonDeg * DEG2RAD
  const lat = latDeg * DEG2RAD
  const sinLat = Math.sin(lat)
  const cosLat = Math.cos(lat)
  const sinLon = Math.sin(lon)
  const cosLon = Math.cos(lon)

  const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat)
  const x = (n + heightM) * cosLat * cosLon
  const y = (n + heightM) * cosLat * sinLon
  const z = (n * (1 - WGS84_E2) + heightM) * sinLat
  return [x, y, z]
}

/** Float64 地心空间直角坐标 ECEF (X, Y, Z) → 大地坐标 (lonDeg, latDeg, heightM) */
export function ecefToGeodetic(x: number, y: number, z: number): [number, number, number] {
  const p = Math.hypot(x, y)
  if (p < 1e-12) {
    const latDeg = z >= 0 ? 90 : -90
    const b = WGS84_A * (1 - WGS84_F)
    const heightM = Math.abs(z) - b
    return [0, latDeg, heightM]
  }

  const lon = Math.atan2(y, x)
  let lat = Math.atan2(z, p * (1 - WGS84_E2))

  // 迭代至纳米级精度（通常 4 次即收敛到 Float64 机器精度）
  for (let i = 0; i < 8; i++) {
    const sinLat = Math.sin(lat)
    const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat)
    const nextLat = Math.atan2(z + WGS84_E2 * n * sinLat, p)
    if (Math.abs(nextLat - lat) < 1e-14) {
      lat = nextLat
      break
    }
    lat = nextLat
  }

  const sinLat = Math.sin(lat)
  const cosLat = Math.cos(lat)
  const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat)
  const heightM = Math.abs(cosLat) > 1e-10 ? p / cosLat - n : z / sinLat - n * (1 - WGS84_E2)

  return [lon * RAD2DEG, lat * RAD2DEG, heightM]
}

/** 在指定大地原点处计算标准 ENU 三个正交单位基向量（ECEF 分量表示） */
function computeEnuBasisInEcef(lonDeg: number, latDeg: number): {
  east: Vec3
  north: Vec3
  up: Vec3
} {
  const lon = lonDeg * DEG2RAD
  const lat = latDeg * DEG2RAD
  const sinLon = Math.sin(lon)
  const cosLon = Math.cos(lon)
  const sinLat = Math.sin(lat)
  const cosLat = Math.cos(lat)

  return {
    east: [-sinLon, cosLon, 0],
    north: [-sinLat * cosLon, -sinLat * sinLon, cosLat],
    up: [cosLat * cosLon, cosLat * sinLon, sinLat],
  }
}

/** 局部站心 ENU (east, north, up) → ECEF (X, Y, Z) */
export function enuToEcef(
  east: number,
  north: number,
  up: number,
  originLonDeg: number,
  originLatDeg: number,
  originHeightM = 0,
): Vec3 {
  const [x0, y0, z0] = geodeticToEcef(originLonDeg, originLatDeg, originHeightM)
  const { east: eE, north: eN, up: eU } = computeEnuBasisInEcef(originLonDeg, originLatDeg)
  return [
    x0 + east * eE[0] + north * eN[0] + up * eU[0],
    y0 + east * eE[1] + north * eN[1] + up * eU[1],
    z0 + east * eE[2] + north * eN[2] + up * eU[2],
  ]
}

/** ECEF (X, Y, Z) → 局部站心 ENU (east, north, up) */
export function ecefToEnu(
  x: number,
  y: number,
  z: number,
  originLonDeg: number,
  originLatDeg: number,
  originHeightM = 0,
): Vec3 {
  const [x0, y0, z0] = geodeticToEcef(originLonDeg, originLatDeg, originHeightM)
  const dx = x - x0
  const dy = y - y0
  const dz = z - z0
  const { east: eE, north: eN, up: eU } = computeEnuBasisInEcef(originLonDeg, originLatDeg)
  return [
    dx * eE[0] + dy * eE[1] + dz * eE[2],
    dx * eN[0] + dy * eN[1] + dz * eN[2],
    dx * eU[0] + dy * eU[1] + dz * eU[2],
  ]
}

// ── Float64 矩阵辅助工具（列主序，兼容 Three.js Matrix4.fromArray）───────

/** Float64 4x4 列主序矩阵乘法 A * B */
export function multiplyMatrix4Float64(a: readonly number[], b: readonly number[]): Mat4Float64 {
  const out = new Array<number>(16) as unknown as Mat4Float64
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4 + 0]
    const b1 = b[col * 4 + 1]
    const b2 = b[col * 4 + 2]
    const b3 = b[col * 4 + 3]
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[0 * 4 + row] * b0 +
        a[1 * 4 + row] * b1 +
        a[2 * 4 + row] * b2 +
        a[3 * 4 + row] * b3
    }
  }
  return out
}

/** 使用 Float64 4x4 列主序矩阵变换三维点 (x, y, z, 1) */
export function transformPointByMatrix4(m: readonly number[], x: number, y: number, z: number): Vec3 {
  const w = m[3] * x + m[7] * y + m[11] * z + m[15]
  const invW = w !== 0 && w !== 1 ? 1 / w : 1
  return [
    (m[0] * x + m[4] * y + m[8] * z + m[12]) * invW,
    (m[1] * x + m[5] * y + m[9] * z + m[13]) * invW,
    (m[2] * x + m[6] * y + m[10] * z + m[14]) * invW,
  ]
}

/** 求 3x3 行主序矩阵的逆（Float64 精确解析求逆） */
function invert3x3Rows(
  r0: Vec3,
  r1: Vec3,
  r2: Vec3,
): [Vec3, Vec3, Vec3] {
  const [a00, a01, a02] = r0
  const [a10, a11, a12] = r1
  const [a20, a21, a22] = r2

  const c00 = a11 * a22 - a12 * a21
  const c01 = -(a10 * a22 - a12 * a20)
  const c02 = a10 * a21 - a11 * a20

  const c10 = -(a01 * a22 - a02 * a21)
  const c11 = a00 * a22 - a02 * a20
  const c12 = -(a00 * a21 - a01 * a20)

  const c20 = a01 * a12 - a02 * a11
  const c21 = -(a00 * a12 - a02 * a10)
  const c22 = a00 * a11 - a01 * a10

  const det = a00 * c00 + a01 * c01 + a02 * c02
  if (!Number.isFinite(det) || Math.abs(det) < 1e-18) {
    throw new Error('奇异局部切空间矩阵：无法求逆，请检查坐标系定义或原点坐标是否合法')
  }
  const invDet = 1 / det
  return [
    [c00 * invDet, c10 * invDet, c20 * invDet],
    [c01 * invDet, c11 * invDet, c21 * invDet],
    [c02 * invDet, c12 * invDet, c22 * invDet],
  ]
}

/** 3x3 行主序矩阵乘向量 */
function mul3x3Vec(rows: readonly [Vec3, Vec3, Vec3], v: Vec3): Vec3 {
  return [
    rows[0][0] * v[0] + rows[0][1] * v[1] + rows[0][2] * v[2],
    rows[1][0] * v[0] + rows[1][1] * v[1] + rows[1][2] * v[2],
    rows[2][0] * v[0] + rows[2][1] * v[1] + rows[2][2] * v[2],
  ]
}

/** 左乘绕 +Y 轴旋转矩阵 R_y(deg) */
function leftMultiplyRotateY(rows: readonly [Vec3, Vec3, Vec3], deg: number): [Vec3, Vec3, Vec3] {
  if (!deg) {
    return [
      [rows[0][0], rows[0][1], rows[0][2]],
      [rows[1][0], rows[1][1], rows[1][2]],
      [rows[2][0], rows[2][1], rows[2][2]],
    ]
  }
  const rad = deg * DEG2RAD
  const c = Math.cos(rad)
  const s = Math.sin(rad)
  // R_y = [[c, 0, s], [0, 1, 0], [-s, 0, c]]
  return [
    [
      c * rows[0][0] + s * rows[2][0],
      c * rows[0][1] + s * rows[2][1],
      c * rows[0][2] + s * rows[2][2],
    ],
    [rows[1][0], rows[1][1], rows[1][2]],
    [
      -s * rows[0][0] + c * rows[2][0],
      -s * rows[0][1] + c * rows[2][1],
      -s * rows[0][2] + c * rows[2][2],
    ],
  ]
}

/** 将 3x3 行主序线性部分 + 3D 平移打包为列主序 Mat4Float64 */
function packAffineToMat4(rows: readonly [Vec3, Vec3, Vec3], t: Vec3): Mat4Float64 {
  return [
    rows[0][0], rows[1][0], rows[2][0], 0,
    rows[0][1], rows[1][1], rows[2][1], 0,
    rows[0][2], rows[1][2], rows[2][2], 0,
    t[0],       t[1],       t[2],       1,
  ]
}

// ── 智能坐标识别 ──────────────────────────────────────────────────────

/**
 * 根据一对平面或地理坐标 (x, y) 智能推断中国常用坐标系，并检测 CAD 东/北互换。
 *
 * 识别规则：
 * 1. 8 位带号高斯投影（中国 3度带 25~45 带：E = 25_000_000~45_999_999，N = 1_500_000~6_000_000）
 * 2. 8 位带号 6度带（13~23 带：E = 13_000_000~23_999_999，N = 1_500_000~6_000_000）
 * 3. 自动检测 CAD 测量坐标 X=北、Y=东 互换情况
 * 4. 地理经纬度（中国 70°E~140°E, 15°N~55°N）及经纬度互换
 * 5. Web Mercator (EPSG:3857)
 * 6. 6 位不含带号投影坐标（东坐标 100,000~900,000，北坐标 1,500,000~6,000,000）
 */
export function detectChineseCrsFromCoords(x: number, y: number): CrsDetectionResult {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return {
      detected: false,
      candidateCrs: [],
      confidence: 'low',
      eastNorthSwapped: false,
      normalizedEasting: x,
      normalizedNorthing: y,
      reason: '坐标包含非法数值（NaN/Infinity）',
    }
  }

  const isChinaNorthing = (v: number) => v >= 1_500_000 && v <= 6_200_000
  const is3DegZoneEasting = (v: number) => {
    const zone = Math.floor(v / 1_000_000)
    const rem = v - zone * 1_000_000
    return zone >= 25 && zone <= 45 && rem >= 150_000 && rem <= 850_000
  }
  const is6DegZoneEasting = (v: number) => {
    const zone = Math.floor(v / 1_000_000)
    const rem = v - zone * 1_000_000
    return zone >= 13 && zone <= 23 && rem >= 100_000 && rem <= 900_000
  }
  const isNoZoneEasting = (v: number) => v >= 100_000 && v <= 900_000

  // 1) CGCS2000 3度带（含带号）正常 E, N 或 互换 N, E
  if (is3DegZoneEasting(x) && isChinaNorthing(y)) {
    const zone = Math.floor(x / 1_000_000)
    const epsg = `EPSG:${4513 + (zone - 25)}`
    const xian80 = `EPSG:${2349 + (zone - 25)}`
    return {
      detected: true,
      suggestedCrs: epsg,
      candidateCrs: [epsg, xian80],
      confidence: 'high',
      eastNorthSwapped: false,
      normalizedEasting: x,
      normalizedNorthing: y,
      zone,
      zoneWidthDeg: 3,
      reason: `识别到 8 位带号 ${zone}（中央子午线 ${zone * 3}°E），匹配 CGCS2000 3度带 ${epsg}`,
    }
  }
  if (isChinaNorthing(x) && is3DegZoneEasting(y)) {
    const zone = Math.floor(y / 1_000_000)
    const epsg = `EPSG:${4513 + (zone - 25)}`
    const xian80 = `EPSG:${2349 + (zone - 25)}`
    return {
      detected: true,
      suggestedCrs: epsg,
      candidateCrs: [epsg, xian80],
      confidence: 'high',
      eastNorthSwapped: true,
      normalizedEasting: y,
      normalizedNorthing: x,
      zone,
      zoneWidthDeg: 3,
      reason: `检测到 CAD 东/北坐标互换（X 为北坐标，Y 含 8 位带号 ${zone}），匹配 CGCS2000 3度带 ${epsg}`,
    }
  }

  // 2) CGCS2000 6度带（含带号）
  if (is6DegZoneEasting(x) && isChinaNorthing(y)) {
    const zone = Math.floor(x / 1_000_000)
    const epsg = `EPSG:${4491 + (zone - 13)}`
    return {
      detected: true,
      suggestedCrs: epsg,
      candidateCrs: [epsg],
      confidence: 'high',
      eastNorthSwapped: false,
      normalizedEasting: x,
      normalizedNorthing: y,
      zone,
      zoneWidthDeg: 6,
      reason: `识别到 6度带带号 ${zone}（中央子午线 ${zone * 6 - 3}°E），匹配 CGCS2000 6度带 ${epsg}`,
    }
  }
  if (isChinaNorthing(x) && is6DegZoneEasting(y)) {
    const zone = Math.floor(y / 1_000_000)
    const epsg = `EPSG:${4491 + (zone - 13)}`
    return {
      detected: true,
      suggestedCrs: epsg,
      candidateCrs: [epsg],
      confidence: 'high',
      eastNorthSwapped: true,
      normalizedEasting: y,
      normalizedNorthing: x,
      zone,
      zoneWidthDeg: 6,
      reason: `检测到 CAD 东/北坐标互换（X 为北坐标，Y 含 6度带带号 ${zone}），匹配 CGCS2000 6度带 ${epsg}`,
    }
  }

  // 3) 地理经纬度（中国境内）
  const isChinaLon = (v: number) => v >= 70 && v <= 140
  const isChinaLat = (v: number) => v >= 15 && v <= 56
  if (isChinaLon(x) && isChinaLat(y)) {
    return {
      detected: true,
      suggestedCrs: 'EPSG:4490',
      candidateCrs: ['EPSG:4490', 'EPSG:4326'],
      confidence: 'high',
      eastNorthSwapped: false,
      normalizedEasting: x,
      normalizedNorthing: y,
      reason: `识别为中国境内经纬度坐标 (${x.toFixed(6)}°E, ${y.toFixed(6)}°N)，推荐 CGCS2000/WGS84 地理坐标系`,
    }
  }
  if (isChinaLat(x) && isChinaLon(y)) {
    return {
      detected: true,
      suggestedCrs: 'EPSG:4490',
      candidateCrs: ['EPSG:4490', 'EPSG:4326'],
      confidence: 'medium',
      eastNorthSwapped: true,
      normalizedEasting: y,
      normalizedNorthing: x,
      reason: `识别为纬度/经度顺序坐标 (${x.toFixed(6)}°N, ${y.toFixed(6)}°E)，已自动提示经纬度互换`,
    }
  }

  // 4) Web Mercator（中国范围：X 7.8e6 ~ 1.56e7，Y 1.6e6 ~ 7.5e6）
  if (x >= 7_800_000 && x <= 15_600_000 && y >= 1_600_000 && y <= 7_500_000) {
    return {
      detected: true,
      suggestedCrs: 'EPSG:3857',
      candidateCrs: ['EPSG:3857'],
      confidence: 'medium',
      eastNorthSwapped: false,
      normalizedEasting: x,
      normalizedNorthing: y,
      reason: '坐标量级匹配中国区 Web Mercator (EPSG:3857)',
    }
  }

  // 5) 6 位不含带号的高斯投影 / UTM（无法仅凭单点确定分带，提示用户选择中央子午线）
  if (isNoZoneEasting(x) && isChinaNorthing(y)) {
    return {
      detected: true,
      suggestedCrs: undefined,
      candidateCrs: ['EPSG:4547', 'EPSG:4548', 'EPSG:4549', 'EPSG:32650', 'EPSG:32651'],
      confidence: 'medium',
      eastNorthSwapped: false,
      normalizedEasting: x,
      normalizedNorthing: y,
      reason: '识别为 6 位不含带号的平面投影坐标（CGCS2000 无带号 3度带或 UTM），请指定中央子午线或分带号',
    }
  }
  if (isChinaNorthing(x) && isNoZoneEasting(y)) {
    return {
      detected: true,
      suggestedCrs: undefined,
      candidateCrs: ['EPSG:4547', 'EPSG:4548', 'EPSG:4549', 'EPSG:32650', 'EPSG:32651'],
      confidence: 'medium',
      eastNorthSwapped: true,
      normalizedEasting: y,
      normalizedNorthing: x,
      reason: '检测到东/北坐标互换且为 6 位不含带号平面投影坐标，请指定中央子午线或分带号',
    }
  }

  return {
    detected: false,
    candidateCrs: [],
    confidence: 'low',
    eastNorthSwapped: false,
    normalizedEasting: x,
    normalizedNorthing: y,
    reason: '坐标位于局部独立坐标系或非常规中国投影范围，建议手动选择坐标系或使用图上 2 点配准',
  }
}

/** 根据 CAD 东/北互换开关规范化平面坐标 */
export function cadCoordsToEastingNorthing(x: number, y: number, eastNorthSwapped = false): Vec2 {
  return eastNorthSwapped ? [y, x] : [x, y]
}

// ── Float64 通用单点坐标转换 ──────────────────────────────────────────

/**
 * 任意坐标系间的 Float64 精确三维点转换。
 * 支持：所有内置 EPSG（含 CGCS2000 3°/6°、UTM、Xian80、Beijing54、EPSG:4978 ECEF、EPSG:3857）、
 * WKT 字符串、Proj4 字符串以及 `ENU:lat,lon[,height]`。
 */
export function transformPoint(
  x: number,
  y: number,
  z: number,
  fromCrs: string,
  toCrs: string,
): Vec3 {
  ensureChineseCrsRegistered()
  const fromNorm = normalizeCrsString(fromCrs)
  const toNorm = normalizeCrsString(toCrs)
  if (fromNorm === toNorm) {
    return [x, y, z]
  }

  const fromEnu = parseEnuCrs(fromNorm)
  const toEnu = parseEnuCrs(toNorm)
  const fromEcef = isEcefCrs(fromNorm)
  const toEcef = isEcefCrs(toNorm)

  // 涉及 ECEF 或 ENU 时，走解析 Float64 WGS84 大地/地心通道，避免 proj4 3D 地心精度损失
  if (fromEnu || toEnu || fromEcef || toEcef) {
    // 1. from -> geodetic (lonDeg, latDeg, heightM)
    let lonDeg: number
    let latDeg: number
    let heightM: number

    if (fromEcef) {
      ;[lonDeg, latDeg, heightM] = ecefToGeodetic(x, y, z)
    } else if (fromEnu) {
      const ecef = enuToEcef(x, y, z, fromEnu.lonDeg, fromEnu.latDeg, fromEnu.heightM)
      ;[lonDeg, latDeg, heightM] = ecefToGeodetic(ecef[0], ecef[1], ecef[2])
    } else if (fromNorm === 'EPSG:4326' || fromNorm === 'EPSG:4979' || fromNorm === 'EPSG:4490') {
      lonDeg = x
      latDeg = y
      heightM = z
    } else {
      const fromDef = resolveProj4Target(fromNorm)
      const [lon, lat] = proj4(fromDef, 'EPSG:4326', [x, y])
      lonDeg = lon
      latDeg = lat
      heightM = z
    }

    // 2. geodetic -> to
    if (toEcef) {
      return geodeticToEcef(lonDeg, latDeg, heightM)
    }
    if (toEnu) {
      const ecef = geodeticToEcef(lonDeg, latDeg, heightM)
      return ecefToEnu(ecef[0], ecef[1], ecef[2], toEnu.lonDeg, toEnu.latDeg, toEnu.heightM)
    }
    if (toNorm === 'EPSG:4326' || toNorm === 'EPSG:4979' || toNorm === 'EPSG:4490') {
      return [lonDeg, latDeg, heightM]
    }
    const toDef = resolveProj4Target(toNorm)
    const [tx, ty] = proj4('EPSG:4326', toDef, [lonDeg, latDeg])
    return [tx, ty, heightM]
  }

  // 纯二维投影/地理坐标系互转（保留高程 z）
  const fromDef = resolveProj4Target(fromNorm)
  const toDef = resolveProj4Target(toNorm)
  const [tx, ty] = proj4(fromDef, toDef, [x, y])
  return [tx, ty, z]
}

// ── GeoOrigin 解析与高程补偿辅助 ──────────────────────────────────────

/** 计算 GeoOrigin 原点处的 WGS84 经纬度 [lonDeg, latDeg] */
export function getGeoOriginLonLat(geoOrigin: GeoOriginConfig): [number, number] {
  const crsNorm = normalizeCrsString(geoOrigin.crs)
  if (isGeographicCrs(crsNorm)) {
    return [geoOrigin.originEasting, geoOrigin.originNorthing]
  }
  const enu = parseEnuCrs(crsNorm)
  if (enu) {
    const [lon, lat] = transformPoint(
      geoOrigin.originEasting,
      geoOrigin.originNorthing,
      geoOrigin.originElevation,
      crsNorm,
      'EPSG:4326',
    )
    return [lon, lat]
  }
  const [lon, lat] = transformPoint(
    geoOrigin.originEasting,
    geoOrigin.originNorthing,
    geoOrigin.originElevation,
    crsNorm,
    'EPSG:4326',
  )
  return [lon, lat]
}

/**
 * 计算 GeoOrigin 处生效的大地水准面高 N = h_ellip - H_ortho（米）。
 * 优先级：options.geoidOffsetM > geoOrigin.geoidOffsetM > 自动中国 EGM96 网格（仅 heightDatum==='cgcs-1985' 时）
 */
export function resolveGeoOriginGeoidOffsetM(
  geoOrigin: GeoOriginConfig,
  options?: Pick<CoordinateTransformOptions, 'applyGeoidCompensation' | 'geoidOffsetM'>,
): number {
  if (options?.geoidOffsetM !== undefined) {
    return options.geoidOffsetM
  }
  if (options?.applyGeoidCompensation === false) {
    return 0
  }
  if (geoOrigin.geoidOffsetM !== undefined) {
    return geoOrigin.geoidOffsetM
  }
  const datum = geoOrigin.heightDatum ?? 'cgcs-1985'
  if (datum === 'cgcs-1985') {
    const [lon, lat] = getGeoOriginLonLat(geoOrigin)
    return estimateGeoidUndulationChina(lon, lat)
  }
  return 0
}

// ── 投影/大地坐标 ↔ Three.js 场景局部 Y-up 互转 ───────────────────────

/**
 * 将源坐标系下的三维坐标 (easting, northing, elevation) 精确转换为 Three.js 场景局部 Y-up 坐标。
 * 约定：Three.js 场景局部 X = 东，Y = 高程，Z = -北；Float64 先减 geoOrigin 再做北向旋转。
 */
export function projectedToSceneLocal(
  easting: number,
  northing: number,
  elevation: number,
  sourceCrs: string,
  geoOrigin: GeoOriginConfig,
  options?: CoordinateTransformOptions,
): Vec3 {
  const originCrsNorm = normalizeCrsString(geoOrigin.crs)
  const sourceCrsNorm = normalizeCrsString(sourceCrs)
  const [inOriginX, inOriginY, inOriginZ] = transformPoint(
    easting,
    northing,
    elevation,
    sourceCrsNorm,
    originCrsNorm,
  )

  const targetDatum = geoOrigin.heightDatum ?? 'cgcs-1985'
  const sourceDatum =
    options?.sourceHeightDatum ?? (isEllipsoidalCrs(sourceCrsNorm) ? 'ellipsoidal' : targetDatum)

  let adjustedElev = inOriginZ
  if (sourceDatum === 'ellipsoidal' && targetDatum === 'cgcs-1985') {
    adjustedElev -= resolveGeoOriginGeoidOffsetM(geoOrigin, options)
  } else if (sourceDatum === 'cgcs-1985' && targetDatum === 'ellipsoidal') {
    adjustedElev += resolveGeoOriginGeoidOffsetM(geoOrigin, options)
  }

  let dE: number
  let dN: number
  let dH: number

  if (isGeographicCrs(originCrsNorm)) {
    // 若原点定义为经纬度，则通过局部 ENU 换算为米制偏移
    const ecefPt = geodeticToEcef(inOriginX, inOriginY, adjustedElev)
    const [e, n, u] = ecefToEnu(
      ecefPt[0],
      ecefPt[1],
      ecefPt[2],
      geoOrigin.originEasting,
      geoOrigin.originNorthing,
      geoOrigin.originElevation,
    )
    dE = e
    dN = n
    dH = u
  } else {
    dE = inOriginX - geoOrigin.originEasting
    dN = inOriginY - geoOrigin.originNorthing
    dH = adjustedElev - geoOrigin.originElevation
  }

  // True North Three.js Y-up: X = East, Y = Up, Z = -North
  const x0 = dE
  const y0 = dH
  const z0 = -dN

  const rotDeg = geoOrigin.northRotationDeg ?? 0
  if (!rotDeg) {
    return [x0, y0, z0]
  }
  const rad = rotDeg * DEG2RAD
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return [x0 * cos + z0 * sin, y0, -x0 * sin + z0 * cos]
}

/**
 * 逆变换：将 Three.js 场景局部 Y-up 坐标 (x, y, z) 还原为目标坐标系 (targetCrs) 坐标。
 * 用于精度验算、鼠标实时显示大地坐标及导出。
 */
export function sceneLocalToProjected(
  x: number,
  y: number,
  z: number,
  geoOrigin: GeoOriginConfig,
  targetCrs?: string,
  options?: CoordinateTransformOptions,
): Vec3 {
  const rotDeg = geoOrigin.northRotationDeg ?? 0
  let x0 = x
  let z0 = z
  if (rotDeg) {
    const rad = rotDeg * DEG2RAD
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    // 逆旋转 R_y(-rotDeg)
    x0 = x * cos - z * sin
    z0 = x * sin + z * cos
  }

  const dE = x0
  const dN = -z0
  const dH = y

  const originCrsNorm = normalizeCrsString(geoOrigin.crs)
  const dstCrsNorm = normalizeCrsString(targetCrs ?? geoOrigin.crs)

  let inOriginX: number
  let inOriginY: number
  let inOriginZ: number

  if (isGeographicCrs(originCrsNorm)) {
    const ecef = enuToEcef(
      dE,
      dN,
      dH,
      geoOrigin.originEasting,
      geoOrigin.originNorthing,
      geoOrigin.originElevation,
    )
    ;[inOriginX, inOriginY, inOriginZ] = ecefToGeodetic(ecef[0], ecef[1], ecef[2])
  } else {
    inOriginX = geoOrigin.originEasting + dE
    inOriginY = geoOrigin.originNorthing + dN
    inOriginZ = geoOrigin.originElevation + dH
  }

  const originDatum = geoOrigin.heightDatum ?? 'cgcs-1985'
  const dstDatum =
    options?.targetHeightDatum ?? (isEllipsoidalCrs(dstCrsNorm) ? 'ellipsoidal' : originDatum)

  let adjustedElev = inOriginZ
  if (originDatum === 'cgcs-1985' && dstDatum === 'ellipsoidal') {
    adjustedElev += resolveGeoOriginGeoidOffsetM(geoOrigin, options)
  } else if (originDatum === 'ellipsoidal' && dstDatum === 'cgcs-1985') {
    adjustedElev -= resolveGeoOriginGeoidOffsetM(geoOrigin, options)
  }

  return transformPoint(inOriginX, inOriginY, adjustedElev, originCrsNorm, dstCrsNorm)
}

// ── Float64 ECEF / ENU / 局部米制 → 场景局部 4x4 矩阵 ──────────────────

interface EcefToSceneComponents {
  linearRows: [Vec3, Vec3, Vec3]
  originEcef: Vec3
  geoidOffsetAppliedM: number
}

function computeEcefToSceneComponents(
  geoOrigin: GeoOriginConfig,
  options?: Pick<CoordinateTransformOptions, 'applyGeoidCompensation' | 'geoidOffsetM'>,
): EcefToSceneComponents {
  const originCrsNorm = normalizeCrsString(geoOrigin.crs)
  const [lon0, lat0] = getGeoOriginLonLat(geoOrigin)

  const geoidOffsetM = resolveGeoOriginGeoidOffsetM(geoOrigin, options)
  const h0Ellip = geoOrigin.originElevation + geoidOffsetM
  const originEcef = geodeticToEcef(lon0, lat0, h0Ellip)

  let trueLinearRows: [Vec3, Vec3, Vec3]

  if (isGeographicCrs(originCrsNorm) || parseEnuCrs(originCrsNorm) !== null) {
    // 地理 / ENU 原点：直接使用解析正交切平面基 [e_E; e_U; -e_N]（右手系 det=+1）
    const { east, north, up } = computeEnuBasisInEcef(lon0, lat0)
    trueLinearRows = [
      east,
      up,
      [-north[0], -north[1], -north[2]],
    ]
  } else {
    // 投影坐标系（如 CGCS2000 3度带 / UTM / Web Mercator）：
    // 用 Float64 中心差分雅可比精确求切空间逆矩阵，自动吸收子午线收敛角与投影长度变形，
    // 避免带边缘 1 km 处因忽略收敛角导致的十几米旋转错位！
    const step = 10.0 // 10 m 中心差分，在 Float64 下截断误差与舍入误差极小
    const e0 = geoOrigin.originEasting
    const n0 = geoOrigin.originNorthing

    const toEcef = (e: number, n: number, h: number): Vec3 => {
      const [lon, lat] = transformPoint(e, n, h, originCrsNorm, 'EPSG:4326')
      return geodeticToEcef(lon, lat, h)
    }

    const pEPlus = toEcef(e0 + step, n0, h0Ellip)
    const pEMinus = toEcef(e0 - step, n0, h0Ellip)
    const pNPlus = toEcef(e0, n0 + step, h0Ellip)
    const pNMinus = toEcef(e0, n0 - step, h0Ellip)
    const pUPlus = geodeticToEcef(lon0, lat0, h0Ellip + step)
    const pUMinus = geodeticToEcef(lon0, lat0, h0Ellip - step)

    const inv2s = 1 / (2 * step)
    const vE: Vec3 = [
      (pEPlus[0] - pEMinus[0]) * inv2s,
      (pEPlus[1] - pEMinus[1]) * inv2s,
      (pEPlus[2] - pEMinus[2]) * inv2s,
    ]
    const vN: Vec3 = [
      (pNPlus[0] - pNMinus[0]) * inv2s,
      (pNPlus[1] - pNMinus[1]) * inv2s,
      (pNPlus[2] - pNMinus[2]) * inv2s,
    ]
    const vU: Vec3 = [
      (pUPlus[0] - pUMinus[0]) * inv2s,
      (pUPlus[1] - pUMinus[1]) * inv2s,
      (pUPlus[2] - pUMinus[2]) * inv2s,
    ]

    // 正向雅可比 J 列向量为 [vE, vU, -vN]，按行展开：
    const jRow0: Vec3 = [vE[0], vU[0], -vN[0]]
    const jRow1: Vec3 = [vE[1], vU[1], -vN[1]]
    const jRow2: Vec3 = [vE[2], vU[2], -vN[2]]

    trueLinearRows = invert3x3Rows(jRow0, jRow1, jRow2)
  }

  const linearRows = leftMultiplyRotateY(trueLinearRows, geoOrigin.northRotationDeg ?? 0)
  return {
    linearRows,
    originEcef,
    geoidOffsetAppliedM: geoidOffsetM,
  }
}

/**
 * 计算将 3D Tiles ECEF 坐标精确映射到 Three.js 场景局部 Y-up 的 16 元素 Float64 列主序矩阵。
 * 兼容 `new THREE.Matrix4().fromArray(mat)`。
 *
 * 特点：
 * - 严格 Float64 计算，自动吸收高斯/UTM 投影的子午线收敛角与尺度因子；
 * - 若 geoOrigin 为 1985 高程基准，默认启用中国 EGM96 粗高程补偿；
 * - 建议在 CPU 侧用 Float64 与 `tileset.root.transform` 相乘后再传入 GPU，彻底消除大坐标 Float32 抖动。
 */
export function computeEcefToSceneMatrix(
  geoOrigin: GeoOriginConfig,
  options?: Pick<CoordinateTransformOptions, 'applyGeoidCompensation' | 'geoidOffsetM'>,
): Mat4Float64 {
  const { linearRows, originEcef } = computeEcefToSceneComponents(geoOrigin, options)
  const negOrigin: Vec3 = [-originEcef[0], -originEcef[1], -originEcef[2]]
  const translation = mul3x3Vec(linearRows, negOrigin)
  return packAffineToMat4(linearRows, translation)
}

/**
 * 计算将大疆智图局部站心 ENU (latDeg, lonDeg, heightM, Z-up: X=东, Y=北, Z=上)
 * 精确映射到 Three.js 场景局部 Y-up 的 16 元素 Float64 列主序矩阵。
 *
 * 严格先在 Float64 中做 `P_enu - P_origin` 减法消除 6,371 km 地心大平移，避免精度损失。
 */
export function computeEnuToSceneMatrix(
  latDeg: number,
  lonDeg: number,
  heightM: number,
  geoOrigin: GeoOriginConfig,
  options?: Pick<CoordinateTransformOptions, 'applyGeoidCompensation' | 'geoidOffsetM'>,
): Mat4Float64 {
  const { linearRows, originEcef } = computeEcefToSceneComponents(geoOrigin, options)
  const enuOriginEcef = geodeticToEcef(lonDeg, latDeg, heightM)
  const { east, north, up } = computeEnuBasisInEcef(lonDeg, latDeg)

  // 先在 Float64 中相减再乘线性部分，保留全部有效位
  const deltaEcef: Vec3 = [
    enuOriginEcef[0] - originEcef[0],
    enuOriginEcef[1] - originEcef[1],
    enuOriginEcef[2] - originEcef[2],
  ]

  const col0 = mul3x3Vec(linearRows, east)  // ENU +X (东) -> 场景局部
  const col1 = mul3x3Vec(linearRows, north) // ENU +Y (北) -> 场景局部
  const col2 = mul3x3Vec(linearRows, up)    // ENU +Z (上) -> 场景局部
  const col3 = mul3x3Vec(linearRows, deltaEcef)

  return [
    col0[0], col0[1], col0[2], 0,
    col1[0], col1[1], col1[2], 0,
    col2[0], col2[1], col2[2], 0,
    col3[0], col3[1], col3[2], 1,
  ]
}

/**
 * 计算带局部米制原点偏移的数据（如 DJI OBJ/GLB + metadata.xml 的 SRS + SRSOrigin）
 * 到 Three.js 场景局部 Y-up 的偏移、Y 轴旋转角及完整 4x4 Float64 矩阵。
 *
 * 假设源模型顶点为 Z-up 局部米制坐标 (lx, ly, lz)，实际大地坐标为 sourceOrigin + (lx, ly, lz)。
 */
export function computeLocalMetersToSceneOffset(
  sourceCrs: string,
  sourceOrigin: Vec3,
  geoOrigin: GeoOriginConfig,
  options?: CoordinateTransformOptions,
): LocalMetersToSceneResult {
  const srcNorm = normalizeCrsString(sourceCrs)
  const enu = parseEnuCrs(srcNorm)

  if (enu) {
    const geoidApplied = resolveGeoOriginGeoidOffsetM(geoOrigin, options)
    const baseMat = computeEnuToSceneMatrix(
      enu.latDeg,
      enu.lonDeg,
      enu.heightM,
      geoOrigin,
      options,
    )
    // 将 sourceOrigin [ox, oy, oz] 的平移合并到矩阵右侧
    const offset = transformPointByMatrix4(baseMat, sourceOrigin[0], sourceOrigin[1], sourceOrigin[2])
    const matrix: Mat4Float64 = [
      baseMat[0], baseMat[1], baseMat[2], 0,
      baseMat[4], baseMat[5], baseMat[6], 0,
      baseMat[8], baseMat[9], baseMat[10], 0,
      offset[0],  offset[1],  offset[2],  1,
    ]
    // col0 = [m0, m1, m2] 对应原 +X(东) 在场景局部 XZ 的指向，求绕 +Y 旋转角
    // 在 Three.js rotateY(theta) 中 (1,0,0) -> (cos(theta), 0, -sin(theta))
    const rotationDeg = Math.atan2(-matrix[2], matrix[0]) * RAD2DEG
    return {
      offset,
      rotationDeg,
      matrix,
      geoidOffsetAppliedM: geoidApplied,
    }
  }

  // 投影坐标系局部米制（如 CGCS2000 3度带 / UTM + SRSOrigin）
  const [ox, oy, oz] = sourceOrigin
  const step = 10.0
  const p0 = projectedToSceneLocal(ox, oy, oz, srcNorm, geoOrigin, options)
  const pXPlus = projectedToSceneLocal(ox + step, oy, oz, srcNorm, geoOrigin, options)
  const pXMinus = projectedToSceneLocal(ox - step, oy, oz, srcNorm, geoOrigin, options)
  const pYPlus = projectedToSceneLocal(ox, oy + step, oz, srcNorm, geoOrigin, options)
  const pYMinus = projectedToSceneLocal(ox, oy - step, oz, srcNorm, geoOrigin, options)
  const pZPlus = projectedToSceneLocal(ox, oy, oz + step, srcNorm, geoOrigin, options)
  const pZMinus = projectedToSceneLocal(ox, oy, oz - step, srcNorm, geoOrigin, options)

  const inv2s = 1 / (2 * step)
  const col0: Vec3 = [
    (pXPlus[0] - pXMinus[0]) * inv2s,
    (pXPlus[1] - pXMinus[1]) * inv2s,
    (pXPlus[2] - pXMinus[2]) * inv2s,
  ]
  const col1: Vec3 = [
    (pYPlus[0] - pYMinus[0]) * inv2s,
    (pYPlus[1] - pYMinus[1]) * inv2s,
    (pYPlus[2] - pYMinus[2]) * inv2s,
  ]
  const col2: Vec3 = [
    (pZPlus[0] - pZMinus[0]) * inv2s,
    (pZPlus[1] - pZMinus[1]) * inv2s,
    (pZPlus[2] - pZMinus[2]) * inv2s,
  ]

  const matrix: Mat4Float64 = [
    col0[0], col0[1], col0[2], 0,
    col1[0], col1[1], col1[2], 0,
    col2[0], col2[1], col2[2], 0,
    p0[0],   p0[1],   p0[2],   1,
  ]

  const rotationDeg = Math.atan2(-col0[2], col0[0]) * RAD2DEG

  const targetDatum = geoOrigin.heightDatum ?? 'cgcs-1985'
  const sourceDatum =
    options?.sourceHeightDatum ?? (isEllipsoidalCrs(srcNorm) ? 'ellipsoidal' : targetDatum)
  const geoidOffsetAppliedM =
    sourceDatum !== targetDatum && (sourceDatum === 'ellipsoidal' || targetDatum === 'ellipsoidal')
      ? resolveGeoOriginGeoidOffsetM(geoOrigin, options)
      : 0

  return {
    offset: p0,
    rotationDeg,
    matrix,
    geoidOffsetAppliedM,
  }
}
