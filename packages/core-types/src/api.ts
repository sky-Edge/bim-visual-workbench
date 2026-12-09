/**
 * sceneApi：B 线和插件唯一能碰的东西。
 *
 * 三条纪律：
 * 1. 所有写操作都是命令，内部 do/undo 成对，可重入。
 * 2. 外部拿到的文档是只读快照，要改必须走过 API。
 * 3. 错误一律抛 SceneError，带 code / message / detail，不含界面文案。
 */

import type { Animation, AnimationMarker, Keyframe } from './animation.js'
import type { Camera, Light } from './camera.js'
import type { ComponentRef } from './component.js'
import type { SceneDocument, SceneMeta, SceneStats } from './document.js'
import type { GeometryData } from './geometry.js'
import type { AnimationId, CameraId, LayerId, LightId, MaterialId, ObjectId } from './ids.js'
import type { Material, MaterialPreset } from './material.js'
import type { AtmosphereState } from './camera.js'
import type { RenderFrameState } from './render.js'
import type { Mat4 } from './math.js'
import type { CreateObjectSpec, ObjectFilter, ObjectPatch, SceneLayer, SceneObject } from './object.js'

export interface CreateMaterialSpec {
  name: string
  preset?: MaterialPreset
  baseColor?: [number, number, number]
  roughness?: number
  metalness?: number
  opacity?: number
  doubleSided?: boolean
  textureScale?: number
}

export interface MaterialPatch {
  name?: string
  baseColor?: [number, number, number]
  roughness?: number
  metalness?: number
  opacity?: number
  doubleSided?: boolean
  textureScale?: number
  emissive?: [number, number, number]
  emissiveIntensity?: number
}

export interface CreateCameraSpec {
  name: string
  position?: [number, number, number]
  target?: [number, number, number]
  fov?: number
  projection?: 'perspective' | 'orthographic'
  orthoHeight?: number
}

export interface CreateLightSpec {
  name: string
  kind: Light['kind']
  color?: [number, number, number]
  intensity?: number
  position?: [number, number, number]
  target?: [number, number, number]
  castShadow?: boolean
}

export interface DuplicateOptions {
  /** 是否连同子对象一起复制，默认 true */
  deep?: boolean
  /** 名字后缀，默认「副本」 */
  suffix?: string
  /** 复制后整体偏移（米） */
  offset?: [number, number, number]
}

export interface BuildFrameOptions {
  /** 用哪个相机对象；不传则取第一个 kind==='camera' 的对象 */
  cameraObjectId?: ObjectId
  /** 动画时间（秒），静态出图传 0 */
  time?: number
  /** 当前播放的动画 */
  animationId?: AnimationId | null
  /** 输出分辨率 */
  width: number
  height: number
  /** 画质档，预览降采样、出图拉满 */
  quality?: 'preview' | 'final'
  /** 透明背景（出 PNG 去底） */
  transparentBackground?: boolean
}

export interface HistoryState {
  undo: number
  redo: number
}

export interface AutoSaveOptions {
  /** 间隔（毫秒），默认 120000（两分钟） */
  intervalMs?: number
  /** 落盘路径；为空则只在内存里留快照 */
  path?: string
}

/** 事件表：B 线靠它刷新界面，插件靠它做联动 */
export interface SceneEvents {
  'object:created': { id: ObjectId }
  'object:updated': { id: ObjectId; changed: (keyof ObjectPatch)[] }
  'object:deleted': { id: ObjectId; removedIds: ObjectId[] }
  'object:reparented': { id: ObjectId; from: ObjectId | null; to: ObjectId | null }
  'material:changed': { id: MaterialId }
  'camera:changed': { id: CameraId }
  'light:changed': { id: LightId }
  'document:loaded': { meta: SceneMeta }
  'document:dirty': { dirty: boolean }
  'history:changed': HistoryState
  'error': { code: string; message: string; detail: Record<string, unknown> }
}

export type SceneEventName = keyof SceneEvents

export interface SceneApi {
  /* ---------------- 文档 ---------------- */

  /** 只读快照。要改请走下面的写接口。 */
  getDocument(): Readonly<SceneDocument>
  getStats(): SceneStats
  /** 是否有未保存改动 */
  isDirty(): boolean

  /* ---------------- 渲染输入 ---------------- */

  /**
   * 组装一帧渲染需要的一切：可见对象 + 世界矩阵 + 几何键 + 材质键 + 相机矩阵 + 灯光 + 氛围。
   * B 线的渲染端只认这个结构，不反过来问场景要东西。
   */
  buildFrameState(opts: BuildFrameOptions): RenderFrameState

  /* ---------------- 对象：读 ---------------- */

  getObject(id: ObjectId): SceneObject | null
  listObjects(filter?: ObjectFilter): SceneObject[]
  getChildren(id: ObjectId): SceneObject[]
  /** 从根到该对象的路径，用于面包屑 */
  getPath(id: ObjectId): ObjectId[]
  /** 世界矩阵：父级变换逐级累积 */
  getWorldMatrix(id: ObjectId): Mat4
  /**
   * 取几何数据。参数化构件现算（C3），导入物从几何仓库取。
   * 第一周没有 C3，参数化构件返回 null。
   */
  getGeometry(id: ObjectId): GeometryData | null
  /**
   * 把外部几何（导入的 glb/obj 转换结果）挂到某个键上，对象的 importedGeometryKey 指向它。
   * 几何是运行时资源，不属于文档，不进撤销栈。
   */
  registerImportedGeometry(key: string, data: GeometryData): void
  /** 释放；有对象还在引用时不会报错，只是取不到几何 */
  releaseImportedGeometry(key: string): void

