import { describe, expect, it } from 'vitest'
import {
  computeEcefToSceneMatrix,
  computeEnuToSceneMatrix,
  computeLocalMetersToSceneOffset,
  detectChineseCrsFromCoords,
  ecefToGeodetic,
  estimateGeoidUndulationChina,
  geodeticToEcef,
  getChineseCrsPresets,
  projectedToSceneLocal,
  sceneLocalToProjected,
  transformPoint,
  transformPointByMatrix4,
  type GeoOriginConfig,
} from '../src'

describe('CRS registry & Float64 coordinate roundtrips', () => {
  it('registers CGCS2000 3-deg, 6-deg, UTM, Xian80, Beijing54 presets', () => {
    const presets = getChineseCrsPresets()
    const codes = new Set(presets.map((p) => p.code))
    expect(codes.has('EPSG:4513')).toBe(true)
    expect(codes.has('EPSG:4526')).toBe(true) // CGCS2000 3度带 38带
    expect(codes.has('EPSG:4533')).toBe(true)
    expect(codes.has('EPSG:4534')).toBe(true)
    expect(codes.has('EPSG:4554')).toBe(true)
    expect(codes.has('EPSG:4491')).toBe(true)
    expect(codes.has('EPSG:4512')).toBe(true)
    expect(codes.has('EPSG:4490')).toBe(true)
    expect(codes.has('EPSG:4326')).toBe(true)
    expect(codes.has('EPSG:4978')).toBe(true)
    expect(codes.has('EPSG:3857')).toBe(true)
    expect(codes.has('EPSG:32643')).toBe(true)
    expect(codes.has('EPSG:32654')).toBe(true)
    expect(codes.has('EPSG:2362')).toBe(true) // Xian80 38带
    expect(codes.has('EPSG:2414')).toBe(true) // Beijing54 38带
  })

  it('roundtrips CGCS2000 3-deg (with/without zone) <-> UTM <-> ECEF <-> Scene Local < 0.001 m', () => {
    // 深圳 / 广州附近：东经 114.05°, 北纬 22.55°, 高程 35.6 m（CGCS2000 3度带 38带 CM=114°E）
    const [e38, n38, h0] = transformPoint(114.05, 22.55, 35.6, 'EPSG:4326', 'EPSG:4526')

    // 含带号 38带 (EPSG:4526) <-> 不含带号 CM=114°E (EPSG:4547)
    const [eNoZone, nNoZone, hNoZone] = transformPoint(e38, n38, h0, 'EPSG:4526', 'EPSG:4547')
    expect(Math.abs(e38 - 38_000_000 - eNoZone)).toBeLessThan(1e-6)
    expect(Math.abs(n38 - nNoZone)).toBeLessThan(1e-6)
    expect(Math.abs(h0 - hNoZone)).toBeLessThan(1e-9)

    // CGCS2000 3度带 <-> WGS84 UTM 50N (EPSG:32650) <-> ECEF (EPSG:4978) <-> 回到 EPSG:4526
    const [utmE, utmN, utmH] = transformPoint(e38, n38, h0, 'EPSG:4526', 'EPSG:32650')
    const [ecefX, ecefY, ecefZ] = transformPoint(utmE, utmN, utmH, 'EPSG:32650', 'EPSG:4978')
    const [backE, backN, backH] = transformPoint(ecefX, ecefY, ecefZ, 'EPSG:4978', 'EPSG:4526')

    expect(Math.abs(backE - e38)).toBeLessThan(0.001)
    expect(Math.abs(backN - n38)).toBeLessThan(0.001)
    expect(Math.abs(backH - h0)).toBeLessThan(0.001)

    // 场景局部 Y-up 往返（带北向旋转）
    const geoOrigin: GeoOriginConfig = {
      crs: 'EPSG:4526',
      originEasting: e38 - 125.5,
      originNorthing: n38 - 240.25,
      originElevation: 10.0,
      northRotationDeg: 27.5,
      heightDatum: 'cgcs-1985',
    }

    const local = projectedToSceneLocal(utmE, utmN, utmH, 'EPSG:32650', geoOrigin)
    const [rtE, rtN, rtH] = sceneLocalToProjected(local[0], local[1], local[2], geoOrigin, 'EPSG:4526')
    expect(Math.abs(rtE - e38)).toBeLessThan(0.001)
    expect(Math.abs(rtN - n38)).toBeLessThan(0.001)
    expect(Math.abs(rtH - h0)).toBeLessThan(0.001)
  })

  it('supports geodetic <-> ECEF analytical roundtrip at sub-micrometer precision', () => {
    const samples: Array<[number, number, number]> = [
      [104.0668, 30.5728, 502.35], // 成都
      [116.4074, 39.9042, 43.2],   // 北京
      [121.4737, 31.2304, 12.8],   // 上海
      [114.0579, 22.5431, 88.5],   // 深圳
    ]
    for (const [lon, lat, h] of samples) {
      const [x, y, z] = geodeticToEcef(lon, lat, h)
      const [lon2, lat2, h2] = ecefToGeodetic(x, y, z)
      expect(Math.abs(lon2 - lon)).toBeLessThan(1e-11)
      expect(Math.abs(lat2 - lat)).toBeLessThan(1e-11)
      expect(Math.abs(h2 - h)).toBeLessThan(1e-6)
    }
  })

  it('supports ENU:lat,lon and WKT / Proj4 string inputs in transformPoint', () => {
    const enuCrs = 'ENU:30.2741,120.1551'
    const [e, n, h] = transformPoint(100, 200, 15, enuCrs, 'EPSG:4528') // 40带 120°E
    const [bx, by, bz] = transformPoint(e, n, h, 'EPSG:4528', enuCrs)
    expect(Math.abs(bx - 100)).toBeLessThan(0.005)
    expect(Math.abs(by - 200)).toBeLessThan(0.005)
    expect(Math.abs(bz - 15)).toBeLessThan(0.01)

    const proj4Custom = '+proj=tmerc +lat_0=0 +lon_0=114 +k=1 +x_0=38500000 +y_0=0 +ellps=GRS80 +units=m +no_defs'
    const p1 = transformPoint(114.1, 22.6, 0, 'EPSG:4326', 'EPSG:4526')
    const p2 = transformPoint(114.1, 22.6, 0, 'EPSG:4326', proj4Custom)
    expect(Math.abs(p1[0] - p2[0])).toBeLessThan(1e-6)
    expect(Math.abs(p1[1] - p2[1])).toBeLessThan(1e-6)

    // 支持工程常见自定义中央子午线简写（如 CGCS2000_120d47m）精确转换到 EPSG:4549
    const [e4549, n4549] = transformPoint(510039.123593, 3413111.142025, 2.4, 'CGCS2000_120d47m', 'EPSG:4549')
    expect(e4549).toBeCloseTo(584977.942, 2)
    expect(n4549).toBeCloseTo(3413444.122, 2)
  })
})

