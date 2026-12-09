import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  applyCalibrationToPoint,
  createDefaultObliqueLayerConfig,
  geodeticToEcef,
  transformPoint,
  transformPointByMatrix4,
  type FlattenCutoutZone,
  type GeoOriginConfig,
} from '@bimvz/geo-oblique'
import {
  MAX_OBLIQUE_ZONES,
  MAX_ZONE_VERTICES,
  ObliqueTerrainManager,
  TilesObliqueLayer,
  buildGeoTiffTileGeometry,
  buildUserAdjustmentMatrix,
  composeObliqueFinalMatrix,
  computeTilesetBaseMatrix,
  createObliqueShaderUniforms,
  detectEcefFromPosition,
  enhanceObliqueObjectTextures,
  extractEpsgFromGeoKeys,
  lodQualityToErrorTarget,
  packObliqueZones,
  patchObliqueMaterial,
  prepareModelPartsForImport,
  parseModelBytes,
  rasterToRgbaWithNoData,
  selectGeoTiffOverviewAndTargetSize,
  sharpenRgbaUnsharp,
  updateObliqueShaderUniforms,
  type ObliqueLayerRenderItem,
  type ObliqueLayerRuntime,
  type ObliqueLayerRuntimeStatus,
} from '../src/index'

describe('倾斜摄影压平/挖洞着色器 Uniform 打包与材质注入', () => {
  it('正确打包 cutout 与 flatten 多边形、过滤禁用/非法区并计算包围盒', () => {
    const zones: FlattenCutoutZone[] = [
      {
        id: 'z-disabled',
        name: '已关闭区',
        mode: 'cutout',
        enabled: false,
        polygonXZ: [[0, 0], [10, 0], [10, 10]],
      },
      {
        id: 'z-invalid',
        name: '少于3点',
        mode: 'flatten',
        enabled: true,
        polygonXZ: [[0, 0], [5, 5]],
      },
      {
        id: 'z-cut',
        name: '主桥挖洞',
        mode: 'cutout',
        enabled: true,
        polygonXZ: [[-10, -5], [20, -5], [20, 15], [-10, 15]],
      },
      {
        id: 'z-flat',
        name: '站场压平',
        mode: 'flatten',
        enabled: true,
        targetY: 3.5,
        featherM: 4.0,
        polygonXZ: [[0, 0], [10, 0], [5, 8]],
      },
    ]

    const packed = packObliqueZones(zones)
    expect(packed.zoneCount).toBe(2)

    // 第 0 个有效区：cutout (mode=0), 4 顶点
    expect(packed.meta[0]).toBe(0)
    expect(packed.meta[3]).toBe(4)
    expect(Array.from(packed.bounds.slice(0, 4))).toEqual([-10, -5, 20, 15])
    // 顶点 0=(−10,−5), 顶点 1=(20,−5) 打包进 pair 0
    expect(Array.from(packed.verts.slice(0, 4))).toEqual([-10, -5, 20, -5])
    // 顶点 2=(20,15), 顶点 3=(-10,15) 打包进 pair 1
    expect(Array.from(packed.verts.slice(4, 8))).toEqual([20, 15, -10, 15])

    // 第 1 个有效区：flatten (mode=1), targetY=3.5, featherM=4, 3 顶点
    expect(packed.meta[4]).toBe(1)
    expect(packed.meta[5]).toBeCloseTo(3.5, 5)
    expect(packed.meta[6]).toBeCloseTo(4.0, 5)
    expect(packed.meta[7]).toBe(3)
    expect(Array.from(packed.bounds.slice(4, 8))).toEqual([0, 0, 10, 8])

    // 验证 Uniform 热更新
    const uniforms = createObliqueShaderUniforms()
    updateObliqueShaderUniforms(uniforms, {
      zones,
      brightness: 1.25,
      contrast: 1.15,
      opacity: 0.85,
    })
    expect(uniforms.uObliqueZoneCount.value).toBe(2)
    expect(uniforms.uObliqueColorParams.value.x).toBeCloseTo(1.25, 5)
    expect(uniforms.uObliqueColorParams.value.y).toBeCloseTo(1.15, 5)
    expect(uniforms.uObliqueColorParams.value.z).toBeCloseTo(0.85, 5)
  })

  it('超过 16 顶点自动抽稀且超过 16 区域安全截断不越界', () => {
    const manyVerts: Array<[number, number]> = Array.from({ length: 32 }, (_, i) => [
      Math.cos((i / 32) * Math.PI * 2) * 10,
      Math.sin((i / 32) * Math.PI * 2) * 10,
    ])
    const manyZones: FlattenCutoutZone[] = Array.from({ length: 20 }, (_, idx) => ({
      id: `z-${idx}`,
      name: `区${idx}`,
      mode: idx % 2 === 0 ? 'cutout' : 'flatten',
      enabled: true,
      targetY: idx,
      polygonXZ: manyVerts,
    }))

    const packed = packObliqueZones(manyZones)
    expect(packed.zoneCount).toBe(MAX_OBLIQUE_ZONES)
    expect(packed.meta[3]).toBe(MAX_ZONE_VERTICES)
  })

  it('patchObliqueMaterial 幂等注入着色器，二次热更新仅改标量属性', () => {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff })
    const uniforms = createObliqueShaderUniforms()

    patchObliqueMaterial(mat, uniforms, { opacity: 1, bypassToneMapping: true })
    expect(mat.toneMapped).toBe(false)
    expect(mat.transparent).toBe(false)
    expect(mat.customProgramCacheKey()).toContain('oblique-terrain-v1')

    // 模拟 onBeforeCompile 执行并检查 GLSL 注入点
    const mockShader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: '#include <common>\nvoid main() {\n#include <project_vertex>\n}',
      fragmentShader:
        '#include <common>\nvoid main() {\n#include <clipping_planes_fragment>\n#include <opaque_fragment>\n}',
    }
    mat.onBeforeCompile(mockShader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
    expect(mockShader.uniforms.uObliqueZoneCount).toBe(uniforms.uObliqueZoneCount)
    expect(mockShader.vertexShader).toContain('vObliqueWorldPos')
    expect(mockShader.fragmentShader).toContain('discard;')
    expect(mockShader.fragmentShader).toContain('uObliqueColorParams')

    // 热更新透明度与 toneMapped
    patchObliqueMaterial(mat, uniforms, { opacity: 0.6, bypassToneMapping: false })
    expect(mat.opacity).toBeCloseTo(0.6, 5)
    expect(mat.transparent).toBe(true)
    expect(mat.toneMapped).toBe(true)

    mat.dispose()
  })
})

