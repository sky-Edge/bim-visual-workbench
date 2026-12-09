/**
 * 通用三维模型解析引擎（基于 Three.js 内置 Loader，零新增第三方依赖）。
 *
 * 支持格式：GLB / GLTF / OBJ(+MTL) / STL / FBX / PLY
 * 产出标准 GeometryData（与 @bimvz/core-types 完全兼容），支持：
 * - 自动保留子构件层级名与 PBR 材质色/粗糙度/金属度/透明度
 * - 单位缩放（米 / 毫米 / 厘米）、Z-up 转 Y-up、归中贴地与自定义底标高
 * - 按子构件独立归心（移动/旋转/缩放手柄落在构件中心）或一键合并为单构件
 */

import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js'
import type { GeometryData, Vec3 } from './contract'

export type SupportedModelFormat = 'glb' | 'gltf' | 'obj' | 'stl' | 'fbx' | 'ply'

export interface ParsedModelMaterial {
  name: string
  /** 线性空间 RGB [0..1] */
  baseColor: [number, number, number]
  roughness: number
  metalness: number
  opacity: number
  doubleSided: boolean
  emissive?: [number, number, number]
  emissiveIntensity?: number
}

export interface ParsedModelPart {
  name: string
  /** 已经烘焙模型内部层级矩阵的三角网格数据（原始坐标系与原始单位） */
  positions: Float32Array
  normals: Float32Array
  uvs: Float32Array
  indices: Uint32Array
  triangles: number
  material: ParsedModelMaterial
}

export interface ParsedModelResult {
  fileName: string
  format: SupportedModelFormat
  parts: ParsedModelPart[]
  totalTriangles: number
  totalVertices: number
  bounds: { min: Vec3; max: Vec3; size: Vec3 }
  suggestedScale: number
  suggestedScaleReason: string
  warnings: string[]
  parseMs: number
}

export interface ModelTransformOptions {
  /** 单位换算倍率（1=米，0.001=毫米，0.01=厘米） */
  scale: number
  /** 将 Z 轴朝上（Revit/3dsMax/CAD 常见）转换为本工作台 Y 轴朝上 */
  zUpToYUp: boolean
  /** 水平中心归零（解决高程/高斯大坐标偏移） */
  centerXZ: boolean
  /** 将最低点贴合至 baseY */
  groundToZero: boolean
  /** 目标基准底标高（米） */
  baseY: number
  /** 将全部子构件合并为单个网格 */
  mergeIntoSingle: boolean
}

export interface PreparedModelMesh {
  name: string
  position: Vec3
  geometry: GeometryData
  material: ParsedModelMaterial
  triangles: number
  /** 若 centerXZ 或 groundToZero 扣除了原始大坐标，记录扣除前的原始中心 [rawCx, rawMinY, rawCz] */
  rawOrigin?: [number, number, number]
}

export type PreparedModelMeshList = PreparedModelMesh[] & {
  /** 若 centerXZ 或 groundToZero 扣除了原始大坐标，记录扣除前的原始中心 [rawCx, rawMinY, rawCz] */
  rawOrigin?: [number, number, number]
}

export function detectModelFormat(fileName: string): SupportedModelFormat | null {
  const ext = fileName.trim().toLowerCase().split('.').pop() ?? ''
  if (ext === 'glb' || ext === 'gltf' || ext === 'obj' || ext === 'stl' || ext === 'fbx' || ext === 'ply') {
    return ext
  }
  return null
}

function defaultMaterial(name = '导入默认材质'): ParsedModelMaterial {
  return {
    name,
    baseColor: [0.68, 0.71, 0.74],
    roughness: 0.72,
    metalness: 0.08,
    opacity: 1,
    doubleSided: false,
  }
}

