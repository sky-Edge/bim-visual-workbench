/**
 * 格式 B：GeoTIFF 正射影像 (DOM) + 高程地形 (DSM/DEM) 流式渲染层（基于 geotiff@2.1.3）。
 *
 * 关键特性：
 * - 通过 `fromUrl(entryUrl)` 走 HTTP Range 请求按需读取 Overview 金字塔，绝不整图满分辨率读爆内存；
 * - 根据 `lodQuality`（fast: 2048 / hd: 4096 / ultra: 8192）与 `maxTextureSize` 自动降采样，超 2048px 自动拆 2×2 或 4×4 瓦片网格；
 * - 优先解析 GeoTIFF GeoKeys + BoundingBox，缺失时回退 World File (`.tfw`/`.jgw`/`.pgw`)；
 * - Float64 下通过 `@bimvz/geo-oblique` 的 `projectedToSceneLocal` 将四角与网格顶点精确落位到场景 Y-up；
 * - 自动处理 `GDAL_NODATA` 与四周黑边 `(0,0,0)` BFS 边缘透明化（保护内部暗影与沥青不穿洞）；
 * - 配套 DSM 同样走降采样按需读取，构建平滑起伏三维地形网格并自动算平滑法线；
 * - 统一挂载压平/挖洞与色彩还原着色器，滑块与微调实时热更新。
 */

import * as THREE from 'three'
import { fromUrl, type GeoTIFF, type GeoTIFFImage } from 'geotiff'
import {
  computeWorldFileBounds,
  isGeographicCrs,
  normalizeCrsString,
  parseWorldFile,
  projectedToSceneLocal,
  transformPointByMatrix4,
  type DsmElevationMode,
  type GeoOriginConfig,
  type ObliqueLodQuality,
} from '@bimvz/geo-oblique'
import type { ObliqueLayerRenderItem, ObliqueLayerRuntimeStatus } from '../contract'
import {
  applyObliqueObjectStyle,
  createObliqueShaderUniforms,
  disposeObjectSubtree,
  updateObliqueShaderUniforms,
  type ObliqueMaterialStyle,
  type ObliqueShaderUniforms,
} from './flatten-cutout-shader'
import {
  IDENTITY_MAT4,
  applyMat4ToObject,
  box3ToTuple,
  composeObliqueFinalMatrix,
  computeGeoOriginKey,
  lodQualityToMaxDomPixels,
} from './transforms'
import type { ObliqueLayerRuntime } from './tiles-layer'

export interface GeoTiffImageMeta {
  width: number
  height: number
}

export interface GeoTiffSamplingPlan {
  overviewIndex: number
  targetWidth: number
  targetHeight: number
  tilesX: number
  tilesY: number
}

/**
 * 纯函数：根据 GeoTIFF 内置 Overview 尺寸列表、清晰度档位与 GPU 最大纹理尺寸，
 * 选出最省带宽/内存的 Overview 层级、目标降采样宽高与分块瓦片网格数（1×1 / 2×2 / 4×4）。
 */
export function selectGeoTiffOverviewAndTargetSize(
  imagesMeta: readonly GeoTiffImageMeta[],
  quality: ObliqueLodQuality,
  maxTextureSize = 4096
): GeoTiffSamplingPlan {
  if (imagesMeta.length === 0) {
    return { overviewIndex: 0, targetWidth: 512, targetHeight: 512, tilesX: 1, tilesY: 1 }
  }

  const base = imagesMeta[0]!
  const baseW = Math.max(1, base.width)
  const baseH = Math.max(1, base.height)
  const maxPixels = lodQualityToMaxDomPixels(quality, maxTextureSize)
  const longest = Math.max(baseW, baseH)
  const scale = longest > maxPixels ? maxPixels / longest : 1

  const targetWidth = Math.max(1, Math.round(baseW * scale))
  const targetHeight = Math.max(1, Math.round(baseH * scale))

  // 选择满足 targetWidth/targetHeight 的最小 Overview，避免拉取全分辨率海量块
  let bestIdx = 0
  let bestPixels = baseW * baseH
  for (let i = 1; i < imagesMeta.length; i++) {
    const m = imagesMeta[i]!
    if (m.width >= targetWidth && m.height >= targetHeight) {
      const area = m.width * m.height
      if (area < bestPixels) {
        bestPixels = area
        bestIdx = i
      }
    }
  }

  const singleTileCap = Math.min(2048, Math.max(512, maxTextureSize))
  const tilesX = Math.max(1, Math.min(8, Math.ceil(targetWidth / singleTileCap)))
  const tilesY = Math.max(1, Math.min(8, Math.ceil(targetHeight / singleTileCap)))

  return {
    overviewIndex: bestIdx,
    targetWidth,
    targetHeight,
    tilesX,
    tilesY,
  }
}

/** 从 GeoTIFF GeoKeys 中提取 EPSG 编码 */
export function extractEpsgFromGeoKeys(geoKeys: Record<string, unknown> | null | undefined): string | undefined {
  if (!geoKeys) return undefined
  const proj = geoKeys.ProjectedCSTypeGeoKey
  if (typeof proj === 'number' && Number.isFinite(proj) && proj > 0 && proj !== 32767) {
    return `EPSG:${Math.round(proj)}`
  }
  const geog = geoKeys.GeographicTypeGeoKey
  if (typeof geog === 'number' && Number.isFinite(geog) && geog > 0 && geog !== 32767) {
    return `EPSG:${Math.round(geog)}`
  }
  return undefined
}