describe('GeoTIFF 降采样规划、NoData 边缘透明化与 Float64 地形网格构建', () => {
  it('按 lodQuality 与 maxTextureSize 选出最省带宽的 Overview 与瓦片分块数', () => {
    const pyramid = [
      { width: 20000, height: 16000 },
      { width: 10000, height: 8000 },
      { width: 5000, height: 4000 },
      { width: 2500, height: 2000 },
      { width: 1250, height: 1000 },
    ]

    const fast = selectGeoTiffOverviewAndTargetSize(pyramid, 'fast', 4096)
    expect(fast.targetWidth).toBe(2048)
    expect(fast.targetHeight).toBe(1638)
    expect(fast.overviewIndex).toBe(3) // 2500x2000 刚好 >= 2048x1638
    expect(fast.tilesX).toBe(1)
    expect(fast.tilesY).toBe(1)

    const hd = selectGeoTiffOverviewAndTargetSize(pyramid, 'hd', 4096)
    expect(hd.targetWidth).toBe(4096)
    expect(hd.overviewIndex).toBe(2) // 5000x4000
    expect(hd.tilesX).toBe(2)
    expect(hd.tilesY).toBe(2)

    const ultra = selectGeoTiffOverviewAndTargetSize(pyramid, 'ultra', 4096)
    expect(ultra.targetWidth).toBe(8192)
    expect(ultra.overviewIndex).toBe(1) // 10000x8000
    expect(ultra.tilesX).toBe(4)
    expect(ultra.tilesY).toBe(4)

    const ultraHiGpu = selectGeoTiffOverviewAndTargetSize(pyramid, 'ultra', 16384)
    expect(ultraHiGpu.targetWidth).toBe(16384)
    expect(ultraHiGpu.targetHeight).toBe(13107)
    expect(ultraHiGpu.overviewIndex).toBe(0) // 20000x16000
    expect(ultraHiGpu.tilesX).toBe(8)
    expect(ultraHiGpu.tilesY).toBe(7)
  })

  it('sharpenRgbaUnsharp 增强清晰边缘同时保护平坦区域与透明边', () => {
    const w = 5
    const h = 5
    const rgba = new Uint8Array(w * h * 4)
    // 全图先填灰 (100, 100, 100, 255)
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 100
      rgba[i * 4 + 1] = 100
      rgba[i * 4 + 2] = 100
      rgba[i * 4 + 3] = 255
    }
    // 中心 (2,2) 设为亮标线 (200,200,200,255)
    const center = (2 * w + 2) * 4
    rgba[center] = 200
    rgba[center + 1] = 200
    rgba[center + 2] = 200
    // (1,1) 设为平坦微噪点 102（差值 <= threshold 应保持不变）
    const flat = (1 * w + 1) * 4
    rgba[flat] = 102
    rgba[flat + 1] = 102
    rgba[flat + 2] = 102
    // (3,3) 相邻的 (4,3) 设透明，验证邻接透明边不做锐化
    rgba[(3 * w + 4) * 4 + 3] = 0
    const nearAlpha = (3 * w + 3) * 4
    rgba[nearAlpha] = 180
    rgba[nearAlpha + 1] = 180
    rgba[nearAlpha + 2] = 180

    sharpenRgbaUnsharp(rgba, w, h, 0.5, 4)
    expect(rgba[center]).toBeGreaterThan(200) // 清晰边缘增强
    expect(rgba[flat]).toBe(102) // 微噪点不被放大
    expect(rgba[nearAlpha]).toBe(180) // 透明邻接点不产生光晕
  })

  it('提取 GeoKeys EPSG 编码', () => {
    expect(extractEpsgFromGeoKeys({ ProjectedCSTypeGeoKey: 4526 })).toBe('EPSG:4526')
    expect(extractEpsgFromGeoKeys({ ProjectedCSTypeGeoKey: 32767, GeographicTypeGeoKey: 4490 })).toBe('EPSG:4490')
    expect(extractEpsgFromGeoKeys(null)).toBeUndefined()
  })

  it('rasterToRgbaWithNoData 透明化四周黑边与 GDAL_NODATA，同时保护内部黑色像素不穿洞', () => {
    // 5x5 RGB 图像：外圈为 (0,0,0) 黑边，内部第 (2,2) 也是 (0,0,0) 深色沥青，(1,1) 为 GDAL_NODATA=(255,255,255)
    const w = 5
    const h = 5
    const rgb = new Uint8Array(w * h * 3)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 3
        const onBorder = x === 0 || y === 0 || x === w - 1 || y === h - 1
        if (onBorder) {
          rgb[idx] = 0
          rgb[idx + 1] = 0
          rgb[idx + 2] = 0
        } else if (x === 2 && y === 2) {
          // 内部深黑像素（不与外边框连通）
          rgb[idx] = 0
          rgb[idx + 1] = 0
          rgb[idx + 2] = 0
        } else if (x === 1 && y === 1) {
          rgb[idx] = 255
          rgb[idx + 1] = 255
          rgb[idx + 2] = 255
        } else {
          rgb[idx] = 120
          rgb[idx + 1] = 150
          rgb[idx + 2] = 90
        }
      }
    }

    const rgba = rasterToRgbaWithNoData(rgb, w, h, 3, 255, 255, true)
    // 外圈 (0,0) 黑边 -> alpha = 0
    expect(rgba[3]).toBe(0)
    // GDAL_NODATA (1,1) -> alpha = 0
    expect(rgba[(1 * w + 1) * 4 + 3]).toBe(0)
    // 内部孤立深黑点 (2,2) -> 保持不透明 alpha = 255
    expect(rgba[(2 * w + 2) * 4 + 3]).toBe(255)
    // 正常地物 (3,2) -> 保持原色与不透明
    expect(rgba[(2 * w + 3) * 4]).toBe(120)
    expect(rgba[(2 * w + 3) * 4 + 3]).toBe(255)
  })

  it('分块瓦片按 BlackBorderEdges 仅从整图外边界去黑边，绝不从内部接缝边灌入', () => {
    // 模拟 2x2 分块的左上瓦片 (tx=0, ty=0)：仅 top/left 为整图外边界，bottom/right 为内部接缝
    const w = 4
    const h = 4
    const rgb = new Uint8Array(w * h * 3)
    // 默认填彩色地物
    for (let i = 0; i < w * h; i++) {
      rgb[i * 3] = 100
      rgb[i * 3 + 1] = 110
      rgb[i * 3 + 2] = 120
    }
    // 左上角外边界 (0,0) 与 (1,0) 为黑边
    rgb[0] = rgb[1] = rgb[2] = 0
    rgb[3] = rgb[4] = rgb[5] = 0
    // 右下角内部接缝边 (3,3) 与 (2,3) 存在深黑建筑阴影（不应被误透明）
    for (const [x, y] of [[3, 3], [2, 3], [3, 2]]) {
      const idx = (y * w + x) * 3
      rgb[idx] = 0
      rgb[idx + 1] = 0
      rgb[idx + 2] = 0
    }

    const rgba = rasterToRgbaWithNoData(rgb, w, h, 3, null, 255, {
      top: true,
      left: true,
      bottom: false,
      right: false,
    })

    // 外边界黑边 (0,0), (1,0) -> alpha = 0
    expect(rgba[(0 * w + 0) * 4 + 3]).toBe(0)
    expect(rgba[(0 * w + 1) * 4 + 3]).toBe(0)
    // 内部接缝边黑影 (3,3), (2,3), (3,2) -> 全部保持不透明 alpha = 255
    expect(rgba[(3 * w + 3) * 4 + 3]).toBe(255)
    expect(rgba[(3 * w + 2) * 4 + 3]).toBe(255)
    expect(rgba[(2 * w + 3) * 4 + 3]).toBe(255)
  })

  it('buildGeoTiffTileGeometry 在 Float64 下精确投影四角并支持 DSM 高程起伏与向上法线', () => {
    const geoOrigin: GeoOriginConfig = {
      crs: 'EPSG:4526',
      originEasting: 38500000,
      originNorthing: 3350000,
      originElevation: 500,
      heightDatum: 'cgcs-1985',
    }

    // 100m x 80m DOM，中心恰好落在 geoOrigin
    const dsmValues = new Float32Array([
      510, 512,
      504, 506,
    ])
    const geo = buildGeoTiffTileGeometry({
      boundsGeo: [38499950, 3349960, 38500050, 3350040],
      uRange: [0, 1],
      vRange: [0, 1],
      segX: 4,
      segY: 4,
      sourceCrs: 'EPSG:4526',
      geoOrigin,
      sceneGroundY: 0,
      dsm: {
        width: 2,
        height: 2,
        bounds: [38499950, 3349960, 38500050, 3350040],
        values: dsmValues,
        minElev: 504,
        medianElev: 508,
      },
    })

    const pos = geo.getAttribute('position')
    const nor = geo.getAttribute('normal')
    expect(pos.count).toBe(25)
    // 西北角 (ix=0, iy=0): X=-50, Z=-40, Y=510-500=10
    expect(pos.getX(0)).toBeCloseTo(-50, 3)
    expect(pos.getY(0)).toBeCloseTo(10, 3)
    expect(pos.getZ(0)).toBeCloseTo(-40, 3)
    // 东南角 (ix=4, iy=4): X=+50, Z=+40, Y=506-500=6
    expect(pos.getX(24)).toBeCloseTo(50, 3)
    expect(pos.getY(24)).toBeCloseTo(6, 3)
    expect(pos.getZ(24)).toBeCloseTo(40, 3)
    // 法线朝上 (+Y > 0.9)
    expect(nor.getY(12)).toBeGreaterThan(0.9)

    geo.dispose()
  })

  it('buildGeoTiffTileGeometry 支持 DSM align-ground / ellipsoidal 高程模式与无 GeoOrigin 水平对准模型中心', () => {
    const geoOrigin: GeoOriginConfig = {
      crs: 'EPSG:4549',
      originEasting: 584977.942,
      originNorthing: 3413444.122,
      originElevation: 0,
      northRotationDeg: -134.663449,
      heightDatum: 'cgcs-1985',
    }
    // 模拟 DJI Terra 椭球高 DSM（地面约 12.0m、屋顶 15.0m，但 minElev 含 -48m 噪点）
    const dsmValues = new Float32Array([
      12.0, 12.0,
      12.0, 15.0,
    ])
    const dsm = {
      width: 2,
      height: 2,
      bounds: [584927.942, 3413394.122, 585027.942, 3413494.122] as [number, number, number, number],
      values: dsmValues,
      minElev: -48.25,
      medianElev: 12.0,
      groundElev: 12.0,
    }

    // 1. align-ground：地面严格贴齐 sceneGroundY=2.4m，屋顶高出 3m (=5.4m)，不受 -48m 噪点干扰
    const geoAligned = buildGeoTiffTileGeometry({
      boundsGeo: dsm.bounds,
      uRange: [0, 1],
      vRange: [0, 1],
      segX: 2,
      segY: 2,
      sourceCrs: 'EPSG:4549',
      geoOrigin,
      dsmElevationMode: 'align-ground',
      sceneGroundY: 2.4,
      dsm,
    })
    const posAligned = geoAligned.getAttribute('position')
    expect(posAligned.getY(0)).toBeCloseTo(2.4, 3)
    expect(posAligned.getY(8)).toBeCloseTo(5.4, 3)
    geoAligned.dispose()

    // 2. ellipsoidal：2D 投影 DSM 开启 EGM96 纠偏后，高程自动扣除嘉善地区大地水准面高（约 7.8m）
    const geoEllip = buildGeoTiffTileGeometry({
      boundsGeo: dsm.bounds,
      uRange: [0, 1],
      vRange: [0, 1],
      segX: 2,
      segY: 2,
      sourceCrs: 'EPSG:4549',
      geoOrigin,
      autoGeoidCompensation: true,
      dsmElevationMode: 'ellipsoidal',
      sceneGroundY: 2.4,
      dsm,
    })
    const posEllip = geoEllip.getAttribute('position')
    expect(posEllip.getY(0)).toBeLessThan(6)
    expect(posEllip.getY(0)).toBeGreaterThan(1)
    geoEllip.dispose()

    // 3. 无 GeoOrigin 智能居中模式：使用 groundElev 而非 -48m minElev，且水平中心对准 sceneModelCenterXZ
    const geoSmart = buildGeoTiffTileGeometry({
      boundsGeo: dsm.bounds,
      uRange: [0, 1],
      vRange: [0, 1],
      segX: 2,
      segY: 2,
      sceneGroundY: 2.4,
      sceneModelCenterXZ: [120, -35],
      dsm,
    })
    const posSmart = geoSmart.getAttribute('position')
    // 中心顶点 idx=4 应落在 (120, _, -35)
    expect(posSmart.getX(4)).toBeCloseTo(120, 3)
    expect(posSmart.getZ(4)).toBeCloseTo(-35, 3)
    // 西北角高程应为 (12.0 - 12.0) + 2.4 = 2.4，绝不因 minElev=-48.25 飞到 +62m
    expect(posSmart.getY(0)).toBeCloseTo(2.4, 3)
    geoSmart.dispose()
  })
})