describe('detectChineseCrsFromCoords', () => {
  it('identifies 8-digit CGCS2000 3-deg zone 38 and detects CAD E/N swap', () => {
    const normal = detectChineseCrsFromCoords(38512345.67, 2501234.56)
    expect(normal.detected).toBe(true)
    expect(normal.suggestedCrs).toBe('EPSG:4526')
    expect(normal.zone).toBe(38)
    expect(normal.zoneWidthDeg).toBe(3)
    expect(normal.eastNorthSwapped).toBe(false)

    // CAD 常见 X=北, Y=东 互换
    const swapped = detectChineseCrsFromCoords(2501234.56, 38512345.67)
    expect(swapped.detected).toBe(true)
    expect(swapped.suggestedCrs).toBe('EPSG:4526')
    expect(swapped.eastNorthSwapped).toBe(true)
    expect(swapped.normalizedEasting).toBeCloseTo(38512345.67, 6)
    expect(swapped.normalizedNorthing).toBeCloseTo(2501234.56, 6)
  })

  it('identifies geographic lon/lat, 6-deg zone, Web Mercator and 6-digit no-zone', () => {
    const geo = detectChineseCrsFromCoords(116.39, 39.91)
    expect(geo.suggestedCrs).toBe('EPSG:4490')
    expect(geo.eastNorthSwapped).toBe(false)

    const z6 = detectChineseCrsFromCoords(19520000, 3420000)
    expect(z6.suggestedCrs).toBe('EPSG:4497') // 13+6=19带
    expect(z6.zoneWidthDeg).toBe(6)

    const wm = detectChineseCrsFromCoords(12958000, 4852000)
    expect(wm.suggestedCrs).toBe('EPSG:3857')

    const noZone = detectChineseCrsFromCoords(512345, 3365000)
    expect(noZone.detected).toBe(true)
    expect(noZone.suggestedCrs).toBeUndefined()
    expect(noZone.candidateCrs.length).toBeGreaterThan(0)
  })
})

