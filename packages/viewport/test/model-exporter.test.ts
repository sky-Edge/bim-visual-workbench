import { beforeAll, describe, expect, it } from 'vitest'
import { makeBoxData } from '../src/geometry'
import { parseModelBytes, prepareModelPartsForImport } from '../src/model-loader'
import {
  EXPORT_MODEL_FORMATS,
  EXPORT_TARGET_SOFTWARE,
  computeModelExportPreview,
  exportSceneToModel,
  getExportFormatMeta,
  getExportTargetSoftware,
  type ModelExportOptions,
  type SceneExportInput,
  type SceneExportObject,
} from '../src/model-exporter'

// Minimal FileReader polyfill for Node environment so Three.js GLTFExporter works in Vitest
beforeAll(() => {
  if (typeof globalThis.FileReader === 'undefined') {
    class NodeFileReader {
      result: string | ArrayBuffer | null = null
      onloadend: (() => void) | null = null
      onerror: ((err: unknown) => void) | null = null

      readAsArrayBuffer(blob: Blob): void {
        void blob
          .arrayBuffer()
          .then((buf) => {
            this.result = buf
            this.onloadend?.()
          })
          .catch((e) => this.onerror?.(e))
      }

      readAsDataURL(blob: Blob): void {
        void blob
          .arrayBuffer()
          .then((buf) => {
            const b64 = Buffer.from(buf).toString('base64')
            this.result = `data:${blob.type || 'application/octet-stream'};base64,${b64}`
            this.onloadend?.()
          })
          .catch((e) => this.onerror?.(e))
      }
    }
    ;(globalThis as unknown as { FileReader: typeof NodeFileReader }).FileReader = NodeFileReader
  }
})