/** 指定哪些影像真实外边界允许触发全黑 (0,0,0) BFS 去黑边（内部瓦片接缝边绝不入队） */
export interface BlackBorderEdges {
  top?: boolean
  bottom?: boolean
  left?: boolean
  right?: boolean
}

/**
 * 纯函数：把 GeoTIFF 读出的多通道栅格转为 Uint8Array RGBA，并处理：
 * 1. 16-bit / Float 归一化到 0..255；
 * 2. 原始 Alpha 通道保留；
 * 3. `GDAL_NODATA` 精确透明化（alpha = 0）；
 * 4. 仅从指定的整图真实外边界做 BFS 泛洪消除全黑 `(0,0,0)` 航拍黑边，保护影像内部暗影/沥青与分块接缝不误挖洞。
 */
export function rasterToRgbaWithNoData(
  raster: ArrayLike<number>,
  width: number,
  height: number,
  channels: number,
  gdalNoData: number | null,
  maxSampleValue = 255,
  stripBlackBorder: boolean | BlackBorderEdges = true
): Uint8Array {
  const pixelCount = width * height
  const rgba = new Uint8Array(pixelCount * 4)
  const scale = maxSampleValue > 255 ? 255 / maxSampleValue : 1
  const hasNoData = gdalNoData !== null && Number.isFinite(gdalNoData)
  const noDataEps = Math.max(1e-3, Math.abs(gdalNoData ?? 0) * 1e-4)

  const toByte = (v: number): number => {
    if (!Number.isFinite(v)) return 0
    const s = v * scale
    return s <= 0 ? 0 : s >= 255 ? 255 : Math.round(s)
  }

  for (let p = 0; p < pixelCount; p++) {
    const src = p * channels
    const dst = p * 4

    const rawR = raster[src] ?? 0
    const rawG = channels >= 3 ? (raster[src + 1] ?? rawR) : rawR
    const rawB = channels >= 3 ? (raster[src + 2] ?? rawR) : rawR
    const rawA = channels >= 4 ? (raster[src + 3] ?? maxSampleValue) : maxSampleValue

    const isNoData =
      !Number.isFinite(rawR) ||
      (hasNoData &&
        Math.abs(rawR - (gdalNoData as number)) <= noDataEps &&
        Math.abs(rawG - (gdalNoData as number)) <= noDataEps &&
        Math.abs(rawB - (gdalNoData as number)) <= noDataEps)

    rgba[dst] = toByte(rawR)
    rgba[dst + 1] = toByte(rawG)
    rgba[dst + 2] = toByte(rawB)
    rgba[dst + 3] = isNoData ? 0 : toByte(rawA)
  }

  // 仅从真实外边界向内 BFS 泛洪消除全黑 (0,0,0) 旋转黑边，绝不从分块内部接缝边灌入
  const edges: BlackBorderEdges | null =
    stripBlackBorder === true
      ? { top: true, bottom: true, left: true, right: true }
      : stripBlackBorder === false
        ? null
        : stripBlackBorder

  if (edges && (edges.top || edges.bottom || edges.left || edges.right) && width > 1 && height > 1) {
    const visited = new Uint8Array(pixelCount)
    const queue = new Int32Array(pixelCount)
    let head = 0
    let tail = 0

    const tryEnqueue = (idx: number): void => {
      if (visited[idx]) return
      const o = idx * 4
      if (rgba[o] === 0 && rgba[o + 1] === 0 && rgba[o + 2] === 0) {
        visited[idx] = 1
        rgba[o + 3] = 0
        queue[tail++] = idx
      }
    }

    if (edges.top) {
      for (let x = 0; x < width; x++) tryEnqueue(x)
    }
    if (edges.bottom) {
      for (let x = 0; x < width; x++) tryEnqueue((height - 1) * width + x)
    }
    if (edges.left) {
      for (let y = 0; y < height; y++) tryEnqueue(y * width)
    }
    if (edges.right) {
      for (let y = 0; y < height; y++) tryEnqueue(y * width + (width - 1))
    }

    while (head < tail) {
      const curr = queue[head++]!
      const cx = curr % width
      const cy = (curr - cx) / width
      if (cx > 0) tryEnqueue(curr - 1)
      if (cx + 1 < width) tryEnqueue(curr + 1)
      if (cy > 0) tryEnqueue(curr - width)
      if (cy + 1 < height) tryEnqueue(curr + width)
    }
  }

  return rgba
}

/**
 * 纯函数：对航拍 DOM RGBA 纹理执行柔和的 3×3 自适应非锐化掩模（Unsharp Mask）增强细节锐度。
 * - 仅对完全不透明且 4 邻域均不透明的内部像素生效，避免透明边缘出现黑晕或白边；
 * - 差值低于 `threshold` 的平坦区域跳过，避免放大沥青/水面细微噪点。
 */