function extractMaterial(mat: THREE.Material | undefined, fallbackName: string): ParsedModelMaterial {
  if (!mat) return defaultMaterial(fallbackName)
  const anyMat = mat as THREE.MeshStandardMaterial & { color?: THREE.Color; emissive?: THREE.Color }
  const c = anyMat.color instanceof THREE.Color ? anyMat.color : new THREE.Color(0xb0b7be)
  const baseColor: [number, number, number] = [
    Math.min(1, Math.max(0, c.r)),
    Math.min(1, Math.max(0, c.g)),
    Math.min(1, Math.max(0, c.b)),
  ]
  const roughness = typeof anyMat.roughness === 'number' && Number.isFinite(anyMat.roughness) ? Math.min(1, Math.max(0.05, anyMat.roughness)) : 0.72
  const metalness = typeof anyMat.metalness === 'number' && Number.isFinite(anyMat.metalness) ? Math.min(1, Math.max(0, anyMat.metalness)) : 0.08
  const opacity = typeof mat.opacity === 'number' && Number.isFinite(mat.opacity) ? Math.min(1, Math.max(0.05, mat.opacity)) : 1
  const out: ParsedModelMaterial = {
    name: mat.name?.trim() || fallbackName,
    baseColor,
    roughness,
    metalness,
    opacity: mat.transparent || opacity < 0.99 ? opacity : 1,
    doubleSided: mat.side === THREE.DoubleSide,
  }
  if (anyMat.emissive instanceof THREE.Color && (anyMat.emissive.r > 0.01 || anyMat.emissive.g > 0.01 || anyMat.emissive.b > 0.01)) {
    out.emissive = [anyMat.emissive.r, anyMat.emissive.g, anyMat.emissive.b]
    out.emissiveIntensity = typeof anyMat.emissiveIntensity === 'number' ? anyMat.emissiveIntensity : 1
  }
  return out
}

