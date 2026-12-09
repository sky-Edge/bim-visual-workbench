/**
 * 场景三维模型导出引擎（基于 Three.js 内置 Exporter + 纯 TS 3D DXF / MTL 生成器）。
 *
 * 支持导出为其他三维/BIM/CAD 软件通用格式：
 * - GLB / glTF 2.0（保留构件层级、名称、PBR 材质、可选机位与灯光）
 * - DAE (COLLADA 1.4.1)（Z 轴朝上，保留编组层级与材质颜色，SketchUp 全版本 / Rhino / Blender 原生直读）
 * - OBJ + MTL（Wavefront OBJ + 配套 .mtl 材质库，适配 3ds Max / Maya / Blender / Rhino）
 * - STL（二进制 / ASCII 三角网格，适配 SolidWorks / 3D 打印切片软件 / Rhino）
 * - PLY（二进制 / ASCII 多边形网格，支持写入材质顶点色，适配 MeshLab / CloudCompare）
 * - USDZ（通用场景描述包，适配 NVIDIA Omniverse / Apple Reality / Blender）
 * - DXF（AutoCAD 3D 面网格，按构件/材质分图层，适配 AutoCAD / Civil 3D / 中望 / 浩辰 CAD）
 */

import * as THREE from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { PLYExporter } from 'three/examples/jsm/exporters/PLYExporter.js'
import { USDZExporter } from 'three/examples/jsm/exporters/USDZExporter.js'
import { toBufferGeometry } from './geometry'
import type { GeometryData, Mat4, Quat, Vec3 } from './contract'

export type ExportModelFormat = 'glb' | 'gltf' | 'dae' | 'obj' | 'stl' | 'ply' | 'usdz' | 'dxf'

export type ExportScope = 'visible' | 'all' | 'selected'

export interface ExportFormatMeta {
  id: ExportModelFormat
  label: string
  shortLabel: string
  ext: string
  software: string
  summary: string
  supportsMaterials: boolean
  supportsHierarchy: boolean
  supportsCamerasLights: boolean
  supportsBinaryToggle: boolean
  supportsMtl: boolean
  supportsVertexColors: boolean
  defaultYUpToZUp: boolean
  defaultScale: number
  recommended?: boolean
}

export const EXPORT_MODEL_FORMATS: readonly ExportFormatMeta[] = [
  {
    id: 'glb',
    label: 'GLB (glTF 2.0 二进制)',
    shortLabel: 'GLB',
    ext: 'glb',
    software: 'Blender · Unreal · Unity · Twinmotion · Rhino · 3ds Max',
    summary: '单文件二进制格式，完整保留构件层级、名称、PBR 材质与可选灯光相机',
    supportsMaterials: true,
    supportsHierarchy: true,
    supportsCamerasLights: true,
    supportsBinaryToggle: false,
    supportsMtl: false,
    supportsVertexColors: false,
    defaultYUpToZUp: false,
    defaultScale: 1,
    recommended: true,
  },
  {
    id: 'gltf',
    label: 'glTF (glTF 2.0 JSON)',
    shortLabel: 'glTF',
    ext: 'gltf',
    software: 'Blender · Cesium · Godot · Web 3D 引擎',
    summary: '内嵌几何数据的 JSON 文本格式，保留 PBR 材质与完整层级结构',
    supportsMaterials: true,
    supportsHierarchy: true,
    supportsCamerasLights: true,
    supportsBinaryToggle: false,
    supportsMtl: false,
    supportsVertexColors: false,
    defaultYUpToZUp: false,
    defaultScale: 1,
  },
  {
    id: 'dae',
    label: 'DAE (COLLADA 1.4.1)',
    shortLabel: 'DAE',
    ext: 'dae',
    software: 'SketchUp (草图大师全版本) · Rhino · Blender · Maya',
    summary: '标准 XML 三维交换格式，原生保留编组层级、构件名称与材质颜色，SketchUp 全版本免插件直读',
    supportsMaterials: true,
    supportsHierarchy: true,
    supportsCamerasLights: false,
    supportsBinaryToggle: false,
    supportsMtl: false,
    supportsVertexColors: false,
    defaultYUpToZUp: true,
    defaultScale: 1,
  },
  {
    id: 'obj',
    label: 'OBJ + MTL (Wavefront)',
    shortLabel: 'OBJ',
    ext: 'obj',
    software: '3ds Max · Maya · Blender · SketchUp · Rhino · ZBrush',
    summary: '通用网格交换格式，自动按构件命名分组并可选附带 .mtl 材质颜色库',
    supportsMaterials: true,
    supportsHierarchy: false,
    supportsCamerasLights: false,
    supportsBinaryToggle: false,
    supportsMtl: true,
    supportsVertexColors: false,
    defaultYUpToZUp: false,
    defaultScale: 1,
  },
  {
    id: 'dxf',
    label: 'DXF (AutoCAD 3D 面)',
    shortLabel: 'DXF',
    ext: 'dxf',
    software: 'AutoCAD · Civil 3D · 浩辰 CAD · 中望 CAD · Rhino',
    summary: '输出按构件分图层（LAYER）的 3DFACE 三角面实体，CAD 软件打开即分层',
    supportsMaterials: false,
    supportsHierarchy: true,
    supportsCamerasLights: false,
    supportsBinaryToggle: false,
    supportsMtl: false,
    supportsVertexColors: false,
    defaultYUpToZUp: true,
    defaultScale: 1,
  },
  {
    id: 'stl',
    label: 'STL (标准三角网格)',
    shortLabel: 'STL',
    ext: 'stl',
    software: 'SolidWorks · Rhino · Cura / 3D 打印切片 · MeshLab',
    summary: '纯三角面片几何，无材质与层级，适合实体加工、结构校验与 3D 打印',
    supportsMaterials: false,
    supportsHierarchy: false,
    supportsCamerasLights: false,
    supportsBinaryToggle: true,
    supportsMtl: false,
    supportsVertexColors: false,
    defaultYUpToZUp: true,
    defaultScale: 1000,
  },
  {
    id: 'ply',
    label: 'PLY (Stanford 多边形)',
    shortLabel: 'PLY',
    ext: 'ply',
    software: 'MeshLab · CloudCompare · Blender · Houdini',
    summary: '紧凑网格格式，支持将材质基色写入顶点色以便在点云/网格软件中着色',
    supportsMaterials: false,
    supportsHierarchy: false,
    supportsCamerasLights: false,
    supportsBinaryToggle: true,
    supportsMtl: false,
    supportsVertexColors: true,
    defaultYUpToZUp: false,
    defaultScale: 1,
  },
  {
    id: 'usdz',
    label: 'USDZ (通用场景描述)',
    shortLabel: 'USDZ',
    ext: 'usdz',
    software: 'NVIDIA Omniverse · Blender · Maya · Apple Reality',
    summary: 'Pixar / Apple USD 打包格式，保留层级与 PBR 材质参数',
    supportsMaterials: true,
    supportsHierarchy: true,
    supportsCamerasLights: false,
    supportsBinaryToggle: false,
    supportsMtl: false,
    supportsVertexColors: false,
    defaultYUpToZUp: false,
    defaultScale: 1,
  },
] as const

export function getExportFormatMeta(format: ExportModelFormat): ExportFormatMeta {
  return EXPORT_MODEL_FORMATS.find((f) => f.id === format) ?? EXPORT_MODEL_FORMATS[0]!
}

export type ExportTargetSoftwareId =
  | 'blender'
  | 'unreal-unity'
  | 'autocad'
  | 'max-maya'
  | 'sketchup-rhino'
  | 'revit-navisworks'
  | 'solidworks-print'
  | 'universal'

export interface ExportSoftwareFormatChoice {
  format: ExportModelFormat
  recommended?: boolean
  note: string
  defaultScale: number
  defaultYUpToZUp: boolean
  defaultIncludeMtl?: boolean
  defaultBinary?: boolean
  defaultIncludeVertexColors?: boolean
  defaultIncludeCamerasAndLights?: boolean
}

export interface ExportTargetSoftware {
  id: ExportTargetSoftwareId
  name: string
  shortName: string
  badge: string
  category: string
  description: string
  formats: readonly ExportSoftwareFormatChoice[]
}