  /* ---------------- 对象：写 ---------------- */

  createObject(spec: CreateObjectSpec): ObjectId
  updateObject(id: ObjectId, patch: ObjectPatch): void
  deleteObject(id: ObjectId): void
  reparent(id: ObjectId, newParentId: ObjectId | null, index?: number): void
  duplicateObject(id: ObjectId, options?: DuplicateOptions): ObjectId[]
  /** 改构件参数会触发几何重建；第一周只更新参数，不做重建 */
  setComponent(id: ObjectId, component: ComponentRef): void

  /* ---------------- 批量 ---------------- */

  updateObjects(ids: ObjectId[], patch: ObjectPatch): void
  deleteObjects(ids: ObjectId[]): void

  /* ---------------- 材质 ---------------- */

  createMaterial(spec: CreateMaterialSpec): MaterialId
  getMaterial(id: MaterialId): Material | null
  listMaterials(): Material[]
  updateMaterial(id: MaterialId, patch: MaterialPatch): void
  deleteMaterial(id: MaterialId): void
  assignMaterial(ids: ObjectId[], materialId: MaterialId | null): void

  /* ---------------- 相机与灯光 ---------------- */

  createCamera(spec: CreateCameraSpec): CameraId
  getCamera(id: CameraId): Camera | null
  updateCamera(id: CameraId, patch: Partial<Camera>): void
  deleteCamera(id: CameraId): void

  createLight(spec: CreateLightSpec): LightId
  getLight(id: LightId): Light | null
  updateLight(id: LightId, patch: Partial<Light>): void
  deleteLight(id: LightId): void

  /* ---------------- 氛围 ---------------- */

  getAtmosphere(): AtmosphereState
  setAtmosphere(next: AtmosphereState): void

  /* ---------------- 图层 ---------------- */

  createLayer(name: string): LayerId
  listLayers(): SceneLayer[]
  updateLayer(id: LayerId, patch: Partial<SceneLayer>): void
  deleteLayer(id: LayerId): void

  /* ---------------- 动画 ---------------- */

  createAnimation(name: string, duration?: number): AnimationId
  getAnimation(id: AnimationId): Animation | null
  listAnimations(): Animation[]
  setKeyframe(animationId: AnimationId, keyframe: Omit<Keyframe, 'id'> & { id?: string }): string
  removeKeyframe(animationId: AnimationId, keyframeId: string): void
  updateAnimationDuration(animationId: AnimationId, duration: number): void
  /** 更新动画名称、时长或循环属性（只增方法，兼容 v1.0） */
  updateAnimation?(animationId: AnimationId, patch: { name?: string; duration?: number; loop?: boolean }): void
  /** 删除整条动画（可撤销，只增方法，兼容 v1.0） */
  deleteAnimation?(animationId: AnimationId): void
  /** 加/改时间轴标记；返回标记 id */
  setMarker(animationId: AnimationId, marker: Omit<AnimationMarker, 'id'> & { id?: string }): string
  removeMarker(animationId: AnimationId, markerId: string): void

  /* ---------------- 历史 ---------------- */

  undo(): boolean
  redo(): boolean
  canUndo(): boolean
  canRedo(): boolean
  getHistoryState(): HistoryState
  /** 把一段连续操作合并成一次撤销 */
  transaction(label: string, fn: () => void): void
  clearHistory(): void

  /* ---------------- 持久化 ---------------- */

  /** 序列化成 JSON 字符串（不落盘） */
  serialize(): string
  /** 从 JSON 字符串装载；先校验后替换，校验失败不改动当前文档 */
  deserialize(json: string): void
  /**
   * 原子写文件：临时文件 → 校验 → rename。
   * 第一周未接文件系统，调用会抛 E_NOT_IMPLEMENTED。
   */
  saveTo(path: string): Promise<void>
  /** 读文件。第一周未接文件系统。 */
  loadFrom(path: string): Promise<void>

  /* ---------------- 自动保存 ---------------- */

  /** 开启自动保存，返回停止函数 */
  startAutoSave(options?: AutoSaveOptions): () => void
  /** 从内存快照恢复；没有快照返回 false */
  recoverFromSnapshot(): boolean
  /**
   * 从磁盘上的 `<path>.autosave` 恢复。
   * 崩溃重启后先调它；返回 true 表示找到了比主文件新的自动保存。
   */
  recoverFromDisk(path?: string): Promise<boolean>
  /** 立即打一次快照（内存） */
  snapshotNow(): void

  /* ---------------- 事件 ---------------- */

  on<K extends SceneEventName>(event: K, cb: (payload: SceneEvents[K]) => void): () => void
  off<K extends SceneEventName>(event: K, cb: (payload: SceneEvents[K]) => void): void
}
