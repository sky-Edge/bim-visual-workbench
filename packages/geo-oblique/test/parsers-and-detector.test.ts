import { describe, expect, it } from 'vitest'
import {
  classifyDjiFiles,
  computeWorldFileBounds,
  geodeticToEcef,
  parseMetadataXml,
  parseTilesetJsonHeader,
  parseWorldFile,
  worldFilePixelToGeo,
} from '../src'

describe('parseMetadataXml', () => {
  it('parses EPSG SRS and comma-separated SRSOrigin', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<ModelMetadata version="1">
  <!-- DJI Terra export -->
  <SRS>EPSG:4526</SRS>
  <SRSOrigin>38512000.5,2503400.25,18.4</SRSOrigin>
  <Texture><ColorSource>Visible</ColorSource></Texture>
</ModelMetadata>`
    const res = parseMetadataXml(xml)
    expect(res.version).toBe('1')
    expect(res.srsKind).toBe('epsg')
    expect(res.crs).toBe('EPSG:4526')
    expect(res.srsOrigin).toEqual([38512000.5, 2503400.25, 18.4])
  })

  it('parses ENU:lat,lon format from DJI Terra', () => {
    const xml = `<ModelMetadata version="1">
  <SRS>ENU:30.274123,120.155145</SRS>
  <SRSOrigin>0,0,0</SRSOrigin>
</ModelMetadata>`
    const res = parseMetadataXml(xml)
    expect(res.srsKind).toBe('enu')
    expect(res.crs).toBe('ENU:30.274123,120.155145')
    expect(res.enuOrigin).toEqual({ latDeg: 30.274123, lonDeg: 120.155145, heightM: 0 })
    expect(res.srsOrigin).toEqual([0, 0, 0])
  })

  it('extracts top-level PROJCS EPSG from WKT without being fooled by nested GEOGCS AUTHORITY', () => {
    const wkt = `PROJCS["CGCS2000 / 3-degree Gauss-Kruger zone 38",GEOGCS["China Geodetic Coordinate System 2000",DATUM["China_2000",SPHEROID["CGCS2000",6378137,298.257222101,AUTHORITY["EPSG","1024"]],AUTHORITY["EPSG","1043"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4490"]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",114],PARAMETER["scale_factor",1],PARAMETER["false_easting",38500000],PARAMETER["false_northing",0],UNIT["metre",1,AUTHORITY["EPSG","9001"]],AUTHORITY["EPSG","4526"]]`
    const xml = `<ModelMetadata><SRS>${wkt}</SRS><SRSOrigin>38500000 2500000 10</SRSOrigin></ModelMetadata>`
    const res = parseMetadataXml(xml)
    expect(res.srsKind).toBe('epsg')
    expect(res.crs).toBe('EPSG:4526')
    expect(res.srsOrigin).toEqual([38500000, 2500000, 10])
  })
})

describe('parseWorldFile', () => {
  it('parses 6-parameter .tfw and computes pixel-to-geo and bounds', () => {
    const tfw = `0.05\n0.0\n0.0\n-0.05\n38500100.025\n2500999.975\n`
    const wf = parseWorldFile(tfw)
    expect(wf.pixelSizeX).toBeCloseTo(0.05, 9)
    expect(wf.pixelSizeY).toBeCloseTo(-0.05, 9)
    expect(wf.originX).toBeCloseTo(38500100.025, 6)
    expect(wf.originY).toBeCloseTo(2500999.975, 6)

    const [gx, gy] = worldFilePixelToGeo(wf, 100, 200)
    expect(gx).toBeCloseTo(38500105.025, 6)
    expect(gy).toBeCloseTo(2500989.975, 6)

    const bounds = computeWorldFileBounds(wf, 1000, 2000)
    expect(bounds[0]).toBeCloseTo(38500100, 6)
    expect(bounds[2]).toBeCloseTo(38500150, 6)
    expect(bounds[1]).toBeCloseTo(2500900, 6)
    expect(bounds[3]).toBeCloseTo(2501000, 6)
  })
})

describe('parseTilesetJsonHeader', () => {
  it('extracts ECEF center and geographic coordinates from root.transform + box', () => {
    const [ex, ey, ez] = geodeticToEcef(114.06, 22.54, 42.5)
    const tileset = {
      asset: { version: '1.0', tilesetVersion: 'dji-1.0' },
      geometricError: 512,
      root: {
        transform: [
          1, 0, 0, 0,
          0, 1, 0, 0,
          0, 0, 1, 0,
          ex, ey, ez, 1,
        ],
        boundingVolume: {
          box: [0, 0, 0, 200, 0, 0, 0, 150, 0, 0, 0, 30],
        },
        geometricError: 256,
      },
    }

    const header = parseTilesetJsonHeader(JSON.stringify(tileset))
    expect(header.assetVersion).toBe('1.0')
    expect(header.hasGeoReference).toBe(true)
    expect(header.boundingVolumeType).toBe('box')
    expect(header.centerGeographic).toBeDefined()
    expect(header.centerGeographic![0]).toBeCloseTo(114.06, 5)
    expect(header.centerGeographic![1]).toBeCloseTo(22.54, 5)
    expect(header.centerGeographic![2]).toBeCloseTo(42.5, 3)
    expect(header.estimatedExtentM).toBeCloseTo(400, 3)
  })

  it('extracts geographic center from region boundingVolume', () => {
    const deg2rad = Math.PI / 180
    const tileset = {
      asset: { version: '1.1' },
      root: {
        boundingVolume: {
          region: [
            120.14 * deg2rad,
            30.27 * deg2rad,
            120.16 * deg2rad,
            30.29 * deg2rad,
            10,
            70,
          ],
        },
      },
    }
    const header = parseTilesetJsonHeader(tileset)
    expect(header.hasGeoReference).toBe(true)
    expect(header.boundingVolumeType).toBe('region')
    expect(header.centerGeographic![0]).toBeCloseTo(120.15, 6)
    expect(header.centerGeographic![1]).toBeCloseTo(30.28, 6)
    expect(header.centerGeographic![2]).toBeCloseTo(40, 6)
    expect(header.estimatedExtentM).toBeGreaterThan(2000)
  })
})

describe('classifyDjiFiles', () => {
  it('recommends 3D Tiles first in a multi-format DJI Terra folder and deduplicates sub-tilesets', () => {
    const [ex, ey, ez] = geodeticToEcef(114.06, 22.54, 30)
    const tilesetText = JSON.stringify({
      asset: { version: '1.0' },
      root: {
        transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ex, ey, ez, 1],
        boundingVolume: { sphere: [0, 0, 0, 300] },
      },
    })
    const metaXml = `<ModelMetadata version="1"><SRS>EPSG:4526</SRS><SRSOrigin>38506000,2493000,25</SRSOrigin></ModelMetadata>`

    const res = classifyDjiFiles({
      rootPath: 'D:/DJI_Projects/SiteA',
      files: [
        { relativePath: 'models/pc/0/terra_b3dms/tileset.json', sizeBytes: 4096 },
        { relativePath: 'models/pc/0/terra_b3dms/Block/Tile_0_0/tileset.json', sizeBytes: 2048 },
        { relativePath: 'models/pc/0/terra_b3dms/Block/Tile_0_0/Tile_0_0.b3dm', sizeBytes: 15_000_000 },
        { relativePath: 'models/pc/0/terra_b3dms/Block/Tile_0_1/Tile_0_1.b3dm', sizeBytes: 18_000_000 },
        { relativePath: 'map/result.tif', sizeBytes: 120_000_000 },
        { relativePath: 'map/result.tfw', sizeBytes: 120 },
        { relativePath: 'map/dsm.tif', sizeBytes: 45_000_000 },
        { relativePath: 'models/pc/0/terra_objs/metadata.xml', sizeBytes: 512 },
        { relativePath: 'models/pc/0/terra_objs/Block/Tile_0/Tile_0.obj', sizeBytes: 12_000_000 },
        { relativePath: 'models/pc/0/terra_osgbs/metadata.xml', sizeBytes: 512 },
        { relativePath: 'models/pc/0/terra_osgbs/Data/Tile_0/Tile_0.osgb', sizeBytes: 20_000_000 },
      ],
      textContents: {
        'models/pc/0/terra_b3dms/tileset.json': tilesetText,
        'models/pc/0/terra_objs/metadata.xml': metaXml,
        'models/pc/0/terra_osgbs/metadata.xml': metaXml,
      },
    })

    expect(res.isDjiTerraStructure).toBe(true)
    expect(res.recommended?.format).toBe('3dtiles')
    expect(res.recommended?.entryRelativePath).toBe('models/pc/0/terra_b3dms/tileset.json')
    expect(res.recommended?.tileCount).toBe(2)
    expect(res.detectedCrs).toBe('EPSG:4978')
    expect(res.detectedCenterGeographic?.[0]).toBeCloseTo(114.06, 4)

    // 仅有一个 3dtiles 候选（子瓦片 tileset.json 不应重复出现）
    const tilesetCandidates = res.candidates.filter((c) => c.format === '3dtiles')
    expect(tilesetCandidates).toHaveLength(1)

    // DOM + DSM 已自动配对
    const domCandidate = res.candidates.find((c) => c.format === 'geotiff-dom')
    expect(domCandidate?.entryRelativePath).toBe('map/result.tif')
    expect(domCandidate?.dsmRelativePath).toBe('map/dsm.tif')

    // 同级可切换格式提示 & OSGB 已标记有可直读同级目录
    expect(res.siblingFormatHints.length).toBeGreaterThan(0)
    expect(res.osgbGuidance?.hasLoadableSibling).toBe(true)
  })

  it('pairs DOM + DSM + TFW and infers CRS from world file', () => {
    const res = classifyDjiFiles(
      [
        { relativePath: 'map/result.tif', sizeBytes: 80_000_000 },
        { relativePath: 'map/result.tif.ovr', sizeBytes: 10_000_000 },
        { relativePath: 'map/result.tfw', sizeBytes: 96 },
        { relativePath: 'map/dsm.tif', sizeBytes: 30_000_000 },
      ],
      {
        rootPath: 'D:/DJI/map',
        textContents: {
          'map/result.tfw': '0.05\n0\n0\n-0.05\n38512000\n2503000\n',
        },
      },
    )

    expect(res.recommended?.format).toBe('geotiff-dom')
    expect(res.recommended?.dsmRelativePath).toBe('map/dsm.tif')
    expect(res.recommended?.sourceCrs).toBe('EPSG:4526')
    expect(res.candidates).toHaveLength(1) // .ovr 被正确忽略
  })

  it('extracts EPSG:4549 from sibling .prj for 6-digit no-zone DOM and ignores gsddsm.tif as DOM', () => {
    const prj4549 =
      'PROJCS["CGCS2000 / 3-degree Gauss-Kruger CM 120E",GEOGCS["China Geodetic Coordinate System 2000",DATUM["China_2000",SPHEROID["CGCS2000",6378137,298.257222101,AUTHORITY["EPSG","1024"]],AUTHORITY["EPSG","1043"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4490"]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",120],PARAMETER["scale_factor",1],PARAMETER["false_easting",500000],PARAMETER["false_northing",0],UNIT["metre",1,AUTHORITY["EPSG","9001"]],AUTHORITY["EPSG","4549"]]'
    const res = classifyDjiFiles({
      rootPath: 'D:/DJI/20261206/map',
      files: [
        { relativePath: 'result.tif', sizeBytes: 450_000_000 },
        { relativePath: 'result.tfw', sizeBytes: 96 },
        { relativePath: 'result.prj', sizeBytes: 600 },
        { relativePath: 'gsddsm.tif', sizeBytes: 80_000_000 },
        { relativePath: 'dsm.tif', sizeBytes: 120_000_000 },
      ],
      textContents: {
        'result.tfw': '0.0331\n0\n0\n-0.0331\n584525.1861\n3413860.7429\n',
        'result.prj': prj4549,
      },
    })

    expect(res.candidates).toHaveLength(1)
    expect(res.recommended?.format).toBe('geotiff-dom')
    expect(res.recommended?.entryRelativePath).toBe('result.tif')
    expect(res.recommended?.dsmRelativePath).toBe('dsm.tif')
    expect(res.recommended?.sourceCrs).toBe('EPSG:4549')
    expect(res.detectedCrs).toBe('EPSG:4549')
    expect(res.recommended?.centerGeographic?.[0]).toBeCloseTo(120.8836, 3)
    expect(res.recommended?.centerGeographic?.[1]).toBeCloseTo(30.8426, 3)
  })

  it('detects pure OSGB folder, extracts metadata CRS/origin, and provides DJI Terra export guidance', () => {
    const metaXml = `<ModelMetadata version="1"><SRS>EPSG:4526</SRS><SRSOrigin>38512345,2501234,12.5</SRSOrigin></ModelMetadata>`
    const res = classifyDjiFiles({
      rootPath: 'D:/DJI/osgbs',
      files: [
        { relativePath: 'metadata.xml', sizeBytes: 420 },
        { relativePath: 'Data/Tile_+000_+000/Tile_+000_+000.osgb', sizeBytes: 5_000_000 },
        { relativePath: 'Data/Tile_+000_+001/Tile_+000_+001.osgb', sizeBytes: 6_000_000 },
      ],
      textContents: {
        'metadata.xml': metaXml,
      },
    })

    expect(res.recommended?.format).toBe('osgb-unsupported')
    expect(res.recommended?.loadable).toBe(false)
    expect(res.detectedCrs).toBe('EPSG:4526')
    expect(res.detectedOrigin).toEqual([38512345, 2501234, 12.5])
    expect(res.osgbGuidance).toBeDefined()
    expect(res.osgbGuidance?.hasLoadableSibling).toBe(false)
    expect(res.osgbGuidance?.detectedOsgbCount).toBe(2)
    expect(res.osgbGuidance?.steps.length).toBeGreaterThanOrEqual(2)
    expect(res.osgbGuidance?.message).toContain('B3DM')
  })
})