function buildSampleSceneInput(): SceneExportInput {
  const pierGeo = makeBoxData(2, 6, 2)
  const beamGeo = makeBoxData(10, 1.5, 3)

  const objects: SceneExportObject[] = [
    {
      id: 'grp-bridge',
      name: '主桥结构',
      kind: 'group',
      parentId: null,
      children: ['mesh-pier', 'mesh-beam'],
      visible: true,
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    },
    {
      id: 'mesh-pier',
      name: '1#桥墩',
      kind: 'mesh',
      parentId: 'grp-bridge',
      children: [],
      visible: true,
      transform: { position: [5, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      materialId: 'mat-concrete',
    },
    {
      id: 'mesh-beam',
      name: '箱梁',
      kind: 'mesh',
      parentId: 'grp-bridge',
      children: [],
      visible: true,
      transform: { position: [5, 6, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      materialId: 'mat-steel',
    },
    {
      id: 'mesh-hidden',
      name: '临时脚手架',
      kind: 'mesh',
      parentId: null,
      children: [],
      visible: false,
      transform: { position: [20, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      materialId: 'mat-concrete',
    },
  ]

  return {
    sceneName: '兴善大桥测试场景',
    objects,
    rootIds: ['grp-bridge', 'mesh-hidden'],
    materials: [
      {
        id: 'mat-concrete',
        name: 'C50 混凝土',
        baseColor: [0.65, 0.67, 0.7],
        roughness: 0.88,
        metalness: 0.04,
        opacity: 1,
        doubleSided: false,
      },
      {
        id: 'mat-steel',
        name: 'Q345 钢箱梁',
        baseColor: [0.32, 0.38, 0.45],
        roughness: 0.35,
        metalness: 0.8,
        opacity: 1,
        doubleSided: true,
      },
    ],
    defaultMaterialId: 'mat-concrete',
    selectedIds: ['mesh-pier'],
    getGeometry: (id) => {
      if (id === 'mesh-pier' || id === 'mesh-hidden') return pierGeo
      if (id === 'mesh-beam') return beamGeo
      return null
    },
  }
}

const BASE_OPTS: ModelExportOptions = {
  format: 'glb',
  scope: 'visible',
  scale: 1,
  yUpToZUp: false,
  centerAndGround: false,
  preserveHierarchy: true,
}

describe('场景三维模型多格式导出引擎', () => {
  it('暴露完整的导出格式清单（GLB/glTF/DAE/OBJ/DXF/STL/PLY/USDZ）与主流目标软件目录', () => {
    const ids = EXPORT_MODEL_FORMATS.map((f) => f.id)
    expect(ids).toEqual(['glb', 'gltf', 'dae', 'obj', 'dxf', 'stl', 'ply', 'usdz'])

    expect(EXPORT_TARGET_SOFTWARE.length).toBeGreaterThanOrEqual(7)
    for (const sw of EXPORT_TARGET_SOFTWARE) {
      expect(sw.formats.length).toBeGreaterThan(0)
      for (const choice of sw.formats) {
        expect(getExportFormatMeta(choice.format).id).toBe(choice.format)
      }
    }
    expect(getExportTargetSoftware('autocad').formats[0]!.format).toBe('dxf')
    expect(getExportTargetSoftware('solidworks-print').formats[0]!.format).toBe('stl')
    const su = getExportTargetSoftware('sketchup-rhino')
    expect(su.formats[0]!.format).toBe('dae')
    expect(su.formats[0]!.defaultYUpToZUp).toBe(true)
    const suGlb = su.formats.find((f) => f.format === 'glb')
    expect(suGlb?.defaultIncludeCamerasAndLights).toBe(false)
  })

  it('按导出范围正确过滤可见/全部/选中对象，并实时计算单位与轴向变换后的包围盒', () => {
    const input = buildSampleSceneInput()

    const visiblePreview = computeModelExportPreview(input, BASE_OPTS)
    expect(visiblePreview.meshCount).toBe(2)
    expect(visiblePreview.groupCount).toBe(1)
    expect(visiblePreview.materialCount).toBe(2)
    expect(visiblePreview.triangleCount).toBe(20) // 2 boxes * 10 tris (top+4 sides in makeBoxData)
    expect(visiblePreview.size[0]).toBeCloseTo(10, 4)
    expect(visiblePreview.size[1]).toBeCloseTo(7.5, 4)
    expect(visiblePreview.size[2]).toBeCloseTo(3, 4)

    const allPreview = computeModelExportPreview(input, { ...BASE_OPTS, scope: 'all' })
    expect(allPreview.meshCount).toBe(3)

    const selectedPreview = computeModelExportPreview(input, { ...BASE_OPTS, scope: 'selected' })
    expect(selectedPreview.meshCount).toBe(1)
    expect(selectedPreview.size[1]).toBeCloseTo(6, 4)

    const mmZupPreview = computeModelExportPreview(input, {
      ...BASE_OPTS,
      scale: 1000,
      yUpToZUp: true,
    })
    expect(mmZupPreview.size[0]).toBeCloseTo(10000, 1)
    expect(mmZupPreview.size[1]).toBeCloseTo(3000, 1)
    expect(mmZupPreview.size[2]).toBeCloseTo(7500, 1)
  })

  it('导出 GLB 和 glTF 并保留层级、构件名与 PBR 材质', async () => {
    const input = buildSampleSceneInput()

    const glb = await exportSceneToModel(input, { ...BASE_OPTS, format: 'glb' })
    expect(glb.ext).toBe('glb')
    expect(new TextDecoder().decode(glb.data.slice(0, 4))).toBe('glTF')
    expect(glb.stats.meshCount).toBe(2)

    const gltf = await exportSceneToModel(input, { ...BASE_OPTS, format: 'gltf' })
    const parsed = JSON.parse(new TextDecoder().decode(gltf.data)) as {
      asset: { version: string }
      nodes: Array<{ name?: string; extras?: unknown }>
      materials: Array<{ name?: string }>
      accessors: Array<{ componentType: number; type: string }>
      extensionsUsed?: string[]
      cameras?: unknown[]
    }
    expect(parsed.asset.version).toBe('2.0')
    expect(parsed.nodes.some((n) => n.name === '1#桥墩')).toBe(true)
    expect(parsed.nodes.some((n) => n.name === '箱梁')).toBe(true)
    expect(parsed.materials.length).toBe(2)
    // 默认关闭灯光相机时不应写入 KHR_lights_punctual、cameras 与 node.extras
    expect(parsed.extensionsUsed).toBeUndefined()
    expect(parsed.cameras).toBeUndefined()
    expect(parsed.nodes.every((n) => n.extras === undefined)).toBe(true)
    // 顶点 <= 65535 时索引应自动使用 UNSIGNED_SHORT (5123)
    const scalarIdx = parsed.accessors.filter((a) => a.type === 'SCALAR')
    expect(scalarIdx.length).toBeGreaterThan(0)
    expect(scalarIdx.every((a) => a.componentType === 5123)).toBe(true)
  })

  it('导出 SketchUp 兼容的 Z-up COLLADA (.dae) 并保留层级、构件名与材质色', async () => {
    const input = buildSampleSceneInput()
    const dae = await exportSceneToModel(input, {
      ...BASE_OPTS,
      format: 'dae',
      scale: 1,
      yUpToZUp: true,
    })
    expect(dae.ext).toBe('dae')
    const daeText = new TextDecoder().decode(dae.data)
    expect(daeText).toContain('<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">')
    expect(daeText).toContain('<unit name="meter" meter="1"/>')
    expect(daeText).toContain('<up_axis>Z_UP</up_axis>')
    expect(daeText).toContain('name="C50 混凝土"')
    expect(daeText).toContain('name="1#桥墩"')
    expect(daeText).toContain('<triangles material="mat_0"')
    expect(daeText).toContain('</COLLADA>')
  })

  it('导出 OBJ 时同步生成配套 .mtl 材质库并关联 mtllib', async () => {
    const input = buildSampleSceneInput()
    const res = await exportSceneToModel(input, {
      ...BASE_OPTS,
      format: 'obj',
      includeMtl: true,
      fileStem: 'bridge_export',
    })
    const objText = new TextDecoder().decode(res.data)
    expect(objText).toContain('mtllib bridge_export.mtl')
    expect(objText).toContain('o 1#桥墩')
    expect(objText).toContain('usemtl C50_混凝土')
    expect(res.sidecar?.fileName).toBe('bridge_export.mtl')
    const mtlText = new TextDecoder().decode(res.sidecar!.data)
    expect(mtlText).toContain('newmtl C50_混凝土')
    expect(mtlText).toContain('newmtl Q345_钢箱梁')
  })

  it('导出二进制/ASCII STL、带顶点色 PLY、USDZ 与分层 DXF', async () => {
    const input = buildSampleSceneInput()

    const stlBin = await exportSceneToModel(input, {
      ...BASE_OPTS,
      format: 'stl',
      binary: true,
      scale: 1000,
      yUpToZUp: true,
    })
    const view = new DataView(stlBin.data.buffer, stlBin.data.byteOffset, stlBin.data.byteLength)
    expect(view.getUint32(80, true)).toBe(20)

    const stlAscii = await exportSceneToModel(input, {
      ...BASE_OPTS,
      format: 'stl',
      binary: false,
    })
    const stlText = new TextDecoder().decode(stlAscii.data)
    expect(stlText.startsWith('solid exported')).toBe(true)
    expect(stlText).toContain('endsolid exported')

    const plyAscii = await exportSceneToModel(input, {
      ...BASE_OPTS,
      format: 'ply',
      binary: false,
      includeVertexColors: true,
    })
    const plyText = new TextDecoder().decode(plyAscii.data)
    expect(plyText.startsWith('ply')).toBe(true)
    expect(plyText).toContain('property float red')
    expect(plyText).toContain('element face 20')

    const plyBin = await exportSceneToModel(input, {
      ...BASE_OPTS,
      format: 'ply',
      binary: true,
      includeVertexColors: true,
    })
    expect(new TextDecoder().decode(plyBin.data.slice(0, 3))).toBe('ply')

    const usdz = await exportSceneToModel(input, {
      ...BASE_OPTS,
      format: 'usdz',
    })
    expect(String.fromCharCode(usdz.data[0]!, usdz.data[1]!)).toBe('PK')

    const dxf = await exportSceneToModel(input, {
      ...BASE_OPTS,
      format: 'dxf',
      scale: 1,
      yUpToZUp: true,
    })
    const dxfText = new TextDecoder().decode(dxf.data)
    expect(dxfText).toContain('SECTION')
    expect(dxfText).toContain('LAYER')
    expect(dxfText).toContain('1#桥墩')
    expect(dxfText).toContain('3DFACE')
    expect(dxfText).toContain('EOF')
  })

  it('导出 Z-up 毫米 STL 后重新导入转回 Y-up 米，尺寸与高度完全一致', async () => {
    const input = buildSampleSceneInput()
    const exported = await exportSceneToModel(input, {
      ...BASE_OPTS,
      format: 'stl',
      scope: 'selected',
      scale: 1000,
      yUpToZUp: true,
      centerAndGround: true,
      binary: true,
    })

    const parsed = await parseModelBytes('roundtrip.stl', exported.data)
    expect(parsed.suggestedScale).toBe(0.001)

    const prepared = prepareModelPartsForImport(parsed, {
      scale: 0.001,
      zUpToYUp: true,
      centerXZ: true,
      groundToZero: true,
      baseY: 0,
      mergeIntoSingle: false,
    })
    expect(prepared.length).toBe(1)
    const b = prepared[0]!.geometry.bounds
    expect(b.max[0] - b.min[0]).toBeCloseTo(2, 4)
    expect(b.max[1] - b.min[1]).toBeCloseTo(6, 4)
    expect(b.max[2] - b.min[2]).toBeCloseTo(2, 4)
  })
})