describe('3D Tiles Float64 变换矩阵组装与微调一致性', () => {
  it('lodQualityToErrorTarget 与 ECEF 坐标探测', () => {
    expect(lodQualityToErrorTarget('fast')).toBe(16)
    expect(lodQualityToErrorTarget('hd')).toBe(4)
    expect(lodQualityToErrorTarget('ultra')).toBe(1)

    const chengduEcef = geodeticToEcef(104.0668, 30.5728, 500)
    expect(detectEcefFromPosition(...chengduEcef)).toBe(true)
    expect(detectEcefFromPosition(100, 20, -50)).toBe(false)
  })

  it('用户微调矩阵与 @bimvz/geo-oblique applyCalibrationToPoint 完全一致', () => {
    const adjust = buildUserAdjustmentMatrix({
      offsetX: 12.5,
      offsetY: -3.2,
      offsetZ: 8.75,
      rotationDeg: 27.5,
      scale: 1,
    })
    const p: [number, number, number] = [15, 4, -22]
    const byMat = transformPointByMatrix4(adjust, p[0], p[1], p[2])
    const byCalib = applyCalibrationToPoint(p, {
      offsetX: 12.5,
      offsetY: -3.2,
      offsetZ: 8.75,
      rotationDeg: 27.5,
    })
    expect(byMat[0]).toBeCloseTo(byCalib[0], 9)
    expect(byMat[1]).toBeCloseTo(byCalib[1], 9)
    expect(byMat[2]).toBeCloseTo(byCalib[2], 9)
  })

  it('ECEF 3D Tiles 结合 GeoOrigin 与用户偏移精确落位到场景原点', () => {
    const lon = 104.0668
    const lat = 30.5728
    const elev = 500
    const [e0, n0] = transformPoint(lon, lat, elev, 'EPSG:4326', 'EPSG:4524')
    const geoOrigin: GeoOriginConfig = {
      crs: 'EPSG:4524',
      originEasting: e0,
      originNorthing: n0,
      originElevation: elev,
      heightDatum: 'ellipsoidal',
    }
    const baseMat = computeTilesetBaseMatrix({
      hasEcefGeoRef: true,
      geoOrigin,
      config: { autoGeoidCompensation: false },
    })
    const finalMat = composeObliqueFinalMatrix(baseMat, {
      offsetX: 2,
      offsetY: -1,
      offsetZ: 3,
      rotationDeg: 0,
      scale: 1,
    })
    const originEcef = geodeticToEcef(lon, lat, elev)
    const mapped = transformPointByMatrix4(finalMat, ...originEcef)
    expect(mapped[0]).toBeCloseTo(2, 3)
    expect(mapped[1]).toBeCloseTo(-1, 3)
    expect(mapped[2]).toBeCloseTo(3, 3)
  })

  it('无 GeoOrigin + ECEF 3D Tiles 智能居中自动旋正至 ENU Y-up 且底面贴齐 sceneGroundY', () => {
    const lon = 104.0668
    const lat = 30.5728
    const pBottom = geodeticToEcef(lon, lat, 500)
    const pCenter = geodeticToEcef(lon, lat, 520)
    const pTop = geodeticToEcef(lon, lat, 540)

    // 模拟在 ENU Y-up 旋正矩阵下实测的局部包围盒（宽 100m，高 40m，居中于 h=520 → Y ∈ [-20, 20]）
    const baseMat = computeTilesetBaseMatrix({
      hasEcefGeoRef: true,
      geoOrigin: undefined,
      config: { autoGeoidCompensation: false },
      ecefCenter: pCenter,
      alignedBoundingBox: [-50, -20, -50, 50, 20, 50],
      sceneGroundY: -2,
    })

    const mappedBottom = transformPointByMatrix4(baseMat, ...pBottom)
    const mappedTop = transformPointByMatrix4(baseMat, ...pTop)

    // 底面严格落在 (0, -2, 0)，顶面在 (0, 38, 0)，局部地表法线严格朝 +Y（零歪斜）
    expect(mappedBottom[0]).toBeCloseTo(0, 3)
    expect(mappedBottom[1]).toBeCloseTo(-2, 3)
    expect(mappedBottom[2]).toBeCloseTo(0, 3)
    expect(mappedTop[0]).toBeCloseTo(0, 3)
    expect(mappedTop[1]).toBeCloseTo(38, 3)
    expect(mappedTop[2]).toBeCloseTo(0, 3)
  })

  it('无 GeoOrigin 本地坐标智能居中模式将瓦片包围盒移至原点并贴合 sceneGroundY', () => {
    const baseMat = computeTilesetBaseMatrix({
      hasEcefGeoRef: false,
      config: {},
      rawBoundingBox: [100, 12, 200, 200, 52, 300],
      sceneGroundY: -2,
    })
    const centerBottom = transformPointByMatrix4(baseMat, 150, 12, 250)
    expect(centerBottom[0]).toBeCloseTo(0, 6)
    expect(centerBottom[1]).toBeCloseTo(-2, 6)
    expect(centerBottom[2]).toBeCloseTo(0, 6)
  })
})