function geometryToPart(
  sourceGeo: THREE.BufferGeometry,
  worldMatrix: THREE.Matrix4,
  name: string,
  material: ParsedModelMaterial,
  rangeStart?: number,
  rangeCount?: number
): ParsedModelPart | null {
  const posAttr = sourceGeo.getAttribute('position')
  if (!posAttr || posAttr.count < 3) return null

  const geo = sourceGeo.clone()
  geo.applyMatrix4(worldMatrix)

  // 若层级包含镜像缩放（行列式 < 0），翻转三角绕序保证法线朝外
  const flipped = worldMatrix.determinant() < 0
  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals()
  }

  const bakedPos = geo.getAttribute('position')
  const bakedNor = geo.getAttribute('normal')
  const bakedUv = geo.getAttribute('uv')
  const idxAttr = geo.getIndex()

  let rawIndices: Uint32Array
  if (idxAttr) {
    const start = rangeStart ?? 0
    const count = rangeCount !== undefined && rangeCount !== Infinity ? Math.min(rangeCount, idxAttr.count - start) : idxAttr.count - start
    if (count < 3) {
      geo.dispose()
      return null
    }
    rawIndices = new Uint32Array(count)
    for (let i = 0; i < count; i++) rawIndices[i] = idxAttr.getX(start + i)
  } else {
    const start = rangeStart ?? 0
    const count = rangeCount !== undefined && rangeCount !== Infinity ? Math.min(rangeCount, bakedPos.count - start) : bakedPos.count - start
    if (count < 3) {
      geo.dispose()
      return null
    }
    rawIndices = new Uint32Array(count)
    for (let i = 0; i < count; i++) rawIndices[i] = start + i
  }

  if (flipped) {
    for (let i = 0; i + 2 < rawIndices.length; i += 3) {
      const tmp = rawIndices[i + 1]!
      rawIndices[i + 1] = rawIndices[i + 2]!
      rawIndices[i + 2] = tmp
    }
  }

  // 若截取了材质子组，压缩仅保留被引用的顶点，避免重复冗余
  let positions: Float32Array
  let normals: Float32Array
  let uvs: Float32Array
  let indices: Uint32Array

  if (rangeStart !== undefined) {
    const remap = new Map<number, number>()
    const posOut: number[] = []
    const norOut: number[] = []
    const uvOut: number[] = []
    indices = new Uint32Array(rawIndices.length)
    for (let i = 0; i < rawIndices.length; i++) {
      const oldIdx = rawIndices[i]!
      let nextIdx = remap.get(oldIdx)
      if (nextIdx === undefined) {
        nextIdx = remap.size
        remap.set(oldIdx, nextIdx)
        posOut.push(bakedPos.getX(oldIdx), bakedPos.getY(oldIdx), bakedPos.getZ(oldIdx))
        if (bakedNor) norOut.push(bakedNor.getX(oldIdx), bakedNor.getY(oldIdx), bakedNor.getZ(oldIdx))
        else norOut.push(0, 1, 0)
        if (bakedUv) uvOut.push(bakedUv.getX(oldIdx), bakedUv.getY(oldIdx))
        else uvOut.push(0, 0)
      }
      indices[i] = nextIdx
    }
    positions = new Float32Array(posOut)
    normals = new Float32Array(norOut)
    uvs = new Float32Array(uvOut)
  } else {
    const vCount = bakedPos.count
    positions = new Float32Array(vCount * 3)
    normals = new Float32Array(vCount * 3)
    uvs = new Float32Array(vCount * 2)
    for (let i = 0; i < vCount; i++) {
      positions[i * 3] = bakedPos.getX(i)
      positions[i * 3 + 1] = bakedPos.getY(i)
      positions[i * 3 + 2] = bakedPos.getZ(i)
      if (bakedNor) {
        normals[i * 3] = bakedNor.getX(i)
        normals[i * 3 + 1] = bakedNor.getY(i)
        normals[i * 3 + 2] = bakedNor.getZ(i)
      } else {
        normals[i * 3 + 1] = 1
      }
      if (bakedUv) {
        uvs[i * 2] = bakedUv.getX(i)
        uvs[i * 2 + 1] = bakedUv.getY(i)
      }
    }
    indices = rawIndices
  }

  geo.dispose()
  const triangles = Math.floor(indices.length / 3)
  if (triangles <= 0) return null
  return { name, positions, normals, uvs, indices, triangles, material }
}

function collectPartsFromObject(root: THREE.Object3D, fallbackBaseName: string): ParsedModelPart[] {
  root.updateMatrixWorld(true)
  const parts: ParsedModelPart[] = []
  let seq = 1

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return
    const geo = obj.geometry as THREE.BufferGeometry
    const baseName = obj.name?.trim() || `${fallbackBaseName}_${seq}`
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]

    if (Array.isArray(obj.material) && geo.groups.length > 0) {
      geo.groups.forEach((grp, gi) => {
        const mat = extractMaterial(mats[grp.materialIndex ?? 0], `${baseName}_材质${gi + 1}`)
        const part = geometryToPart(geo, obj.matrixWorld, `${baseName}_${gi + 1}`, mat, grp.start, grp.count)
        if (part) {
          parts.push(part)
          seq++
        }
      })
    } else {
      const mat = extractMaterial(mats[0], `${baseName}_材质`)
      const part = geometryToPart(geo, obj.matrixWorld, baseName, mat)
      if (part) {
        parts.push(part)
        seq++
      }
    }
  })

  return parts
}

function toArrayBuffer(data: Uint8Array): ArrayBuffer {
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
}

function decodeUtf8(data: Uint8Array): string {
  return new TextDecoder('utf-8').decode(data)
}

/**
 * 解析常见三维模型字节流（GLB / GLTF / OBJ / STL / FBX / PLY）。
 */