export const EXPORT_TARGET_SOFTWARE: readonly ExportTargetSoftware[] = [
  {
    id: 'blender',
    name: 'Blender',
    shortName: 'Blender',
    badge: 'BL',
    category: '三维建模 / 渲染',
    description: '开源全能三维创作软件，原生内置 glTF 2.0 导入器',
    formats: [
      {
        format: 'glb',
        recommended: true,
        note: '首选：单文件完整带入 PBR 材质、大纲层级与灯光相机',
        defaultScale: 1,
        defaultYUpToZUp: false,
        defaultIncludeCamerasAndLights: true,
      },
      {
        format: 'gltf',
        note: 'JSON 明文 glTF 2.0，适合二次脚本检查或网页联动',
        defaultScale: 1,
        defaultYUpToZUp: false,
        defaultIncludeCamerasAndLights: true,
      },
      {
        format: 'obj',
        note: 'Wavefront OBJ + .mtl 材质库，按构件拆分为独立对象',
        defaultScale: 1,
        defaultYUpToZUp: false,
        defaultIncludeMtl: true,
      },
      {
        format: 'ply',
        note: '轻量网格并附带顶点色，适合快速预览体量',
        defaultScale: 1,
        defaultYUpToZUp: false,
        defaultBinary: true,
        defaultIncludeVertexColors: true,
      },
      {
        format: 'usdz',
        note: 'USD 场景包，适配 Blender 4.x USD 管线',
        defaultScale: 1,
        defaultYUpToZUp: false,
      },
    ],
  },
  {
    id: 'unreal-unity',
    name: 'Unreal / Unity / Twinmotion',
    shortName: 'UE / Unity',
    badge: 'UE',
    category: '实时引擎 / 孪生',
    description: '虚幻引擎、Unity、Twinmotion 实时漫游与数字孪生平台',
    formats: [
      {
        format: 'glb',
        recommended: true,
        note: '首选：引擎原生导入 PBR 材质、金属/粗糙度与节点层级',
        defaultScale: 1,
        defaultYUpToZUp: false,
        defaultIncludeCamerasAndLights: true,
      },
      {
        format: 'gltf',
        note: 'JSON glTF 2.0，适配 Cesium for Unreal / WebGL 引擎',
        defaultScale: 1,
        defaultYUpToZUp: false,
      },
      {
        format: 'usdz',
        note: '通用场景描述格式，适配 UE USD Stage 与 NVIDIA Omniverse',
        defaultScale: 1,
        defaultYUpToZUp: false,
      },
      {
        format: 'obj',
        note: '兼容旧版静态网格导入流程（附带 .mtl 材质）',
        defaultScale: 1,
        defaultYUpToZUp: false,
        defaultIncludeMtl: true,
      },
    ],
  },
  {
    id: 'autocad',
    name: 'AutoCAD / Civil 3D / 中望',
    shortName: 'AutoCAD',
    badge: 'CAD',
    category: 'BIM / CAD 制图',
    description: 'AutoCAD、Civil 3D、浩辰 CAD、中望 CAD 等工程制图软件',
    formats: [
      {
        format: 'dxf',
        recommended: true,
        note: '首选：Z 轴朝上并按构件自动分 CAD 图层（3DFACE 实体）',
        defaultScale: 1,
        defaultYUpToZUp: true,
      },
      {
        format: 'stl',
        note: '纯三角网格体量（毫米 Z-up），用于 CAD 实体参照',
        defaultScale: 1000,
        defaultYUpToZUp: true,
        defaultBinary: true,
      },
    ],
  },
  {
    id: 'max-maya',
    name: '3ds Max / Maya / C4D',
    shortName: '3ds Max',
    badge: 'MAX',
    category: '建筑表现 / 动画',
    description: '3ds Max、Maya、Cinema 4D 等影视级建筑动画与效果图软件',
    formats: [
      {
        format: 'obj',
        recommended: true,
        note: '首选：全版本兼容，保留构件名称与 .mtl 材质色彩',
        defaultScale: 1,
        defaultYUpToZUp: false,
        defaultIncludeMtl: true,
      },
      {
        format: 'glb',
        note: '3ds Max 2023+ / Maya / C4D 推荐：完整保留 PBR 材质与层级',
        defaultScale: 1,
        defaultYUpToZUp: false,
        defaultIncludeCamerasAndLights: false,
      },
      {
        format: 'dae',
        note: 'COLLADA 1.4.1：保留节点层级与材质颜色',
        defaultScale: 1,
        defaultYUpToZUp: true,
        defaultIncludeCamerasAndLights: false,
      },
      {
        format: 'usdz',
        note: '适配 Maya USD / Cinema 4D USD 导入流程',
        defaultScale: 1,
        defaultYUpToZUp: false,
      },
    ],
  },
  {
    id: 'sketchup-rhino',
    name: 'SketchUp / Rhino (犀牛)',
    shortName: 'SU / Rhino',
    badge: 'SU',
    category: '方案设计 / 曲面',
    description: '草图大师 SketchUp（2021–2026）与犀牛 Rhino 建筑方案建模工具',
    formats: [
      {
        format: 'dae',
        recommended: true,
        note: '首选：SketchUp 全版本免插件原生直读，Z 轴朝上保留编组层级与材质颜色',
        defaultScale: 1,
        defaultYUpToZUp: true,
        defaultIncludeCamerasAndLights: false,
      },
      {
        format: 'dxf',
        note: 'SketchUp Pro / Rhino 原生直读，按构件分图层且严格 Z 轴朝上',
        defaultScale: 1,
        defaultYUpToZUp: true,
        defaultIncludeCamerasAndLights: false,
      },
      {
        format: 'glb',
        note: '仅 SketchUp 2024/2025+ 或 Rhino 8 支持原生 GLB（已关闭灯光相机扩展提高兼容性）',
        defaultScale: 1,
        defaultYUpToZUp: false,
        defaultIncludeCamerasAndLights: false,
      },
      {
        format: 'obj',
        note: 'Rhino 原生支持 / SketchUp 需配 OBJ 插件，按构件拆组并附带 .mtl 材质库',
        defaultScale: 1,
        defaultYUpToZUp: false,
        defaultIncludeMtl: true,
        defaultIncludeCamerasAndLights: false,
      },
      {
        format: 'stl',
        note: 'Rhino / SketchUp 网格实体交换格式（毫米 Z 轴朝上）',
        defaultScale: 1000,
        defaultYUpToZUp: true,
        defaultBinary: true,
        defaultIncludeCamerasAndLights: false,
      },
    ],
  },
  {
    id: 'revit-navisworks',
    name: 'Revit / Navisworks',
    shortName: 'Revit',
    badge: 'RVT',
    category: 'BIM 协同审图',
    description: 'Autodesk Revit 族/体量参照与 Navisworks 碰撞漫游整合',
    formats: [
      {
        format: 'dxf',
        recommended: true,
        note: '首选：在 Revit 中「链接/导入 CAD」直接按构件图层控制显隐',
        defaultScale: 1,
        defaultYUpToZUp: true,
      },
      {
        format: 'obj',
        note: '配合 Navisworks / Revit 插件作为带材质参照模型导入',
        defaultScale: 1,
        defaultYUpToZUp: false,
        defaultIncludeMtl: true,
      },
      {
        format: 'glb',
        note: '轻量化 BIM 协同浏览与 Enscape / Twinmotion 联动',
        defaultScale: 1,
        defaultYUpToZUp: false,
        defaultIncludeCamerasAndLights: false,
      },
    ],
  },
  {
    id: 'solidworks-print',
    name: 'SolidWorks / 3D 打印切片',
    shortName: 'STL / 打印',
    badge: 'SW',
    category: '工业实体 / 增材制造',
    description: 'SolidWorks、Creo、Cura、Bambu Studio 等实体加工与切片软件',
    formats: [
      {
        format: 'stl',
        recommended: true,
        note: '首选：毫米 Z-up 二进制三角网格，切片软件与 SolidWorks 直读',
        defaultScale: 1000,
        defaultYUpToZUp: true,
        defaultBinary: true,
      },
      {
        format: 'ply',
        note: '带顶点色的多边形网格，支持彩色 3D 打印切片',
        defaultScale: 1000,
        defaultYUpToZUp: true,
        defaultBinary: true,
        defaultIncludeVertexColors: true,
      },
      {
        format: 'obj',
        note: '保留材质分区的打印或逆向参照模型',
        defaultScale: 1000,
        defaultYUpToZUp: true,
        defaultIncludeMtl: true,
      },
    ],
  },
  {
    id: 'universal',
    name: 'MeshLab / 全部通用格式',
    shortName: '全部格式',
    badge: 'ALL',
    category: '点云网格 / 自由选择',
    description: 'MeshLab、CloudCompare 或按文件扩展名自由选择全部支持格式',
    formats: [
      {
        format: 'glb',
        recommended: true,
        note: '现代三维通用标准格式（纯几何+材质，兼容性最佳）',
        defaultScale: 1,
        defaultYUpToZUp: false,
        defaultIncludeCamerasAndLights: false,
      },
      {
        format: 'gltf',
        note: 'JSON 文本 glTF 2.0 格式',
        defaultScale: 1,
        defaultYUpToZUp: false,
        defaultIncludeCamerasAndLights: false,
      },
      {
        format: 'dae',
        note: 'COLLADA 1.4.1（SketchUp 全版本 / Blender 通用）',
        defaultScale: 1,
        defaultYUpToZUp: true,
        defaultIncludeCamerasAndLights: false,
      },
      {
        format: 'obj',
        note: 'Wavefront OBJ + .mtl 材质库',
        defaultScale: 1,
        defaultYUpToZUp: false,
        defaultIncludeMtl: true,
      },
      {
        format: 'dxf',
        note: 'AutoCAD 3DFACE 分图层网格',
        defaultScale: 1,
        defaultYUpToZUp: true,
      },
      {
        format: 'stl',
        note: '标准三角网格（二进制 / ASCII）',
        defaultScale: 1000,
        defaultYUpToZUp: true,
        defaultBinary: true,
      },
      {
        format: 'ply',
        note: 'Stanford PLY（支持写入材质顶点色）',
        defaultScale: 1,
        defaultYUpToZUp: false,
        defaultBinary: true,
        defaultIncludeVertexColors: true,
      },
      {
        format: 'usdz',
        note: 'Universal Scene Description (USDZ)',
        defaultScale: 1,
        defaultYUpToZUp: false,
      },
    ],
  },
] as const

