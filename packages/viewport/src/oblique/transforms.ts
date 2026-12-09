/**
 * 倾斜摄影 Float64 精确坐标落位与微调矩阵工具。
 *
 * 约定：
 * - 用户微调变换顺序：`M_adjust = T(offsetX, offsetY, offsetZ) * Ry(rotationDeg) * S(scale)`，
 *   与 `@bimvz/geo-oblique` 的 `solveCalibration` / `applyCalibrationToPoint` 完全一致。
 * - 所有矩阵乘法均在双精度 Float64 下完成后再写入 `THREE.Matrix4`，消除大坐标抖动。
 */

import * as THREE from 'three'
import {
  computeEcefToSceneMatrix,
  computeLocalMetersToSceneOffset,
  ecefToGeodetic,
  multiplyMatrix4Float64,
  parseMetadataXml,
  transformPointByMatrix4,
  type GeoOriginConfig,
  type Mat4Float64,
  type ObliqueLayerConfig,
  type ObliqueLodQuality,
} from '@bimvz/geo-oblique'

const DEG2RAD = Math.PI / 180

export const IDENTITY_MAT4: Mat4Float64 = [
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
]

/** 3D Tiles LOD 质量档位映射的屏幕空间误差阈值 (px) */
export function lodQualityToErrorTarget(quality: ObliqueLodQuality): number {
  switch (quality) {
    case 'fast':
      return 16
    case 'ultra':
      return 1
    case 'hd':
    default:
      return 4
  }
}

/** GeoTIFF DOM 清晰度档位对应的目标最大像素边长（受 GPU maxTextureSize 约束） */
export function lodQualityToMaxDomPixels(quality: ObliqueLodQuality, maxTextureSize = 4096): number {
  const desired = quality === 'fast' ? 2048 : quality === 'ultra' ? 16384 : 4096
  // 低端 GPU（maxTextureSize <= 4096）上限维持 8192 防爆显存；
  // 高端 GPU（maxTextureSize >= 8192，如 RTX 4070 的 16384）放行至 16384px，由单块 <=2048px 的分块网格承载
  const safeCap = maxTextureSize >= 8192 ? 16384 : Math.max(1024, Math.min(8192, maxTextureSize * 2))
  return Math.min(desired, safeCap)
}

/** 构造用户微调矩阵 `T(offsetX, offsetY, offsetZ) * Ry(rotationDeg) * S(scale)`（列主序 Float64） */
export function buildUserAdjustmentMatrix(
  config: Pick<ObliqueLayerConfig, 'offsetX' | 'offsetY' | 'offsetZ' | 'rotationDeg' | 'scale'>
): Mat4Float64 {
  const ox = Number.isFinite(config.offsetX) ? config.offsetX : 0
  const oy = Number.isFinite(config.offsetY) ? config.offsetY : 0
  const oz = Number.isFinite(config.offsetZ) ? config.offsetZ : 0
  const deg = Number.isFinite(config.rotationDeg) ? config.rotationDeg : 0
  const s = Number.isFinite(config.scale) && config.scale > 1e-6 ? config.scale : 1

  const rad = deg * DEG2RAD
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)

  // Three.js Ry(theta): x' = x*cos + z*sin, z' = -x*sin + z*cos
  return [
    s * cos, 0, -s * sin, 0,
    0,       s, 0,        0,
    s * sin, 0, s * cos,  0,
    ox,      oy, oz,      1,
  ]
}

/** 构造纯平移 Float64 列主序矩阵 */
export function buildTranslationMatrix(tx: number, ty: number, tz: number): Mat4Float64 {
  return [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    tx, ty, tz, 1,
  ]
}

/**
 * 组合基础坐标变换矩阵与用户微调矩阵：`M_final = M_adjust * M_base`（Float64）。
 */
export function composeObliqueFinalMatrix(
  baseMatrix: Mat4Float64,
  config: Pick<ObliqueLayerConfig, 'offsetX' | 'offsetY' | 'offsetZ' | 'rotationDeg' | 'scale'>
): Mat4Float64 {
  const adjust = buildUserAdjustmentMatrix(config)
  return multiplyMatrix4Float64(adjust, baseMatrix)
}

/** 将 Float64 列主序矩阵直接写入 Object3D（关闭 matrixAutoUpdate 防覆盖） */
export function applyMat4ToObject(obj: THREE.Object3D, mat: Mat4Float64): void {
  obj.matrixAutoUpdate = false
  obj.matrix.fromArray(mat)
  obj.matrixWorldNeedsUpdate = true
  obj.updateMatrixWorld(true)
}

