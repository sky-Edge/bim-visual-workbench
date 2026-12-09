import { describe, expect, it } from 'vitest'
import {
  detectModelFormat,
  parseModelBytes,
  prepareModelPartsForImport,
} from '../src/model-loader'

const SAMPLE_OBJ = `
o BridgePier
v 0 0 0
v 4 0 0
v 4 10 0
v 0 10 0
f 1 2 3
f 1 3 4
o CapBeam
v -1 10 0
v 5 10 0
v 5 12 0
v -1 12 0
f 5 6 7
f 5 7 8
`

const SAMPLE_ASCII_STL = `solid box
facet normal 0 0 1
  outer loop
    vertex 0 0 1000
    vertex 2000 0 1000
    vertex 2000 4000 1000
  endloop
endfacet
endsolid box
`

describe('通用三维模型解析引擎 (GLB/GLTF/OBJ/STL/FBX/PLY)', () => {
  it('正确识别支持的三维模型扩展名', () => {
    expect(detectModelFormat('bridge.glb')).toBe('glb')
    expect(detectModelFormat('scene.GLTF')).toBe('gltf')
    expect(detectModelFormat('pier.obj')).toBe('obj')
    expect(detectModelFormat('part.stl')).toBe('stl')
    expect(detectModelFormat('revit.fbx')).toBe('fbx')
    expect(detectModelFormat('mesh.ply')).toBe('ply')
    expect(detectModelFormat('plan.dwg')).toBeNull()
  })

  it('解析多子构件 OBJ 保留构件名称，并支持归中贴地与合并单构件', async () => {
    const bytes = new TextEncoder().encode(SAMPLE_OBJ)
    const parsed = await parseModelBytes('bridge.obj', bytes)
    expect(parsed.format).toBe('obj')
    expect(parsed.parts.length).toBe(2)
    expect(parsed.parts[0]!.name).toBe('BridgePier')
    expect(parsed.parts[1]!.name).toBe('CapBeam')
    expect(parsed.totalTriangles).toBe(4)

    const splitMeshes = prepareModelPartsForImport(parsed, {
      scale: 1,
      zUpToYUp: false,
      centerXZ: true,
      groundToZero: true,
      baseY: 2,
      mergeIntoSingle: false,
    })
    expect(splitMeshes.length).toBe(2)
    // 贴地到 baseY = 2：底面 Y 落在 2，BridgePier 高度 10 → 中心 Y = 7
    expect(splitMeshes[0]!.position[1]).toBeCloseTo(7, 4)

    const merged = prepareModelPartsForImport(parsed, {
      scale: 1,
      zUpToYUp: false,
      centerXZ: true,
      groundToZero: true,
      baseY: 0,
      mergeIntoSingle: true,
    })
    expect(merged.length).toBe(1)
    expect(merged[0]!.triangles).toBe(4)
  })

  it('解析毫米级 Z-up STL 自动建议 0.001 缩放并正确转为 Y-up', async () => {
    const bytes = new TextEncoder().encode(SAMPLE_ASCII_STL)
    const parsed = await parseModelBytes('girder.stl', bytes)
    expect(parsed.format).toBe('stl')
    expect(parsed.suggestedScale).toBe(0.001)

    const prepared = prepareModelPartsForImport(parsed, {
      scale: 0.001,
      zUpToYUp: true,
      centerXZ: true,
      groundToZero: false,
      baseY: 0,
      mergeIntoSingle: false,
    })
    expect(prepared.length).toBe(1)
    // 原 Z=1000mm 缩放 0.001 并 Z-up→Y-up 后高度应为 Y=1m
    expect(prepared[0]!.position[1]).toBeCloseTo(1, 4)
  })
})