describe('computeEcefToSceneMatrix & computeEnuToSceneMatrix across China', () => {
  const chinaSites: Array<{
    name: string
    crs: string
    lon: number
    lat: number
    elev: number
    northRot: number
  }> = [
    // 成都（35带 CM=105°E，故意偏离中央子午线 0.93° 检验子午线收敛角）
    { name: 'Chengdu', crs: 'EPSG:4523', lon: 104.07, lat: 30.67, elev: 500, northRot: 0 },
    // 深圳（38带 CM=114°E，带北向旋转）
    { name: 'Shenzhen', crs: 'EPSG:4526', lon: 114.06, lat: 22.54, elev: 25, northRot: 32.5 },
    // 北京（39带 CM=117°E，偏离 0.6°）
    { name: 'Beijing', crs: 'EPSG:4527', lon: 116.4, lat: 39.9, elev: 45, northRot: -18 },
    // 杭州（40带 CM=120°E，近中央子午线）
    { name: 'Hangzhou', crs: 'EPSG:4528', lon: 120.15, lat: 30.28, elev: 15, northRot: 0 },
  ]

  for (const site of chinaSites) {
    it(`maps ECEF points accurately to Three.js Y-up at ${site.name} (${site.crs}, rot=${site.northRot}°)`, () => {
      const [e0, n0] = transformPoint(site.lon, site.lat, site.elev, 'EPSG:4326', site.crs)
      const geoOrigin: GeoOriginConfig = {
        crs: site.crs,
        originEasting: e0,
        originNorthing: n0,
        originElevation: site.elev,
        northRotationDeg: site.northRot,
        heightDatum: 'ellipsoidal',
      }

      const mat = computeEcefToSceneMatrix(geoOrigin, { applyGeoidCompensation: false })
      expect(mat).toHaveLength(16)

      // 1) 原点 ECEF 必须精确映射到 (0, 0, 0)
      const originEcef = geodeticToEcef(site.lon, site.lat, site.elev)
      const mappedOrigin = transformPointByMatrix4(mat, originEcef[0], originEcef[1], originEcef[2])
      expect(Math.hypot(mappedOrigin[0], mappedOrigin[1], mappedOrigin[2])).toBeLessThan(1e-7)

      // 2) 测试东/北/高三个方向的真实投影偏移点，与 projectedToSceneLocal 逐轴核对（校验符号与收敛角！）
      const testOffsets: Array<[number, number, number]> = [
        [100, 0, 0],     // 纯东 +100m -> rot=0 时 (100, 0, 0)
        [0, 100, 0],     // 纯北 +100m -> rot=0 时 (0, 0, -100)
        [0, 0, 45],      // 纯高 +45m  -> (0, 45, 0)
        [-80, 120, 22.5],
      ]

      for (const [dE, dN, dH] of testOffsets) {
        const expected = projectedToSceneLocal(e0 + dE, n0 + dN, site.elev + dH, site.crs, geoOrigin)
        const [lonP, latP] = transformPoint(e0 + dE, n0 + dN, 0, site.crs, 'EPSG:4326')
        const ecefP = geodeticToEcef(lonP, latP, site.elev + dH)
        const actual = transformPointByMatrix4(mat, ecefP[0], ecefP[1], ecefP[2])

        // 150 m 范围内平面误差应远小于 5 mm（仅有地球曲率 ~0.001 m 垂直弧高）
        expect(Math.abs(actual[0] - expected[0])).toBeLessThan(0.005)
        expect(Math.abs(actual[2] - expected[2])).toBeLessThan(0.005)
        expect(Math.abs(actual[1] - expected[1])).toBeLessThan(0.01)
      }
    })
  }

  it('applies China EGM96 geoid compensation when heightDatum is cgcs-1985', () => {
    const lon = 104.07
    const lat = 30.67
    const [e0, n0] = transformPoint(lon, lat, 500, 'EPSG:4326', 'EPSG:4523')
    const geoidN = estimateGeoidUndulationChina(lon, lat)
    expect(geoidN).toBeLessThan(-30) // 成都约 -37m 左右
    expect(geoidN).toBeGreaterThan(-43)

    const geoOrigin: GeoOriginConfig = {
      crs: 'EPSG:4523',
      originEasting: e0,
      originNorthing: n0,
      originElevation: 500, // 1985 国家高程 500 m
      heightDatum: 'cgcs-1985',
    }

    // 无人机测得同一点的 WGS84 椭球高为 500 + geoidN
    const ecefDroneGround = geodeticToEcef(lon, lat, 500 + geoidN)
    const mat = computeEcefToSceneMatrix(geoOrigin)
    const mapped = transformPointByMatrix4(mat, ecefDroneGround[0], ecefDroneGround[1], ecefDroneGround[2])
    expect(Math.abs(mapped[0])).toBeLessThan(1e-6)
    expect(Math.abs(mapped[1])).toBeLessThan(1e-6) // 补偿后地面精确贴合 Y=0
    expect(Math.abs(mapped[2])).toBeLessThan(1e-6)
  })

  it('computes computeEnuToSceneMatrix and computeLocalMetersToSceneOffset accurately', () => {
    const lon = 120.15
    const lat = 30.28
    const [e0, n0] = transformPoint(lon, lat, 20, 'EPSG:4326', 'EPSG:4528')
    const geoOrigin: GeoOriginConfig = {
      crs: 'EPSG:4528',
      originEasting: e0,
      originNorthing: n0,
      originElevation: 20,
      heightDatum: 'ellipsoidal',
    }

    const enuMat = computeEnuToSceneMatrix(lat, lon, 20, geoOrigin, { applyGeoidCompensation: false })
    // ENU (E=50, N=80, U=12) -> Three.js Y-up 约 (50, 12, -80)
    const pt = transformPointByMatrix4(enuMat, 50, 80, 12)
    expect(Math.abs(pt[0] - 50)).toBeLessThan(0.2) // 0.15° 偏离中央子午线带来的微小收敛角
    expect(Math.abs(pt[1] - 12)).toBeLessThan(0.01)
    expect(Math.abs(pt[2] - -80)).toBeLessThan(0.2)

    const localRes = computeLocalMetersToSceneOffset(
      'EPSG:4528',
      [e0 + 30, n0 + 40, 25],
      geoOrigin,
    )
    expect(localRes.offset[0]).toBeCloseTo(30, 5)
    expect(localRes.offset[1]).toBeCloseTo(5, 5)
    expect(localRes.offset[2]).toBeCloseTo(-40, 5)
    expect(Math.abs(localRes.rotationDeg)).toBeLessThan(1e-4)

    // 局部 Z-up 点 (10, 20, 3) 映射到场景局部应为 (30+10, 5+3, -(40+20)) = (40, 8, -60)
    const mappedLocal = transformPointByMatrix4(localRes.matrix, 10, 20, 3)
    expect(mappedLocal[0]).toBeCloseTo(40, 4)
    expect(mappedLocal[1]).toBeCloseTo(8, 4)
    expect(mappedLocal[2]).toBeCloseTo(-60, 4)
  })
})

describe('estimateGeoidUndulationChina sanity across regions', () => {
  it('returns physically reasonable EGM96 undulation values across Chinese cities', () => {
    expect(estimateGeoidUndulationChina(116.4, 39.9)).toBeGreaterThan(-14) // 北京 ~ -9m
    expect(estimateGeoidUndulationChina(116.4, 39.9)).toBeLessThan(-4)

    expect(estimateGeoidUndulationChina(121.5, 31.2)).toBeGreaterThan(5)   // 上海 ~ +10m
    expect(estimateGeoidUndulationChina(121.5, 31.2)).toBeLessThan(15)

    expect(estimateGeoidUndulationChina(114.0, 22.5)).toBeGreaterThan(-8)  // 深圳 ~ -3m
    expect(estimateGeoidUndulationChina(114.0, 22.5)).toBeLessThan(3)

    expect(estimateGeoidUndulationChina(87.6, 43.8)).toBeGreaterThan(-52)  // 乌鲁木齐 ~ -45m
    expect(estimateGeoidUndulationChina(87.6, 43.8)).toBeLessThan(-40)
  })
})