export async function parseModelBytes(
  fileName: string,
  data: Uint8Array,
  opts?: { mtlText?: string }
): Promise<ParsedModelResult> {
  const t0 = performance.now()
  const format = detectModelFormat(fileName)
  if (!format) {
    throw new Error(`暂不支持的模型格式：${fileName}（支持 GLB / GLTF / OBJ / STL / FBX / PLY）`)
  }
  const stem = fileName.replace(/\.[^.]+$/, '') || '导入模型'
  const warnings: string[] = []
  let parts: ParsedModelPart[] = []

  if (format === 'glb' || format === 'gltf') {
    const loader = new GLTFLoader()
    const payload: ArrayBuffer | string = format === 'gltf' ? decodeUtf8(data) : toArrayBuffer(data)
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.parse(payload, '', (res) => resolve(res), (err) => reject(err instanceof Error ? err : new Error(String(err))))
    })
    parts = collectPartsFromObject(gltf.scene, stem)
  } else if (format === 'obj') {
    const objLoader = new OBJLoader()
    if (opts?.mtlText) {
      try {
        const mtlLoader = new MTLLoader()
        const materials = mtlLoader.parse(opts.mtlText, '')
        materials.preload()
        objLoader.setMaterials(materials)
      } catch {
        warnings.push('同名 .mtl 材质库解析失败，已回退默认材质。')
      }
    }
    const group = objLoader.parse(decodeUtf8(data))
    parts = collectPartsFromObject(group, stem)
  } else if (format === 'stl') {
    const stlLoader = new STLLoader()
    const geo = stlLoader.parse(toArrayBuffer(data))
    const part = geometryToPart(geo, new THREE.Matrix4(), stem, defaultMaterial(`${stem}_材质`))
    geo.dispose()
    if (part) parts = [part]
  } else if (format === 'fbx') {
    const fbxLoader = new FBXLoader()
    const group = fbxLoader.parse(toArrayBuffer(data), '')
    parts = collectPartsFromObject(group, stem)
  } else if (format === 'ply') {
    const plyLoader = new PLYLoader()
    const geo = plyLoader.parse(toArrayBuffer(data))
    const part = geometryToPart(geo, new THREE.Matrix4(), stem, defaultMaterial(`${stem}_材质`))
    geo.dispose()
    if (part) parts = [part]
  }

  if (!parts.length) {
    throw new Error(`模型「${fileName}」中未解析到可渲染的三角网格。`)
  }

  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  let totalTriangles = 0
  let totalVertices = 0

  for (const p of parts) {
    totalTriangles += p.triangles
    totalVertices += p.positions.length / 3
    for (let i = 0; i < p.positions.length; i += 3) {
      const x = p.positions[i]!
      const y = p.positions[i + 1]!
      const z = p.positions[i + 2]!
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (z < minZ) minZ = z
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      if (z > maxZ) maxZ = z
    }
  }

  const sizeX = maxX - minX
  const sizeY = maxY - minY
  const sizeZ = maxZ - minZ
  const maxDim = Math.max(sizeX, sizeY, sizeZ)

  let suggestedScale = 1
  let suggestedScaleReason = '尺寸落在常见米制范围，默认按米 (1:1) 导入'
  if (maxDim > 3000) {
    suggestedScale = 0.001
    suggestedScaleReason = `原始最大跨度约 ${Math.round(maxDim)}，疑似毫米 (mm)，建议按 0.001 缩放`
  } else if (format === 'fbx' && maxDim > 400) {
    suggestedScale = 0.01
    suggestedScaleReason = `FBX 原始跨度约 ${Math.round(maxDim)}，常见为厘米 (cm)，可按需调整`
  }

  if (totalTriangles > 400_000) {
    warnings.push(`模型面数较高（${totalTriangles.toLocaleString()} 面），建议勾选「合并为单构件」或轻量化后再导入。`)
  }

  return {
    fileName,
    format,
    parts,
    totalTriangles,
    totalVertices,
    bounds: {
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
      size: [sizeX, sizeY, sizeZ],
    },
    suggestedScale,
    suggestedScaleReason,
    warnings,
    parseMs: Math.max(1, Math.round(performance.now() - t0)),
  }
}