export function getExportTargetSoftware(id: ExportTargetSoftwareId): ExportTargetSoftware {
  return EXPORT_TARGET_SOFTWARE.find((s) => s.id === id) ?? EXPORT_TARGET_SOFTWARE[0]!
}

export interface SceneExportMaterial {
  id: string
  name: string
  baseColor: [number, number, number]
  roughness: number
  metalness: number
  opacity: number
  doubleSided: boolean
  emissive?: [number, number, number]
  emissiveIntensity?: number
}

export interface SceneExportCamera {
  id: string
  name: string
  position: Vec3
  target: Vec3
  fov: number
  near?: number
  far?: number
  projection: 'perspective' | 'orthographic'
  orthoHeight: number
}

export interface SceneExportLight {
  id: string
  name: string
  kind: 'directional' | 'point' | 'spot' | 'ambient' | 'hemisphere'
  color: [number, number, number]
  intensity: number
  position: Vec3
  target?: Vec3
  range?: number
  angle?: number
}

export interface SceneExportObject {
  id: string
  name: string
  kind: 'mesh' | 'group' | 'camera' | 'light' | 'annotation'
  parentId: string | null
  children: readonly string[]
  visible: boolean
  layerId?: string
  transform: {
    position: Vec3
    rotation: Quat
    scale: Vec3
  }
  materialId?: string
  cameraId?: string
  lightId?: string
  userData?: Record<string, unknown>
}

export interface SceneExportLayer {
  id: string
  name: string
  visible: boolean
}

export interface SceneExportInput {
  sceneName: string
  objects: ReadonlyMap<string, SceneExportObject> | readonly SceneExportObject[]
  rootIds: readonly string[]
  materials: ReadonlyMap<string, SceneExportMaterial> | readonly SceneExportMaterial[]
  defaultMaterialId?: string | null
  cameras?: ReadonlyMap<string, SceneExportCamera> | readonly SceneExportCamera[]
  lights?: ReadonlyMap<string, SceneExportLight> | readonly SceneExportLight[]
  layers?: ReadonlyMap<string, SceneExportLayer> | readonly SceneExportLayer[]
  getGeometry: (objectId: string) => GeometryData | null
  selectedIds?: readonly string[]
  /** Optional world matrices per objectId (e.g. evaluated at current animation timestamp) */
  worldMatrices?: ReadonlyMap<string, Mat4>
}

export interface ModelExportOptions {
  format: ExportModelFormat
  scope: ExportScope
  /** Unit multiplier from meters (1 = m, 100 = cm, 1000 = mm) */
  scale: number
  /** Convert engine Y-up to target software Z-up */
  yUpToZUp: boolean
  /** Shift horizontal center to (0,0) and bottom face to 0 */
  centerAndGround: boolean
  /** Keep scene group hierarchy where supported */
  preserveHierarchy: boolean
  /** Binary output for STL / PLY */
  binary?: boolean
  /** Emit companion .mtl material library for OBJ */
  includeMtl?: boolean
  /** Bake material baseColor as vertex colors for PLY */
  includeVertexColors?: boolean
  /** Include scene cameras and lights for GLB / glTF */
  includeCamerasAndLights?: boolean
  /** Target base filename without extension (used for OBJ mtllib reference) */
  fileStem?: string
}

export interface ModelExportPreview {
  meshCount: number
  groupCount: number
  materialCount: number
  triangleCount: number
  vertexCount: number
  boundsMin: Vec3
  boundsMax: Vec3
  size: Vec3
  warnings: string[]
}

export interface ExportModelSidecar {
  fileName: string
  ext: string
  data: Uint8Array
}

export interface ExportModelResult {
  format: ExportModelFormat
  ext: string
  fileName: string
  data: Uint8Array
  sidecar?: ExportModelSidecar
  stats: {
    meshCount: number
    groupCount: number
    materialCount: number
    triangleCount: number
    vertexCount: number
    byteLength: number
    durationMs: number
  }
  warnings: string[]
}

const DEFAULT_MAT_SPEC: SceneExportMaterial = {
  id: '__default',
  name: '默认材质',
  baseColor: [0.72, 0.74, 0.76],
  roughness: 0.85,
  metalness: 0.02,
  opacity: 1,
  doubleSided: false,
}

function toMap<T extends { id: string }>(
  src: ReadonlyMap<string, T> | readonly T[] | undefined
): Map<string, T> {
  if (!src) return new Map()
  if (src instanceof Map) return new Map(src)
  const out = new Map<string, T>()
  for (const item of src as readonly T[]) {
    out.set(item.id, item)
  }
  return out
}

function sanitizeIdentifier(value: string, fallback = 'Object'): string {
  const cleaned = value
    .trim()
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
  return cleaned || fallback
}

function sanitizeObjToken(value: string, fallback: string): string {
  const cleaned = sanitizeIdentifier(value, fallback).replace(/\s+/g, '_')
  return cleaned || fallback
}

function sanitizeFileStem(value: string, fallback = 'scene-export'): string {
  const cleaned = value
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/^[. ]+|[. ]+$/g, '')
  return cleaned || fallback
}

function isInternalHostOnly(obj: SceneExportObject): boolean {
  const ud = obj.userData
  if (!ud) return false
  if (ud.isGeoMetaHost === true) return true
  if (ud.highlightZone !== undefined || ud.textIndicator !== undefined) return true
  return false
}

function isLayerVisible(obj: SceneExportObject, layers: Map<string, SceneExportLayer>): boolean {
  if (!obj.layerId) return true
  const layer = layers.get(obj.layerId)
  return layer ? layer.visible !== false : true
}

function collectSelectedClosure(
  selectedIds: readonly string[],
  objects: Map<string, SceneExportObject>
): Set<string> {
  const set = new Set<string>()
  const stack = [...selectedIds]
  while (stack.length > 0) {
    const id = stack.pop()!
    if (set.has(id)) continue
    const obj = objects.get(id)
    if (!obj) continue
    set.add(id)
    for (const childId of obj.children) {
      stack.push(childId)
    }
  }
  return set
}

interface ExportPlan {
  objectMap: Map<string, SceneExportObject>
  materialMap: Map<string, SceneExportMaterial>
  cameraMap: Map<string, SceneExportCamera>
  lightMap: Map<string, SceneExportLight>
  includedIds: Set<string>
  meshGeos: Map<string, GeometryData>
  worldMatrices: Map<string, THREE.Matrix4>
  meshCount: number
  groupCount: number
  usedMaterialIds: Set<string>
  triangleCount: number
  vertexCount: number
  sceneBoundsMin: Vec3
  sceneBoundsMax: Vec3
}

function computeLocalMatrix(obj: SceneExportObject): THREE.Matrix4 {
  const m = new THREE.Matrix4()
  const pos = new THREE.Vector3(obj.transform.position[0], obj.transform.position[1], obj.transform.position[2])
  const quat = new THREE.Quaternion(
    obj.transform.rotation[0],
    obj.transform.rotation[1],
    obj.transform.rotation[2],
    obj.transform.rotation[3]
  ).normalize()
  const scale = new THREE.Vector3(obj.transform.scale[0], obj.transform.scale[1], obj.transform.scale[2])
  m.compose(pos, quat, scale)
  return m
}