export interface TilesetBaseTransformOptions {
  hasEcefGeoRef: boolean
  geoOrigin?: GeoOriginConfig
  config: Pick<ObliqueLayerConfig, 'sourceCrs' | 'sourceOrigin' | 'autoGeoidCompensation'>
  metadataXmlText?: string
  /** 3D Tiles 原始 ECEF 中心 [X, Y, Z]（无 geoOrigin 智能居中模式下用于 ECEF -> ENU Y-up 旋正） */
  ecefCenter?: [number, number, number]
  /** 当无 geoOrigin（智能居中模式）时，原始空间包围盒 [minX, minY, minZ, maxX, maxY, maxZ] */
  rawBoundingBox?: [number, number, number, number, number, number]
  /** 在 ECEF -> ENU Y-up 旋正矩阵下实测的局部包围盒 [minX, minY, minZ, maxX, maxY, maxZ]（用于精确贴地） */
  alignedBoundingBox?: [number, number, number, number, number, number]
  sceneGroundY?: number
}

/**
 * 为无 geoOrigin 的 ECEF 3D Tiles 构造以给定 ECEF 点为原点的 ENU Y-up 旋正矩阵（地表法线严格朝 +Y）。
 */
export function computeEcefUprightMatrix(ecefCenter: [number, number, number]): Mat4Float64 {
  const [lon, lat, h] = ecefToGeodetic(ecefCenter[0], ecefCenter[1], ecefCenter[2])
  return computeEcefToSceneMatrix(
    {
      crs: 'EPSG:4326',
      originEasting: lon,
      originNorthing: lat,
      originElevation: h,
      heightDatum: 'ellipsoidal',
    },
    { applyGeoidCompensation: false }
  )
}

function transformBox3Bounds(
  mat: Mat4Float64,
  box: [number, number, number, number, number, number]
): [number, number, number, number, number, number] {
  const [minX, minY, minZ, maxX, maxY, maxZ] = box
  const xs = [minX, maxX]
  const ys = [minY, maxY]
  const zs = [minZ, maxZ]
  let oMinX = Infinity
  let oMinY = Infinity
  let oMinZ = Infinity
  let oMaxX = -Infinity
  let oMaxY = -Infinity
  let oMaxZ = -Infinity
  for (const x of xs) {
    for (const y of ys) {
      for (const z of zs) {
        const [tx, ty, tz] = transformPointByMatrix4(mat, x, y, z)
        if (tx < oMinX) oMinX = tx
        if (ty < oMinY) oMinY = ty
        if (tz < oMinZ) oMinZ = tz
        if (tx > oMaxX) oMaxX = tx
        if (ty > oMaxY) oMaxY = ty
        if (tz > oMaxZ) oMaxZ = tz
      }
    }
  }
  return [oMinX, oMinY, oMinZ, oMaxX, oMaxY, oMaxZ]
}

/**
 * 计算 3D Tiles 根节点从源坐标到场景局部 Y-up 的基础 Float64 变换矩阵（不含用户微调）。
 *
 * 四级策略：
 * 1. 有 `geoOrigin` 且 tileset 含 ECEF 地理参考 -> `computeEcefToSceneMatrix(geoOrigin)`；
 * 2. 有 `geoOrigin` 且为本地坐标 + `metadata.xml`（或 `config.sourceCrs` + `sourceOrigin`） -> `computeLocalMetersToSceneOffset`；
 * 3. 无 `geoOrigin` 且 tileset 含 ECEF 地理参考（智能居中） -> 先通过 `computeEcefUprightMatrix` 将地表旋正至 Three.js Y-up，
 *    再按旋正后的局部包围盒水平居中并使底面严格贴齐 `sceneGroundY ?? 0`；
 * 4. 无 `geoOrigin` 且为局部坐标（智能居中） -> 将原始包围盒水平中心移到 `(0, _, 0)`、底面贴齐 `sceneGroundY ?? 0`。
 */