describe('ObliqueTerrainManager 增量热更新、状态同步与挖洞拾取剔除', () => {
  function createMockRuntime(item: ObliqueLayerRenderItem): ObliqueLayerRuntime & {
    syncCalls: number
    disposed: boolean
  } {
    const root = new THREE.Group()
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(100, 100).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })
    )
    root.add(mesh)
    root.updateMatrixWorld(true)

    let currentItem = item
    const rt = {
      id: item.config.id,
      root,
      syncCalls: 1,
      disposed: false,
      sync(next: ObliqueLayerRenderItem) {
        currentItem = next
        rt.syncCalls++
        root.visible = next.config.enabled !== false
      },
      update() {},
      getStatus(): ObliqueLayerRuntimeStatus {
        return {
          id: currentItem.config.id,
          state: 'ready',
          boundsLocal: [-50, 0, -50, 50, 10, 50],
          loadedTiles: 4,
        }
      },
      isStreaming() {
        return false
      },
      getBoundsBox3() {
        return new THREE.Box3(new THREE.Vector3(-50, 0, -50), new THREE.Vector3(50, 10, 50))
      },
      dispose() {
        rt.disposed = true
        mesh.geometry.dispose()
        ;(mesh.material as THREE.Material).dispose()
      },
    }
    return rt
  }

  it('参数热更新不重建运行时，删除图层自动释放资源，并正确响应挖洞拾取剔除', () => {
    const created: Array<ReturnType<typeof createMockRuntime>> = []
    const mgr = new ObliqueTerrainManager({}, (item) => {
      const rt = createMockRuntime(item)
      created.push(rt)
      return rt
    })

    const cfg = createDefaultObliqueLayerConfig({
      id: 'layer-1',
      name: '大疆3DTiles',
      format: '3dtiles',
      sourceRootPath: 'D:/dji',
      entryFilePath: 'D:/dji/tileset.json',
      hideDefaultGround: true,
    })

    const item1: ObliqueLayerRenderItem = {
      config: cfg,
      entryUrl: 'bimvz-oblique://root/tok/tileset.json',
    }
    mgr.sync([item1])
    expect(created.length).toBe(1)
    expect(mgr.shouldHideDefaultGround()).toBe(true)
    expect(mgr.getMaxExtentRadius()).toBeGreaterThan(70)
    expect(mgr.getStatuses()[0]?.loadedTiles).toBe(4)

    // 修改滑块参数（透明度、亮度、挖洞区）只热更新 sync，不重建实例
    const item1Updated: ObliqueLayerRenderItem = {
      ...item1,
      config: {
        ...cfg,
        opacity: 0.7,
        brightness: 1.2,
        zones: [
          {
            id: 'hole',
            name: '桥位挖洞',
            mode: 'cutout',
            enabled: true,
            polygonXZ: [[-10, -10], [10, -10], [10, 10], [-10, 10]],
          },
        ],
      },
    }
    mgr.sync([item1Updated])
    expect(created.length).toBe(1)
    expect(created[0]!.syncCalls).toBe(2)

    // 射线打在挖洞区中心 (0, 0) 应被剔除返回 null；打在挖洞区外 (25, 0) 应命中
    const rayInside = new THREE.Raycaster(new THREE.Vector3(0, 50, 0), new THREE.Vector3(0, -1, 0))
    expect(mgr.pick(rayInside)).toBeNull()

    const rayOutside = new THREE.Raycaster(new THREE.Vector3(25, 50, 0), new THREE.Vector3(0, -1, 0))
    const hit = mgr.pick(rayOutside)
    expect(hit).not.toBeNull()
    expect(hit!.point[0]).toBeCloseTo(25, 3)
    expect(hit!.point[1]).toBeCloseTo(0, 3)
    expect(hit!.layerId).toBe('layer-1')

    // 移除图层后彻底 dispose
    mgr.sync([])
    expect(created[0]!.disposed).toBe(true)
    expect(mgr.shouldHideDefaultGround()).toBe(false)
    expect(mgr.getStatuses().length).toBe(0)

    mgr.dispose()
  })
})