function buildExportPlan(input: SceneExportInput, options: ModelExportOptions): ExportPlan {
  const objectMap = toMap(input.objects)
  const materialMap = toMap(input.materials)
  const cameraMap = toMap(input.cameras)
  const lightMap = toMap(input.lights)
  const layerMap = toMap(input.layers)
  const selectedClosure =
    options.scope === 'selected' ? collectSelectedClosure(input.selectedIds ?? [], objectMap) : null

  const wantCamLights =
    Boolean(options.includeCamerasAndLights) && (options.format === 'glb' || options.format === 'gltf')

  // Compute authoritative world matrix for every object
  const worldMatrices = new Map<string, THREE.Matrix4>()
  const visitMatrix = (id: string, parentMat: THREE.Matrix4 | null): void => {
    const obj = objectMap.get(id)
    if (!obj) return
    const override = input.worldMatrices?.get(id)
    let world: THREE.Matrix4
    if (override) {
      world = new THREE.Matrix4().fromArray(override)
    } else {
      const local = computeLocalMatrix(obj)
      world = parentMat ? new THREE.Matrix4().multiplyMatrices(parentMat, local) : local
    }
    worldMatrices.set(id, world)
    for (const childId of obj.children) {
      visitMatrix(childId, world)
    }
  }
  for (const rootId of input.rootIds) {
    visitMatrix(rootId, null)
  }
  for (const [id, obj] of objectMap) {
    if (!worldMatrices.has(id)) {
      const override = input.worldMatrices?.get(id)
      worldMatrices.set(id, override ? new THREE.Matrix4().fromArray(override) : computeLocalMatrix(obj))
    }
  }

  // Filter leaf objects and collect geometries
  const leafIncluded = new Set<string>()
  const meshGeos = new Map<string, GeometryData>()

  const checkHierarchyVisible = (obj: SceneExportObject): boolean => {
    let cur: SceneExportObject | undefined = obj
    const seen = new Set<string>()
    while (cur) {
      if (seen.has(cur.id)) break
      seen.add(cur.id)
      if (!cur.visible || !isLayerVisible(cur, layerMap)) return false
      cur = cur.parentId ? objectMap.get(cur.parentId) : undefined
    }
    return true
  }

  for (const [id, obj] of objectMap) {
    if (isInternalHostOnly(obj)) continue
    if (selectedClosure && !selectedClosure.has(id)) continue
    if (options.scope === 'visible' && !checkHierarchyVisible(obj)) continue

    if (obj.kind === 'mesh') {
      const geo = input.getGeometry(id)
      if (!geo || geo.positions.length < 9 || geo.indices.length < 3) continue
      leafIncluded.add(id)
      meshGeos.set(id, geo)
    } else if (wantCamLights && obj.kind === 'camera' && obj.cameraId && cameraMap.has(obj.cameraId)) {
      leafIncluded.add(id)
    } else if (wantCamLights && obj.kind === 'light' && obj.lightId && lightMap.has(obj.lightId)) {
      leafIncluded.add(id)
    }
  }

  // Include ancestor groups of included leaves (so empty internal groups are pruned)
  const includedIds = new Set<string>(leafIncluded)
  for (const id of leafIncluded) {
    let cur = objectMap.get(id)
    const seen = new Set<string>()
    while (cur && cur.parentId) {
      if (seen.has(cur.parentId)) break
      seen.add(cur.parentId)
      const parent = objectMap.get(cur.parentId)
      if (!parent) break
      if (!isInternalHostOnly(parent)) {
        includedIds.add(parent.id)
      }
      cur = parent
    }
  }

  // Compute statistics and world bounding box in scene meter space
  let meshCount = 0
  let groupCount = 0
  let triangleCount = 0
  let vertexCount = 0
  const usedMaterialIds = new Set<string>()
  const box = new THREE.Box3()
  const pt = new THREE.Vector3()

  for (const id of includedIds) {
    const obj = objectMap.get(id)
    if (!obj) continue
    if (obj.kind === 'group') {
      groupCount++
      continue
    }
    if (obj.kind !== 'mesh') continue
    const geo = meshGeos.get(id)
    if (!geo) continue
    meshCount++
    vertexCount += geo.positions.length / 3
    triangleCount += Math.floor(geo.indices.length / 3)
    const matKey =
      (obj.materialId && materialMap.has(obj.materialId) ? obj.materialId : null) ??
      (input.defaultMaterialId && materialMap.has(input.defaultMaterialId) ? input.defaultMaterialId : null) ??
      '__default'
    usedMaterialIds.add(matKey)

    const wm = worldMatrices.get(id) ?? new THREE.Matrix4()
    const pos = geo.positions
    for (let i = 0; i < pos.length; i += 3) {
      pt.set(pos[i]!, pos[i + 1]!, pos[i + 2]!).applyMatrix4(wm)
      box.expandByPoint(pt)
    }
  }

  const sceneBoundsMin: Vec3 = box.isEmpty() ? [0, 0, 0] : [box.min.x, box.min.y, box.min.z]
  const sceneBoundsMax: Vec3 = box.isEmpty() ? [0, 0, 0] : [box.max.x, box.max.y, box.max.z]

  return {
    objectMap,
    materialMap,
    cameraMap,
    lightMap,
    includedIds,
    meshGeos,
    worldMatrices,
    meshCount,
    groupCount,
    usedMaterialIds,
    triangleCount,
    vertexCount,
    sceneBoundsMin,
    sceneBoundsMax,
  }
}

function transformBoundsPoint(p: Vec3, shift: Vec3, scale: number, yUpToZUp: boolean): Vec3 {
  const sx = (p[0] + shift[0]) * scale
  const sy = (p[1] + shift[1]) * scale
  const sz = (p[2] + shift[2]) * scale
  if (yUpToZUp) {
    return [sx, -sz, sy]
  }
  return [sx, sy, sz]
}

function computeTransformedBounds(
  min: Vec3,
  max: Vec3,
  options: ModelExportOptions
): { min: Vec3; max: Vec3; size: Vec3; shift: Vec3 } {
  const scale = Number.isFinite(options.scale) && options.scale > 0 ? options.scale : 1
  const empty = min[0] > max[0]
  if (empty) {
    return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0], shift: [0, 0, 0] }
  }
  const shift: Vec3 = options.centerAndGround
    ? [-(min[0] + max[0]) * 0.5, -min[1], -(min[2] + max[2]) * 0.5]
    : [0, 0, 0]

  const corners: Vec3[] = [
    [min[0], min[1], min[2]],
    [max[0], min[1], min[2]],
    [min[0], max[1], min[2]],
    [max[0], max[1], min[2]],
    [min[0], min[1], max[2]],
    [max[0], min[1], max[2]],
    [min[0], max[1], max[2]],
    [max[0], max[1], max[2]],
  ]

  const outMin: Vec3 = [Infinity, Infinity, Infinity]
  const outMax: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const c of corners) {
    const t = transformBoundsPoint(c, shift, scale, options.yUpToZUp)
    for (let k = 0; k < 3; k++) {
      if (t[k]! < outMin[k]!) outMin[k] = t[k]!
      if (t[k]! > outMax[k]!) outMax[k] = t[k]!
    }
  }
  const size: Vec3 = [outMax[0] - outMin[0], outMax[1] - outMin[1], outMax[2] - outMin[2]]
  return { min: outMin, max: outMax, size, shift }
}

function collectWarnings(plan: ExportPlan, options: ModelExportOptions): string[] {
  const warnings: string[] = []
  if (plan.meshCount === 0) {
    warnings.push(
      options.scope === 'selected'
        ? '当前未选中可导出的实体网格，请先选中构件或切换到「当前可见构件」。'
        : '当前范围内没有可导出的实体网格。'
    )
    return warnings
  }
  const isAsciiHeavy =
    options.format === 'dxf' ||
    options.format === 'obj' ||
    ((options.format === 'stl' || options.format === 'ply') && options.binary === false)
  if (isAsciiHeavy && plan.triangleCount > 200_000) {
    warnings.push(
      `当前面数较多（${plan.triangleCount.toLocaleString()} 面），文本格式导出体积可能较大；追求高速与小体积建议使用 GLB 或二进制 STL。`
    )
  }
  if (!getExportFormatMeta(options.format).supportsMaterials && plan.usedMaterialIds.size > 1) {
    if (options.format === 'stl') {
      warnings.push('STL 格式仅保存三角网格几何，不含材质颜色与层级信息。')
    }
  }
  return warnings
}

/** 预览导出规模、包围盒尺寸与提示（同步、零 Three.js 资源分配） */
export function computeModelExportPreview(
  input: SceneExportInput,
  options: ModelExportOptions
): ModelExportPreview {
  const plan = buildExportPlan(input, options)
  const tb =
    plan.meshCount > 0
      ? computeTransformedBounds(plan.sceneBoundsMin, plan.sceneBoundsMax, options)
      : { min: [0, 0, 0] as Vec3, max: [0, 0, 0] as Vec3, size: [0, 0, 0] as Vec3 }

  return {
    meshCount: plan.meshCount,
    groupCount: options.preserveHierarchy ? plan.groupCount : 0,
    materialCount: plan.usedMaterialIds.size,
    triangleCount: plan.triangleCount,
    vertexCount: plan.vertexCount,
    boundsMin: tb.min,
    boundsMax: tb.max,
    size: tb.size,
    warnings: collectWarnings(plan, options),
  }
}

