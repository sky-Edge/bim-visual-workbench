/**
 * 渲染进程场景三维模型导出编排：
 * - 从 sceneApi（含当前时间轴采样状态）组装 SceneExportInput
 * - 实时计算导出预览规模与包围盒尺寸
 * - 弹系统保存框选路径后，由 @bimvz/viewport 生成字节流并通过主进程落盘（含 OBJ 配套 .mtl）
 */

import type { AnimationId, ObjectId } from '@bimvz/core-types'
import {
  computeModelExportPreview,
  exportSceneToModel,
  getExportFormatMeta,
  type ExportModelResult,
  type Mat4,
  type ModelExportOptions,
  type ModelExportPreview,
  type SceneExportCamera,
  type SceneExportInput,
  type SceneExportLayer,
  type SceneExportLight,
  type SceneExportMaterial,
  type SceneExportObject,
} from '@bimvz/viewport'
import { sceneApi } from './scene'
import { useWorkbench } from './store'
import { getObliqueExportMeshes } from './viewport-bridge'

export interface ModelExportExecution {
  ok: boolean
  canceled?: boolean
  filePath?: string
  sidecarPath?: string
  sidecarPaths?: string[]
  result?: ExportModelResult
}

/** 从当前场景与时间轴快照构建导出输入 */
export function buildSceneExportInput(): SceneExportInput {
  const doc = sceneApi.getDocument()
  const st = useWorkbench.getState()

  const objects = new Map<string, SceneExportObject>()
  for (const [id, obj] of Object.entries(doc.objects)) {
    objects.set(id, {
      id: String(obj.id),
      name: obj.name,
      kind: obj.kind,
      parentId: obj.parentId ? String(obj.parentId) : null,
      children: obj.children.map(String),
      visible: obj.visible,
      ...(obj.layerId ? { layerId: String(obj.layerId) } : {}),
      transform: {
        position: [...obj.transform.position] as [number, number, number],
        rotation: [...obj.transform.rotation] as [number, number, number, number],
        scale: [...obj.transform.scale] as [number, number, number],
      },
      ...(obj.materialId ? { materialId: String(obj.materialId) } : {}),
      ...(obj.cameraId ? { cameraId: String(obj.cameraId) } : {}),
      ...(obj.lightId ? { lightId: String(obj.lightId) } : {}),
      ...(obj.userData ? { userData: obj.userData } : {}),
    })
  }

  const materials = new Map<string, SceneExportMaterial>()
  for (const [id, m] of Object.entries(doc.materials)) {
    materials.set(id, {
      id: String(m.id),
      name: m.name,
      baseColor: [...m.baseColor] as [number, number, number],
      roughness: m.roughness,
      metalness: m.metalness,
      opacity: m.opacity,
      doubleSided: m.doubleSided,
      ...(m.emissive ? { emissive: [...m.emissive] as [number, number, number] } : {}),
      ...(m.emissiveIntensity !== undefined ? { emissiveIntensity: m.emissiveIntensity } : {}),
    })
  }

  const cameras = new Map<string, SceneExportCamera>()
  for (const [id, c] of Object.entries(doc.cameras)) {
    cameras.set(id, {
      id: String(c.id),
      name: c.name,
      position: [...c.position] as [number, number, number],
      target: [...c.target] as [number, number, number],
      fov: c.fov,
      near: c.near,
      far: c.far,
      projection: c.projection,
      orthoHeight: c.orthoHeight,
    })
  }

  const lights = new Map<string, SceneExportLight>()
  for (const [id, l] of Object.entries(doc.lights)) {
    lights.set(id, {
      id: String(l.id),
      name: l.name,
      kind: l.kind,
      color: [...l.color] as [number, number, number],
      intensity: l.intensity,
      position: [...l.position] as [number, number, number],
      ...(l.target ? { target: [...l.target] as [number, number, number] } : {}),
      ...(l.range !== undefined ? { range: l.range } : {}),
    })
  }

  const layers = new Map<string, SceneExportLayer>()
  for (const [id, l] of Object.entries(doc.layers)) {
    layers.set(id, {
      id: String(l.id),
      name: l.name,
      visible: l.visible,
    })
  }

  // 若当前处于动画时间点，同步采样 4D 位移与变形矩阵
  let worldMatrices: Map<string, Mat4> | undefined
  if (st.animationId && st.time > 0) {
    const frame = sceneApi.buildFrameState({
      width: 1280,
      height: 720,
      time: st.time,
      animationId: st.animationId as AnimationId,
    })
    worldMatrices = new Map<string, Mat4>()
    for (const item of frame.items) {
      worldMatrices.set(String(item.objectId), item.matrix)
    }
  }

  const realityMeshes = getObliqueExportMeshes()

  return {
    sceneName: doc.meta.projectName || doc.meta.name || '未命名场景',
    objects,
    rootIds: doc.rootIds.map(String),
    materials,
    defaultMaterialId: doc.settings.defaultMaterialId ? String(doc.settings.defaultMaterialId) : null,
    cameras,
    lights,
    layers,
    selectedIds: st.selectedIds,
    ...(worldMatrices ? { worldMatrices } : {}),
    ...(realityMeshes.length > 0 ? { realityMeshes } : {}),
    getGeometry: (objectId) => sceneApi.getGeometry(objectId as ObjectId),
  }
}

export function previewSceneModelExport(options: ModelExportOptions): ModelExportPreview {
  const input = buildSceneExportInput()
  return computeModelExportPreview(input, options)
}

export async function executeSceneModelExport(options: ModelExportOptions): Promise<ModelExportExecution> {
  const input = buildSceneExportInput()
  const preview = computeModelExportPreview(input, options)
  if (preview.meshCount + preview.realityMeshCount === 0) {
    throw new Error(preview.warnings[0] ?? '当前范围内没有可导出的三维网格')
  }

  const meta = getExportFormatMeta(options.format)
  const cleanName = (input.sceneName || '未命名场景').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'scene'
  const pick = await window.bimvz.pickModelExportPath(`${cleanName}.${meta.ext}`, meta.ext, meta.label)
  if (!pick.ok) {
    if (pick.canceled) return { ok: false, canceled: true }
    throw new Error(pick.error ?? '无法选择模型导出路径')
  }

  const result = await exportSceneToModel(input, {
    ...options,
    fileStem: pick.stem,
  })

  const sidecars = result.sidecars?.map((s) => ({ fileName: s.fileName, data: s.data }))
  const writeRes = await window.bimvz.writeModelExportFile(
    pick.path,
    result.data,
    result.sidecar ? { fileName: result.sidecar.fileName, data: result.sidecar.data } : undefined,
    sidecars
  )
  if (!writeRes.ok) {
    throw new Error(writeRes.error ?? '写入导出模型文件失败')
  }

  return {
    ok: true,
    filePath: writeRes.path,
    ...(writeRes.sidecarPath ? { sidecarPath: writeRes.sidecarPath } : {}),
    ...(writeRes.sidecarPaths ? { sidecarPaths: writeRes.sidecarPaths } : {}),
    result,
  }
}