export function sharpenRgbaUnsharp(
  rgba: Uint8Array,
  width: number,
  height: number,
  amount = 0.42,
  threshold = 4
): Uint8Array {
  if (amount <= 0 || width < 3 || height < 3) return rgba
  const src = new Uint8Array(rgba)
  const stride = width * 4

  for (let y = 1; y < height - 1; y++) {
    const rowOff = y * stride
    for (let x = 1; x < width - 1; x++) {
      const o = rowOff + x * 4
      if (src[o + 3]! < 250) continue
      const oL = o - 4
      const oR = o + 4
      const oU = o - stride
      const oD = o + stride
      if (src[oL + 3]! < 250 || src[oR + 3]! < 250 || src[oU + 3]! < 250 || src[oD + 3]! < 250) {
        continue
      }

      for (let c = 0; c < 3; c++) {
        const center = src[o + c]!
        const blur = (src[oL + c]! + src[oR + c]! + src[oU + c]! + src[oD + c]!) * 0.25
        const diff = center - blur
        if (Math.abs(diff) <= threshold) continue
        const sharpened = center + diff * amount
        rgba[o + c] = sharpened <= 0 ? 0 : sharpened >= 255 ? 255 : Math.round(sharpened)
      }
    }
  }

  return rgba
}

interface DsmGridData {
  width: number
  height: number
  bounds: [number, number, number, number]
  values: Float32Array
  minElev: number
  medianElev: number
  /** 稳健地表基准高程（默认第 15 百分位，避开边缘负飞点与上方建筑物/树冠） */
  groundElev?: number
}

function sampleDsmBilinear(dsm: DsmGridData, geoX: number, geoY: number): number | null {
  const [minX, minY, maxX, maxY] = dsm.bounds
  const spanX = maxX - minX
  const spanY = maxY - minY
  if (spanX <= 0 || spanY <= 0) return null

  const u = (geoX - minX) / spanX
  const v = (maxY - geoY) / spanY
  if (u < -0.001 || u > 1.001 || v < -0.001 || v > 1.001) return null

  const fx = Math.max(0, Math.min(dsm.width - 1, u * (dsm.width - 1)))
  const fy = Math.max(0, Math.min(dsm.height - 1, v * (dsm.height - 1)))
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const x1 = Math.min(dsm.width - 1, x0 + 1)
  const y1 = Math.min(dsm.height - 1, y0 + 1)
  const tx = fx - x0
  const ty = fy - y0

  const v00 = dsm.values[y0 * dsm.width + x0]!
  const v10 = dsm.values[y0 * dsm.width + x1]!
  const v01 = dsm.values[y1 * dsm.width + x0]!
  const v11 = dsm.values[y1 * dsm.width + x1]!

  const samples: Array<[number, number]> = [
    [v00, (1 - tx) * (1 - ty)],
    [v10, tx * (1 - ty)],
    [v01, (1 - tx) * ty],
    [v11, tx * ty],
  ]

  let wSum = 0
  let valSum = 0
  for (const [val, w] of samples) {
    if (Number.isFinite(val)) {
      valSum += val * w
      wSum += w
    }
  }
  return wSum > 1e-6 ? valSum / wSum : null
}

function isLikelyGeographicBounds(bounds: [number, number, number, number]): boolean {
  const [minX, minY, maxX, maxY] = bounds
  return Math.abs(minX) <= 180 && Math.abs(maxX) <= 180 && Math.abs(minY) <= 90 && Math.abs(maxY) <= 90
}

/**
 * 纯函数：生成单个瓦片的三维地理配准网格几何体（支持 DSM 顶点高程置换与 Float64 CRS 投影）。
 */