function makeThreeMaterial(
  spec: SceneExportMaterial,
  safeName: string,
  allowDoubleSide = true
): THREE.MeshStandardMaterial {
  const color = new THREE.Color().setRGB(
    spec.baseColor[0],
    spec.baseColor[1],
    spec.baseColor[2],
    THREE.LinearSRGBColorSpace
  )
  const opacity = Math.min(1, Math.max(0.02, spec.opacity))
  const mat = new THREE.MeshStandardMaterial({
    name: safeName,
    color,
    roughness: Math.min(1, Math.max(0.04, spec.roughness)),
    metalness: Math.min(1, Math.max(0, spec.metalness)),
    opacity,
    transparent: opacity < 0.999,
    side: allowDoubleSide && spec.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  })
  if (spec.emissive && (spec.emissive[0] > 0.005 || spec.emissive[1] > 0.005 || spec.emissive[2] > 0.005)) {
    mat.emissive.setRGB(spec.emissive[0], spec.emissive[1], spec.emissive[2], THREE.LinearSRGBColorSpace)
    mat.emissiveIntensity = spec.emissiveIntensity ?? 1
  }
  return mat
}

function applyColorToGeometry(geo: THREE.BufferGeometry, spec: SceneExportMaterial): void {
  if (geo.getAttribute('color')) return
  const pos = geo.getAttribute('position')
  if (!pos) return
  const count = pos.count
  const colors = new Float32Array(count * 3)
  const r = spec.baseColor[0]
  const g = spec.baseColor[1]
  const b = spec.baseColor[2]
  for (let i = 0; i < count; i++) {
    colors[i * 3] = r
    colors[i * 3 + 1] = g
    colors[i * 3 + 2] = b
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
}

interface BuiltThreeScene {
  root: THREE.Group
  materialSpecs: Map<string, SceneExportMaterial>
  disposables: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[] }
}

function buildThreeExportScene(
  input: SceneExportInput,
  plan: ExportPlan,
  options: ModelExportOptions,
  shift: Vec3
): BuiltThreeScene {
  const geometries: THREE.BufferGeometry[] = []
  const materials: THREE.Material[] = []
  const threeMatByKey = new Map<string, THREE.MeshStandardMaterial>()
  const safeMatSpecByExportName = new Map<string, SceneExportMaterial>()
  const usedMatNames = new Set<string>()

  const getThreeMat = (matKey: string): { mat: THREE.MeshStandardMaterial; spec: SceneExportMaterial } => {
    const spec = plan.materialMap.get(matKey) ?? DEFAULT_MAT_SPEC
    let mat = threeMatByKey.get(matKey)
    if (!mat) {
      const baseName =
        options.format === 'obj'
          ? sanitizeObjToken(spec.name, 'Material')
          : sanitizeIdentifier(spec.name, 'Material')
      let uniqueName = baseName
      let seq = 2
      while (usedMatNames.has(uniqueName)) {
        uniqueName = `${baseName}_${seq++}`
      }
      usedMatNames.add(uniqueName)
      mat = makeThreeMaterial(spec, uniqueName, options.format !== 'usdz')
      threeMatByKey.set(matKey, mat)
      safeMatSpecByExportName.set(uniqueName, spec)
      materials.push(mat)
    }
    return { mat, spec }
  }

  const scale = Number.isFinite(options.scale) && options.scale > 0 ? options.scale : 1
  const root = new THREE.Group()
  root.name = sanitizeIdentifier(input.sceneName, 'BIM_Scene')

  const transformGroup = new THREE.Group()
  transformGroup.name = `${root.name}_Transform`
  if (options.yUpToZUp) {
    transformGroup.rotation.x = Math.PI / 2
  }
  transformGroup.scale.setScalar(scale)

  const offsetGroup = new THREE.Group()
  offsetGroup.name = `${root.name}_Content`
  offsetGroup.position.set(shift[0], shift[1], shift[2])

  const useDirectContent = !options.yUpToZUp && Math.abs(scale - 1) < 1e-9 && !options.centerAndGround
  const container: THREE.Group = useDirectContent ? root : offsetGroup
  if (!useDirectContent) {
    transformGroup.add(offsetGroup)
    root.add(transformGroup)
  }

  const needVertexColors = options.format === 'ply' && options.includeVertexColors !== false

  const buildMeshNode = (obj: SceneExportObject): THREE.Mesh | null => {
    const geoData = plan.meshGeos.get(obj.id)
    if (!geoData) return null
    const matKey =
      (obj.materialId && plan.materialMap.has(obj.materialId) ? obj.materialId : null) ??
      (input.defaultMaterialId && plan.materialMap.has(input.defaultMaterialId) ? input.defaultMaterialId : null) ??
      '__default'
    const { mat, spec } = getThreeMat(matKey)

    const bufGeo = toBufferGeometry(geoData)
    // Downcast 32-bit indices to Uint16 when vertex count fits in 16 bits for broader glTF/CAD compatibility
    const vCount = geoData.positions.length / 3
    if (vCount <= 65535 && geoData.indices.length > 0) {
      const idxAttr = bufGeo.getIndex()
      if (idxAttr && idxAttr.array instanceof Uint32Array) {
        bufGeo.setIndex(new THREE.BufferAttribute(new Uint16Array(idxAttr.array), 1))
      }
    }
    if (needVertexColors) {
      applyColorToGeometry(bufGeo, spec)
    }
    geometries.push(bufGeo)

    const mesh = new THREE.Mesh(bufGeo, mat)
    mesh.name = options.format === 'obj' ? sanitizeObjToken(obj.name, 'Mesh') : sanitizeIdentifier(obj.name, 'Mesh')
    if (options.format === 'dxf') {
      mesh.userData.exportLayerName = obj.name
      mesh.userData.baseColor = spec.baseColor
    }
    return mesh
  }

  const orientLightTowardTarget = (light: THREE.Object3D, pos: Vec3, target?: Vec3): void => {
    light.position.set(pos[0], pos[1], pos[2])
    if (!target) return
    const dir = new THREE.Vector3(target[0] - pos[0], target[1] - pos[1], target[2] - pos[2])
    if (dir.lengthSq() > 1e-8) {
      light.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir.normalize())
    }
  }

  const buildCameraNode = (obj: SceneExportObject): THREE.Object3D | null => {
    if (!obj.cameraId) return null
    const camSpec = plan.cameraMap.get(obj.cameraId)
    if (!camSpec) return null
    let cam: THREE.Camera
    if (camSpec.projection === 'orthographic') {
      const halfH = Math.max(0.5, camSpec.orthoHeight * 0.5)
      const halfW = halfH * (16 / 9)
      cam = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, camSpec.near ?? 0.2, camSpec.far ?? 3000)
    } else {
      cam = new THREE.PerspectiveCamera(camSpec.fov, 16 / 9, camSpec.near ?? 0.2, camSpec.far ?? 3000)
    }
    cam.name = sanitizeIdentifier(obj.name || camSpec.name, 'Camera')
    cam.position.set(camSpec.position[0], camSpec.position[1], camSpec.position[2])
    cam.lookAt(camSpec.target[0], camSpec.target[1], camSpec.target[2])
    return cam
  }

  const buildLightNode = (obj: SceneExportObject): THREE.Object3D | null => {
    if (!obj.lightId) return null
    const lSpec = plan.lightMap.get(obj.lightId)
    if (!lSpec) return null
    const color = new THREE.Color().setRGB(lSpec.color[0], lSpec.color[1], lSpec.color[2], THREE.LinearSRGBColorSpace)
    if (lSpec.kind === 'directional') {
      const light = new THREE.DirectionalLight(color, lSpec.intensity)
      light.name = sanitizeIdentifier(obj.name || lSpec.name, 'DirectionalLight')
      orientLightTowardTarget(light, lSpec.position, lSpec.target)
      light.target.name = `${light.name}_Target`
      light.target.position.set(0, 0, -1)
      light.add(light.target)
      return light
    }
    if (lSpec.kind === 'point') {
      const light = new THREE.PointLight(color, lSpec.intensity, lSpec.range ?? 0)
      light.name = sanitizeIdentifier(obj.name || lSpec.name, 'PointLight')
      light.position.set(lSpec.position[0], lSpec.position[1], lSpec.position[2])
      return light
    }
    if (lSpec.kind === 'spot') {
      const light = new THREE.SpotLight(color, lSpec.intensity, lSpec.range ?? 0, lSpec.angle ?? Math.PI / 4)
      light.name = sanitizeIdentifier(obj.name || lSpec.name, 'SpotLight')
      orientLightTowardTarget(light, lSpec.position, lSpec.target)
      light.target.name = `${light.name}_Target`
      light.target.position.set(0, 0, -1)
      light.add(light.target)
      return light
    }
    return null
  }

  const applyWorldMatrixToLeaf = (node: THREE.Object3D, worldMat: THREE.Matrix4): void => {
    const p = new THREE.Vector3()
    const q = new THREE.Quaternion()
    const s = new THREE.Vector3()
    worldMat.decompose(p, q, s)
    node.position.copy(p)
    node.quaternion.copy(q)
    node.scale.copy(s)
  }

  const keepTree = options.preserveHierarchy && getExportFormatMeta(options.format).supportsHierarchy
  if (keepTree) {
    const buildSubtree = (id: string, parentObj: THREE.Object3D, parentWorld: THREE.Matrix4 | null): void => {
      if (!plan.includedIds.has(id)) return
      const obj = plan.objectMap.get(id)
      if (!obj) return
      const objWorld = plan.worldMatrices.get(id) ?? computeLocalMatrix(obj)

      let node: THREE.Object3D | null = null
      if (obj.kind === 'group') {
        const grp = new THREE.Group()
        grp.name = sanitizeIdentifier(obj.name, 'Group')
        node = grp
      } else if (obj.kind === 'mesh') {
        node = buildMeshNode(obj)
      } else if (obj.kind === 'camera') {
        node = buildCameraNode(obj)
      } else if (obj.kind === 'light') {
        node = buildLightNode(obj)
      }

      if (!node) return

      if (obj.kind === 'group' || obj.kind === 'mesh') {
        // Compute local transform relative to parentWorld (supports 4D animated worldMatrices)
        const localMat = parentWorld
          ? new THREE.Matrix4().multiplyMatrices(parentWorld.clone().invert(), objWorld)
          : objWorld
        applyWorldMatrixToLeaf(node, localMat)
      }
      parentObj.add(node)

      for (const childId of obj.children) {
        buildSubtree(childId, node, objWorld)
      }
    }

    for (const rootId of input.rootIds) {
      buildSubtree(rootId, container, null)
    }
  } else {
    for (const id of plan.includedIds) {
      const obj = plan.objectMap.get(id)
      if (!obj) continue
      if (obj.kind === 'mesh') {
        const mesh = buildMeshNode(obj)
        if (!mesh) continue
        const wm = plan.worldMatrices.get(id) ?? computeLocalMatrix(obj)
        applyWorldMatrixToLeaf(mesh, wm)
        container.add(mesh)
      } else if (obj.kind === 'camera') {
        const cam = buildCameraNode(obj)
        if (cam) container.add(cam)
      } else if (obj.kind === 'light') {
        const light = buildLightNode(obj)
        if (light) container.add(light)
      }
    }
  }

  root.updateMatrixWorld(true)
  return {
    root,
    materialSpecs: safeMatSpecByExportName,
    disposables: { geometries, materials },
  }
}

