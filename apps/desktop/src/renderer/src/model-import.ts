/**
 * 渲染进程三维模型导入编排：
 * - 文件选择与字节读取走主进程 dialog:open-model（或浏览器拖放 File）
 * - 解析与坐标/单位/合并预处理走 @bimvz/viewport 的 parseModelBytes / prepareModelPartsForImport
 * - 写入场景走 sceneApi 单次 transaction，支持 Ctrl+Z 一键撤销与 .bimvz.json 持久化
 */

import type { MaterialId, ObjectId } from '@bimvz/core-types'
import {
  detectModelFormat,
  parseModelBytes,
  prepareModelPartsForImport,
  type ModelTransformOptions,
  type ParsedModelMaterial,
  type ParsedModelResult,
} from '@bimvz/viewport'
import { sceneApi } from './scene'

export interface ModelSession {
  fileName: string
  filePath?: string
  parsed: ParsedModelResult
}

export interface ModelImportOptions extends ModelTransformOptions {
  groupResult: boolean
}

export interface ModelImportExecution {
  objects: string[]
  groupId?: string
  triangles: number
  materialCount: number
}

/** 通过主进程文件对话框选三维模型并在渲染进程解析 */
export async function pickModel(): Promise<ModelSession | null> {
  const result = await window.bimvz.openModelDialog()
  if (!result.ok) {
    if (result.canceled) return null
    throw new Error(result.error ?? '无法打开三维模型文件')
  }
  const bytes = result.data instanceof Uint8Array ? result.data : new Uint8Array(result.data)
  const parsed = await parseModelBytes(result.name, bytes, { mtlText: result.mtlText })
  return { fileName: result.name, filePath: result.path, parsed }
}

/** 支持直接把 .glb/.gltf/.obj/.stl/.fbx/.ply 拖进窗口导入 */
export async function parseDroppedModelFile(file: File): Promise<ModelSession | null> {
  if (!detectModelFormat(file.name)) return null
  const buf = await file.arrayBuffer()
  const parsed = await parseModelBytes(file.name, new Uint8Array(buf))
  return { fileName: file.name, parsed }
}

function materialSignature(m: ParsedModelMaterial): string {
  return [
    m.name,
    m.baseColor.map((v) => v.toFixed(3)).join(','),
    m.roughness.toFixed(2),
    m.metalness.toFixed(2),
    m.opacity.toFixed(2),
    m.doubleSided ? '2' : '1',
    m.emissive ? m.emissive.map((v) => v.toFixed(3)).join(',') : '',
  ].join('|')
}

let modelImportSeq = 1

/**
 * 一次原子事务把三维模型写入 sceneApi（含几何持久化键与材质复用），Ctrl+Z 可整批撤销。
 */
export function executeModelImport(
  parsed: ParsedModelResult,
  options: ModelImportOptions
): ModelImportExecution {
  const prepared = prepareModelPartsForImport(parsed, options)
  if (!prepared.length) {
    throw new Error('模型预处理后没有可导入的实体网格')
  }

  const stem = parsed.fileName.replace(/\.[^.]+$/, '') || '导入模型'
  const batchTag = `${Date.now().toString(36)}-${modelImportSeq++}`
  const createdObjects: string[] = []
  let groupId: ObjectId | undefined
  let totalTriangles = 0
  let createdMaterials = 0

  const rawOrigin = prepared.rawOrigin ?? prepared[0]?.rawOrigin
  const hasLargeRawOrigin =
    Array.isArray(rawOrigin) &&
    rawOrigin.length === 3 &&
    rawOrigin.every(Number.isFinite) &&
    (Math.abs(rawOrigin[0]) > 10_000 || Math.abs(rawOrigin[2]) > 10_000)

  sceneApi.transaction(`导入模型 · ${stem}`, () => {
    const matMap = new Map<string, MaterialId>()

    if (options.groupResult) {
      groupId = sceneApi.createObject({
        name: `模型 · ${stem}`,
        kind: 'group',
        ...(hasLargeRawOrigin ? { userData: { rawOrigin: [...rawOrigin] } } : {}),
      })
    }

    prepared.forEach((part, idx) => {
      const sig = materialSignature(part.material)
      let matId = matMap.get(sig)
      if (!matId) {
        matId = sceneApi.createMaterial({
          name: `${stem} · ${part.material.name}`,
          baseColor: part.material.baseColor,
          roughness: part.material.roughness,
          metalness: part.material.metalness,
          opacity: part.material.opacity,
          doubleSided: part.material.doubleSided,
          ...(part.material.emissive
            ? {
                emissive: part.material.emissive,
                emissiveIntensity: part.material.emissiveIntensity ?? 1,
              }
            : {}),
        })
        matMap.set(sig, matId)
        createdMaterials++
      }

      const geoKey = `model:${batchTag}:${idx}`
      sceneApi.registerImportedGeometry(geoKey, part.geometry)

      const objId = sceneApi.createObject({
        name: part.name || `${stem}_${idx + 1}`,
        kind: 'mesh',
        importedGeometryKey: geoKey,
        materialId: matId,
        ...(groupId ? { parentId: groupId } : {}),
        ...(!groupId && idx === 0 && hasLargeRawOrigin ? { userData: { rawOrigin: [...rawOrigin] } } : {}),
        transform: { position: part.position },
      })
      createdObjects.push(String(objId))
      totalTriangles += part.triangles
    })
  })

  return {
    objects: createdObjects,
    ...(groupId ? { groupId: String(groupId) } : {}),
    triangles: totalTriangles,
    materialCount: createdMaterials,
  }
}