describe('model-loader 大坐标归中自动记录 rawOrigin', () => {
  it('centerXZ / groundToZero 扣除原始大坐标时在返回结果附带 rawOrigin', async () => {
    const objText = `
o BigCoordPier
v 500000 100 3350000
v 500010 100 3350000
v 500010 120 3350010
v 500000 120 3350010
f 1 2 3
f 1 3 4
`
    const parsed = await parseModelBytes('big.obj', new TextEncoder().encode(objText))
    const prepared = prepareModelPartsForImport(parsed, {
      scale: 1,
      zUpToYUp: false,
      centerXZ: true,
      groundToZero: true,
      baseY: 0,
      mergeIntoSingle: false,
    })

    expect(prepared.rawOrigin).toBeDefined()
    expect(prepared[0]?.rawOrigin).toEqual(prepared.rawOrigin)
    expect(prepared.rawOrigin![0]).toBeCloseTo(500005, 0)
    expect(prepared.rawOrigin![1]).toBeCloseTo(100, 0)
    expect(prepared.rawOrigin![2]).toBeCloseTo(3350005, 0)
  })
})

describe('TilesObliqueLayer Draco 注册、ECEF 包围盒变换与释放', () => {
  it('ECEF tileset 加载根节点后能正确换算场景局部包围盒，且配置 DRACOLoader 并安全 dispose', () => {
    const cfg = createDefaultObliqueLayerConfig({
      id: 'layer-ecef-tiles',
      name: '嘉善大桥 3D Tiles',
      format: '3dtiles',
      sourceRootPath: 'D:/scenes/models',
      entryFilePath: 'D:/scenes/models/pc/0/terra_b3dms/tileset.json',
      sourceCrs: 'EPSG:4978',
    })
    const geoOrigin: GeoOriginConfig = {
      crs: 'EPSG:4549',
      originEasting: 584977.942103,
      originNorthing: 3413444.122207,
      originElevation: 0,
      northRotationDeg: -134.663449,
      heightDatum: 'cgcs-1985',
    }

    const layer = new TilesObliqueLayer(
      {
        config: cfg,
        entryUrl: 'bimvz-oblique://root/tok/pc/0/terra_b3dms/tileset.json',
      },
      geoOrigin,
      () => {}
    )

    const tr = (layer as unknown as { tilesRenderer: Record<string, unknown> }).tilesRenderer as {
      manager: THREE.LoadingManager
      rootTileset: unknown
      preprocessNode: (tile: Record<string, unknown>, dir: string) => void
      dispatchEvent: (ev: { type: string; tileset?: Record<string, unknown>; error?: Error; url?: string }) => void
    }

    // 1. 验证已挂载 GLTFExtensionsPlugin 与 DRACOLoader（支持 KHR_draco_mesh_compression）
    expect(tr.manager.getHandler('tile.glb')).not.toBeNull()
    expect(tr.manager.getHandler('tile.drc')).not.toBeNull()

    // 2. 模拟 terra_b3dms 根 tileset 加载完成（ECEF box）
    const rootTile: Record<string, unknown> = {
      boundingVolume: {
        box: [-2813817.0, 4703792.0, 3250599.75, 706.875, 0, 0, 0, 572.75, 0, 0, 0, 546.5],
      },
      geometricError: 2122.6,
      refine: 'REPLACE',
    }
    tr.preprocessNode(rootTile, '')
    tr.rootTileset = {
      asset: { gltfUpAxis: 'Z', version: '0.0' },
      root: rootTile,
    }
    tr.dispatchEvent({
      type: 'load-root-tileset',
      tileset: {
        asset: { gltfUpAxis: 'Z', version: '0.0' },
        root: rootTile,
      },
    })

    const status = layer.getStatus()
    expect(status.state).toBe('ready')
    expect(status.boundsLocal).toBeDefined()
    const box = layer.getBoundsBox3()
    expect(box).not.toBeNull()
    const center = box!.getCenter(new THREE.Vector3())
    expect(center.length()).toBeLessThan(2000)

    // 3. 验证子瓦片全部加载失败时不会静默伪装成无错误
    tr.dispatchEvent({ type: 'tiles-load-start' })
    tr.dispatchEvent({ type: 'load-error', error: new Error('Draco failed'), url: 'BlockX_L12_1.b3dm' })
    tr.dispatchEvent({ type: 'tiles-load-end' })
    expect(layer.getStatus().state).toBe('error')
    expect(layer.getStatus().message).toContain('Draco failed')

    // 4. 验证 dispose 不因未传 ktxLoader 而抛空指针
    expect(() => layer.dispose()).not.toThrow()
  })

  it('LOD 误差阈值、3D Tiles Mipmap+各向异性过滤与 LRU 缓存提升清晰度', () => {
    expect(lodQualityToErrorTarget('ultra')).toBe(1)
    expect(lodQualityToErrorTarget('hd')).toBe(4)
    expect(lodQualityToErrorTarget('fast')).toBe(16)

    // 模拟大疆 glTF 默认无 mipmap (LinearFilter) 与 anisotropy=1 纹理
    const tex = new THREE.Texture()
    tex.minFilter = THREE.LinearFilter
    tex.generateMipmaps = false
    tex.anisotropy = 1
    const mat = new THREE.MeshStandardMaterial({ map: tex })
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat)

    enhanceObliqueObjectTextures(mesh, 16)
    expect(tex.minFilter).toBe(THREE.LinearMipmapLinearFilter)
    expect(tex.generateMipmaps).toBe(true)
    expect(tex.anisotropy).toBe(16)

    const cfg = createDefaultObliqueLayerConfig({
      id: 'layer-sharp-tiles',
      name: '清晰度测试 3D Tiles',
      format: '3dtiles',
      sourceRootPath: 'D:/scenes/models',
      entryFilePath: 'D:/scenes/models/pc/0/terra_b3dms/tileset.json',
      lodQuality: 'ultra',
    })
    const layer = new TilesObliqueLayer(
      { config: cfg, entryUrl: 'bimvz-oblique://root/tok/tileset.json' },
      undefined,
      () => {},
      () => 8
    )
    const tr = (layer as unknown as { tilesRenderer: Record<string, unknown> }).tilesRenderer as {
      errorTarget: number
      maxDepth: number
      lruCache: { maxSize: number; maxBytesSize: number }
      dispatchEvent: (ev: { type: string; scene?: THREE.Object3D }) => void
    }
    expect(tr.errorTarget).toBe(1)
    expect(tr.maxDepth).toBeGreaterThanOrEqual(28)
    expect(tr.lruCache.maxSize).toBeGreaterThanOrEqual(1200)
    expect(tr.lruCache.maxBytesSize).toBeGreaterThanOrEqual(1024 * 1024 * 1024)

    const tileTex = new THREE.Texture()
    tileTex.minFilter = THREE.LinearFilter
    tileTex.generateMipmaps = false
    tileTex.anisotropy = 1
    const tileMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ map: tileTex }))
    tr.dispatchEvent({ type: 'load-model', scene: tileMesh })
    expect(tileTex.minFilter).toBe(THREE.LinearMipmapLinearFilter)
    expect(tileTex.generateMipmaps).toBe(true)
    expect(tileTex.anisotropy).toBe(8)

    layer.dispose()
    mat.dispose()
    tex.dispose()
    tileTex.dispose()
  })
})