function buildMtlText(materialSpecs: Map<string, SceneExportMaterial>): string {
  const lines: string[] = ['# BIM 可视化工作台导出的材质库 (.mtl)', '']
  const color = new THREE.Color()
  const target = { r: 0, g: 0, b: 0 }

  for (const [matName, spec] of materialSpecs) {
    color.setRGB(spec.baseColor[0], spec.baseColor[1], spec.baseColor[2], THREE.LinearSRGBColorSpace)
    color.getRGB(target, THREE.SRGBColorSpace)
    const r = Math.min(1, Math.max(0, target.r))
    const g = Math.min(1, Math.max(0, target.g))
    const b = Math.min(1, Math.max(0, target.b))
    const shininess = Math.round(Math.pow(1 - Math.min(0.98, Math.max(0.02, spec.roughness)), 2) * 200)
    const specLevel = Math.min(0.9, 0.12 + spec.metalness * 0.65)
    const opacity = Math.min(1, Math.max(0.02, spec.opacity))

    lines.push(`newmtl ${matName}`)
    lines.push(`Ka ${(r * 0.2).toFixed(4)} ${(g * 0.2).toFixed(4)} ${(b * 0.2).toFixed(4)}`)
    lines.push(`Kd ${r.toFixed(4)} ${g.toFixed(4)} ${b.toFixed(4)}`)
    lines.push(`Ks ${specLevel.toFixed(4)} ${specLevel.toFixed(4)} ${specLevel.toFixed(4)}`)
    lines.push(`Ns ${shininess}`)
    lines.push(`d ${opacity.toFixed(4)}`)
    if (spec.emissive && (spec.emissive[0] > 0.005 || spec.emissive[1] > 0.005 || spec.emissive[2] > 0.005)) {
      const em = new THREE.Color().setRGB(
        spec.emissive[0],
        spec.emissive[1],
        spec.emissive[2],
        THREE.LinearSRGBColorSpace
      )
      const emOut = { r: 0, g: 0, b: 0 }
      em.getRGB(emOut, THREE.SRGBColorSpace)
      lines.push(`Ke ${emOut.r.toFixed(4)} ${emOut.g.toFixed(4)} ${emOut.b.toFixed(4)}`)
    }
    lines.push('illum 2')
    lines.push('')
  }
  return lines.join('\n')
}

function rgbToAciColor(rgb: [number, number, number]): number {
  const c = new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2], THREE.LinearSRGBColorSpace)
  const srgb = { r: 0, g: 0, b: 0 }
  c.getRGB(srgb, THREE.SRGBColorSpace)
  const r = srgb.r
  const g = srgb.g
  const b = srgb.b
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max - min < 0.12) {
    if (max > 0.8) return 7 // white
    if (max < 0.28) return 250 // dark gray
    return 8 // medium gray
  }
  if (r >= g && r >= b) {
    if (g > 0.55 && b < 0.35) return 2 // yellow
    if (g > 0.35 && b < 0.35) return 30 // orange
    if (b > 0.55) return 6 // magenta
    return 1 // red
  }
  if (g >= r && g >= b) {
    if (b > 0.55) return 4 // cyan
    return 3 // green
  }
  if (r > 0.45) return 6 // magenta
  return 5 // blue
}

function dxfInsUnitsForScale(scale: number): number {
  if (Math.abs(scale - 1000) < 1e-3) return 4 // millimeters
  if (Math.abs(scale - 100) < 1e-3) return 5 // centimeters
  if (Math.abs(scale - 1) < 1e-6) return 6 // meters
  return 0 // unitless
}

function sanitizeDxfLayerName(name: string, fallback = '0'): string {
  const cleaned = name
    .trim()
    .replace(/[<>/\\":;?*|=`,]/g, '_')
    .slice(0, 64)
  return cleaned || fallback
}

function buildDxfString(root: THREE.Group, scale: number): string {
  const layers = new Map<string, number>()
  const meshes: THREE.Mesh[] = []

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return
    meshes.push(obj)
    const rawLayer = (obj.userData.exportLayerName as string | undefined) ?? obj.name ?? 'BIM_Mesh'
    const layer = sanitizeDxfLayerName(rawLayer, 'BIM_Mesh')
    if (!layers.has(layer)) {
      const rgb = (obj.userData.baseColor as [number, number, number] | undefined) ?? [0.72, 0.74, 0.76]
      layers.set(layer, rgbToAciColor(rgb))
    }
  })

  const out: string[] = []
  // HEADER
  out.push('0', 'SECTION', '2', 'HEADER')
  out.push('9', '$ACADVER', '1', 'AC1009')
  out.push('9', '$INSUNITS', '70', String(dxfInsUnitsForScale(scale)))
  out.push('0', 'ENDSEC')

  // TABLES (LAYERS)
  out.push('0', 'SECTION', '2', 'TABLES')
  out.push('0', 'TABLE', '2', 'LAYER', '70', String(Math.max(1, layers.size)))
  for (const [layerName, aci] of layers) {
    out.push('0', 'LAYER', '2', layerName, '70', '0', '62', String(aci), '6', 'CONTINUOUS')
  }
  out.push('0', 'ENDTAB')
  out.push('0', 'ENDSEC')

  // ENTITIES (3DFACE)
  out.push('0', 'SECTION', '2', 'ENTITIES')
  const vA = new THREE.Vector3()
  const vB = new THREE.Vector3()
  const vC = new THREE.Vector3()
  const fmt = (n: number): string => (Math.abs(n) < 1e-9 ? '0' : n.toFixed(6).replace(/\.?0+$/, ''))

  for (const mesh of meshes) {
    const geo = mesh.geometry
    const pos = geo.getAttribute('position')
    if (!pos) continue
    const idx = geo.getIndex()
    const rawLayer = (mesh.userData.exportLayerName as string | undefined) ?? mesh.name ?? 'BIM_Mesh'
    const layer = sanitizeDxfLayerName(rawLayer, 'BIM_Mesh')
    const aci = layers.get(layer) ?? 7

    const emitTri = (ia: number, ib: number, ic: number): void => {
      vA.fromBufferAttribute(pos, ia).applyMatrix4(mesh.matrixWorld)
      vB.fromBufferAttribute(pos, ib).applyMatrix4(mesh.matrixWorld)
      vC.fromBufferAttribute(pos, ic).applyMatrix4(mesh.matrixWorld)
      out.push(
        '0',
        '3DFACE',
        '8',
        layer,
        '62',
        String(aci),
        '10',
        fmt(vA.x),
        '20',
        fmt(vA.y),
        '30',
        fmt(vA.z),
        '11',
        fmt(vB.x),
        '21',
        fmt(vB.y),
        '31',
        fmt(vB.z),
        '12',
        fmt(vC.x),
        '22',
        fmt(vC.y),
        '32',
        fmt(vC.z),
        '13',
        fmt(vC.x),
        '23',
        fmt(vC.y),
        '33',
        fmt(vC.z)
      )
    }

    if (idx) {
      for (let i = 0; i + 2 < idx.count; i += 3) {
        emitTri(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2))
      }
    } else {
      for (let i = 0; i + 2 < pos.count; i += 3) {
        emitTri(i, i + 1, i + 2)
      }
    }
  }

  out.push('0', 'ENDSEC', '0', 'EOF', '')
  return out.join('\n')
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function daeUnitForScale(scale: number): { name: string; meter: number } {
  if (Math.abs(scale - 1000) < 1e-3) return { name: 'millimeter', meter: 0.001 }
  if (Math.abs(scale - 100) < 1e-3) return { name: 'centimeter', meter: 0.01 }
  if (Math.abs(scale - 1) < 1e-6) return { name: 'meter', meter: 1 }
  // Custom scale was already multiplied into node matrices; keep unit meter=1
  return { name: 'meter', meter: 1 }
}