export function computeTilesetBaseMatrix(opts: TilesetBaseTransformOptions): Mat4Float64 {
  const {
    hasEcefGeoRef,
    geoOrigin,
    config,
    metadataXmlText,
    ecefCenter,
    rawBoundingBox,
    alignedBoundingBox,
    sceneGroundY = 0,
  } = opts
  const applyGeoid = config.autoGeoidCompensation !== false

  if (geoOrigin && hasEcefGeoRef) {
    return computeEcefToSceneMatrix(geoOrigin, {
      applyGeoidCompensation: applyGeoid,
    })
  }

  if (geoOrigin) {
    let crs = config.sourceCrs
    let origin = config.sourceOrigin
    if (metadataXmlText) {
      try {
        const parsed = parseMetadataXml(metadataXmlText)
        if (parsed.crs && parsed.srsKind !== 'unknown') crs = parsed.crs
        if (parsed.srsOrigin) origin = parsed.srsOrigin
      } catch {
        /* 忽略异常 XML，继续回退 */
      }
    }
    if (crs && origin) {
      const local = computeLocalMetersToSceneOffset(crs, origin, geoOrigin, {
        applyGeoidCompensation: applyGeoid,
      })
      return local.matrix
    }
  }

  // 无 geoOrigin + ECEF 地理参考：必须先将 ECEF 旋正到当地 ENU Y-up，再水平居中并底面贴齐 sceneGroundY
  if (hasEcefGeoRef) {
    let center: [number, number, number] | undefined = ecefCenter
    if (!center && rawBoundingBox) {
      const [minX, minY, minZ, maxX, maxY, maxZ] = rawBoundingBox
      if (
        Number.isFinite(minX) &&
        Number.isFinite(minY) &&
        Number.isFinite(minZ) &&
        Number.isFinite(maxX) &&
        Number.isFinite(maxY) &&
        Number.isFinite(maxZ)
      ) {
        center = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5]
      }
    }
    if (center && detectEcefFromPosition(center[0], center[1], center[2])) {
      const uprightMat = computeEcefUprightMatrix(center)
      const aligned = alignedBoundingBox ?? (rawBoundingBox ? transformBox3Bounds(uprightMat, rawBoundingBox) : undefined)
      if (aligned && aligned.every(Number.isFinite)) {
        const cx = (aligned[0] + aligned[3]) * 0.5
        const minY = aligned[1]
        const cz = (aligned[2] + aligned[5]) * 0.5
        return multiplyMatrix4Float64(buildTranslationMatrix(-cx, sceneGroundY - minY, -cz), uprightMat)
      }
      return multiplyMatrix4Float64(buildTranslationMatrix(0, sceneGroundY, 0), uprightMat)
    }
  }

  // 无 geoOrigin 的本地坐标智能居中模式：将瓦片包围盒水平居中，底面贴合 sceneGroundY
  if (rawBoundingBox) {
    const [minX, minY, minZ, maxX, , maxZ] = rawBoundingBox
    if (
      Number.isFinite(minX) &&
      Number.isFinite(minY) &&
      Number.isFinite(minZ) &&
      Number.isFinite(maxX) &&
      Number.isFinite(maxZ)
    ) {
      const cx = (minX + maxX) * 0.5
      const cz = (minZ + maxZ) * 0.5
      return buildTranslationMatrix(-cx, sceneGroundY - minY, -cz)
    }
  }

  return [...IDENTITY_MAT4] as Mat4Float64
}

/**
 * 简单判断 3D Tiles 原始包围盒或 root.transform 是否位于地球表面附近的 ECEF 坐标（半径 ~6,350~6,400 km）。
 */
export function detectEcefFromPosition(x: number, y: number, z: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false
  const r = Math.hypot(x, y, z)
  return r > 5_500_000 && r < 7_200_000
}

/** 生成用于判断是否需要重载核心数据源的稳定签名 */
export function computeGeoOriginKey(geoOrigin?: GeoOriginConfig): string {
  if (!geoOrigin) return 'none'
  return [
    geoOrigin.crs,
    geoOrigin.originEasting.toFixed(6),
    geoOrigin.originNorthing.toFixed(6),
    geoOrigin.originElevation.toFixed(4),
    (geoOrigin.northRotationDeg ?? 0).toFixed(5),
    geoOrigin.heightDatum ?? 'cgcs-1985',
    geoOrigin.geoidOffsetM !== undefined ? geoOrigin.geoidOffsetM.toFixed(4) : 'auto',
  ].join('|')
}

/** 从 THREE.Box3 转换为 6 元组 [minX, minY, minZ, maxX, maxY, maxZ] */
export function box3ToTuple(box: THREE.Box3): [number, number, number, number, number, number] | undefined {
  if (box.isEmpty()) return undefined
  const { min, max } = box
  if (
    !Number.isFinite(min.x) ||
    !Number.isFinite(min.y) ||
    !Number.isFinite(min.z) ||
    !Number.isFinite(max.x) ||
    !Number.isFinite(max.y) ||
    !Number.isFinite(max.z)
  ) {
    return undefined
  }
  return [min.x, min.y, min.z, max.x, max.y, max.z]
}