function boundsOfFloat32(positions: Float32Array): { min: Vec3; max: Vec3 } {
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!
    const y = positions[i + 1]!
    const z = positions[i + 2]!
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (z < minZ) minZ = z
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
    if (z > maxZ) maxZ = z
  }
  if (!Number.isFinite(minX)) return { min: [0, 0, 0], max: [0, 0, 0] }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }
}

/**
 * 按用户选定的缩放、轴向（Z-up → Y-up）、归中贴地与合并策略，生成可直接写入 sceneApi 的局部归心网格列表。
 */
export function prepareModelPartsForImport(
  parsed: ParsedModelResult,
  opts: ModelTransformOptions
): PreparedModelMeshList {
  const scale = Number.isFinite(opts.scale) && opts.scale > 0 ? opts.scale : 1

  // 1. 先对每个子构件应用单位缩放与 Z-up → Y-up 变换
  const transformed = parsed.parts.map((part) => {
    const pos = new Float32Array(part.positions.length)
    const nor = new Float32Array(part.normals.length)
    for (let i = 0; i < part.positions.length; i += 3) {
      const x = part.positions[i]! * scale
      const y = part.positions[i + 1]! * scale
      const z = part.positions[i + 2]! * scale
      if (opts.zUpToYUp) {
        pos[i] = x
        pos[i + 1] = z
        pos[i + 2] = -y
      } else {
        pos[i] = x
        pos[i + 1] = y
        pos[i + 2] = z
      }
      const nx = part.normals[i]!
      const ny = part.normals[i + 1]!
      const nz = part.normals[i + 2]!
      if (opts.zUpToYUp) {
        nor[i] = nx
        nor[i + 1] = nz
        nor[i + 2] = -ny
      } else {
        nor[i] = nx
        nor[i + 1] = ny
        nor[i + 2] = nz
      }
    }
    return {
      name: part.name,
      positions: pos,
      normals: nor,
      uvs: new Float32Array(part.uvs),
      indices: new Uint32Array(part.indices),
      triangles: part.triangles,
      material: part.material,
    }
  })

  // 2. 计算变换后的整体包围盒，求出全局平移量（归中 XZ + 贴地到 baseY）
  let gMinX = Infinity
  let gMinY = Infinity
  let gMinZ = Infinity
  let gMaxX = -Infinity
  let gMaxZ = -Infinity
  for (const t of transformed) {
    const b = boundsOfFloat32(t.positions)
    if (b.min[0] < gMinX) gMinX = b.min[0]
    if (b.min[1] < gMinY) gMinY = b.min[1]
    if (b.min[2] < gMinZ) gMinZ = b.min[2]
    if (b.max[0] > gMaxX) gMaxX = b.max[0]
    if (b.max[2] > gMaxZ) gMaxZ = b.max[2]
  }
  const shiftX = opts.centerXZ && Number.isFinite(gMinX) ? -(gMinX + gMaxX) * 0.5 : 0
  const shiftZ = opts.centerXZ && Number.isFinite(gMinZ) ? -(gMinZ + gMaxZ) * 0.5 : 0
  const shiftY = (opts.groundToZero && Number.isFinite(gMinY) ? -gMinY : 0) + (Number.isFinite(opts.baseY) ? opts.baseY : 0)
  // 严格记录场景原点 (0,0,0) 对应的原始大地坐标：p_scene = p_raw + shift => p_raw(scene=0) = -shift
  const rawOrigin: [number, number, number] | undefined =
    (opts.centerXZ || opts.groundToZero) && Number.isFinite(gMinX) && Number.isFinite(gMinY) && Number.isFinite(gMinZ)
      ? [-shiftX, -shiftY, -shiftZ]
      : undefined

  // 3. 可选：全部合并为单个网格
  if (opts.mergeIntoSingle && transformed.length > 1) {
    let totalPos = 0
    let totalUv = 0
    let totalIdx = 0
    for (const t of transformed) {
      totalPos += t.positions.length
      totalUv += t.uvs.length
      totalIdx += t.indices.length
    }
    const mergedPos = new Float32Array(totalPos)
    const mergedNor = new Float32Array(totalPos)
    const mergedUv = new Float32Array(totalUv)
    const mergedIdx = new Uint32Array(totalIdx)
    let pOff = 0
    let uOff = 0
    let iOff = 0
    let vBase = 0
    for (const t of transformed) {
      for (let i = 0; i < t.positions.length; i += 3) {
        mergedPos[pOff + i] = t.positions[i]! + shiftX
        mergedPos[pOff + i + 1] = t.positions[i + 1]! + shiftY
        mergedPos[pOff + i + 2] = t.positions[i + 2]! + shiftZ
      }
      mergedNor.set(t.normals, pOff)
      mergedUv.set(t.uvs, uOff)
      for (let i = 0; i < t.indices.length; i++) {
        mergedIdx[iOff + i] = t.indices[i]! + vBase
      }
      vBase += t.positions.length / 3
      pOff += t.positions.length
      uOff += t.uvs.length
      iOff += t.indices.length
    }
    const mb = boundsOfFloat32(mergedPos)
    const cx = (mb.min[0] + mb.max[0]) * 0.5
    const cy = (mb.min[1] + mb.max[1]) * 0.5
    const cz = (mb.min[2] + mb.max[2]) * 0.5
    for (let i = 0; i < mergedPos.length; i += 3) {
      mergedPos[i] = mergedPos[i]! - cx
      mergedPos[i + 1] = mergedPos[i + 1]! - cy
      mergedPos[i + 2] = mergedPos[i + 2]! - cz
    }
    const stem = parsed.fileName.replace(/\.[^.]+$/, '') || '导入模型'
    const mergedList: PreparedModelMeshList = [
      {
        name: stem,
        position: [cx, cy, cz],
        geometry: {
          positions: mergedPos,
          normals: mergedNor,
          uvs: mergedUv,
          indices: mergedIdx,
          bounds: boundsOfFloat32(mergedPos),
        },
        material: transformed[0]!.material,
        triangles: Math.floor(mergedIdx.length / 3),
        ...(rawOrigin ? { rawOrigin } : {}),
      },
    ]
    if (rawOrigin) mergedList.rawOrigin = rawOrigin
    return mergedList
  }

  // 4. 保留每个子构件，并把各子构件局部坐标归心到自身几何中心（方便平移/旋转/缩放手柄操作）
  const splitList: PreparedModelMeshList = transformed.map((t) => {
    for (let i = 0; i < t.positions.length; i += 3) {
      t.positions[i] = t.positions[i]! + shiftX
      t.positions[i + 1] = t.positions[i + 1]! + shiftY
      t.positions[i + 2] = t.positions[i + 2]! + shiftZ
    }
    const pb = boundsOfFloat32(t.positions)
    const cx = (pb.min[0] + pb.max[0]) * 0.5
    const cy = (pb.min[1] + pb.max[1]) * 0.5
    const cz = (pb.min[2] + pb.max[2]) * 0.5
    for (let i = 0; i < t.positions.length; i += 3) {
      t.positions[i] = t.positions[i]! - cx
      t.positions[i + 1] = t.positions[i + 1]! - cy
      t.positions[i + 2] = t.positions[i + 2]! - cz
    }
    return {
      name: t.name,
      position: [cx, cy, cz],
      geometry: {
        positions: t.positions,
        normals: t.normals,
        uvs: t.uvs,
        indices: t.indices,
        bounds: boundsOfFloat32(t.positions),
      },
      material: t.material,
      triangles: t.triangles,
      ...(rawOrigin ? { rawOrigin } : {}),
    }
  })
  if (rawOrigin) splitList.rawOrigin = rawOrigin
  return splitList
}