function buildDaeString(
  root: THREE.Group,
  options: ModelExportOptions,
  materialSpecs: Map<string, SceneExportMaterial>
): string {
  const nowIso = new Date().toISOString()
  const scale = Number.isFinite(options.scale) && options.scale > 0 ? options.scale : 1
  const unit = daeUnitForScale(scale)
  const upAxis = options.yUpToZUp ? 'Z_UP' : 'Y_UP'
  const fmtNum = (n: number): string => (Math.abs(n) < 1e-8 ? '0' : Number(n.toFixed(6)).toString())

  // Map material name -> safe XML ids
  const matEntries: Array<{
    name: string
    fxId: string
    matId: string
    spec: SceneExportMaterial
  }> = []
  const matIdByName = new Map<string, string>()
  let matSeq = 0
  for (const [matName, spec] of materialSpecs) {
    const idx = matSeq++
    const fxId = `fx_${idx}`
    const matId = `mat_${idx}`
    matEntries.push({ name: matName, fxId, matId, spec })
    matIdByName.set(matName, matId)
  }

  const lines: string[] = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">',
    '  <asset>',
    '    <contributor>',
    '      <author>BIM Visualizer</author>',
    '      <authoring_tool>BIM Visualizer Scene Exporter</authoring_tool>',
    '    </contributor>',
    `    <created>${nowIso}</created>`,
    `    <modified>${nowIso}</modified>`,
    `    <unit name="${unit.name}" meter="${unit.meter}"/>`,
    `    <up_axis>${upAxis}</up_axis>`,
    '  </asset>',
  ]

  // library_effects
  lines.push('  <library_effects>')
  const tmpColor = new THREE.Color()
  const srgb = { r: 0, g: 0, b: 0 }
  for (const entry of matEntries) {
    const { spec, fxId } = entry
    tmpColor.setRGB(spec.baseColor[0], spec.baseColor[1], spec.baseColor[2], THREE.LinearSRGBColorSpace)
    tmpColor.getRGB(srgb, THREE.SRGBColorSpace)
    const r = Math.min(1, Math.max(0, srgb.r))
    const g = Math.min(1, Math.max(0, srgb.g))
    const b = Math.min(1, Math.max(0, srgb.b))
    const opacity = Math.min(1, Math.max(0.02, spec.opacity))
    const specVal = Math.min(0.9, 0.12 + spec.metalness * 0.65)
    const shininess = Math.round(Math.pow(1 - Math.min(0.98, Math.max(0.02, spec.roughness)), 2) * 120)

    let emR = 0
    let emG = 0
    let emB = 0
    if (spec.emissive && (spec.emissive[0] > 0.005 || spec.emissive[1] > 0.005 || spec.emissive[2] > 0.005)) {
      const em = new THREE.Color().setRGB(
        spec.emissive[0],
        spec.emissive[1],
        spec.emissive[2],
        THREE.LinearSRGBColorSpace
      )
      const emOut = { r: 0, g: 0, b: 0 }
      em.getRGB(emOut, THREE.SRGBColorSpace)
      emR = Math.min(1, Math.max(0, emOut.r))
      emG = Math.min(1, Math.max(0, emOut.g))
      emB = Math.min(1, Math.max(0, emOut.b))
    }

    lines.push(`    <effect id="${fxId}">`)
    lines.push('      <profile_COMMON>')
    lines.push('        <technique sid="common">')
    lines.push('          <phong>')
    lines.push(
      `            <emission><color>${fmtNum(emR)} ${fmtNum(emG)} ${fmtNum(emB)} 1</color></emission>`
    )
    lines.push(
      `            <ambient><color>${fmtNum(r * 0.25)} ${fmtNum(g * 0.25)} ${fmtNum(b * 0.25)} 1</color></ambient>`
    )
    lines.push(
      `            <diffuse><color>${fmtNum(r)} ${fmtNum(g)} ${fmtNum(b)} ${fmtNum(opacity)}</color></diffuse>`
    )
    lines.push(
      `            <specular><color>${fmtNum(specVal)} ${fmtNum(specVal)} ${fmtNum(specVal)} 1</color></specular>`
    )
    lines.push(`            <shininess><float>${Math.max(1, shininess)}</float></shininess>`)
    if (opacity < 0.999) {
      lines.push(`            <transparency><float>${fmtNum(opacity)}</float></transparency>`)
    }
    lines.push('          </phong>')
    lines.push('        </technique>')
    lines.push('      </profile_COMMON>')
    lines.push('    </effect>')
  }
  lines.push('  </library_effects>')

  // library_materials
  lines.push('  <library_materials>')
  for (const entry of matEntries) {
    lines.push(`    <material id="${entry.matId}" name="${escapeXml(entry.name)}">`)
    lines.push(`      <instance_effect url="#${entry.fxId}"/>`)
    lines.push('    </material>')
  }
  lines.push('  </library_materials>')

  // Collect geometries and assign XML IDs
  const geoIdByMesh = new Map<THREE.Mesh, string>()
  const meshes: THREE.Mesh[] = []
  let geoSeq = 0
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      geoIdByMesh.set(obj, `geo_${geoSeq++}`)
      meshes.push(obj)
    }
  })

  lines.push('  <library_geometries>')
  for (const mesh of meshes) {
    const geoId = geoIdByMesh.get(mesh)!
    const geo = mesh.geometry
    const pos = geo.getAttribute('position')
    if (!pos) continue
    const norm = geo.getAttribute('normal')
    const idx = geo.getIndex()

    const posArr: string[] = []
    for (let i = 0; i < pos.count; i++) {
      posArr.push(fmtNum(pos.getX(i)), fmtNum(pos.getY(i)), fmtNum(pos.getZ(i)))
    }

    const normArr: string[] = []
    if (norm) {
      for (let i = 0; i < norm.count; i++) {
        normArr.push(fmtNum(norm.getX(i)), fmtNum(norm.getY(i)), fmtNum(norm.getZ(i)))
      }
    }

    const triIndices: string[] = []
    let triCount = 0
    if (idx) {
      for (let i = 0; i + 2 < idx.count; i += 3) {
        triIndices.push(String(idx.getX(i)), String(idx.getX(i + 1)), String(idx.getX(i + 2)))
        triCount++
      }
    } else {
      for (let i = 0; i + 2 < pos.count; i += 3) {
        triIndices.push(String(i), String(i + 1), String(i + 2))
        triCount++
      }
    }

    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    const matName = mat?.name || matEntries[0]?.name || 'Material'
    const matId = matIdByName.get(matName) ?? matEntries[0]?.matId ?? 'mat_0'

    lines.push(`    <geometry id="${geoId}" name="${escapeXml(mesh.name || geoId)}">`)
    lines.push('      <mesh>')
    lines.push(`        <source id="${geoId}-pos">`)
    lines.push(`          <float_array id="${geoId}-pos-array" count="${pos.count * 3}">${posArr.join(' ')}</float_array>`)
    lines.push('          <technique_common>')
    lines.push(`            <accessor source="#${geoId}-pos-array" count="${pos.count}" stride="3">`)
    lines.push('              <param name="X" type="float"/>')
    lines.push('              <param name="Y" type="float"/>')
    lines.push('              <param name="Z" type="float"/>')
    lines.push('            </accessor>')
    lines.push('          </technique_common>')
    lines.push('        </source>')

    if (norm && norm.count === pos.count) {
      lines.push(`        <source id="${geoId}-norm">`)
      lines.push(
        `          <float_array id="${geoId}-norm-array" count="${norm.count * 3}">${normArr.join(' ')}</float_array>`
      )
      lines.push('          <technique_common>')
      lines.push(`            <accessor source="#${geoId}-norm-array" count="${norm.count}" stride="3">`)
      lines.push('              <param name="X" type="float"/>')
      lines.push('              <param name="Y" type="float"/>')
      lines.push('              <param name="Z" type="float"/>')
      lines.push('            </accessor>')
      lines.push('          </technique_common>')
      lines.push('        </source>')
    }

    lines.push(`        <vertices id="${geoId}-verts">`)
    lines.push(`          <input semantic="POSITION" source="#${geoId}-pos"/>`)
    lines.push('        </vertices>')

    lines.push(`        <triangles material="${matId}" count="${triCount}">`)
    lines.push(`          <input semantic="VERTEX" source="#${geoId}-verts" offset="0"/>`)
    if (norm && norm.count === pos.count) {
      lines.push(`          <input semantic="NORMAL" source="#${geoId}-norm" offset="0"/>`)
    }
    lines.push(`          <p>${triIndices.join(' ')}</p>`)
    lines.push('        </triangles>')
    lines.push('      </mesh>')
    lines.push('    </geometry>')
  }
  lines.push('  </library_geometries>')

  // library_visual_scenes
  let nodeSeq = 0
  const emitNode = (obj: THREE.Object3D, indent: string): void => {
    const isMesh = obj instanceof THREE.Mesh
    if (!isMesh && obj.children.length === 0) return

    const nodeId = `node_${nodeSeq++}`
    const label = escapeXml(obj.name || nodeId)
    lines.push(`${indent}<node id="${nodeId}" name="${label}" type="NODE">`)

    obj.updateMatrix()
    const e = obj.matrix.elements
    // Transpose column-major THREE.Matrix4 to COLLADA row-major 4x4 matrix
    const rowMajor = [
      e[0]!, e[4]!, e[8]!, e[12]!,
      e[1]!, e[5]!, e[9]!, e[13]!,
      e[2]!, e[6]!, e[10]!, e[14]!,
      e[3]!, e[7]!, e[11]!, e[15]!,
    ]
    const isIdentity =
      Math.abs(rowMajor[0]! - 1) < 1e-8 &&
      Math.abs(rowMajor[5]! - 1) < 1e-8 &&
      Math.abs(rowMajor[10]! - 1) < 1e-8 &&
      Math.abs(rowMajor[15]! - 1) < 1e-8 &&
      Math.abs(rowMajor[1]!) < 1e-8 &&
      Math.abs(rowMajor[2]!) < 1e-8 &&
      Math.abs(rowMajor[3]!) < 1e-8 &&
      Math.abs(rowMajor[4]!) < 1e-8 &&
      Math.abs(rowMajor[6]!) < 1e-8 &&
      Math.abs(rowMajor[7]!) < 1e-8 &&
      Math.abs(rowMajor[8]!) < 1e-8 &&
      Math.abs(rowMajor[9]!) < 1e-8 &&
      Math.abs(rowMajor[11]!) < 1e-8 &&
      Math.abs(rowMajor[12]!) < 1e-8 &&
      Math.abs(rowMajor[13]!) < 1e-8 &&
      Math.abs(rowMajor[14]!) < 1e-8

    if (!isIdentity) {
      lines.push(`${indent}  <matrix sid="matrix">${rowMajor.map(fmtNum).join(' ')}</matrix>`)
    }

    if (isMesh) {
      const geoId = geoIdByMesh.get(obj)
      if (geoId) {
        const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material
        const matName = mat?.name || matEntries[0]?.name || 'Material'
        const matId = matIdByName.get(matName) ?? matEntries[0]?.matId ?? 'mat_0'
        lines.push(`${indent}  <instance_geometry url="#${geoId}">`)
        lines.push(`${indent}    <bind_material>`)
        lines.push(`${indent}      <technique_common>`)
        lines.push(`${indent}        <instance_material symbol="${matId}" target="#${matId}"/>`)
        lines.push(`${indent}      </technique_common>`)
        lines.push(`${indent}    </bind_material>`)
        lines.push(`${indent}  </instance_geometry>`)
      }
    }

    for (const child of obj.children) {
      emitNode(child, `${indent}  `)
    }
    lines.push(`${indent}</node>`)
  }

  lines.push('  <library_visual_scenes>')
  lines.push(`    <visual_scene id="Scene" name="${escapeXml(root.name || 'Scene')}">`)
  for (const child of root.children) {
    emitNode(child, '      ')
  }
  lines.push('    </visual_scene>')
  lines.push('  </library_visual_scenes>')
  lines.push('  <scene>')
  lines.push('    <instance_visual_scene url="#Scene"/>')
  lines.push('  </scene>')
  lines.push('</COLLADA>')
  lines.push('')
  return lines.join('\n')
}