export function buildGeoTiffTileGeometry(opts: {
  boundsGeo: [number, number, number, number]
  uRange: [number, number]
  vRange: [number, number]
  segX: number
  segY: number
  sourceCrs?: string
  geoOrigin?: GeoOriginConfig
  autoGeoidCompensation?: boolean
  dsmElevationMode?: DsmElevationMode
  sceneGroundY: number
  sceneModelCenterXZ?: [number, number]
  dsm?: DsmGridData | null
}): THREE.BufferGeometry {
  const {
    boundsGeo: [minX, minY, maxX, maxY],
    uRange: [u0, u1],
    vRange: [v0, v1],
    segX,
    segY,
    sourceCrs,
    geoOrigin,
    autoGeoidCompensation = true,
    dsmElevationMode,
    sceneGroundY,
    sceneModelCenterXZ,
    dsm,
  } = opts

  const cols = Math.max(1, segX) + 1
  const rows = Math.max(1, segY) + 1
  const vertCount = cols * rows
  const positions = new Float32Array(vertCount * 3)
  const uvs = new Float32Array(vertCount * 2)

  const canProject = Boolean(geoOrigin && sourceCrs && sourceCrs.trim().length > 0)
  const normSourceCrs = canProject ? normalizeCrsString(sourceCrs!) : ''
  const centerGeoX = (minX + maxX) * 0.5
  const centerGeoY = (minY + maxY) * 0.5
  const isDeg = isLikelyGeographicBounds([minX, minY, maxX, maxY])
  const metersPerDegLat = 111_320
  const metersPerDegLon = 111_320 * Math.cos((centerGeoY * Math.PI) / 180)
  const dsmRefElev = dsm ? (dsm.groundElev ?? dsm.minElev) : 0
  const fallbackElev = dsm ? dsm.medianElev : geoOrigin ? geoOrigin.originElevation + sceneGroundY : sceneGroundY
  const modelCenterX =
    sceneModelCenterXZ && Number.isFinite(sceneModelCenterXZ[0]) ? sceneModelCenterXZ[0] : 0
  const modelCenterZ =
    sceneModelCenterXZ && Number.isFinite(sceneModelCenterXZ[1]) ? sceneModelCenterXZ[1] : 0

  let pOff = 0
  let uOff = 0
  for (let iy = 0; iy < rows; iy++) {
    const ty = iy / (rows - 1)
    const v = v0 + (v1 - v0) * ty
    const geoY = maxY - v * (maxY - minY)

    for (let ix = 0; ix < cols; ix++) {
      const tx = ix / (cols - 1)
      const u = u0 + (u1 - u0) * tx
      const geoX = minX + u * (maxX - minX)

      const sampledZ = dsm ? sampleDsmBilinear(dsm, geoX, geoY) : null
      const geoZ = sampledZ !== null ? sampledZ : fallbackElev

      let lx: number
      let ly: number
      let lz: number

      if (canProject && geoOrigin) {
        const pt = projectedToSceneLocal(geoX, geoY, geoZ, normSourceCrs, geoOrigin, {
          applyGeoidCompensation: autoGeoidCompensation,
          ...(dsm && dsmElevationMode === 'ellipsoidal' ? { sourceHeightDatum: 'ellipsoidal' } : {}),
        })
        lx = pt[0]
        if (!dsm) {
          ly = sceneGroundY
        } else if (dsmElevationMode === 'align-ground') {
          ly = (geoZ - dsmRefElev) + sceneGroundY
        } else {
          ly = pt[1]
        }
        lz = pt[2]
      } else {
        if (isDeg) {
          lx = (geoX - centerGeoX) * metersPerDegLon + modelCenterX
          lz = -(geoY - centerGeoY) * metersPerDegLat + modelCenterZ
        } else {
          lx = (geoX - centerGeoX) + modelCenterX
          lz = -(geoY - centerGeoY) + modelCenterZ
        }
        ly = dsm ? (geoZ - dsmRefElev) + sceneGroundY : sceneGroundY
      }

      positions[pOff++] = lx
      positions[pOff++] = ly
      positions[pOff++] = lz

      uvs[uOff++] = tx
      uvs[uOff++] = 1 - ty
    }
  }

  const quadCount = (cols - 1) * (rows - 1)
  const indices = vertCount > 65535 ? new Uint32Array(quadCount * 6) : new Uint16Array(quadCount * 6)
  let iOff = 0
  for (let iy = 0; iy < rows - 1; iy++) {
    for (let ix = 0; ix < cols - 1; ix++) {
      const a = iy * cols + ix
      const b = (iy + 1) * cols + ix
      const c = iy * cols + (ix + 1)
      const d = (iy + 1) * cols + (ix + 1)
      // +Z (South) × +X (East) = +Y (Up)
      indices[iOff++] = a
      indices[iOff++] = b
      indices[iOff++] = c
      indices[iOff++] = b
      indices[iOff++] = d
      indices[iOff++] = c
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geo.setIndex(new THREE.BufferAttribute(indices, 1))
  geo.computeVertexNormals()
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

export class GeoTiffObliqueLayer implements ObliqueLayerRuntime {
  readonly id: string
  readonly root = new THREE.Group()

  private readonly contentGroup = new THREE.Group()
  private readonly uniforms: ObliqueShaderUniforms = createObliqueShaderUniforms()
  private readonly onNeedsRender: () => void
  private readonly getMaxTextureSize: () => number
  private readonly getMaxAnisotropy: () => number

  private currentItem: ObliqueLayerRenderItem
  private currentGeoOrigin?: GeoOriginConfig
  private lastLoadSignature = ''
  private abortController: AbortController | null = null
  private loadGeneration = 0

  private state: ObliqueLayerRuntimeStatus['state'] = 'idle'
  private message?: string
  private boundsLocal?: [number, number, number, number, number, number]
  private baseGroundY?: number
  private groundYLocal?: number
  private loadedTiles = 0
  private disposed = false

  constructor(
    item: ObliqueLayerRenderItem,
    geoOrigin: GeoOriginConfig | undefined,
    onNeedsRender: () => void,
    getMaxTextureSize: () => number,
    getMaxAnisotropy: () => number = () => 16
  ) {
    this.id = item.config.id
    this.currentItem = item
    this.currentGeoOrigin = geoOrigin
    this.onNeedsRender = onNeedsRender
    this.getMaxTextureSize = getMaxTextureSize
    this.getMaxAnisotropy = getMaxAnisotropy

    this.root.name = `oblique-geotiff-${this.id}`
    this.root.userData.skipAO = true
    this.root.userData.obliqueLayerId = this.id
    this.contentGroup.userData.skipAO = true
    this.root.add(this.contentGroup)

    this.sync(item, geoOrigin)
  }

  private getMaterialStyle(): ObliqueMaterialStyle {
    const cfg = this.currentItem.config
    return {
      opacity: cfg.opacity,
      bypassToneMapping: cfg.bypassToneMapping !== false,
      preserveAlpha: true,
    }
  }

  private buildLoadSignature(item: ObliqueLayerRenderItem, geoOrigin?: GeoOriginConfig): string {
    const centerKey =
      !geoOrigin && item.sceneModelCenterXZ
        ? `${item.sceneModelCenterXZ[0].toFixed(2)},${item.sceneModelCenterXZ[1].toFixed(2)}`
        : ''
    return [
      item.entryUrl,
      item.dsmUrl ?? '',
      item.worldFileText ?? '',
      item.prjText ?? '',
      item.config.lodQuality,
      item.config.sourceCrs ?? '',
      item.config.autoGeoidCompensation !== false ? 1 : 0,
      item.config.dsmElevationMode ?? '',
      item.sceneGroundY ?? 0,
      centerKey,
      computeGeoOriginKey(geoOrigin),
    ].join('||')
  }

  sync(item: ObliqueLayerRenderItem, geoOrigin?: GeoOriginConfig): void {
    if (this.disposed) return
    this.currentItem = item
    this.currentGeoOrigin = geoOrigin

    const cfg = item.config
    this.root.visible = cfg.enabled !== false

    updateObliqueShaderUniforms(this.uniforms, {
      zones: cfg.zones,
      brightness: cfg.brightness,
      contrast: cfg.contrast,
      opacity: cfg.opacity,
    })

    const sig = this.buildLoadSignature(item, geoOrigin)
    if (sig !== this.lastLoadSignature) {
      this.lastLoadSignature = sig
      void this.loadAsync(item, geoOrigin)
      return
    }

    // 热更新微调矩阵与材质外观（零重新下载）
    this.applyTransform()
    applyObliqueObjectStyle(this.contentGroup, this.uniforms, this.getMaterialStyle())
  }

  private applyTransform(): void {
    const finalMat = composeObliqueFinalMatrix(IDENTITY_MAT4, this.currentItem.config)
    applyMat4ToObject(this.contentGroup, finalMat)
    this.groundYLocal =
      this.baseGroundY !== undefined ? transformPointByMatrix4(finalMat, 0, this.baseGroundY, 0)[1] : undefined
    this.refreshBounds()
  }

  private refreshBounds(): void {
    if (this.contentGroup.children.length === 0) {
      this.boundsLocal = undefined
      return
    }
    this.contentGroup.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(this.contentGroup)
    this.boundsLocal = box3ToTuple(box)
  }

  private clearContent(): void {
    disposeObjectSubtree(this.contentGroup)
    this.contentGroup.clear()
    this.boundsLocal = undefined
    this.baseGroundY = undefined
    this.groundYLocal = undefined
    this.loadedTiles = 0
  }

  private async loadAsync(item: ObliqueLayerRenderItem, geoOrigin?: GeoOriginConfig): Promise<void> {
    this.abortController?.abort()
    const controller = new AbortController()
    this.abortController = controller
    const gen = ++this.loadGeneration

    this.state = 'loading'
    this.message = '正在流式读取 GeoTIFF 金字塔…'
    this.onNeedsRender()

    if (!item.entryUrl) {
      this.state = 'error'
      this.message = '缺少 GeoTIFF 入口 URL'
      this.onNeedsRender()
      return
    }

    let domTiff: GeoTIFF | null = null
    let dsmTiff: GeoTIFF | null = null

    try {
      domTiff = await fromUrl(item.entryUrl, { allowFullFile: false }, controller.signal)
      if (this.disposed || gen !== this.loadGeneration) return

      const imageCount = await domTiff.getImageCount()
      const images: GeoTIFFImage[] = []
      const metas: GeoTiffImageMeta[] = []
      for (let i = 0; i < Math.min(imageCount, 12); i++) {
        const img = await domTiff.getImage(i)
        images.push(img)
        metas.push({ width: img.getWidth(), height: img.getHeight() })
      }
      if (images.length === 0) throw new Error('GeoTIFF 文件不含有效影像图层')
      if (this.disposed || gen !== this.loadGeneration) return

      const baseImg = images[0]!
      const geoKeys = baseImg.getGeoKeys()
      const detectedEpsg = extractEpsgFromGeoKeys(geoKeys)
      const prjCrs = item.prjText && item.prjText.trim().length > 0 ? normalizeCrsString(item.prjText) : undefined
      let sourceCrs = item.config.sourceCrs || detectedEpsg || prjCrs

      // 解析地理范围：优先 GeoTIFF 自身 BoundingBox，缺失时回退 World File
      let boundsGeo: [number, number, number, number] | null = null
      let hasRealGeoBounds = false
      try {
        const bb = baseImg.getBoundingBox()
        if (bb.length >= 4 && bb.every(Number.isFinite) && bb[2]! > bb[0]! && bb[3]! > bb[1]!) {
          boundsGeo = [bb[0]!, bb[1]!, bb[2]!, bb[3]!]
          hasRealGeoBounds = true
        }
      } catch {
        boundsGeo = null
      }

      if (!boundsGeo && item.worldFileText) {
        const wf = parseWorldFile(item.worldFileText)
        const wfBounds = computeWorldFileBounds(wf, baseImg.getWidth(), baseImg.getHeight())
        boundsGeo = [wfBounds[0], wfBounds[1], wfBounds[2], wfBounds[3]]
        hasRealGeoBounds = true
      }

      if (!boundsGeo) {
        // 最后兜底：按像素尺寸给 0.1m/px 示意范围
        const wM = baseImg.getWidth() * 0.1
        const hM = baseImg.getHeight() * 0.1
        boundsGeo = [-wM * 0.5, -hM * 0.5, wM * 0.5, hM * 0.5]
      }

      // 若 GeoTIFF 为自定义投影 (32767) 且缺 .prj，但具备真实地理范围且与场景 geoOrigin 量级兼容，则假定同坐标系避免丢失原点与偏角
      if (!sourceCrs && hasRealGeoBounds && geoOrigin) {
        const boundsAreDeg = isLikelyGeographicBounds(boundsGeo)
        const originIsDeg = isGeographicCrs(geoOrigin.crs)
        if (boundsAreDeg === originIsDeg) {
          const cx = (boundsGeo[0] + boundsGeo[2]) * 0.5
          const cy = (boundsGeo[1] + boundsGeo[3]) * 0.5
          const maxDelta = boundsAreDeg ? 5 : 500_000
          if (Math.hypot(cx - geoOrigin.originEasting, cy - geoOrigin.originNorthing) <= maxDelta) {
            sourceCrs = geoOrigin.crs
          }
        }
      }

      // 若提供 DSM，先降采样读取高程网格
      let dsmData: DsmGridData | null = null
      if (item.dsmUrl) {
        try {
          dsmTiff = await fromUrl(item.dsmUrl, { allowFullFile: false }, controller.signal)
          if (this.disposed || gen !== this.loadGeneration) return
          dsmData = await this.readDsmGrid(dsmTiff, item.config.lodQuality, boundsGeo, controller.signal)
        } catch {
          // DSM 失败时优雅降级为平面 DOM，不阻断主影像显示
          dsmData = null
        }
      }
      if (this.disposed || gen !== this.loadGeneration) return

      const effectiveDsmMode: DsmElevationMode =
        item.config.dsmElevationMode ??
        (item.config.autoGeoidCompensation !== false ? 'align-ground' : 'orthometric')

      const plan = selectGeoTiffOverviewAndTargetSize(metas, item.config.lodQuality, this.getMaxTextureSize())
      const srcImg = images[plan.overviewIndex]!
      const srcW = srcImg.getWidth()
      const srcH = srcImg.getHeight()
      const gdalNoData = srcImg.getGDALNoData()
      const bpsRaw = srcImg.getBitsPerSample()
      const bitsPerSample = Array.isArray(bpsRaw) ? (bpsRaw[0] ?? 8) : (bpsRaw ?? 8)
      const maxSampleVal = bitsPerSample >= 16 ? 65535 : 255
      const samplesPerPixel = Math.max(1, srcImg.getSamplesPerPixel())

      // 构造新瓦片组，全部加载完成后再原子替换旧内容，避免闪屏
      const builtMeshes: THREE.Mesh[] = []
      const totalSegX = dsmData ? Math.min(256, dsmData.width - 1) : 24
      const totalSegY = dsmData ? Math.min(256, dsmData.height - 1) : 24
      const tileSegX = Math.max(4, Math.round(totalSegX / plan.tilesX))
      const tileSegY = Math.max(4, Math.round(totalSegY / plan.tilesY))

      const totalTiles = plan.tilesX * plan.tilesY
      const maxAniso = Math.max(1, Math.min(16, Math.round(this.getMaxAnisotropy())))
      let decodedTiles = 0

      for (let ty = 0; ty < plan.tilesY; ty++) {
        const v0 = ty / plan.tilesY
        const v1 = (ty + 1) / plan.tilesY
        const winY0 = Math.floor(v0 * srcH)
        const winY1 = Math.max(winY0 + 1, Math.ceil(v1 * srcH))
        const exactV0 = winY0 / srcH
        const exactV1 = winY1 / srcH
        const tileH = Math.max(1, Math.round(plan.targetHeight / plan.tilesY))

        for (let tx = 0; tx < plan.tilesX; tx++) {
          if (this.disposed || gen !== this.loadGeneration) {
            builtMeshes.forEach((m) => disposeObjectSubtree(m))
            return
          }

          const u0 = tx / plan.tilesX
          const u1 = (tx + 1) / plan.tilesX
          const winX0 = Math.floor(u0 * srcW)
          const winX1 = Math.max(winX0 + 1, Math.ceil(u1 * srcW))
          const exactU0 = winX0 / srcW
          const exactU1 = winX1 / srcW
          const tileW = Math.max(1, Math.round(plan.targetWidth / plan.tilesX))

          if (totalTiles > 1) {
            this.message = `正在解码高清底图 (${decodedTiles}/${totalTiles})…`
            this.onNeedsRender()
          }

          let rasterArr: ArrayLike<number>
          let channels = Math.min(4, samplesPerPixel)

          if (samplesPerPixel >= 3 && bitsPerSample <= 8) {
            const rgb = await srcImg.readRGB({
              window: [winX0, winY0, winX1, winY1],
              width: tileW,
              height: tileH,
              interleave: true,
              enableAlpha: samplesPerPixel >= 4,
              resampleMethod: 'bilinear',
              signal: controller.signal,
            })
            rasterArr = rgb as unknown as ArrayLike<number>
            channels = samplesPerPixel >= 4 ? 4 : 3
          } else {
            const wantSamples = samplesPerPixel >= 4 ? [0, 1, 2, 3] : samplesPerPixel >= 3 ? [0, 1, 2] : [0]
            const ras = await srcImg.readRasters({
              window: [winX0, winY0, winX1, winY1],
              width: tileW,
              height: tileH,
              samples: wantSamples,
              interleave: true,
              resampleMethod: 'bilinear',
              signal: controller.signal,
            })
            rasterArr = ras as unknown as ArrayLike<number>
            channels = wantSamples.length
          }

          if (this.disposed || gen !== this.loadGeneration) {
            builtMeshes.forEach((m) => disposeObjectSubtree(m))
            return
          }

          // 仅允许整图真实外边界发起全黑边 BFS，分块之间的内部接缝边绝不入队
          const borderEdges: BlackBorderEdges = {
            top: ty === 0,
            bottom: ty === plan.tilesY - 1,
            left: tx === 0,
            right: tx === plan.tilesX - 1,
          }

          const rgba = rasterToRgbaWithNoData(
            rasterArr,
            tileW,
            tileH,
            channels,
            gdalNoData,
            maxSampleVal,
            borderEdges
          )
          sharpenRgbaUnsharp(rgba, tileW, tileH, 0.42, 4)

          const texture = new THREE.DataTexture(rgba, tileW, tileH, THREE.RGBAFormat)
          texture.colorSpace = THREE.SRGBColorSpace
          texture.flipY = true
          texture.wrapS = THREE.ClampToEdgeWrapping
          texture.wrapT = THREE.ClampToEdgeWrapping
          texture.generateMipmaps = true
          texture.minFilter = THREE.LinearMipmapLinearFilter
          texture.magFilter = THREE.LinearFilter
          texture.anisotropy = maxAniso
          texture.needsUpdate = true

          const geo = buildGeoTiffTileGeometry({
            boundsGeo,
            uRange: [exactU0, exactU1],
            vRange: [exactV0, exactV1],
            segX: tileSegX,
            segY: tileSegY,
            sourceCrs,
            geoOrigin,
            autoGeoidCompensation: item.config.autoGeoidCompensation !== false,
            dsmElevationMode: effectiveDsmMode,
            sceneGroundY: item.sceneGroundY ?? 0,
            sceneModelCenterXZ: item.sceneModelCenterXZ,
            dsm: dsmData,
          })

          const mat = new THREE.MeshStandardMaterial({
            map: texture,
            roughness: 0.92,
            metalness: 0.0,
            alphaTest: 0.05,
            side: THREE.DoubleSide,
          })

          const mesh = new THREE.Mesh(geo, mat)
          mesh.name = `geotiff-tile-${tx}-${ty}`
          mesh.castShadow = false
          mesh.receiveShadow = true
          mesh.userData.skipAO = true
          mesh.userData.obliqueLayerId = this.id
          builtMeshes.push(mesh)
          decodedTiles++
        }
      }

      if (this.disposed || gen !== this.loadGeneration) {
        builtMeshes.forEach((m) => disposeObjectSubtree(m))
        return
      }

      this.clearContent()
      for (const m of builtMeshes) {
        this.contentGroup.add(m)
      }
      this.loadedTiles = builtMeshes.length

      // 记录未微调前的稳健地面高程，供“一键高程贴合”避开 DSM 极端飞点
      const canProjectNow = Boolean(geoOrigin && sourceCrs && sourceCrs.trim().length > 0)
      if (!dsmData || effectiveDsmMode === 'align-ground' || !canProjectNow) {
        this.baseGroundY = item.sceneGroundY ?? 0
      } else {
        const cx = (boundsGeo[0] + boundsGeo[2]) * 0.5
        const cy = (boundsGeo[1] + boundsGeo[3]) * 0.5
        const refZ = dsmData.groundElev ?? dsmData.medianElev
        const pt = projectedToSceneLocal(cx, cy, refZ, normalizeCrsString(sourceCrs!), geoOrigin!, {
          applyGeoidCompensation: item.config.autoGeoidCompensation !== false,
          ...(effectiveDsmMode === 'ellipsoidal' ? { sourceHeightDatum: 'ellipsoidal' } : {}),
        })
        this.baseGroundY = pt[1]
      }

      applyObliqueObjectStyle(this.contentGroup, this.uniforms, this.getMaterialStyle())
      this.applyTransform()
      this.state = 'ready'
      this.message = undefined
      this.onNeedsRender()
    } catch (err) {
      if (controller.signal.aborted || this.disposed || gen !== this.loadGeneration) return
      this.state = 'error'
      this.message = err instanceof Error ? err.message : 'GeoTIFF 加载失败'
      this.onNeedsRender()
    } finally {
      try {
        domTiff?.close()
      } catch {
        /* ignore */
      }
      try {
        dsmTiff?.close()
      } catch {
        /* ignore */
      }
    }
  }

  private async readDsmGrid(
    dsmTiff: GeoTIFF,
    quality: ObliqueLodQuality,
    fallbackBounds: [number, number, number, number],
    signal: AbortSignal
  ): Promise<DsmGridData | null> {
    const count = await dsmTiff.getImageCount()
    if (count === 0) return null

    const baseImg = await dsmTiff.getImage(0)
    const targetGrid = quality === 'fast' ? 128 : quality === 'ultra' ? 256 : 192
    const aspect = baseImg.getWidth() / Math.max(1, baseImg.getHeight())
    const gridW = Math.max(16, Math.min(baseImg.getWidth(), aspect >= 1 ? targetGrid : Math.round(targetGrid * aspect)))
    const gridH = Math.max(16, Math.min(baseImg.getHeight(), aspect >= 1 ? Math.round(targetGrid / aspect) : targetGrid))

    // 选合适 Overview
    let pickImg = baseImg
    let bestArea = baseImg.getWidth() * baseImg.getHeight()
    for (let i = 1; i < Math.min(count, 10); i++) {
      const ov = await dsmTiff.getImage(i)
      if (ov.getWidth() >= gridW && ov.getHeight() >= gridH) {
        const area = ov.getWidth() * ov.getHeight()
        if (area < bestArea) {
          bestArea = area
          pickImg = ov
        }
      }
    }

    let bounds = fallbackBounds
    try {
      const bb = baseImg.getBoundingBox()
      if (bb.length >= 4 && bb.every(Number.isFinite) && bb[2]! > bb[0]! && bb[3]! > bb[1]!) {
        bounds = [bb[0]!, bb[1]!, bb[2]!, bb[3]!]
      }
    } catch {
      /* 使用 DOM bounds */
    }

    const noData = pickImg.getGDALNoData()
    const raw = await pickImg.readRasters({
      width: gridW,
      height: gridH,
      samples: [0],
      interleave: true,
      resampleMethod: 'bilinear',
      signal,
    })

    const src = raw as unknown as ArrayLike<number>
    const values = new Float32Array(gridW * gridH)
    const valid: number[] = []
    let minElev = Infinity

    for (let i = 0; i < values.length; i++) {
      const v = Number(src[i])
      const isNoData =
        !Number.isFinite(v) ||
        v < -10000 ||
        v > 10000 ||
        (noData !== null && Number.isFinite(noData) && Math.abs(v - noData) <= Math.max(1e-3, Math.abs(noData) * 1e-4))
      if (isNoData) {
        values[i] = Number.NaN
      } else {
        values[i] = v
        if (v < minElev) minElev = v
        valid.push(v)
      }
    }

    if (valid.length === 0) return null
    valid.sort((a, b) => a - b)
    const pct = (p: number): number => valid[Math.min(valid.length - 1, Math.max(0, Math.floor((valid.length - 1) * p)))]!
    const p05 = pct(0.05)
    const p15 = pct(0.15)
    const p25 = pct(0.25)
    const medianElev = pct(0.5)
    const p75 = pct(0.75)
    const p95 = pct(0.95)
    const iqr = Math.max(0, p75 - p25)

    // 清洗无人机 DSM 边缘极端负/正飞点（如 -48m 坑洞或 +80m 噪点），保留全部真实地形起伏
    const lowClamp = Math.min(p05, medianElev - Math.max(15, iqr * 4))
    const highClamp = Math.max(p95, medianElev + Math.max(30, iqr * 6))
    let clampedMin = Infinity
    for (let i = 0; i < values.length; i++) {
      const v = values[i]!
      if (!Number.isFinite(v)) continue
      const c = v < lowClamp ? lowClamp : v > highClamp ? highClamp : v
      values[i] = c
      if (c < clampedMin) clampedMin = c
    }

    return {
      width: gridW,
      height: gridH,
      bounds,
      values,
      minElev: Number.isFinite(clampedMin) ? clampedMin : minElev,
      medianElev,
      groundElev: p15,
    }
  }

  update(_camera: THREE.Camera, _renderer: THREE.WebGLRenderer): void {
    // GeoTIFF 地形为静态分块网格，无需每帧重算视锥
  }

  isStreaming(): boolean {
    return this.state === 'loading'
  }

  getStatus(): ObliqueLayerRuntimeStatus {
    return {
      id: this.id,
      state: this.state,
      message: this.message,
      boundsLocal: this.boundsLocal ? [...this.boundsLocal] : undefined,
      ...(this.groundYLocal !== undefined && Number.isFinite(this.groundYLocal)
        ? { groundYLocal: this.groundYLocal }
        : {}),
      loadedTiles: this.loadedTiles,
    }
  }

  getBoundsBox3(): THREE.Box3 | null {
    if (!this.boundsLocal) return null
    const [minX, minY, minZ, maxX, maxY, maxZ] = this.boundsLocal
    return new THREE.Box3(new THREE.Vector3(minX, minY, minZ), new THREE.Vector3(maxX, maxY, maxZ))
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.abortController?.abort()
    this.abortController = null
    this.clearContent()
  }
}