/**
 * 将场景导出为指定三维模型格式字节流（GLB / glTF / DAE / OBJ+MTL / STL / PLY / USDZ / DXF）。
 */
export async function exportSceneToModel(
  input: SceneExportInput,
  options: ModelExportOptions
): Promise<ExportModelResult> {
  const t0 = performance.now()
  const meta = getExportFormatMeta(options.format)
  const plan = buildExportPlan(input, options)
  if (plan.meshCount === 0) {
    throw new Error(
      options.scope === 'selected'
        ? '当前未选中可导出的实体网格，请先在视口或大纲中选择构件。'
        : '当前场景范围内没有可导出的实体网格。'
    )
  }

  const warnings = collectWarnings(plan, options)
  const tb = computeTransformedBounds(plan.sceneBoundsMin, plan.sceneBoundsMax, options)
  const stem = sanitizeFileStem(options.fileStem || input.sceneName || 'scene-export')
  const fileName = `${stem}.${meta.ext}`
  const built = buildThreeExportScene(input, plan, options, tb.shift)
  const encoder = new TextEncoder()

  try {
    let data: Uint8Array
    let sidecar: ExportModelSidecar | undefined

    if (options.format === 'glb') {
      const exporter = new GLTFExporter()
      const res = await exporter.parseAsync(built.root, {
        binary: true,
        onlyVisible: false,
      })
      if (!(res instanceof ArrayBuffer)) {
        throw new Error('GLB 编码失败：未返回二进制缓冲')
      }
      data = new Uint8Array(res)
    } else if (options.format === 'gltf') {
      const exporter = new GLTFExporter()
      const res = await exporter.parseAsync(built.root, {
        binary: false,
        onlyVisible: false,
      })
      const json = JSON.stringify(res, null, 2)
      data = encoder.encode(json)
    } else if (options.format === 'dae') {
      const daeText = buildDaeString(built.root, options, built.materialSpecs)
      data = encoder.encode(daeText)
    } else if (options.format === 'obj') {
      const exporter = new OBJExporter()
      const objBody = exporter.parse(built.root)
      const useMtl = options.includeMtl !== false && built.materialSpecs.size > 0
      const mtlFileName = `${stem}.mtl`
      const header = useMtl
        ? `# Exported by BIM Visualizer\nmtllib ${mtlFileName}\n`
        : `# Exported by BIM Visualizer\n`
      data = encoder.encode(`${header}${objBody}`)
      if (useMtl) {
        const mtlText = buildMtlText(built.materialSpecs)
        sidecar = {
          fileName: mtlFileName,
          ext: 'mtl',
          data: encoder.encode(mtlText),
        }
      }
    } else if (options.format === 'stl') {
      const exporter = new STLExporter()
      const binary = options.binary !== false
      const res = exporter.parse(built.root, { binary })
      if (typeof res === 'string') {
        data = encoder.encode(res)
      } else {
        data = new Uint8Array(res.buffer, res.byteOffset, res.byteLength)
      }
    } else if (options.format === 'ply') {
      const exporter = new PLYExporter()
      const binary = options.binary !== false
      const res = exporter.parse(
        built.root,
        undefined as unknown as (res: string | ArrayBuffer) => void,
        { binary }
      )
      if (res === null) {
        throw new Error('PLY 编码失败：场景中没有有效网格')
      }
      data = typeof res === 'string' ? encoder.encode(res) : new Uint8Array(res)
    } else if (options.format === 'usdz') {
      const exporter = new USDZExporter()
      const res = await exporter.parseAsync(built.root, { onlyVisible: false })
      data = new Uint8Array(res.buffer, res.byteOffset, res.byteLength)
    } else if (options.format === 'dxf') {
      const scale = Number.isFinite(options.scale) && options.scale > 0 ? options.scale : 1
      const dxfText = buildDxfString(built.root, scale)
      data = encoder.encode(dxfText)
    } else {
      throw new Error(`不支持的导出格式：${String(options.format)}`)
    }

    return {
      format: options.format,
      ext: meta.ext,
      fileName,
      data,
      ...(sidecar ? { sidecar } : {}),
      stats: {
        meshCount: plan.meshCount,
        groupCount: options.preserveHierarchy && meta.supportsHierarchy ? plan.groupCount : 0,
        materialCount: plan.usedMaterialIds.size,
        triangleCount: plan.triangleCount,
        vertexCount: plan.vertexCount,
        byteLength: data.byteLength + (sidecar?.data.byteLength ?? 0),
        durationMs: Math.max(1, Math.round(performance.now() - t0)),
      },
      warnings,
    }
  } finally {
    for (const g of built.disposables.geometries) g.dispose()
    for (const m of built.disposables.materials) m.dispose()
  }
}
