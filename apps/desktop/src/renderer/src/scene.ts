/**
 * 渲染进程的场景接入层。
 *
 * 数据来源唯一：fixtures/sample-scene.json → createSceneApi。
 * 面板、状态栏、视口都从这里取，不再有第二份假数据。
 */

import type {
  AnimatablePath,
  AnimationId,
  AtmosphereState,
  Camera,
  CameraId,
  ComponentKind,
  Keyframe,
  Light,
  LightId,
  MaterialId,
  MaterialPatch,
  ObjectId,
  RenderMode,
  SceneDocument,
  SceneObject,
  Vec3,
} from '@bimvz/core-types'
import { DEFAULT_ATMOSPHERE } from '@bimvz/core-types'
import type {
  AnimationOptionView,
  TimelineAnimationView,
  TimelineKeyframeView,
  TimelineTargetKind,
  TimelineTrackView,
} from './timeline-model'
import { PATH_LABEL } from './timeline-model'
import { createSceneApi, sampleAnimation, type FileIo, type SampledState } from '@bimvz/scene-core'
import type { FlattenCutoutZone, GeoOriginConfig, ObliqueLayerConfig } from '@bimvz/geo-oblique'
import { composeMatrix, mat4Multiply } from '@bimvz/core-types'
import {
  addObliqueLayersToScene,
  addZoneToObliqueLayer,
  authorizeAndCacheObliqueLayer,
  buildObliqueLayerRenderItems,
  clearObliqueRuntimeCache,
  computeRelativePathFromScene,
  computeSceneModelCenterXZ,
  computeSceneModelGroundY,
  detectSceneCandidateGeoOrigin,
  getObliqueRuntimeEntry,
  isGeoMetaHostObject,
  listObliqueRuntimeEntries,
  readSceneGeoOrigin,
  readSceneObliqueLayers,
  refreshObliqueRelativePathsBeforeSave,
  rehydrateObliqueLayersFromScene,
  removeObliqueLayerFromScene,
  removeZoneFromObliqueLayer,
  subscribeObliqueRuntime,
  updateObliqueLayerInScene,
  updateZoneInObliqueLayer,
  writeSceneGeoOrigin,
  type ObliqueLayerRuntimeEntry,
  type SceneGeoOriginCandidate,
} from './oblique-store'
import {
  CAMERA_MOVE_PRESETS,
  computeCameraMovePose,
  OBJECT_ACTION_PRESETS,
  type CameraMovePresetId,
  type CameraPoseSnapshot,
  type ObjectActionPresetId,
} from '@bimvz/timeline'
import { PluginHost, type PluginFactory, type PluginManifest } from '@bimvz/ext-host'
import { activate as sampleActivate, manifest as sampleManifest } from '@bimvz/plugin-sample'
import { activate as roadActivate, buildRoad, manifest as roadManifest } from '@bimvz/plugin-temporary-road'
import { runPluginModule } from './plugin-loader'
import {
  applyWorldDeltaMatrix,
  calloutPointForBox,
  composePivotDeltaMatrix,
  dimensionForBox,
  eulerDegToQuat,
  findBestContainingZone,
  findOverlappingZones,
  heightDimensionForBox,
  leaderForBox,
  pointInPolygon2D,
  quatToEulerDeg,
  worldToLocalTransform,
} from '@bimvz/viewport'
import {
  planAutoGroupLooseRootNodes,
  type AnnotationPatchView,
  type AnnotationViewData,
  type AtmospherePatchView,
  type AtmospherePresetView,
  type AtmosphereView,
  type CameraPatchView,
  type CameraPresetView,
  type CameraViewData,
  type HighlightZonePatchView,
  type HighlightZonePatternView,
  type HighlightZoneViewData,
  type LightPatchView,
  type LightViewData,
  type MaterialPatchView,
  type MaterialView,
  type OutlineCategoryId,
  type SceneNodeView,
  type StructuralPatchView,
  type StructuralViewData,
  type TextIndicatorPatchView,
  type TextIndicatorViewData,
} from '@bimvz/panels'
import { slopeRotationQuat, supportsSlopeForRole, type StructuralRole } from '@bimvz/plugin-dwg'
import type {
  AnnotationItem,
  CameraView,
  ClipPlaneSpec,
  HighlightZoneItem,
  HighlightZonePattern,
  HighlightZoneShape,
  Mat4,
  ResolvedCamera,
  SandtableConfig,
  ViewportCameraMarker,
  ViewportFrame,
} from '@bimvz/viewport'
import sampleScene from '../../../../../fixtures/sample-scene.json'

const initial = sampleScene as unknown as SceneDocument

/** 渲染进程的文件 IO：scene-core 不直接碰 Node fs，主进程负责对话框与原子写。 */
const fileIo: FileIo = {
  read: (path) => window.bimvz.readSceneFile(path),
  write: (path, data) => window.bimvz.writeSceneFile(path, data),
  exists: (path) => window.bimvz.sceneFileExists(path),
  rename: (from, to) => window.bimvz.renameSceneFile(from, to),
  remove: (path) => window.bimvz.removeSceneFile(path),
}

/** 全局唯一的场景 API；所有写操作都必须走它 */
export const sceneApi = createSceneApi(initial, { io: fileIo })

/**
 * 渲染桥接层文档快照与派生帧结构缓存：
 * 每次场景变更仅失效并拉取一次快照，彻底消除每帧 5+ 次全文档深拷贝与全表遍历。
 */
let docCacheRev = 1
let cachedDocSnap: Readonly<SceneDocument> | null = null
let cachedCompositeMaps: {
  rev: number
  value: { compositeGroups: Record<string, string[]>; partToWholeMap: Record<string, string> }
} | null = null
let cachedSandtableCfg: { rev: number; value: SandtableConfig } | null = null
let cachedGeoOrigin: { rev: number; value: ReturnType<typeof readSceneGeoOrigin> } | null = null
let cachedModelCenterXZ: { rev: number; value: [number, number] | undefined } | null = null
let cachedObliqueLayers: { rev: number; value: ReturnType<typeof buildObliqueLayerRenderItems> } | null = null
let cachedCameraMarkers: { rev: number; activeCamId: ObjectId | null; value: ViewportCameraMarker[] } | null = null
let cachedAnnotationsBase: { rev: number; items: AnnotationItem[] } | null = null
let cachedAnnotationsOut: {
  rev: number
  selRef: ReadonlySet<string> | null
  items: AnnotationItem[]
} | null = null
let cachedHighlightZonesBase: { rev: number; visible: boolean; items: HighlightZoneItem[] } | null = null
let cachedHighlightZonesOut: {
  rev: number
  visible: boolean
  selRef: ReadonlySet<string> | null
  items: HighlightZoneItem[]
} | null = null

const EMPTY_ANNOTATIONS: AnnotationItem[] = []
const EMPTY_HIGHLIGHT_ZONES: HighlightZoneItem[] = []

function invalidateSceneReadCache(): void {
  docCacheRev++
  cachedDocSnap = null
  cachedCompositeMaps = null
  cachedSandtableCfg = null
  cachedGeoOrigin = null
  cachedModelCenterXZ = null
  cachedObliqueLayers = null
  cachedCameraMarkers = null
  cachedAnnotationsBase = null
  cachedAnnotationsOut = null
  cachedHighlightZonesBase = null
  cachedHighlightZonesOut = null
}

for (const ev of [
  'object:created',
  'object:updated',
  'object:deleted',
  'object:reparented',
  'material:changed',
  'camera:changed',
  'light:changed',
  'document:loaded',
  'document:dirty',
  'history:changed',
] as const) {
  sceneApi.on(ev, invalidateSceneReadCache)
}
subscribeObliqueRuntime(() => {
  cachedObliqueLayers = null
})

function getCachedDoc(): Readonly<SceneDocument> {
  if (!cachedDocSnap) cachedDocSnap = sceneApi.getDocument()
  return cachedDocSnap
}

function isDocObjectVisible(
  doc: Readonly<SceneDocument>,
  id: string,
  cache: Map<string, boolean>,
): boolean {
  const hit = cache.get(id)
  if (hit !== undefined) return hit
  const o = doc.objects[id]
  if (!o || !o.visible) {
    cache.set(id, false)
    return false
  }
  if (o.layerId) {
    const l = doc.layers[o.layerId]
    if (l && !l.visible) {
      cache.set(id, false)
      return false
    }
  }
  const ok = o.parentId ? isDocObjectVisible(doc, o.parentId as string, cache) : true
  cache.set(id, ok)
  return ok
}

/** C9 插件宿主：内置插件在下方注册表登记，启动时统一装载 */
export const pluginHost = new PluginHost(sceneApi)

/** 内置插件注册表：manifest + activate 工厂成对登记，卸载后可据此重装 */
const builtinPlugins: Array<{ manifest: PluginManifest; activate: PluginFactory }> = [
  { manifest: sampleManifest, activate: sampleActivate },
  { manifest: roadManifest, activate: roadActivate },
]

/** 启动时装载全部内置插件；已装载的跳过 */
export function installBuiltinPlugins(): void {
  for (const p of builtinPlugins) {
    if (!pluginHost.has(p.manifest.id)) {
      pluginHost.install(p.manifest, p.activate)
    }
  }
}

/** 磁盘插件扫描结果 */
export interface DiskPluginScanResult {
  installed: string[]
  errors: string[]
}

/**
 * 扫描项目根 plugins/ 目录并装载磁盘插件（脱离源码的第三方插件）。
 * 单个插件失败不拖垮整体，错误收集进 errors。
 */
export async function scanAndInstallDiskPlugins(): Promise<DiskPluginScanResult> {
  const installed: string[] = []
  const errors: string[] = []
  const items = await window.bimvz.scanPlugins().catch((e) => {
    errors.push(`扫描插件目录失败：${(e as Error).message}`)
    return null
  })
  if (!items) return { installed, errors }

  for (const item of items) {
    if (item.error) {
      errors.push(`[${item.dir}] ${item.error}`)
      continue
    }
    try {
      const manifest = JSON.parse(item.manifestText) as PluginManifest
      if (pluginHost.has(manifest.id)) continue
      if (!item.entryText) {
        errors.push(`[${item.dir}] 入口为空`)
        continue
      }
      const mod = runPluginModule(item.entryText)
      if (typeof mod.activate !== 'function') {
        errors.push(`[${item.dir}] 入口没有导出 activate(ctx) 函数`)
        continue
      }
      pluginHost.install(manifest, mod.activate)
      installed.push(manifest.id)
    } catch (e) {
      errors.push(`[${item.dir}] 装载失败：${(e as Error).message}`)
    }
  }
  return { installed, errors }
}

/** 卸载全部插件 → 重装内置 → 重扫磁盘。供插件面板「重装全部」用 */
export async function reloadAllPlugins(): Promise<DiskPluginScanResult> {
  for (const p of pluginHost.list()) pluginHost.uninstall(p.id)
  installBuiltinPlugins()
  return scanAndInstallDiskPlugins()
}

installBuiltinPlugins()

/** 当前看向哪个机位（影响出图；预览由轨道相机覆盖） */
let activeCameraId: ObjectId | null = null

/** 时间轴只维护这两个值：引擎按 time 采样，界面不插值 */
let currentTime = 0
let activeAnimationId: AnimationId | null = null
/** C8 实时剖切面：预览与离屏出图共享同一份剖切配置 */
let currentClip: ClipPlaneSpec = { enabled: false, axis: 'y', position: 6, flipped: false }
/** 当前选中的对象 ID 集合（同步给帧构建以高亮选中的区域光幕） */
let currentSelectedIds: ReadonlySet<string> = new Set()
/** 区域荧光高亮全局显示开关（默认开启，出图同步生效） */
let currentHighlightZonesVisible = true
/** 全局标注文字大小倍率（默认 1.0，预览与出图同步生效） */
let currentAnnotationScale = 1.0

/** 自动录帧（Auto-Key）与剪辑台展开状态：用于在 3D 视口拖放构件时自动打帧且绝不回弹 */
let sceneAutoKeyframe = true
let sceneTimelineExpanded = false

export function setSceneAutoKeyframe(enabled: boolean): void {
  sceneAutoKeyframe = enabled
}

export function getSceneAutoKeyframe(): boolean {
  return sceneAutoKeyframe
}

export function setSceneTimelineExpanded(expanded: boolean): void {
  sceneTimelineExpanded = expanded
}

export function setSceneClip(clip: ClipPlaneSpec): void {
  currentClip = { ...clip }
}

export function getSceneClip(): ClipPlaneSpec {
  return { ...currentClip }
}

export function setSceneSelectedIds(ids: readonly string[]): void {
  currentSelectedIds = new Set(ids)
}

export function setSceneHighlightZonesVisible(visible: boolean): void {
  currentHighlightZonesVisible = visible
}

export function getSceneHighlightZonesVisible(): boolean {
  return currentHighlightZonesVisible
}

export function setSceneAnnotationScale(scale: number): void {
  currentAnnotationScale = Number.isFinite(scale) ? Math.max(0.4, Math.min(3.0, scale)) : 1.0
}

export function getSceneAnnotationScale(): number {
  return currentAnnotationScale
}

export function setActiveCamera(id: string | null): void {
  activeCameraId = id ? (id as ObjectId) : null
}

export function setSceneTime(time: number): void {
  currentTime = time
}

export function getSceneTime(): number {
  return currentTime
}

export function setSceneAnimation(id: string | null): void {
  activeAnimationId = id ? (id as AnimationId) : null
}

export function getSceneAnimation(): AnimationId | null {
  return activeAnimationId
}

/** 当前场景的元信息；打开/新建后由 refreshSceneMeta 同步，导出命名读这里 */
export const sceneMeta = {
  name: '',
  projectName: '',
}

function refreshSceneMeta(): void {
  const meta = getCachedDoc().meta
  sceneMeta.name = meta.name
  sceneMeta.projectName = meta.projectName ?? ''
}

refreshSceneMeta()

/** 最近一次保存/打开的场景路径；新建场景为 null */
let sceneFilePath: string | null = null
const LAST_SCENE_PATH_KEY = 'bimvz.last-scene-path'

function readLastScenePath(): string | null {
  try {
    return localStorage.getItem(LAST_SCENE_PATH_KEY)
  } catch {
    return null
  }
}

export function getSceneFilePath(): string | null {
  return sceneFilePath
}

function rememberScenePath(path: string | null): void {
  sceneFilePath = path
  try {
    if (path) localStorage.setItem(LAST_SCENE_PATH_KEY, path)
    else localStorage.removeItem(LAST_SCENE_PATH_KEY)
  } catch {
    // localStorage 不可用时只保留内存路径，不影响文件读写
  }
  sceneApi.startAutoSave({ intervalMs: 120_000, path: path ?? undefined })
}

/** 崩溃恢复：上次保存路径 + 同名 .autosave 同时存在才提示 */
export async function findAutoSaveCandidate(): Promise<{ path: string; autosavePath: string } | null> {
  const path = readLastScenePath()
  if (!path) return null
  const autosavePath = `${path}.autosave`
  try {
    if (!(await window.bimvz.sceneFileExists(autosavePath))) return null
    return { path, autosavePath }
  } catch {
    return null
  }
}

/** 读当前场景网格配置：自动放大至至少 1600 m 宽幅，严格与 Y = 0 共面 */
export function sceneGridSettings(): { span: number; divisions: number } {
  const s = sceneApi.getDocument().settings
  const cell = Math.max(2, s.gridSize || 10)
  const rawSpan = cell * Math.max(4, Math.round(s.gridDivisions || 60))
  const span = Math.max(1600, rawSpan)
  const divisions = Math.max(40, Math.min(400, Math.round(span / cell)))
  return { span, divisions }
}

async function removeAutoSave(path: string | null): Promise<void> {
  if (!path) return
  try {
    await window.bimvz.removeSceneFile(`${path}.autosave`)
  } catch {
    // 自动保存删不掉不能挡住保存/打开
  }
}

/** 新建/打开后清掉时间与机位指针，界面侧再 reload 快照 */
function resetSceneRuntime(): void {
  setActiveCamera(null)
  currentTime = 0
  activeAnimationId = null
  refreshSceneMeta()
}

export async function newScene(): Promise<boolean> {
  if (sceneApi.isDirty()) {
    const ok = await window.bimvz.confirmDiscard()
    if (!ok) return false
  }
  await removeAutoSave(sceneFilePath)
  const empty = createSceneApi()
  sceneApi.deserialize(empty.serialize())
  clearObliqueRuntimeCache()
  rememberScenePath(null)
  resetSceneRuntime()
  return true
}

export async function openScenePath(path: string): Promise<string> {
  await sceneApi.loadFrom(path)
  rememberScenePath(path)
  await removeAutoSave(path)
  resetSceneRuntime()
  await rehydrateObliqueLayersFromScene(sceneApi, path)
  return path
}

/** 从 .autosave 恢复；仍标记为 dirty，用户必须再保存一次才落正式文件 */
export async function recoverSceneFromAutoSave(path: string): Promise<void> {
  const ok = await sceneApi.recoverFromDisk(path)
  if (!ok) {
    throw new Error(`自动保存文件不存在或已损坏：${path}.autosave`)
  }
  rememberScenePath(path)
  resetSceneRuntime()
  await rehydrateObliqueLayersFromScene(sceneApi, path)
}

export async function saveSceneToPath(path: string): Promise<string> {
  refreshObliqueRelativePathsBeforeSave(sceneApi, path)
  await sceneApi.saveTo(path)
  rememberScenePath(path)
  await removeAutoSave(path)
  return path
}

export async function saveSceneAs(): Promise<string | null> {
  const result = await window.bimvz.saveSceneDialog(sceneFilePath ?? undefined)
  if (!result.ok) {
    if (result.canceled) return null
    throw new Error(result.error ?? '保存对话框失败')
  }
  return saveSceneToPath(result.path)
}

export async function saveScene(): Promise<string | null> {
  if (!sceneFilePath) return saveSceneAs()
  return saveSceneToPath(sceneFilePath)
}

export async function openScene(): Promise<string | null> {
  if (sceneApi.isDirty()) {
    const ok = await window.bimvz.confirmDiscard()
    if (!ok) return null
  }
  const result = await window.bimvz.openSceneDialog()
  if (!result.ok) {
    if (result.canceled) return null
    throw new Error(result.error ?? '打开对话框失败')
  }
  return openScenePath(result.path)
}

const COMPONENT_LABEL: Record<string, string> = {
  box: '立方体',
  cylinder: '圆柱',
  cone: '圆锥',
  sphere: '球',
  capsule: '胶囊',
  torus: '圆环',
  plane: '平面',
  disc: '圆盘',
  wedge: '楔形',
  pyramid: '棱锥',
  prism: '棱柱',
  tube: '管件',
  pile: '钻孔灌注桩',
  pileCap: '承台',
  pierShaft: '墩身',
  pierCap: '墩帽',
  abutment: '桥台',
  footing: '基础',
  bearing: '支座',
  boxGirder: '预制箱梁',
  tGirder: 'T 梁',
  slab: '桥面板',
  deckPavement: '桥面铺装',
  expansionJoint: '伸缩缝',
  parapet: '防撞护栏',
  retainingWall: '挡土墙',
  slope: '边坡',
  drainage: '排水沟',
  culvert: '涵洞',
  siteFence: '围挡',
  siteOffice: '工地用房',
  temporaryRoad: '临时便道',
  gantryCrane: '龙门吊',
  launchingGantry: '架桥机',
  column: '柱',
  wall: '墙',
  beam: '梁',
}

const PARAM_LABEL: Record<string, string> = {
  diameter: '直径',
  radius: '半径',
  length: '长度',
  width: '宽度',
  height: '高度',
  depth: '进深',
  thickness: '厚度',
  span: '跨距',
  segments: '分段',
  rise: '矢高',
  count: '数量',
}

const PARAM_UNIT: Record<string, string> = {
  diameter: 'm',
  radius: 'm',
  length: 'm',
  width: 'm',
  height: 'm',
  depth: 'm',
  thickness: 'm',
  span: 'm',
}

function paramsOf(o: SceneObject): SceneNodeView['params'] {
  const c = o.component
  if (!c) return undefined
  const rows: NonNullable<SceneNodeView['params']> = []
  for (const [key, raw] of Object.entries(c.params)) {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue
    rows.push({ label: PARAM_LABEL[key] ?? key, value: raw, unit: PARAM_UNIT[key] })
  }
  return rows.length ? rows.slice(0, 8) : undefined
}

function materialNameOf(o: SceneObject, doc: SceneDocument): string | undefined {
  const id = o.materialId ?? doc.settings.defaultMaterialId
  return id ? doc.materials[id as string]?.name : undefined
}

/** 判断对象是否为构件库整体模型（如施工机械整机，对用户表现为不可拆散的单一整体） */
export function isWholeModelGroup(obj: SceneObject | undefined | null): boolean {
  if (!obj || obj.kind !== 'group') return false
  if (obj.userData?.atomicAssembly === true) return true
  if (typeof obj.userData?.equipmentId === 'string' && obj.userData.equipmentId.length > 0) return true
  if (obj.tags.includes('施工设备') && obj.children.length > 0) return true
  return false
}

/** 若对象本身或其祖先属于整体模型，返回最外层整体模型根对象 */
export function findWholeModelAncestor(id: string, doc: SceneDocument = getCachedDoc() as SceneDocument): SceneObject | null {
  let cur: SceneObject | undefined = doc.objects[id]
  let match: SceneObject | null = null
  const seen = new Set<string>()
  while (cur && !seen.has(cur.id as string)) {
    seen.add(cur.id as string)
    if (isWholeModelGroup(cur)) match = cur
    cur = cur.parentId ? doc.objects[cur.parentId as string] : undefined
  }
  return match
}

/** 判断对象是否为某个整体模型内部的从属子部件（在大纲与点选中自动归并到整机） */
export function isDescendantOfWholeModel(obj: SceneObject, doc: SceneDocument = getCachedDoc() as SceneDocument): boolean {
  let pid = obj.parentId
  const seen = new Set<string>([obj.id as string])
  while (pid && !seen.has(pid as string)) {
    seen.add(pid as string)
    const parent = doc.objects[pid as string]
    if (!parent) break
    if (isWholeModelGroup(parent)) return true
    pid = parent.parentId
  }
  return false
}

/** 将任意对象 ID 规范化为所属整体模型根 ID（非整体模型成员则原样返回） */
export function resolveWholeModelId(id: string | null): string | null {
  if (!id) return null
  const whole = findWholeModelAncestor(id)
  return whole ? (whole.id as string) : id
}

/** 批量规范化对象 ID 列表到整体模型根 ID 并去重 */
export function resolveWholeModelIds(ids: readonly string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of ids) {
    const resolved = resolveWholeModelId(raw)
    if (!resolved || seen.has(resolved)) continue
    seen.add(resolved)
    out.push(resolved)
  }
  return out
}

/** 构建视口所需的整体模型正/反向映射：整机根 ID ↔ 下属可渲染子网格集合 */
export function buildCompositeMaps(doc?: SceneDocument): {
  compositeGroups: Record<string, string[]>
  partToWholeMap: Record<string, string>
} {
  if (!doc && cachedCompositeMaps && cachedCompositeMaps.rev === docCacheRev) {
    return cachedCompositeMaps.value
  }
  const sourceDoc = doc ?? getCachedDoc()
  const compositeGroups: Record<string, string[]> = {}
  const partToWholeMap: Record<string, string> = {}

  const collectMeshes = (id: ObjectId, out: string[], visited: Set<string>): void => {
    const key = id as string
    if (visited.has(key)) return
    visited.add(key)
    const o = sourceDoc.objects[key]
    if (!o) return
    if (o.kind === 'mesh') {
      out.push(key)
      return
    }
    for (const cid of o.children) collectMeshes(cid, out, visited)
  }

  for (const o of Object.values(sourceDoc.objects)) {
    if (!isWholeModelGroup(o) || isDescendantOfWholeModel(o, sourceDoc)) continue
    const meshIds: string[] = []
    collectMeshes(o.id, meshIds, new Set())
    if (meshIds.length === 0) continue
    const wholeId = o.id as string
    compositeGroups[wholeId] = meshIds
    for (const mid of meshIds) {
      partToWholeMap[mid] = wholeId
    }
  }
  const value = { compositeGroups, partToWholeMap }
  if (!doc) cachedCompositeMaps = { rev: docCacheRev, value }
  return value
}

function wholeModelParamsOf(o: SceneObject, doc: SceneDocument): SceneNodeView['params'] {
  const rows: NonNullable<SceneNodeView['params']> = []
  const catLabel =
    typeof o.userData?.equipmentCategoryLabel === 'string'
      ? o.userData.equipmentCategoryLabel
      : o.tags[1]
  if (catLabel) rows.push({ label: '机械类别', value: catLabel })
  if (typeof o.userData?.equipmentSpec === 'string' && o.userData.equipmentSpec.trim()) {
    rows.push({ label: '规格型号', value: o.userData.equipmentSpec.trim() })
  }
  // 统计内部可渲染部件数作为只读参考信息
  let partCount = 0
  const stack = [...o.children]
  const seen = new Set<string>()
  while (stack.length) {
    const cid = stack.pop()!
    const key = cid as string
    if (seen.has(key)) continue
    seen.add(key)
    const ch = doc.objects[key]
    if (!ch) continue
    if (ch.kind === 'mesh') partCount++
    for (const sub of ch.children) stack.push(sub)
  }
  if (partCount > 0) rows.push({ label: '组合形态', value: `整机一体（含 ${partCount} 个着色面）` })
  return rows.length ? rows : undefined
}

function toNodeView(o: SceneObject, doc: SceneDocument): SceneNodeView {
  const whole = isWholeModelGroup(o)
  const hz = readStoredHighlightZone(o)
  const ti = readStoredTextIndicator(o)
  let zoneRole: SceneNodeView['zoneRole']
  let zoneColor: string | undefined
  if (hz) {
    const hasChildZone = o.children.some((cid) => Boolean(doc.objects[cid as string]?.userData?.highlightZone))
    const hasParentZone = Boolean(o.parentId && doc.objects[o.parentId as string]?.userData?.highlightZone)
    zoneRole = hasChildZone ? 'parent' : hasParentZone ? 'child' : 'standalone'
    zoneColor = hz.color
  } else if (ti) {
    zoneColor = ti.color
  }
  return {
    id: o.id as string,
    name: o.name,
    kind: o.kind,
    parentId: (o.parentId as string | null) ?? null,
    children: whole ? [] : o.children.map((c) => c as string),
    transform: {
      position: [...o.transform.position] as Vec3,
      rotation: [...o.transform.rotation] as [number, number, number, number],
      scale: [...o.transform.scale] as Vec3,
    },
    visible: o.visible,
    locked: o.locked,
    // A 线当前没有「冻结/可渲染」这两个字段，先按语义映射
    frozen: false,
    renderable: o.kind === 'mesh' || whole,
    componentType: o.component?.kind,
    ...(whole
      ? {
          isWholeModel: true,
          wholeModelLabel: typeof o.userData?.equipmentId === 'string' ? '施工机械' : '整体模型',
        }
      : {}),
    ...(zoneRole ? { zoneRole } : {}),
    ...(zoneColor ? { zoneColor } : {}),
    ...(ti ? { isTextIndicator: true } : {}),
    materialName: o.kind === 'mesh' ? materialNameOf(o, doc) : undefined,
    tags: o.tags.length ? [...o.tags] : undefined,
    params: whole ? wholeModelParamsOf(o, doc) : paramsOf(o),
  }
}

/** 大纲节点：按 A 线文档顺序，children 自带顺序（过滤隐藏的场景地理元宿主节点与整体模型内部子部件） */
export function buildNodes(): SceneNodeView[] {
  const doc = getCachedDoc()
  const wholeDescCache = new Map<string, boolean>()
  const isDescOfWhole = (obj: SceneObject, depth = 0): boolean => {
    if (depth > 128 || !obj.parentId) return false
    const key = obj.id as string
    const cached = wholeDescCache.get(key)
    if (cached !== undefined) return cached
    const parent = doc.objects[obj.parentId as string]
    const res = parent ? isWholeModelGroup(parent) || isDescOfWhole(parent, depth + 1) : false
    wholeDescCache.set(key, res)
    return res
  }
  const out: SceneNodeView[] = []
  const objs = doc.objects
  for (const id in objs) {
    if (!Object.prototype.hasOwnProperty.call(objs, id)) continue
    const o = objs[id]!
    if (isGeoMetaHostObject(o) || isDescOfWhole(o)) continue
    out.push(toNodeView(o, doc))
  }
  return out
}

export function buildRootIds(): string[] {
  const doc = getCachedDoc()
  const out: string[] = []
  for (let i = 0; i < doc.rootIds.length; i++) {
    const id = doc.rootIds[i]!
    if (!isGeoMetaHostObject(doc.objects[id])) out.push(id as string)
  }
  return out
}

export function componentLabel(kind: string | undefined): string | undefined {
  return kind ? COMPONENT_LABEL[kind] ?? kind : undefined
}

/** 预设荧光色（与属性面板保持一致） */
export const HIGHLIGHT_ZONE_PRESET_COLORS = [
  { id: 'cyan', label: '青绿', hex: '#00f5d4' },
  { id: 'blue', label: '霓虹蓝', hex: '#00d2ff' },
  { id: 'yellow', label: '荧光黄', hex: '#ffe600' },
  { id: 'orange', label: '警示橙', hex: '#ff6b00' },
  { id: 'pink', label: '霓虹粉', hex: '#ff2e93' },
  { id: 'green', label: '荧光绿', hex: '#39ff14' },
] as const

export const DEFAULT_HIGHLIGHT_ZONE_COLOR = '#00f5d4'
export const DEFAULT_HIGHLIGHT_ZONE_HEIGHT = 18
export const DEFAULT_CHILD_ZONE_HEIGHT = 7

/** 预设三维文字指示颜色 */
export const TEXT_INDICATOR_PRESET_COLORS = [
  { id: 'gold', label: '工程金', hex: '#ffd166' },
  { id: 'cyan', label: '荧光青', hex: '#00f5d4' },
  { id: 'blue', label: '霓虹蓝', hex: '#00d2ff' },
  { id: 'orange', label: '警示橙', hex: '#ff6b00' },
  { id: 'pink', label: '霓虹粉', hex: '#ff2e93' },
  { id: 'green', label: '荧光绿', hex: '#39ff14' },
] as const

export const DEFAULT_TEXT_INDICATOR_COLOR = '#ffd166'

/** userData.highlightZone 持久化格式 */
export interface StoredHighlightZone {
  shape: HighlightZoneShape
  points: Array<[number, number]>
  baseY: number
  height: number
  color: string
  label: string
  opacity: number
  glowIntensity: number
  labelOffset: number
  showLabel: boolean
  pattern?: HighlightZonePattern
}

export interface CreateHighlightZoneInput {
  shape: HighlightZoneShape
  points: Array<[number, number]>
  baseY: number
  label?: string
  color?: string
  height?: number
  /** 显式指定母区 ID；undefined = 自动几何包含检测；null = 强制作为独立母区 */
  parentZoneId?: string | null
  pattern?: HighlightZonePattern
}

export interface CreateHighlightZoneResult {
  id: string
  parentZoneId: string | null
  parentZoneLabel: string | null
  overlapCount: number
}

/** userData.textIndicator 持久化格式 */
export interface StoredTextIndicator {
  text: string
  style: 'leader' | 'text'
  color: string
  anchor: Vec3
  lift: number
  size: number
}

export interface CreateTextIndicatorInput {
  position: Vec3
  text?: string
  style?: 'leader' | 'text'
  color?: string
  lift?: number
  size?: number
  /** 显式所属区域；undefined = 自动检测落点所在区域 */
  parentZoneId?: string | null
}

function clampZoneHeight(v: number): number {
  return Number.isFinite(v) ? Math.max(0.5, v) : DEFAULT_HIGHLIGHT_ZONE_HEIGHT
}

function clampZoneOpacity(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0.15, v)) : 0.72
}

function clampZoneGlow(v: number): number {
  return Number.isFinite(v) ? Math.min(3, Math.max(0.5, v)) : 1.45
}

function normalizeZonePoints(raw: unknown): Array<[number, number]> | null {
  if (!Array.isArray(raw) || raw.length < 3) return null
  const out: Array<[number, number]> = []
  for (const pt of raw) {
    if (!Array.isArray(pt) || pt.length < 2) return null
    const x = Number(pt[0])
    const z = Number(pt[1])
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null
    out.push([x, z])
  }
  return out
}

function readStoredHighlightZone(obj: SceneObject | null | undefined): StoredHighlightZone | null {
  if (!obj?.userData || typeof obj.userData !== 'object') return null
  const raw = obj.userData.highlightZone as Partial<StoredHighlightZone> | undefined
  if (!raw || typeof raw !== 'object') return null
  const points = normalizeZonePoints(raw.points)
  if (!points) return null
  const shape: HighlightZoneShape = raw.shape === 'polygon' ? 'polygon' : 'rect'
  const baseY = typeof raw.baseY === 'number' && Number.isFinite(raw.baseY) ? raw.baseY : 0
  const height = clampZoneHeight(typeof raw.height === 'number' ? raw.height : DEFAULT_HIGHLIGHT_ZONE_HEIGHT)
  const color =
    typeof raw.color === 'string' && raw.color.trim().length > 0 ? raw.color.trim() : DEFAULT_HIGHLIGHT_ZONE_COLOR
  const label = typeof raw.label === 'string' ? raw.label : obj.name
  const opacity = clampZoneOpacity(typeof raw.opacity === 'number' ? raw.opacity : 0.72)
  const glowIntensity = clampZoneGlow(typeof raw.glowIntensity === 'number' ? raw.glowIntensity : 1.45)
  const labelOffset =
    typeof raw.labelOffset === 'number' && Number.isFinite(raw.labelOffset) ? Math.max(0, raw.labelOffset) : 1.5
  const showLabel = raw.showLabel !== false
  const validPatterns: ReadonlySet<string> = new Set(['auto', 'grid', 'hatch', 'crosshatch', 'dots'])
  const pattern: HighlightZonePattern =
    typeof raw.pattern === 'string' && validPatterns.has(raw.pattern)
      ? (raw.pattern as HighlightZonePattern)
      : 'auto'
  return {
    shape,
    points,
    baseY,
    height,
    color,
    label,
    opacity,
    glowIntensity,
    labelOffset,
    showLabel,
    pattern,
  }
}

function readStoredTextIndicator(obj: SceneObject | null | undefined): StoredTextIndicator | null {
  if (!obj?.userData || typeof obj.userData !== 'object') return null
  const raw = obj.userData.textIndicator as Partial<StoredTextIndicator> | undefined
  if (!raw || typeof raw !== 'object') return null
  const anchorRaw = Array.isArray(raw.anchor) && raw.anchor.length >= 3 ? raw.anchor : obj.transform.position
  const anchor: Vec3 = [
    Number.isFinite(Number(anchorRaw[0])) ? Number(anchorRaw[0]) : 0,
    Number.isFinite(Number(anchorRaw[1])) ? Number(anchorRaw[1]) : 0,
    Number.isFinite(Number(anchorRaw[2])) ? Number(anchorRaw[2]) : 0,
  ]
  const style: 'leader' | 'text' = raw.style === 'text' ? 'text' : 'leader'
  const color =
    typeof raw.color === 'string' && raw.color.trim().length > 0 ? raw.color.trim() : DEFAULT_TEXT_INDICATOR_COLOR
  const text = typeof raw.text === 'string' ? raw.text : obj.name
  const lift = typeof raw.lift === 'number' && Number.isFinite(raw.lift) ? Math.max(0.5, Math.min(80, raw.lift)) : 5.5
  const size = typeof raw.size === 'number' && Number.isFinite(raw.size) ? Math.max(0.15, Math.min(3, raw.size)) : 0.48
  return { text, style, color, anchor, lift, size }
}

/** 鞋带公式计算 XZ 平面多边形面积（m²）与质心 */
function computeZoneGeometryStats(points: ReadonlyArray<[number, number]>): {
  areaSqm: number
  cx: number
  cz: number
  radiusXZ: number
} {
  const n = points.length
  if (n < 3) return { areaSqm: 0, cx: 0, cz: 0, radiusXZ: 1 }
  let signed2 = 0
  let cxSum = 0
  let czSum = 0
  let avgX = 0
  let avgZ = 0
  for (let i = 0; i < n; i++) {
    const [x0, z0] = points[i]!
    const [x1, z1] = points[(i + 1) % n]!
    const cross = x0 * z1 - x1 * z0
    signed2 += cross
    cxSum += (x0 + x1) * cross
    czSum += (z0 + z1) * cross
    avgX += x0
    avgZ += z0
  }
  const areaSqm = Math.abs(signed2) * 0.5
  const cx = Math.abs(signed2) > 1e-6 ? cxSum / (3 * signed2) : avgX / n
  const cz = Math.abs(signed2) > 1e-6 ? czSum / (3 * signed2) : avgZ / n
  let maxDist = 0.5
  for (let i = 0; i < n; i++) {
    const [x, z] = points[i]!
    const d = Math.hypot(x - cx, z - cz)
    if (d > maxDist) maxDist = d
  }
  return { areaSqm, cx, cz, radiusXZ: maxDist }
}

function nextDefaultHighlightZoneName(isChild = false): string {
  const prefix = isChild ? '子区域' : '高亮区域'
  const used = new Set<number>()
  for (const obj of sceneApi.listObjects()) {
    if (!obj.userData?.highlightZone) continue
    const m = isChild ? /^子区域\s*(\d+)$/.exec(obj.name.trim()) : /^高亮区域\s*(\d+)$/.exec(obj.name.trim())
    if (m) used.add(Number(m[1]))
  }
  let idx = 1
  while (used.has(idx)) idx++
  return `${prefix} ${idx}`
}

function nextDefaultTextIndicatorName(): string {
  const used = new Set<number>()
  for (const obj of sceneApi.listObjects()) {
    if (!obj.userData?.textIndicator) continue
    const m = /^文字指示\s*(\d+)$/.exec(obj.name.trim())
    if (m) used.add(Number(m[1]))
  }
  let idx = 1
  while (used.has(idx)) idx++
  return `文字指示 ${idx}`
}

function listHighlightZoneCandidates(): Array<{
  objectId: string
  label: string
  color: string
  points: Array<[number, number]>
}> {
  const out: Array<{ objectId: string; label: string; color: string; points: Array<[number, number]> }> = []
  for (const obj of sceneApi.listObjects()) {
    const z = readStoredHighlightZone(obj)
    if (!z) continue
    out.push({
      objectId: obj.id as string,
      label: z.label,
      color: z.color,
      points: z.points,
    })
  }
  return out
}

function pickContrastingZoneColor(avoidHexes: ReadonlySet<string>): string {
  for (const preset of HIGHLIGHT_ZONE_PRESET_COLORS) {
    if (!avoidHexes.has(preset.hex.toLowerCase())) return preset.hex
  }
  return DEFAULT_HIGHLIGHT_ZONE_COLOR
}

/** 创建荧光高亮区域对象（支持自动子母包含识别、重叠防同色与显式指定母区） */
export function createHighlightZoneWithMeta(input: CreateHighlightZoneInput): CreateHighlightZoneResult {
  const points = input.points.map(([x, z]) => [Number(x), Number(z)] as [number, number])
  const baseY = Number.isFinite(input.baseY) ? input.baseY : 0
  const candidates = listHighlightZoneCandidates()

  let parentZoneId: string | null = null
  let parentZoneLabel: string | null = null
  if (input.parentZoneId === null) {
    parentZoneId = null
  } else if (typeof input.parentZoneId === 'string' && input.parentZoneId) {
    const parentCand = candidates.find((c) => c.objectId === input.parentZoneId)
    if (parentCand) {
      parentZoneId = parentCand.objectId
      parentZoneLabel = parentCand.label
    }
  } else {
    const autoParent = findBestContainingZone(points, candidates)
    if (autoParent) {
      parentZoneId = autoParent.objectId
      parentZoneLabel = autoParent.label
    }
  }

  const overlaps = findOverlappingZones(points, candidates)
  const avoidColors = new Set<string>()
  if (parentZoneId) {
    const p = candidates.find((c) => c.objectId === parentZoneId)
    if (p) avoidColors.add(p.color.toLowerCase())
  }
  for (const ov of overlaps) {
    avoidColors.add(ov.color.toLowerCase())
  }

  const isChild = parentZoneId !== null
  const height = clampZoneHeight(
    input.height ?? (isChild ? DEFAULT_CHILD_ZONE_HEIGHT : DEFAULT_HIGHLIGHT_ZONE_HEIGHT)
  )
  const color = input.color?.trim() || (avoidColors.size > 0 ? pickContrastingZoneColor(avoidColors) : DEFAULT_HIGHLIGHT_ZONE_COLOR)
  const label = input.label?.trim() || nextDefaultHighlightZoneName(isChild)
  const stats = computeZoneGeometryStats(points)

  const stored: StoredHighlightZone = {
    shape: input.shape,
    points,
    baseY,
    height,
    color,
    label,
    opacity: 0.72,
    glowIntensity: 1.45,
    labelOffset: 1.5,
    showLabel: true,
    pattern: input.pattern ?? 'auto',
  }

  const id = sceneApi.createObject({
    name: label,
    kind: 'annotation',
    parentId: parentZoneId ? (parentZoneId as ObjectId) : null,
    transform: { position: [stats.cx, baseY, stats.cz] },
    annotation: {
      type: 'text',
      text: label,
      from: [stats.cx, baseY + height, stats.cz],
      size: 0.4,
    },
    tags: ['区域高亮', input.shape === 'rect' ? '矩形区域' : '多边形区域', isChild ? '子区' : '母区'],
    userData: { highlightZone: stored },
  })
  return {
    id: id as string,
    parentZoneId,
    parentZoneLabel,
    overlapCount: overlaps.length,
  }
}

/** 创建荧光高亮区域对象（兼容旧调用方，返回对象 ID） */
export function createHighlightZone(input: CreateHighlightZoneInput): string {
  return createHighlightZoneWithMeta(input).id
}

/** 施工便道划线默认路面宽度 / 厚度（米），与构件目录默认一致 */
export const DEFAULT_ROAD_WIDTH = 6
export const DEFAULT_ROAD_THICKNESS = 0.15

export interface BuildTemporaryRoadResult {
  segmentCount: number
  vertexCount: number
  totalLength: number
  area: number
  objects: string[]
}

/**
 * 划线铺便道：把地面拾取的闭合多边形轮廓精确挤出为施工便道实体并入现有场景（100% 保持绘制形状）。
 * 复用 @bimvz/plugin-temporary-road 的 buildRoad（polygon 模式，整批一个事务，Ctrl+Z 可撤销）。
 */
export function buildTemporaryRoadFromRing(points: Array<[number, number]>, baseY: number): BuildTemporaryRoadResult {
  const matId = ensureSemanticMaterial('temporaryRoad', sceneApi.getDocument().settings.defaultMaterialId)
  const r = buildRoad(sceneApi, points, {
    mode: 'polygon',
    width: DEFAULT_ROAD_WIDTH,
    thickness: DEFAULT_ROAD_THICKNESS,
    baseY,
    ...(matId ? { materialId: matId } : {}),
  })
  return {
    segmentCount: r.segmentCount,
    vertexCount: r.vertexCount,
    totalLength: r.totalLength,
    area: r.area,
    objects: r.objects as string[],
  }
}

/** 判断 targetId 是否为 sourceId 的自身或后代，防止子母级成环 */
function isSelfOrDescendant(sourceId: string, targetId: string): boolean {
  if (sourceId === targetId) return true
  const doc = sceneApi.getDocument()
  let cur = doc.objects[targetId]
  const seen = new Set<string>()
  while (cur && cur.parentId && !seen.has(cur.id as string)) {
    seen.add(cur.id as string)
    if ((cur.parentId as string) === sourceId) return true
    cur = doc.objects[cur.parentId as string]
  }
  return false
}

/** 更新荧光高亮区域属性（支持更改所属母区与底面纹理，走 sceneApi 命令栈可撤销） */
export function updateHighlightZone(id: string, patch: HighlightZonePatchView): void {
  const obj = sceneApi.getObject(id as ObjectId)
  if (!obj || obj.locked) return
  const cur = readStoredHighlightZone(obj)
  if (!cur) return

  const next: StoredHighlightZone = {
    ...cur,
    label: patch.label !== undefined ? patch.label : cur.label,
    color: patch.color !== undefined && patch.color.trim() ? patch.color.trim() : cur.color,
    baseY: patch.baseY !== undefined && Number.isFinite(patch.baseY) ? patch.baseY : cur.baseY,
    height: patch.height !== undefined ? clampZoneHeight(patch.height) : cur.height,
    opacity: patch.opacity !== undefined ? clampZoneOpacity(patch.opacity) : cur.opacity,
    glowIntensity: patch.glowIntensity !== undefined ? clampZoneGlow(patch.glowIntensity) : cur.glowIntensity,
    showLabel: patch.showLabel !== undefined ? Boolean(patch.showLabel) : cur.showLabel,
    pattern: patch.pattern !== undefined ? patch.pattern : (cur.pattern ?? 'auto'),
  }

  const nextName = next.label.trim() || obj.name
  const currentParentId = (obj.parentId as string | null) ?? null
  let nextParentId = currentParentId
  let reparentNeeded = false
  if (patch.parentZoneId !== undefined) {
    const targetPid = patch.parentZoneId || null
    if (targetPid !== currentParentId) {
      if (!targetPid || (!isSelfOrDescendant(id, targetPid) && readStoredHighlightZone(sceneApi.getObject(targetPid as ObjectId)))) {
        nextParentId = targetPid
        reparentNeeded = true
      }
    }
  }

  const apply = (): void => {
    if (reparentNeeded) {
      sceneApi.reparent(id as ObjectId, nextParentId ? (nextParentId as ObjectId) : null)
    }
    sceneApi.updateObject(id as ObjectId, {
      name: nextName,
      userData: {
        ...(obj.userData ?? {}),
        highlightZone: next,
      },
    })
  }

  if (reparentNeeded) {
    sceneApi.transaction(`调整区域「${nextName}」层级`, apply)
  } else {
    apply()
  }
}

/** 读取高亮区域只读视图（含子母级归属与下属子区列表，供属性面板与悬浮条使用） */
export function highlightZoneViewOf(id: string): HighlightZoneViewData | null {
  const obj = sceneApi.getObject(id as ObjectId)
  const z = readStoredHighlightZone(obj)
  if (!obj || !z) return null
  const stats = computeZoneGeometryStats(z.points)
  const allObjects = sceneApi.listObjects()

  const parentObj = obj.parentId ? sceneApi.getObject(obj.parentId) : null
  const parentZone = readStoredHighlightZone(parentObj)
  const parentZoneId = parentObj && parentZone ? (parentObj.id as string) : null
  const parentZoneLabel = parentZone ? parentZone.label : null

  const childZones: Array<{ id: string; label: string; color: string }> = []
  const availableParents: Array<{ id: string; label: string; color: string }> = []

  for (const cand of allObjects) {
    const cz = readStoredHighlightZone(cand)
    if (!cz) continue
    const cid = cand.id as string
    if ((cand.parentId as string | null) === id) {
      childZones.push({ id: cid, label: cz.label, color: cz.color })
    }
    if (!isSelfOrDescendant(id, cid)) {
      availableParents.push({ id: cid, label: cz.label, color: cz.color })
    }
  }

  const hierarchyRole: HighlightZoneViewData['hierarchyRole'] =
    childZones.length > 0 ? 'parent' : parentZoneId ? 'child' : 'standalone'

  return {
    id: obj.id as string,
    shape: z.shape,
    label: z.label,
    color: z.color,
    baseY: z.baseY,
    height: z.height,
    opacity: z.opacity,
    glowIntensity: z.glowIntensity,
    showLabel: z.showLabel,
    vertexCount: z.points.length,
    areaSqm: stats.areaSqm,
    hierarchyRole,
    parentZoneId,
    parentZoneLabel,
    childZones,
    availableParents,
    pattern: (z.pattern ?? 'auto') as HighlightZonePatternView,
  }
}

/** 计算高亮区域的聚焦中心与包围半径（大纲双击聚焦 / 按 F 聚焦使用） */
export function highlightZoneCameraFocusOf(id: string): { center: Vec3; radius: number } | null {
  const obj = sceneApi.getObject(id as ObjectId)
  const z = readStoredHighlightZone(obj)
  if (!obj || !z) return null
  const stats = computeZoneGeometryStats(z.points)
  const radius = Math.max(4, Math.hypot(stats.radiusXZ, z.height * 0.5))
  return {
    center: [stats.cx, z.baseY + z.height * 0.4, stats.cz],
    radius,
  }
}

/** 构造渲染层消费的高亮区域列表（遵循可见性层级、子母关系与选中态） */
export function buildHighlightZoneItems(selectedIds?: readonly string[]): HighlightZoneItem[] {
  if (!currentHighlightZonesVisible) return EMPTY_HIGHLIGHT_ZONES
  if (!cachedHighlightZonesBase || cachedHighlightZonesBase.rev !== docCacheRev || !cachedHighlightZonesBase.visible) {
    const doc = getCachedDoc()
    const visCache = new Map<string, boolean>()
    const visibleZones: Array<{ obj: SceneObject; z: StoredHighlightZone }> = []
    const visibleZoneIds = new Set<string>()
    for (const obj of Object.values(doc.objects)) {
      if (!obj.userData?.highlightZone) continue
      if (!isDocObjectVisible(doc, obj.id as string, visCache)) continue
      const z = readStoredHighlightZone(obj)
      if (!z) continue
      visibleZones.push({ obj, z })
      visibleZoneIds.add(obj.id as string)
    }
    const base: HighlightZoneItem[] = visibleZones.map(({ obj, z }) => {
      const pid = obj.parentId && visibleZoneIds.has(obj.parentId as string) ? (obj.parentId as string) : null
      return {
        objectId: obj.id as string,
        shape: z.shape,
        points: z.points.map(([x, y]) => [x, y] as [number, number]),
        baseY: z.baseY,
        height: z.height,
        color: z.color,
        label: z.label,
        opacity: z.opacity,
        glowIntensity: z.glowIntensity,
        labelOffset: z.labelOffset,
        showLabel: z.showLabel,
        selected: false,
        parentZoneId: pid,
        pattern: z.pattern ?? 'auto',
      }
    })
    cachedHighlightZonesBase = { rev: docCacheRev, visible: true, items: base }
    cachedHighlightZonesOut = null
  }
  const base = cachedHighlightZonesBase.items
  if (base.length === 0) return EMPTY_HIGHLIGHT_ZONES
  if (!selectedIds && cachedHighlightZonesOut && cachedHighlightZonesOut.rev === docCacheRev && cachedHighlightZonesOut.visible && cachedHighlightZonesOut.selRef === currentSelectedIds) {
    return cachedHighlightZonesOut.items
  }
  const selSet = selectedIds ? new Set(selectedIds) : currentSelectedIds
  const items =
    selSet.size === 0
      ? base
      : base.map((it) => (selSet.has(it.objectId) ? { ...it, selected: true } : it))
  if (!selectedIds) {
    cachedHighlightZonesOut = { rev: docCacheRev, visible: true, selRef: currentSelectedIds, items }
  }
  return items
}

/** 创建自由放置的三维文字指示（自动检测落点所属高亮区域，支持 Ctrl+Z 撤销） */
export function createTextIndicator(input: CreateTextIndicatorInput): { id: string; parentZoneId: string | null } {
  const anchor: Vec3 = [
    Number(input.position[0]) || 0,
    Number(input.position[1]) || 0,
    Number(input.position[2]) || 0,
  ]
  const style: 'leader' | 'text' = input.style === 'text' ? 'text' : 'leader'
  const color = input.color?.trim() || DEFAULT_TEXT_INDICATOR_COLOR
  const lift = Number.isFinite(input.lift) ? Math.max(0.5, Math.min(80, input.lift!)) : 5.5
  const size = Number.isFinite(input.size) ? Math.max(0.15, Math.min(3, input.size!)) : 0.48
  const text = input.text?.trim() || nextDefaultTextIndicatorName()

  let parentZoneId: string | null = null
  const candidates = listHighlightZoneCandidates()
  if (input.parentZoneId === null) {
    parentZoneId = null
  } else if (typeof input.parentZoneId === 'string' && input.parentZoneId) {
    if (candidates.some((c) => c.objectId === input.parentZoneId)) {
      parentZoneId = input.parentZoneId
    }
  } else {
    // 找出包含该落点 XZ 的最小面积高亮区域
    let bestArea = Infinity
    for (const cand of candidates) {
      if (!pointInPolygon2D([anchor[0], anchor[2]], cand.points)) continue
      const area = computeZoneGeometryStats(cand.points).areaSqm
      if (area < bestArea) {
        bestArea = area
        parentZoneId = cand.objectId
      }
    }
  }

  const stored: StoredTextIndicator = {
    text,
    style,
    color,
    anchor,
    lift,
    size,
  }

  const id = sceneApi.createObject({
    name: text,
    kind: 'annotation',
    parentId: parentZoneId ? (parentZoneId as ObjectId) : null,
    transform: { position: [...anchor] as Vec3 },
    annotation: {
      type: style,
      text,
      from: [...anchor] as Vec3,
      to: [anchor[0], anchor[1] + lift, anchor[2]],
      size,
    },
    tags: ['文字指示', style === 'leader' ? '引线指示' : '悬浮文字'],
    userData: { textIndicator: stored },
  })
  return { id: id as string, parentZoneId }
}

/** 更新三维文字指示内容、样式、色彩、引线高度、字号或所属区域 */
export function updateTextIndicator(id: string, patch: TextIndicatorPatchView): void {
  const obj = sceneApi.getObject(id as ObjectId)
  if (!obj || obj.locked) return
  const cur = readStoredTextIndicator(obj)
  if (!cur) return

  const next: StoredTextIndicator = {
    text: patch.text !== undefined ? patch.text : cur.text,
    style: patch.style !== undefined ? patch.style : cur.style,
    color: patch.color !== undefined && patch.color.trim() ? patch.color.trim() : cur.color,
    anchor: patch.anchor ? ([...patch.anchor] as Vec3) : [...cur.anchor] as Vec3,
    lift: patch.lift !== undefined && Number.isFinite(patch.lift) ? Math.max(0.5, Math.min(80, patch.lift)) : cur.lift,
    size: patch.size !== undefined && Number.isFinite(patch.size) ? Math.max(0.15, Math.min(3, patch.size)) : cur.size,
  }

  const nextName = next.text.trim() || obj.name
  const currentParentId = (obj.parentId as string | null) ?? null
  let nextParentId = currentParentId
  let reparentNeeded = false
  if (patch.parentZoneId !== undefined) {
    const targetPid = patch.parentZoneId || null
    if (targetPid !== currentParentId) {
      if (!targetPid || readStoredHighlightZone(sceneApi.getObject(targetPid as ObjectId))) {
        nextParentId = targetPid
        reparentNeeded = true
      }
    }
  }

  const apply = (): void => {
    if (reparentNeeded) {
      sceneApi.reparent(id as ObjectId, nextParentId ? (nextParentId as ObjectId) : null)
    }
    sceneApi.updateObject(id as ObjectId, {
      name: nextName,
      transform: { position: [...next.anchor] as Vec3 },
      userData: {
        ...(obj.userData ?? {}),
        textIndicator: next,
      },
    })
  }

  if (reparentNeeded) {
    sceneApi.transaction(`调整文字指示「${nextName}」归属`, apply)
  } else {
    apply()
  }
}

/** 读取三维文字指示只读视图（供悬浮编辑条与右侧属性面板使用） */
export function textIndicatorViewOf(id: string): TextIndicatorViewData | null {
  const obj = sceneApi.getObject(id as ObjectId)
  const ti = readStoredTextIndicator(obj)
  if (!obj || !ti) return null
  const zones = listHighlightZoneCandidates().map((z) => ({ id: z.objectId, label: z.label, color: z.color }))
  const parentZoneId =
    obj.parentId && zones.some((z) => z.id === (obj.parentId as string)) ? (obj.parentId as string) : null
  return {
    id: obj.id as string,
    text: ti.text,
    style: ti.style,
    color: ti.color,
    anchor: [...ti.anchor] as Vec3,
    lift: ti.lift,
    size: ti.size,
    parentZoneId,
    availableZones: zones,
  }
}

interface StoredAnnotationOverride {
  text?: string
  color?: string
  size?: number
}

function readAnnotationOverride(obj: SceneObject | null | undefined): StoredAnnotationOverride | null {
  if (!obj?.userData || typeof obj.userData !== 'object') return null
  const raw = obj.userData.annotationOverride as Partial<StoredAnnotationOverride> | undefined
  if (!raw || typeof raw !== 'object') return null
  const out: StoredAnnotationOverride = {}
  if (typeof raw.text === 'string') out.text = raw.text
  if (typeof raw.color === 'string' && raw.color.trim().length > 0) out.color = raw.color.trim()
  if (typeof raw.size === 'number' && Number.isFinite(raw.size)) out.size = Math.max(0.15, Math.min(3.5, raw.size))
  return out
}

/** 读取普通标注（尺寸 / 引线 / 文字 / 剖切）只读视图，供属性面板编辑文字与字号 */
export function annotationViewOf(id: string): AnnotationViewData | null {
  const obj = sceneApi.getObject(id as ObjectId)
  if (!obj || obj.kind !== 'annotation' || !obj.annotation || obj.userData?.highlightZone || obj.userData?.textIndicator) {
    return null
  }
  const ov = readAnnotationOverride(obj)
  return {
    id: obj.id as string,
    type: obj.annotation.type,
    text: ov?.text ?? obj.annotation.text ?? obj.name,
    color: ov?.color ?? DEFAULT_TEXT_INDICATOR_COLOR,
    size: ov?.size ?? obj.annotation.size ?? 0.48,
  }
}

/** 更新普通标注的文字、色彩或字号（存于 userData.annotationOverride，兼容冻结 A 线契约且支持撤销） */
export function updateAnnotation(id: string, patch: AnnotationPatchView): void {
  const obj = sceneApi.getObject(id as ObjectId)
  if (!obj || obj.locked || obj.kind !== 'annotation' || !obj.annotation) return
  if (obj.userData?.highlightZone || obj.userData?.textIndicator) return
  const cur = readAnnotationOverride(obj) ?? {}
  const next: StoredAnnotationOverride = { ...cur }
  if (patch.text !== undefined) next.text = patch.text
  if (patch.color !== undefined && patch.color.trim()) next.color = patch.color.trim()
  if (patch.size !== undefined && Number.isFinite(patch.size)) {
    next.size = Math.max(0.15, Math.min(3.5, patch.size))
  }
  const nextName = (next.text ?? '').trim() || obj.name
  sceneApi.updateObject(id as ObjectId, {
    name: nextName,
    userData: {
      ...(obj.userData ?? {}),
      annotationOverride: next,
    },
  })
}

/** C8 标注：收集普通标注与自由三维文字指示（跳过区域高亮，避免重复渲染文字牌） */
export function buildAnnotationItems(selectedIds?: readonly string[]): AnnotationItem[] {
  if (!cachedAnnotationsBase || cachedAnnotationsBase.rev !== docCacheRev) {
    const doc = getCachedDoc()
    const visCache = new Map<string, boolean>()
    const base: AnnotationItem[] = []
    for (const o of Object.values(doc.objects)) {
      if (o.kind !== 'annotation' || (!o.annotation && !o.userData?.textIndicator) || o.userData?.highlightZone) continue
      if (!isDocObjectVisible(doc, o.id as string, visCache)) continue
      const ti = readStoredTextIndicator(o)
      if (ti) {
        base.push({
          objectId: o.id as string,
          type: ti.style,
          text: ti.text,
          from: [...ti.anchor] as Vec3,
          to: [ti.anchor[0], ti.anchor[1] + ti.lift, ti.anchor[2]] as Vec3,
          size: ti.size,
          color: ti.color,
          selected: false,
          indicator: true,
        })
      } else if (o.annotation) {
        const ov = readAnnotationOverride(o)
        const text = ov?.text ?? o.annotation.text
        const size = ov?.size ?? o.annotation.size
        base.push({
          objectId: o.id as string,
          type: o.annotation.type,
          ...(text ? { text } : {}),
          ...(o.annotation.from ? { from: [...o.annotation.from] as Vec3 } : {}),
          ...(o.annotation.to ? { to: [...o.annotation.to] as Vec3 } : {}),
          ...(size ? { size } : {}),
          ...(ov?.color ? { color: ov.color } : {}),
          selected: false,
        })
      }
    }
    cachedAnnotationsBase = { rev: docCacheRev, items: base }
    cachedAnnotationsOut = null
  }
  const base = cachedAnnotationsBase.items
  if (base.length === 0) return EMPTY_ANNOTATIONS
  if (!selectedIds && cachedAnnotationsOut && cachedAnnotationsOut.rev === docCacheRev && cachedAnnotationsOut.selRef === currentSelectedIds) {
    return cachedAnnotationsOut.items
  }
  const selSet = selectedIds ? new Set(selectedIds) : currentSelectedIds
  const items =
    selSet.size === 0
      ? base
      : base.map((it) => (selSet.has(it.objectId) ? { ...it, selected: true } : it))
  if (!selectedIds) {
    cachedAnnotationsOut = { rev: docCacheRev, selRef: currentSelectedIds, items }
  }
  return items
}

/** 收集场景里所有可见机位，供视口绘制 3D 摄像机机身、视锥体与观察视线 */
function buildCameraMarkers(): ViewportCameraMarker[] {
  if (cachedCameraMarkers && cachedCameraMarkers.rev === docCacheRev && cachedCameraMarkers.activeCamId === activeCameraId) {
    return cachedCameraMarkers.value
  }
  const doc = getCachedDoc()
  const out: ViewportCameraMarker[] = []
  for (const obj of Object.values(doc.objects)) {
    if (obj.kind !== 'camera' || !obj.visible || !obj.cameraId) continue
    const cam = doc.cameras[obj.cameraId]
    if (!cam) continue
    out.push({
      objectId: obj.id as string,
      name: obj.name || cam.name,
      position: [...cam.position] as Vec3,
      target: [...cam.target] as Vec3,
      fov: cam.fov,
      projection: cam.projection,
      orthoHeight: cam.orthoHeight,
      active: activeCameraId === obj.id,
    })
  }
  cachedCameraMarkers = { rev: docCacheRev, activeCamId: activeCameraId, value: out }
  return out
}

/** A 线的帧：材质表、默认材质、动画采样都在引擎里，这里只传时间 */
export function getFrame(width: number, height: number): ViewportFrame {
  const frame = sceneApi.buildFrameState({
    width,
    height,
    time: currentTime,
    animationId: activeAnimationId,
    ...(activeCameraId ? { cameraObjectId: activeCameraId } : {}),
  })
  const doc = getCachedDoc()
  if (!cachedGeoOrigin || cachedGeoOrigin.rev !== docCacheRev) {
    cachedGeoOrigin = { rev: docCacheRev, value: readSceneGeoOrigin(sceneApi, doc) }
  }
  const geoOrigin = cachedGeoOrigin.value
  const sandtableGroundY = sceneSandtableConfig().groundY
  let modelCenterXZ: [number, number] | undefined
  if (!geoOrigin) {
    if (!cachedModelCenterXZ || cachedModelCenterXZ.rev !== docCacheRev) {
      cachedModelCenterXZ = { rev: docCacheRev, value: computeSceneModelCenterXZ(sceneApi, doc) }
    }
    modelCenterXZ = cachedModelCenterXZ.value
  }
  if (!cachedObliqueLayers || cachedObliqueLayers.rev !== docCacheRev) {
    cachedObliqueLayers = {
      rev: docCacheRev,
      value: buildObliqueLayerRenderItems(sceneApi, sandtableGroundY, modelCenterXZ, doc),
    }
  }
  const obliqueLayers = cachedObliqueLayers.value
  const { compositeGroups, partToWholeMap } = buildCompositeMaps()
  const hasComposites = Object.keys(compositeGroups).length > 0
  return {
    ...frame,
    annotations: buildAnnotationItems(),
    annotationScale: currentAnnotationScale,
    highlightZones: buildHighlightZoneItems(),
    cameras: buildCameraMarkers(),
    clip: { ...currentClip },
    ...(geoOrigin ? { geoOrigin } : {}),
    ...(obliqueLayers.length > 0 ? { obliqueLayers } : {}),
    ...(hasComposites ? { compositeGroups, partToWholeMap } : {}),
  }
}

/** 当前机位出图/出片：按给定相机与时间直接向引擎要帧，不改全局预览状态 */
export function buildExportFrame(
  width: number,
  height: number,
  cameraObjectId: string,
  time: number,
  animationId: string | null,
  cameraOverride?: ResolvedCamera | null
): ViewportFrame {
  const frame = sceneApi.buildFrameState({
    width,
    height,
    time,
    animationId: animationId ? (animationId as AnimationId) : null,
    ...(cameraObjectId && cameraObjectId !== '__viewport__' ? { cameraObjectId: cameraObjectId as ObjectId } : {}),
  })
  const doc = getCachedDoc()
  const geoOrigin = readSceneGeoOrigin(sceneApi, doc)
  const sandtableGroundY = sceneSandtableConfig().groundY
  const modelCenterXZ = geoOrigin ? undefined : computeSceneModelCenterXZ(sceneApi, doc)
  const obliqueLayers = buildObliqueLayerRenderItems(sceneApi, sandtableGroundY, modelCenterXZ, doc)
  return {
    ...frame,
    ...(cameraOverride ? { camera: cameraOverride } : {}),
    annotations: buildAnnotationItems([]),
    annotationScale: currentAnnotationScale,
    highlightZones: buildHighlightZoneItems([]),
    clip: { ...currentClip },
    ...(geoOrigin ? { geoOrigin } : {}),
    ...(obliqueLayers.length > 0 ? { obliqueLayers } : {}),
  }
}

export interface DimensionResult {
  annotationId: string
  length: number
  axis: 'x' | 'y' | 'z'
}

/**
 * 插入尺寸标注：按选中网格的世界包围盒最长水平边生成线性尺寸。
 * from/to 是世界坐标，标注对象自身保持单位变换；A 线只负责存载荷。
 */
export function createDimensionForBox(
  objectId: string,
  box: { min: Vec3; max: Vec3 } | null
): DimensionResult | null {
  const obj = sceneApi.getObject(objectId as ObjectId)
  if (!obj || (obj.kind !== 'mesh' && !isWholeModelGroup(obj)) || !box) return null
  const spec = dimensionForBox(box)
  if (!spec) return null
  const annotationId = sceneApi.createObject({
    name: `尺寸标注 · ${obj.name}`,
    kind: 'annotation',
    annotation: {
      type: 'dimension',
      text: `${spec.length.toFixed(2)} m`,
      from: spec.from,
      to: spec.to,
      size: 0.32,
    },
    tags: ['标注', '尺寸'],
    userData: { measuredObjectId: objectId, axis: spec.axis },
  }) as ObjectId
  return { annotationId: annotationId as string, length: spec.length, axis: spec.axis }
}

/** 插入竖向净高/高度尺寸标注 */
export function createHeightDimensionForBox(
  objectId: string,
  box: { min: Vec3; max: Vec3 } | null
): DimensionResult | null {
  const obj = sceneApi.getObject(objectId as ObjectId)
  if (!obj || (obj.kind !== 'mesh' && !isWholeModelGroup(obj)) || !box) return null
  const spec = heightDimensionForBox(box)
  if (!spec) return null
  const annotationId = sceneApi.createObject({
    name: `净高标注 · ${obj.name}`,
    kind: 'annotation',
    annotation: {
      type: 'dimension',
      text: `H=${spec.length.toFixed(2)} m`,
      from: spec.from,
      to: spec.to,
      size: 0.32,
    },
    tags: ['标注', '净高'],
    userData: { measuredObjectId: objectId, axis: 'y' },
  }) as ObjectId
  return { annotationId: annotationId as string, length: spec.length, axis: 'y' }
}

/** 插入引线文字标注 */
export function createLeaderForBox(
  objectId: string,
  box: { min: Vec3; max: Vec3 } | null
): string | null {
  const obj = sceneApi.getObject(objectId as ObjectId)
  if (!obj || (obj.kind !== 'mesh' && !isWholeModelGroup(obj)) || !box) return null
  const spec = leaderForBox(box)
  const annotationId = sceneApi.createObject({
    name: `引线标注 · ${obj.name}`,
    kind: 'annotation',
    annotation: {
      type: 'leader',
      text: obj.name,
      from: spec.from,
      to: spec.to,
      size: 0.32,
    },
    tags: ['标注', '引线'],
    userData: { measuredObjectId: objectId },
  }) as ObjectId
  return annotationId as string
}

/** 插入编号/文字标注 */
export function createTextCalloutForBox(
  objectId: string,
  box: { min: Vec3; max: Vec3 } | null
): string | null {
  const obj = sceneApi.getObject(objectId as ObjectId)
  if (!obj || (obj.kind !== 'mesh' && !isWholeModelGroup(obj)) || !box) return null
  const pt = calloutPointForBox(box)
  const annotationId = sceneApi.createObject({
    name: `文字标注 · ${obj.name}`,
    kind: 'annotation',
    annotation: {
      type: 'text',
      text: obj.name,
      from: pt,
      size: 0.34,
    },
    tags: ['标注', '编号'],
    userData: { measuredObjectId: objectId },
  }) as ObjectId
  return annotationId as string
}

/** 隔离选中对象：一次事务隐藏除选中对象（及其祖先/后代）之外的全部网格，可一键撤销 */
export function isolateObject(objectId: string): number {
  const target = sceneApi.getObject(objectId as ObjectId)
  if (!target) return 0
  const keep = new Set<string>()
  // 保留自身与所有祖先，避免父级隐藏导致自身也被隐藏
  let cur: SceneObject | null = target
  while (cur) {
    keep.add(cur.id as string)
    cur = cur.parentId ? sceneApi.getObject(cur.parentId) : null
  }
  // 若选的是分组，保留其全部后代
  const walkChildren = (id: ObjectId): void => {
    const o = sceneApi.getObject(id)
    if (!o) return
    for (const c of o.children) {
      keep.add(c as string)
      walkChildren(c)
    }
  }
  walkChildren(target.id)

  const doc = sceneApi.getDocument()
  const toHide = sceneApi
    .listObjects()
    .filter(
      (o) =>
        o.visible &&
        !keep.has(o.id as string) &&
        !isDescendantOfWholeModel(o, doc) &&
        (o.kind === 'mesh' || isWholeModelGroup(o))
    )
  if (!toHide.length) return 0
  sceneApi.transaction(`隔离 ${target.name}`, () => {
    for (const o of toHide) {
      if (!o.locked) sceneApi.updateObject(o.id, { visible: false })
    }
    if (!target.visible && !target.locked) {
      sceneApi.updateObject(target.id, { visible: true })
    }
  })
  return toHide.length
}

/** 批量隔离多个选中对象（CAD 框选多对象后一键隔离，单事务可撤销） */
export function isolateObjectsBatch(objectIds: readonly string[]): number {
  if (!objectIds.length) return 0
  const keep = new Set<string>()
  const walkChildren = (id: ObjectId): void => {
    const o = sceneApi.getObject(id)
    if (!o) return
    for (const c of o.children) {
      keep.add(c as string)
      walkChildren(c)
    }
  }
  for (const oid of objectIds) {
    let cur: SceneObject | null = sceneApi.getObject(oid as ObjectId)
    if (!cur) continue
    walkChildren(cur.id)
    while (cur) {
      keep.add(cur.id as string)
      cur = cur.parentId ? sceneApi.getObject(cur.parentId) : null
    }
  }
  const doc = sceneApi.getDocument()
  const toHide = sceneApi
    .listObjects()
    .filter(
      (o) =>
        o.visible &&
        !keep.has(o.id as string) &&
        !isDescendantOfWholeModel(o, doc) &&
        (o.kind === 'mesh' || isWholeModelGroup(o))
    )
  if (!toHide.length) return 0
  sceneApi.transaction(`隔离 ${objectIds.length} 个选中对象`, () => {
    for (const o of toHide) {
      if (!o.locked) sceneApi.updateObject(o.id, { visible: false })
    }
    for (const oid of objectIds) {
      const obj = sceneApi.getObject(oid as ObjectId)
      if (obj && !obj.visible && !obj.locked) sceneApi.updateObject(obj.id, { visible: true })
    }
  })
  return toHide.length
}

/** 判断对象是否可编辑（自身未锁定且所在图层未锁定） */
function isObjectEditable(obj: SceneObject): boolean {
  if (obj.locked) return false
  if (obj.layerId) {
    const layer = sceneApi.getDocument().layers[obj.layerId]
    if (layer?.locked) return false
  }
  return true
}

/** 过滤多选对象：去重、跳过不存在的项，并剔除祖先已在集合中的后代（防止父子同时选中时重复变换或重复复制） */
function filterTopLevelIds(objectIds: readonly string[]): ObjectId[] {
  const uniq = Array.from(new Set(objectIds))
  const idSet = new Set(uniq)
  const out: ObjectId[] = []
  for (const rawId of uniq) {
    const obj = sceneApi.getObject(rawId as ObjectId)
    if (!obj) continue
    let ancestorLockedInSet = false
    let pid = obj.parentId
    while (pid) {
      if (idSet.has(pid as string)) {
        ancestorLockedInSet = true
        break
      }
      pid = sceneApi.getObject(pid)?.parentId ?? null
    }
    if (!ancestorLockedInSet) out.push(obj.id)
  }
  return out
}

/** 计算单个对象的世界包围盒中心（无几何时回退到世界原点坐标） */
function worldCenterOfObject(id: ObjectId): Vec3 {
  const m = sceneApi.getWorldMatrix(id) as unknown as number[]
  const obj = sceneApi.getObject(id)
  if (obj?.kind === 'mesh') {
    const geo = sceneApi.getGeometry(id)
    if (geo) {
      const { min: bmin, max: bmax } = geo.bounds
      let minX = Infinity
      let minY = Infinity
      let minZ = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      let maxZ = -Infinity
      for (let i = 0; i < 8; i++) {
        const x = i & 1 ? bmax[0] : bmin[0]
        const y = i & 2 ? bmax[1] : bmin[1]
        const z = i & 4 ? bmax[2] : bmin[2]
        const wx = m[0] * x + m[4] * y + m[8] * z + m[12]
        const wy = m[1] * x + m[5] * y + m[9] * z + m[13]
        const wz = m[2] * x + m[6] * y + m[10] * z + m[14]
        if (wx < minX) minX = wx
        if (wy < minY) minY = wy
        if (wz < minZ) minZ = wz
        if (wx > maxX) maxX = wx
        if (wy > maxY) maxY = wy
        if (wz > maxZ) maxZ = wz
      }
      if (Number.isFinite(minX)) {
        return [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2]
      }
    }
  }
  return [m[12], m[13], m[14]]
}

/** 计算一批对象的联合世界包围盒中心（用于多选绕中心旋转/缩放） */
function computeObjectsWorldCenter(ids: readonly ObjectId[]): Vec3 | null {
  if (!ids.length) return null
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  let hasBox = false

  const includeMesh = (oid: ObjectId): void => {
    const geo = sceneApi.getGeometry(oid)
    const m = sceneApi.getWorldMatrix(oid) as unknown as number[]
    if (!geo) {
      const wx = m[12]
      const wy = m[13]
      const wz = m[14]
      minX = Math.min(minX, wx)
      minY = Math.min(minY, wy)
      minZ = Math.min(minZ, wz)
      maxX = Math.max(maxX, wx)
      maxY = Math.max(maxY, wy)
      maxZ = Math.max(maxZ, wz)
      hasBox = true
      return
    }
    const { min: bmin, max: bmax } = geo.bounds
    for (let i = 0; i < 8; i++) {
      const x = i & 1 ? bmax[0] : bmin[0]
      const y = i & 2 ? bmax[1] : bmin[1]
      const z = i & 4 ? bmax[2] : bmin[2]
      const wx = m[0] * x + m[4] * y + m[8] * z + m[12]
      const wy = m[1] * x + m[5] * y + m[9] * z + m[13]
      const wz = m[2] * x + m[6] * y + m[10] * z + m[14]
      minX = Math.min(minX, wx)
      minY = Math.min(minY, wy)
      minZ = Math.min(minZ, wz)
      maxX = Math.max(maxX, wx)
      maxY = Math.max(maxY, wy)
      maxZ = Math.max(maxZ, wz)
      hasBox = true
    }
  }

  const walk = (oid: ObjectId): void => {
    const o = sceneApi.getObject(oid)
    if (!o) return
    if (o.kind === 'mesh') {
      includeMesh(oid)
    } else if (o.kind === 'camera' && o.cameraId) {
      const cam = sceneApi.getCamera(o.cameraId)
      if (cam) {
        minX = Math.min(minX, cam.position[0])
        minY = Math.min(minY, cam.position[1])
        minZ = Math.min(minZ, cam.position[2])
        maxX = Math.max(maxX, cam.position[0])
        maxY = Math.max(maxY, cam.position[1])
        maxZ = Math.max(maxZ, cam.position[2])
        hasBox = true
      }
    } else if (o.children.length > 0) {
      for (const c of o.children) walk(c)
    } else {
      includeMesh(oid)
    }
  }

  for (const id of ids) walk(id)
  if (!hasBox || !Number.isFinite(minX)) return null
  return [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2]
}

/** 批量设置多个对象可见性（单事务可 Ctrl+Z 撤销，自动跳过锁定对象与锁定图层） */
export function setObjectsVisibleBatch(objectIds: readonly string[], visible: boolean): number {
  const targets = Array.from(new Set(objectIds))
    .map((id) => sceneApi.getObject(id as ObjectId))
    .filter((o): o is SceneObject => Boolean(o && isObjectEditable(o) && o.visible !== visible))
  if (!targets.length) return 0
  sceneApi.transaction(`${visible ? '显示' : '隐藏'} ${targets.length} 个对象`, () => {
    for (const o of targets) sceneApi.updateObject(o.id, { visible })
  })
  return targets.length
}

/** 批量设置多个对象锁定状态（单事务可 Ctrl+Z 撤销） */
export function setObjectsLockedBatch(objectIds: readonly string[], locked: boolean): number {
  const doc = sceneApi.getDocument()
  const targets = Array.from(new Set(objectIds))
    .map((id) => sceneApi.getObject(id as ObjectId))
    .filter((o): o is SceneObject => {
      if (!o || o.locked === locked) return false
      if (o.layerId && doc.layers[o.layerId]?.locked) return false
      return true
    })
  if (!targets.length) return 0
  sceneApi.transaction(`${locked ? '锁定' : '解锁'} ${targets.length} 个对象`, () => {
    for (const o of targets) sceneApi.updateObject(o.id, { locked })
  })
  return targets.length
}

/** 批量删除多个对象（单事务可 Ctrl+Z 撤销；自动跳过锁定对象与锁定图层，不因单个受限对象中断整批） */
export function deleteObjectsBatch(objectIds: readonly string[]): number {
  const topIds = filterTopLevelIds(objectIds)
  const targets = topIds
    .map((id) => sceneApi.getObject(id))
    .filter((o): o is SceneObject => Boolean(o && isObjectEditable(o)))
  if (!targets.length) return 0
  let deleted = 0
  sceneApi.transaction(`删除 ${targets.length} 个对象`, () => {
    for (const o of targets) {
      if (sceneApi.getObject(o.id)) {
        sceneApi.deleteObject(o.id)
        deleted++
      }
    }
  })
  return deleted
}

/** CAD 同类选择（SELECTSIMILAR）：选中与当前构件同图层 / 同构件类型 / 同材质的全部可见网格或同类整机 */
export function findSimilarObjects(objectId: string): string[] {
  const normalizedId = resolveWholeModelId(objectId) ?? objectId
  const doc = sceneApi.getDocument()
  const ref = sceneApi.getObject(normalizedId as ObjectId)
  if (!ref) return normalizedId ? [normalizedId] : []
  if (isWholeModelGroup(ref)) {
    const refEquipId = typeof ref.userData?.equipmentId === 'string' ? ref.userData.equipmentId : null
    return sceneApi
      .listObjects({ kind: 'group' })
      .filter((o) => {
        if (!o.visible || !isWholeModelGroup(o) || isDescendantOfWholeModel(o, doc)) return false
        if (refEquipId) return o.userData?.equipmentId === refEquipId
        return o.id === ref.id
      })
      .map((o) => o.id as string)
  }
  if (ref.kind !== 'mesh') return [normalizedId]
  const refLayer = typeof ref.userData?.layer === 'string' ? ref.userData.layer : null
  const refComp = ref.component?.kind ?? null
  const refMat = ref.materialId ?? null
  const refParent = ref.parentId ?? null

  return sceneApi
    .listObjects({ kind: 'mesh' })
    .filter((o) => {
      if (!o.visible || isDescendantOfWholeModel(o, doc)) return false
      if (refLayer && o.userData?.layer === refLayer) return true
      if (refComp && o.component?.kind === refComp) return true
      if (!refLayer && !refComp && refMat && o.materialId === refMat) {
        return refParent ? o.parentId === refParent || true : true
      }
      return o.id === ref.id
    })
    .map((o) => o.id as string)
}

export type ElevationAdjustMode = 'offset' | 'align' | 'gradient'

export interface ElevationAdjustOptions {
  /** 目标对象 id（单个对象、墩位组或总翻模组） */
  targetId: string
  /** 多选批量调标高：传入 >=2 个对象时直接作用于这批对象 */
  targetIds?: readonly string[]
  /** 若目标为 group 且开启此项，则对其直接子对象逐个调整（适合给总组下各墩做渐变标高） */
  applyToChildren?: boolean
  mode: ElevationAdjustMode
  /** offset 模式为增量 ΔY（米）；align 模式为目标 Y；gradient 模式为起点 Y */
  value: number
  /** gradient 模式的终点 Y（米） */
  endValue?: number
}

/**
 * 翻模后事后微调标高：支持整体抬升/降低、统一对齐标高、以及按沿线位置线性渐变标高。
 * 同时支持单选对象、翻模组及多选构件批量调整；全程单事务走命令栈，Ctrl+Z 可一次撤销。
 */
export function adjustElevation(opts: ElevationAdjustOptions): number {
  let targets: SceneObject[]
  if (opts.targetIds && opts.targetIds.length > 1) {
    targets = filterTopLevelIds(opts.targetIds)
      .map((id) => sceneApi.getObject(id))
      .filter((o): o is SceneObject => Boolean(o && isObjectEditable(o)))
  } else {
    const root = sceneApi.getObject(opts.targetId as ObjectId)
    if (!root) return 0
    targets =
      root.kind === 'group' && !isWholeModelGroup(root) && opts.applyToChildren && root.children.length > 0
        ? root.children
            .map((cid) => sceneApi.getObject(cid))
            .filter((o): o is SceneObject => Boolean(o && isObjectEditable(o)))
        : isObjectEditable(root)
          ? [root]
          : []
  }

  if (!targets.length) return 0

  // 线性渐变时按对象世界 XZ 坐标拟合主方向排序
  const ordered = [...targets]
  if (opts.mode === 'gradient' && ordered.length > 1) {
    const posOf = (o: SceneObject): [number, number] => {
      // 如果子对象是空组，取其第一个子网格的位置或自身位置
      if (o.kind === 'group' && o.children.length > 0) {
        for (const cid of o.children) {
          const ch = sceneApi.getObject(cid)
          if (ch && ch.kind === 'mesh') {
            const g = sceneApi.getGeometry(ch.id)
            if (g) {
              return [
                (g.bounds.min[0] + g.bounds.max[0]) / 2 + ch.transform.position[0] + o.transform.position[0],
                (g.bounds.min[2] + g.bounds.max[2]) / 2 + ch.transform.position[2] + o.transform.position[2],
              ]
            }
            return [ch.transform.position[0] + o.transform.position[0], ch.transform.position[2] + o.transform.position[2]]
          }
        }
      }
      const g = sceneApi.getGeometry(o.id)
      if (g) {
        return [
          (g.bounds.min[0] + g.bounds.max[0]) / 2 + o.transform.position[0],
          (g.bounds.min[2] + g.bounds.max[2]) / 2 + o.transform.position[2],
        ]
      }
      return [o.transform.position[0], o.transform.position[2]]
    }

    const pts = ordered.map((o) => ({ o, p: posOf(o) }))
    const xs = pts.map((i) => i.p[0])
    const zs = pts.map((i) => i.p[1])
    const spanX = Math.max(...xs) - Math.min(...xs)
    const spanZ = Math.max(...zs) - Math.min(...zs)
    pts.sort((a, b) => (spanX >= spanZ ? a.p[0] - b.p[0] : a.p[1] - b.p[1]))
    ordered.splice(0, ordered.length, ...pts.map((i) => i.o))
  }

  const endY = opts.endValue ?? opts.value
  const label =
    opts.mode === 'offset'
      ? `标高偏移 ${opts.value >= 0 ? '+' : ''}${opts.value}m`
      : opts.mode === 'align'
        ? `对齐标高 ${opts.value}m`
        : `渐变标高 ${opts.value}→${endY}m`

  sceneApi.transaction(label, () => {
    ordered.forEach((obj, idx) => {
      const p = [...obj.transform.position] as Vec3
      if (opts.mode === 'offset') {
        p[1] = Math.round((p[1] + opts.value) * 1000) / 1000
      } else if (opts.mode === 'align') {
        p[1] = opts.value
      } else {
        const t = ordered.length > 1 ? idx / (ordered.length - 1) : 0
        p[1] = Math.round((opts.value + (endY - opts.value) * t) * 1000) / 1000
      }
      sceneApi.updateObject(obj.id, { transform: { position: p } })
    })
  })
  return ordered.length
}

/** 读三维网格构件的工程标高与坡度视图（供 3D 视口选中即改参） */
export function structuralDataOf(objectId: string): StructuralViewData | null {
  const obj = sceneApi.getObject(objectId as ObjectId)
  if (!obj || obj.kind !== 'mesh') return null
  const geo = sceneApi.getGeometry(obj.id)
  const scaleY = obj.transform.scale[1] || 1
  const geoMinY = geo ? geo.bounds.min[1] * scaleY : 0
  const geoMaxY = geo ? geo.bounds.max[1] * scaleY : 0
  const baseY = Math.round((obj.transform.position[1] + geoMinY) * 1000) / 1000

  let height = Math.max(0.05, Math.round((geoMaxY - geoMinY) * 1000) / 1000)
  let heightLabel = '高度'
  let baseLabel = '底标高'
  let topLabel = '顶标高'
  if (obj.component?.kind === 'pile' && typeof obj.component.params.length === 'number') {
    height = obj.component.params.length
    heightLabel = '桩长'
    baseLabel = '桩底标高'
    topLabel = '桩顶标高'
  } else if (obj.component?.kind === 'pileCap' && typeof obj.component.params.height === 'number') {
    height = obj.component.params.height
    heightLabel = '承台厚'
    baseLabel = '承台底标高'
    topLabel = '承台顶标高'
  } else if (obj.component?.kind === 'pierShaft' && typeof obj.component.params.height === 'number') {
    height = obj.component.params.height
    heightLabel = '墩高'
    baseLabel = '墩底标高'
    topLabel = '墩顶标高'
  } else if (obj.component && typeof obj.component.params.height === 'number') {
    height = obj.component.params.height
  }

  const topY = Math.round((baseY + height) * 1000) / 1000
  const ud = obj.userData ?? {}
  const crossSlopePct = typeof ud.crossSlopePct === 'number' ? ud.crossSlopePct : 0
  const longSlopePct = typeof ud.longSlopePct === 'number' ? ud.longSlopePct : 0
  const absoluteBaseY = typeof ud.absoluteBaseY === 'number' ? ud.absoluteBaseY : undefined
  const pierLabel = typeof ud.pierLabel === 'string' ? ud.pierLabel : undefined
  const layerName = typeof ud.layer === 'string' ? ud.layer : undefined
  const role = typeof ud.role === 'string' ? (ud.role as StructuralRole) : undefined
  const showSlope = supportsSlopeForRole(layerName ?? obj.name, role, obj.component?.kind)

  let samePierCount = 0
  if (pierLabel && layerName) {
    samePierCount = sceneApi
      .listObjects({ kind: 'mesh' })
      .filter((o) => o.userData?.pierLabel === pierLabel && o.userData?.layer === layerName).length
  }

  return {
    baseY,
    topY,
    height,
    heightLabel,
    baseLabel,
    topLabel,
    showSlope,
    crossSlopePct,
    longSlopePct,
    ...(absoluteBaseY !== undefined ? { absoluteBaseY } : {}),
    ...(pierLabel ? { pierLabel } : {}),
    ...(layerName ? { layerName } : {}),
    ...(samePierCount > 1 ? { samePierCount } : {}),
  }
}

/** 从四元数提取偏航角 yaw（绕 Y 轴，弧度） */
function extractYawFromQuat(q: [number, number, number, number]): number {
  const [x, y, z, w] = q
  return Math.atan2(2 * (w * y - z * x), 1 - 2 * (x * x + y * y))
}

/** 修改单个三维网格构件的工程标高、高度/桩长、横坡与纵坡（全走命令栈，可撤销） */
export function patchStructuralOf(objectId: string, patch: StructuralPatchView): void {
  const obj = sceneApi.getObject(objectId as ObjectId)
  if (!obj || obj.kind !== 'mesh' || obj.locked) return
  const cur = structuralDataOf(objectId)
  if (!cur) return

  const geo = sceneApi.getGeometry(obj.id)
  const rawH = geo ? Math.max(1e-4, geo.bounds.max[1] - geo.bounds.min[1]) : Math.max(0.05, cur.height)
  const rawMinY = geo ? geo.bounds.min[1] : 0

  let nextBaseY = cur.baseY
  let nextHeight = cur.height
  if (patch.baseY !== undefined && Number.isFinite(patch.baseY)) {
    nextBaseY = patch.baseY
  }
  if (patch.height !== undefined && Number.isFinite(patch.height) && patch.height >= 0.05) {
    nextHeight = patch.height
  }
  if (patch.topY !== undefined && Number.isFinite(patch.topY)) {
    if (patch.topY > nextBaseY + 0.05) {
      nextHeight = Math.round((patch.topY - nextBaseY) * 1000) / 1000
    } else {
      nextBaseY = Math.round((patch.topY - nextHeight) * 1000) / 1000
    }
  }

  const nextCross = patch.crossSlopePct !== undefined && Number.isFinite(patch.crossSlopePct) ? patch.crossSlopePct : cur.crossSlopePct
  const nextLong = patch.longSlopePct !== undefined && Number.isFinite(patch.longSlopePct) ? patch.longSlopePct : cur.longSlopePct

  const nextPos = [...obj.transform.position] as Vec3
  const nextScale = [...obj.transform.scale] as Vec3
  let nextComponent = obj.component ? { kind: obj.component.kind, params: { ...obj.component.params } } : undefined

  if (nextComponent) {
    // 参数化构件：底面在 y=0，直接改 params.length / height 与 position.y
    if (nextComponent.kind === 'pile' && 'length' in nextComponent.params) {
      nextComponent.params.length = nextHeight
    } else if ('height' in nextComponent.params) {
      nextComponent.params.height = nextHeight
    } else {
      nextScale[1] = nextHeight / rawH
    }
    nextPos[1] = nextBaseY - rawMinY * nextScale[1]
  } else {
    // 导入挤出几何：通过 scale.y 调整高度，并补偿 rawMinY 保持底标高精准落在 nextBaseY
    nextScale[1] = nextHeight / rawH
    nextPos[1] = Math.round((nextBaseY - rawMinY * nextScale[1]) * 1000) / 1000
  }

  const slopeChanged = patch.crossSlopePct !== undefined || patch.longSlopePct !== undefined
  const nextRot = slopeChanged
    ? slopeRotationQuat(extractYawFromQuat(obj.transform.rotation), nextCross, nextLong)
    : obj.transform.rotation

  const nextUserData = {
    ...(obj.userData ?? {}),
    baseY: nextBaseY,
    height: nextHeight,
    crossSlopePct: nextCross,
    longSlopePct: nextLong,
  }

  sceneApi.transaction(`修改工程参数 ${obj.name}`, () => {
    if (nextComponent) sceneApi.setComponent(obj.id, nextComponent)
    sceneApi.updateObject(obj.id, {
      transform: { position: nextPos, scale: nextScale, rotation: nextRot },
      userData: nextUserData,
    })
  })
}

/** 将选中构件的当前标高、高度/桩长、横纵坡一键同步给同墩同类全部构件（单事务可撤销） */
export function syncStructuralToSamePier(objectId: string): number {
  const cur = structuralDataOf(objectId)
  if (!cur?.pierLabel || !cur.layerName) return 0
  const siblings = sceneApi
    .listObjects({ kind: 'mesh' })
    .filter(
      (o) =>
        (o.id as string) !== objectId &&
        !o.locked &&
        o.userData?.pierLabel === cur.pierLabel &&
        o.userData?.layer === cur.layerName
    )
  if (!siblings.length) return 0
  sceneApi.transaction(`同步 ${cur.pierLabel}·${cur.layerName} 标高与坡度`, () => {
    for (const s of siblings) {
      patchStructuralOf(s.id as string, {
        baseY: cur.baseY,
        height: cur.height,
        crossSlopePct: cur.crossSlopePct,
        longSlopePct: cur.longSlopePct,
      })
    }
  })
  return siblings.length
}

export interface CameraOptionView {
  id: string
  name: string
}

/** 所有机位对象，导出面板用 */
export function listCameraOptions(): CameraOptionView[] {
  return sceneApi
    .listObjects()
    .filter((o) => o.kind === 'camera' && o.cameraId)
    .map((o) => ({ id: o.id as string, name: o.name }))
}

/** 机位对象的相机参数；不是机位返回 null */
export function cameraViewOf(objectId: string): CameraView | null {
  const obj = sceneApi.getObject(objectId as ObjectId)
  if (!obj || obj.kind !== 'camera' || !obj.cameraId) return null
  const cam = sceneApi.getCamera(obj.cameraId)
  if (!cam) return null
  return {
    position: [...cam.position] as Vec3,
    target: [...cam.target] as Vec3,
    fov: cam.fov,
    near: cam.near,
    far: cam.far,
    projection: cam.projection,
    orthoHeight: cam.orthoHeight,
  }
}

/* ---------------- 属性写操作（全部走命令栈） ---------------- */

export function renameObject(id: string, name: string): void {
  const next = name.trim()
  if (!next) return
  const obj = sceneApi.getObject(id as ObjectId)
  if (obj?.kind === 'camera' && obj.cameraId) {
    sceneApi.updateCamera(obj.cameraId, { name: next })
    return
  }
  if (obj?.kind === 'light' && obj.lightId) {
    sceneApi.updateLight(obj.lightId, { name: next })
    return
  }
  const zone = readStoredHighlightZone(obj)
  if (obj && zone) {
    sceneApi.updateObject(id as ObjectId, {
      name: next,
      userData: {
        ...(obj.userData ?? {}),
        highlightZone: { ...zone, label: next },
      },
    })
    return
  }
  sceneApi.updateObject(id as ObjectId, { name: next })
}

interface LocalTransformTuple {
  position: Vec3
  rotation: [number, number, number, number]
  scale: Vec3
}

let lastTransformAnimFeedback: string | null = null

export function consumeLastTransformAnimFeedback(): string | null {
  const msg = lastTransformAnimFeedback
  lastTransformAnimFeedback = null
  return msg
}

function getActiveAnimationAndSample(): {
  animId: AnimationId
  anim: NonNullable<ReturnType<typeof sceneApi.getAnimation>>
  sampled: Map<string, SampledState> | null
} | null {
  if (!activeAnimationId) return null
  const anim = sceneApi.getAnimation(activeAnimationId)
  if (!anim) return null
  const sampled = anim.keyframes.length > 0 ? sampleAnimation(anim, currentTime) : null
  return { animId: activeAnimationId, anim, sampled }
}

function effectiveTransformAt(
  obj: SceneObject,
  sampled: Map<string, SampledState> | null,
): LocalTransformTuple {
  const s = sampled?.get(obj.id)
  return {
    position: [...(s?.position ?? obj.transform.position)] as Vec3,
    rotation: [...(s?.rotation ?? obj.transform.rotation)] as [number, number, number, number],
    scale: [...(s?.scale ?? obj.transform.scale)] as Vec3,
  }
}

function effectiveWorldMatrixAt(
  id: ObjectId,
  sampled: Map<string, SampledState> | null,
): Mat4 {
  const chain: SceneObject[] = []
  let cur = sceneApi.getObject(id)
  while (cur) {
    chain.unshift(cur)
    cur = cur.parentId ? sceneApi.getObject(cur.parentId) ?? null : null
  }
  let m = composeMatrix([0, 0, 0], [0, 0, 0, 1], [1, 1, 1])
  for (const o of chain) {
    const tr = effectiveTransformAt(o, sampled)
    m = mat4Multiply(m, composeMatrix(tr.position, tr.rotation, tr.scale))
  }
  return m
}

function objectHasTransformKeyframes(
  anim: NonNullable<ReturnType<typeof sceneApi.getAnimation>>,
  objectId: ObjectId,
): boolean {
  return anim.keyframes.some(
    (k) =>
      k.targetId === objectId &&
      (k.path === 'transform.position' || k.path === 'transform.rotation' || k.path === 'transform.scale'),
  )
}

/**
 * 写回对象变换，彻底消除「动画播放/关键帧状态下拖动松手回弹」：
 * - 若当前对象在激活的动画里已有变换关键帧，直接在 currentTime 上更新/打入关键帧（绝不被采样回弹覆盖）；
 * - 若剪辑台已展开且开启「自动K帧」，在 t > 0.05 时自动将拖拽前姿态留作 0:00.0 起点并打入 currentTime 终点，一拖即成动画！
 */
function commitLocalTransformRespectingAnimation(
  obj: SceneObject,
  nextLocal: LocalTransformTuple,
  activeCtx: ReturnType<typeof getActiveAnimationAndSample>,
): { mode: 'static' | 'keyframe' | 'autoSeeded'; time: number } {
  const animCtx = activeCtx
  if (!animCtx) {
    sceneApi.updateObject(obj.id, { transform: nextLocal })
    return { mode: 'static', time: 0 }
  }

  const { animId, anim, sampled } = animCtx
  const hasAnimKeys = objectHasTransformKeyframes(anim, obj.id)
  const tNow = Math.round(clampNumber(currentTime, 0, anim.duration) * 100) / 100

  if (hasAnimKeys) {
    const keyTimes = new Set<number>()
    for (const k of anim.keyframes) {
      if (k.targetId === obj.id && k.path.startsWith('transform.')) {
        keyTimes.add(Math.round(k.time * 100) / 100)
      }
    }
    const onlyThisTime = keyTimes.size === 1 && keyTimes.has(tNow)
    if (onlyThisTime) {
      sceneApi.updateObject(obj.id, { transform: nextLocal })
    }
    setKeyUpsert(animId, obj.id, 'transform.position', tNow, [...nextLocal.position] as Vec3, 'easeInOut')
    setKeyUpsert(
      animId,
      obj.id,
      'transform.rotation',
      tNow,
      [...nextLocal.rotation] as [number, number, number, number],
      'easeInOut',
    )
    setKeyUpsert(animId, obj.id, 'transform.scale', tNow, [...nextLocal.scale] as Vec3, 'easeInOut')
    return { mode: 'keyframe', time: tNow }
  }

  if (sceneTimelineExpanded && sceneAutoKeyframe && tNow > 0.05) {
    const origLocal = effectiveTransformAt(obj, sampled)
    setKeyUpsert(animId, obj.id, 'transform.position', 0, [...origLocal.position] as Vec3, 'easeInOut')
    setKeyUpsert(
      animId,
      obj.id,
      'transform.rotation',
      0,
      [...origLocal.rotation] as [number, number, number, number],
      'easeInOut',
    )
    setKeyUpsert(animId, obj.id, 'transform.scale', 0, [...origLocal.scale] as Vec3, 'easeInOut')
    setKeyUpsert(animId, obj.id, 'transform.position', tNow, [...nextLocal.position] as Vec3, 'easeInOut')
    setKeyUpsert(
      animId,
      obj.id,
      'transform.rotation',
      tNow,
      [...nextLocal.rotation] as [number, number, number, number],
      'easeInOut',
    )
    setKeyUpsert(animId, obj.id, 'transform.scale', tNow, [...nextLocal.scale] as Vec3, 'easeInOut')
    return { mode: 'autoSeeded', time: tNow }
  }

  sceneApi.updateObject(obj.id, { transform: nextLocal })
  return { mode: 'static', time: tNow }
}

export function patchTransform(id: string, field: 'position' | 'scale', axis: 0 | 1 | 2, value: number): void {
  if (!Number.isFinite(value)) return
  const obj = sceneApi.getObject(id as ObjectId)
  if (!obj || !isObjectEditable(obj)) return
  const activeCtx = getActiveAnimationAndSample()
  const eff = effectiveTransformAt(obj, activeCtx?.sampled ?? null)
  const arr = [...eff[field]] as Vec3
  arr[axis] = value
  const nextLocal: LocalTransformTuple =
    field === 'position'
      ? { position: arr, rotation: eff.rotation, scale: eff.scale }
      : { position: eff.position, rotation: eff.rotation, scale: arr }
  sceneApi.transaction(`修改 ${obj.name} 变换`, () => {
    commitLocalTransformRespectingAnimation(obj, nextLocal, activeCtx)
  })
}

/** 单个对象欧拉角旋转写入（度，[绕X°, 绕Y°(水平), 绕Z°]，YXZ 顺序，走命令栈可撤销） */
export function patchTransformRotation(id: string, axis: 0 | 1 | 2, degValue: number): void {
  if (!Number.isFinite(degValue)) return
  const obj = sceneApi.getObject(id as ObjectId)
  if (!obj || !isObjectEditable(obj)) return
  const activeCtx = getActiveAnimationAndSample()
  const eff = effectiveTransformAt(obj, activeCtx?.sampled ?? null)
  const euler = quatToEulerDeg(eff.rotation)
  euler[axis] = degValue
  const nextLocal: LocalTransformTuple = {
    position: eff.position,
    rotation: eulerDegToQuat(euler),
    scale: eff.scale,
  }
  sceneApi.transaction(`旋转 ${obj.name}`, () => {
    commitLocalTransformRespectingAnimation(obj, nextLocal, activeCtx)
  })
}

/**
 * 拖动 3D 摄像机机身、旋转机身或拖拽焦点球结束写回（直接更新 Camera 的 position / target，支持 Ctrl+Z 撤销）。
 */
export function commitCameraPose(id: string, patch: { position?: Vec3; target?: Vec3 }): boolean {
  const obj = sceneApi.getObject(id as ObjectId)
  if (!obj || !isObjectEditable(obj) || obj.kind !== 'camera' || !obj.cameraId) return false
  const cam = sceneApi.getCamera(obj.cameraId)
  if (!cam) return false
  const nextPos = patch.position ?? cam.position
  const nextTarget = patch.target ?? cam.target
  if (
    !nextPos.every((v) => Number.isFinite(v)) ||
    !nextTarget.every((v) => Number.isFinite(v))
  ) {
    return false
  }
  const dist = Math.hypot(
    nextTarget[0] - nextPos[0],
    nextTarget[1] - nextPos[1],
    nextTarget[2] - nextPos[2],
  )
  if (dist < 0.05) return false
  try {
    sceneApi.updateCamera(obj.cameraId, {
      ...(patch.position ? { position: [...patch.position] as Vec3 } : {}),
      ...(patch.target ? { target: [...patch.target] as Vec3 } : {}),
    })
    return true
  } catch {
    return false
  }
}

/**
 * 变换手柄拖完写回：手柄交的是世界矩阵，这里换算成父级局部变换。
 * 若对象正在动画关键帧上或剪辑台自动K帧开启，会自动写入当前播放头关键帧，松手绝不回弹！
 */
export function commitObjectWorldTransform(id: string, world: Mat4): boolean {
  const obj = sceneApi.getObject(id as ObjectId)
  if (!obj || !isObjectEditable(obj)) return false
  // 拖动 3D 摄像机标示时，直接把新位置写回 Camera 记录（保持朝向 target，视锥实时联动）
  if (obj.kind === 'camera' && obj.cameraId) {
    try {
      const nextPos: Vec3 = [world[12], world[13], world[14]]
      sceneApi.updateCamera(obj.cameraId, { position: nextPos })
      return true
    } catch {
      return false
    }
  }
  // 拖动三维文字指示时，同步更新落点 anchor 与 transform.position
  if (obj.kind === 'annotation' && readStoredTextIndicator(obj)) {
    try {
      const nextPos: Vec3 = [world[12], world[13], world[14]]
      updateTextIndicator(id, { anchor: nextPos })
      return true
    } catch {
      return false
    }
  }
  const activeCtx = getActiveAnimationAndSample()
  const parentWorld = obj.parentId ? effectiveWorldMatrixAt(obj.parentId, activeCtx?.sampled ?? null) : null
  try {
    const nextLocal = worldToLocalTransform(world, parentWorld)
    let res: { mode: 'static' | 'keyframe' | 'autoSeeded'; time: number } = { mode: 'static', time: 0 }
    if (activeCtx && (objectHasTransformKeyframes(activeCtx.anim, obj.id) || (sceneTimelineExpanded && sceneAutoKeyframe && currentTime > 0.05))) {
      sceneApi.transaction(`记录 ${obj.name} 动作关键帧`, () => {
        res = commitLocalTransformRespectingAnimation(obj, nextLocal, activeCtx)
      })
    } else {
      res = commitLocalTransformRespectingAnimation(obj, nextLocal, activeCtx)
    }
    if (res.mode === 'autoSeeded') {
      lastTransformAnimFeedback = `已自动生成「${obj.name}」运动（0:00.0 → ${res.time.toFixed(1)}s），点播放立即预览！`
    } else if (res.mode === 'keyframe') {
      lastTransformAnimFeedback = `已更新「${obj.name}」在 ${res.time.toFixed(1)}s 的动作关键点。`
    }
    return true
  } catch {
    return false
  }
}

/**
 * 多选整体拖拽手柄结束写回：按世界增量矩阵 delta（nextWorld = delta * origWorld）
 * 一次性在单事务内更新全部可编辑选中对象（支持整机装配体与自动关键帧，绝不回弹，Ctrl+Z 一步撤销）。
 */
export function commitObjectsWorldDelta(
  objectIds: readonly string[],
  deltaMatrix: Mat4,
  tool: 'move' | 'rotate' | 'scale' | 'select' = 'move'
): number {
  const topIds = filterTopLevelIds(objectIds)
  const targets = topIds
    .map((id) => sceneApi.getObject(id))
    .filter((o): o is SceneObject => Boolean(o && isObjectEditable(o)))
  if (!targets.length) return 0

  const actionLabel = tool === 'rotate' ? '旋转' : tool === 'scale' ? '缩放' : '移动'
  const activeCtx = getActiveAnimationAndSample()
  let updated = 0
  let keyframedCount = 0
  let autoSeededCount = 0

  sceneApi.transaction(`批量${actionLabel} ${targets.length} 个对象`, () => {
    for (const obj of targets) {
      if (obj.kind === 'camera' && obj.cameraId) {
        if (tool !== 'move') continue
        const cam = sceneApi.getCamera(obj.cameraId)
        if (!cam) continue
        const dx = deltaMatrix[12]
        const dy = deltaMatrix[13]
        const dz = deltaMatrix[14]
        sceneApi.updateCamera(obj.cameraId, {
          position: [cam.position[0] + dx, cam.position[1] + dy, cam.position[2] + dz],
        })
        updated++
        continue
      }
      const origWorld = effectiveWorldMatrixAt(obj.id, activeCtx?.sampled ?? null)
      const nextWorld = applyWorldDeltaMatrix(origWorld, deltaMatrix)
      const parentWorld = obj.parentId ? effectiveWorldMatrixAt(obj.parentId, activeCtx?.sampled ?? null) : null
      try {
        const nextLocal = worldToLocalTransform(nextWorld, parentWorld)
        const res = commitLocalTransformRespectingAnimation(obj, nextLocal, activeCtx)
        if (res.mode === 'keyframe') keyframedCount++
        else if (res.mode === 'autoSeeded') autoSeededCount++
        updated++
      } catch {
        /* 父级变换不可逆时跳过该对象 */
      }
    }
  })

  if (updated > 0) {
    const tLabel = (Math.round(clampNumber(currentTime, 0, activeCtx?.anim.duration ?? 60) * 10) / 10).toFixed(1)
    if (autoSeededCount > 0) {
      lastTransformAnimFeedback =
        targets.length === 1
          ? `已自动生成「${targets[0]!.name}」运动（0:00.0 → ${tLabel}s），点播放立即预览！`
          : `已为 ${autoSeededCount} 个构件自动生成 ${tLabel}s 运动动画！`
    } else if (keyframedCount > 0) {
      lastTransformAnimFeedback =
        targets.length === 1
          ? `已更新「${targets[0]!.name}」在 ${tLabel}s 的动作关键点。`
          : `已更新 ${keyframedCount} 个构件在 ${tLabel}s 的动作关键点。`
    }
  }

  return updated
}

/**
 * 「点哪移哪」表面落位：把当前选中的构件 / 整体模型 / 机位 / 文字指示一次性搬到点击的三维点，
 * 网格与整体模型默认底面中心精准贴合目标点（单事务写入，Ctrl+Z 一步撤销）。
 */
export function placeObjectsAtWorldPoint(
  objectIds: readonly string[],
  targetPoint: Vec3,
  selectionBox: { min: Vec3; max: Vec3; center: Vec3 } | null
): number {
  const topIds = filterTopLevelIds(objectIds)
  const targets = topIds
    .map((id) => sceneApi.getObject(id))
    .filter((o): o is SceneObject => Boolean(o && isObjectEditable(o)))
  if (!targets.length) return 0

  // 单选机位：把机身放到目标点上方 1.8m 人眼/机位高度，并保持原有视线方向
  if (targets.length === 1 && targets[0]!.kind === 'camera' && targets[0]!.cameraId) {
    const cam = sceneApi.getCamera(targets[0]!.cameraId)
    if (!cam) return 0
    const nextPos: Vec3 = [targetPoint[0], targetPoint[1] + 1.8, targetPoint[2]]
    const dx = nextPos[0] - cam.position[0]
    const dy = nextPos[1] - cam.position[1]
    const dz = nextPos[2] - cam.position[2]
    sceneApi.updateCamera(targets[0]!.cameraId, {
      position: nextPos,
      target: [cam.target[0] + dx, cam.target[1] + dy, cam.target[2] + dz],
    })
    return 1
  }

  // 单选三维文字指示：直接把锚点搬到目标点
  if (targets.length === 1 && targets[0]!.kind === 'annotation' && readStoredTextIndicator(targets[0]!)) {
    updateTextIndicator(targets[0]!.id as string, { anchor: targetPoint })
    return 1
  }

  const anchor: Vec3 = selectionBox
    ? [selectionBox.center[0], selectionBox.min[1], selectionBox.center[2]]
    : (computeObjectsWorldCenter(targets.map((o) => o.id)) ?? [0, 0, 0])
  const deltaVec: Vec3 = [
    targetPoint[0] - anchor[0],
    targetPoint[1] - anchor[1],
    targetPoint[2] - anchor[2],
  ]
  const deltaMat: Mat4 = [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    deltaVec[0], deltaVec[1], deltaVec[2], 1,
  ]
  return commitObjectsWorldDelta(
    targets.map((o) => o.id as string),
    deltaMat,
    'move'
  )
}

/** 方向键精确微调：沿世界位移向量批量平移当前选中对象 */
export function nudgeSelectedObjects(objectIds: readonly string[], delta: Vec3): number {
  if (Math.abs(delta[0]) < 1e-8 && Math.abs(delta[1]) < 1e-8 && Math.abs(delta[2]) < 1e-8) return 0
  const deltaMat: Mat4 = [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    delta[0], delta[1], delta[2], 1,
  ]
  return commitObjectsWorldDelta(objectIds, deltaMat, 'move')
}

/**
 * 属性面板多选批量变换：
 * - aroundGroupCenter = true（默认）：绕所有选中构件的联合包围盒中心整体移动 / 旋转 / 缩放；
 * - aroundGroupCenter = false：每个构件各自绕自身中心原地旋转 / 缩放（平移等价）。
 * 单事务写入，Ctrl+Z 一步撤销。
 */
export function applyBatchTransformDelta(
  objectIds: readonly string[],
  opts: {
    translation?: Vec3
    rotationEulerDeg?: Vec3
    scale?: Vec3
    aroundGroupCenter?: boolean
  }
): number {
  const topIds = filterTopLevelIds(objectIds)
  const targets = topIds
    .map((id) => sceneApi.getObject(id))
    .filter((o): o is SceneObject => Boolean(o && isObjectEditable(o)))
  if (!targets.length) return 0

  const tx = opts.translation?.[0] ?? 0
  const ty = opts.translation?.[1] ?? 0
  const tz = opts.translation?.[2] ?? 0
  const rx = opts.rotationEulerDeg?.[0] ?? 0
  const ry = opts.rotationEulerDeg?.[1] ?? 0
  const rz = opts.rotationEulerDeg?.[2] ?? 0
  const sx = opts.scale?.[0] ?? 1
  const sy = opts.scale?.[1] ?? 1
  const sz = opts.scale?.[2] ?? 1

  const hasRot = Math.abs(rx) > 1e-6 || Math.abs(ry) > 1e-6 || Math.abs(rz) > 1e-6
  const hasScale = Math.abs(sx - 1) > 1e-6 || Math.abs(sy - 1) > 1e-6 || Math.abs(sz - 1) > 1e-6
  const hasTrans = Math.abs(tx) > 1e-6 || Math.abs(ty) > 1e-6 || Math.abs(tz) > 1e-6
  if (!hasRot && !hasScale && !hasTrans) return 0

  const tool: 'move' | 'rotate' | 'scale' = hasRot ? 'rotate' : hasScale ? 'scale' : 'move'
  const aroundGroupCenter = opts.aroundGroupCenter !== false

  if (aroundGroupCenter || (!hasRot && !hasScale)) {
    const pivot = computeObjectsWorldCenter(targets.map((o) => o.id)) ?? [0, 0, 0]
    const delta = composePivotDeltaMatrix(pivot, {
      translation: [tx, ty, tz],
      rotationEulerDeg: [rx, ry, rz],
      scale: [sx, sy, sz],
    })
    return commitObjectsWorldDelta(
      targets.map((o) => o.id as string),
      delta,
      tool
    )
  }

  // 各自原地旋转 / 缩放
  const actionLabel = hasRot ? '原地旋转' : '原地缩放'
  let updated = 0
  sceneApi.transaction(`批量${actionLabel} ${targets.length} 个对象`, () => {
    for (const obj of targets) {
      if (obj.kind === 'camera' && obj.cameraId) {
        if (hasTrans) {
          const cam = sceneApi.getCamera(obj.cameraId)
          if (cam) {
            sceneApi.updateCamera(obj.cameraId, {
              position: [cam.position[0] + tx, cam.position[1] + ty, cam.position[2] + tz],
            })
            updated++
          }
        }
        continue
      }
      const selfCenter = worldCenterOfObject(obj.id)
      const delta = composePivotDeltaMatrix(selfCenter, {
        translation: [tx, ty, tz],
        rotationEulerDeg: [rx, ry, rz],
        scale: [sx, sy, sz],
      })
      const origWorld = sceneApi.getWorldMatrix(obj.id)
      const nextWorld = applyWorldDeltaMatrix(origWorld, delta)
      const parentWorld = obj.parentId ? sceneApi.getWorldMatrix(obj.parentId) : null
      try {
        sceneApi.updateObject(obj.id, { transform: worldToLocalTransform(nextWorld, parentWorld) })
        updated++
      } catch {
        /* 跳过不可逆父级 */
      }
    }
  })
  return updated
}

export function toggleField(id: string, field: 'visible' | 'locked'): void {
  const obj = sceneApi.getObject(id as ObjectId)
  if (!obj) return
  if (field === 'visible') sceneApi.updateObject(id as ObjectId, { visible: !obj.visible })
  else sceneApi.updateObject(id as ObjectId, { locked: !obj.locked })
}

/* ---------------- 对象管理（W4 / C2） ---------------- */

export interface LibraryComponent {
  label: string
  kind: ComponentKind
  params: Record<string, number>
}

/** 左列构件库的默认参数：必须满足 component-lib 的 need() 校验 */
export const LIBRARY_COMPONENTS: LibraryComponent[] = [
  { label: '立方体', kind: 'box', params: { width: 3, height: 3, depth: 3 } },
  { label: '圆柱', kind: 'cylinder', params: { radius: 1.5, height: 5 } },
  { label: '钻孔灌注桩', kind: 'pile', params: { diameter: 1.5, length: 20 } },
  { label: '承台', kind: 'pileCap', params: { width: 6, height: 2, depth: 6 } },
  { label: '墩身', kind: 'pierShaft', params: { width: 2.4, height: 8, depth: 2 } },
  { label: '预制箱梁', kind: 'boxGirder', params: { length: 25, width: 8, height: 1.8 } },
  { label: '龙门吊', kind: 'gantryCrane', params: { span: 30, height: 18, length: 8 } },
  { label: '围挡', kind: 'siteFence', params: { length: 30, height: 2.5, thickness: 0.1 } },
]

export interface ComponentCatalogItem extends LibraryComponent {
  group: string
}

/**
 * 菜单「参数化构件…」的完整目录：36 类可入库构件（prism 的参数是点数组，
 * 不属于 ComponentParamValue，暂不做成场景对象）。
 */
export const COMPONENT_CATALOG: ComponentCatalogItem[] = [
  { group: '基础体', label: '立方体', kind: 'box', params: { width: 3, height: 3, depth: 3 } },
  { group: '基础体', label: '圆柱', kind: 'cylinder', params: { radius: 1.5, height: 5 } },
  { group: '基础体', label: '圆锥', kind: 'cone', params: { radius: 1.5, height: 5 } },
  { group: '基础体', label: '球', kind: 'sphere', params: { radius: 1.5 } },
  { group: '基础体', label: '胶囊', kind: 'capsule', params: { radius: 0.8, height: 3 } },
  { group: '基础体', label: '圆环', kind: 'torus', params: { radius: 2, tube: 0.3 } },
  { group: '基础体', label: '平面', kind: 'plane', params: { width: 6, depth: 6 } },
  { group: '基础体', label: '圆盘', kind: 'disc', params: { radius: 2 } },
  { group: '基础体', label: '楔形', kind: 'wedge', params: { width: 3, height: 2, depth: 4 } },
  { group: '基础体', label: '棱锥', kind: 'pyramid', params: { width: 3, height: 3, depth: 3 } },
  { group: '基础体', label: '管件', kind: 'tube', params: { radius: 1, innerRadius: 0.6, height: 3 } },

  { group: '桥梁下部', label: '钻孔灌注桩', kind: 'pile', params: { diameter: 1.5, length: 20 } },
  { group: '桥梁下部', label: '承台', kind: 'pileCap', params: { width: 6, height: 2, depth: 6 } },
  { group: '桥梁下部', label: '墩身', kind: 'pierShaft', params: { width: 2.4, height: 8, depth: 2 } },
  { group: '桥梁下部', label: '墩帽', kind: 'pierCap', params: { width: 8, height: 1.5, depth: 2, overhang: 0.18 } },
  { group: '桥梁下部', label: '桥台', kind: 'abutment', params: { width: 10, height: 8, depth: 4 } },
  { group: '桥梁下部', label: '扩大基础', kind: 'footing', params: { width: 6, height: 2, depth: 6 } },
  { group: '桥梁下部', label: '支座', kind: 'bearing', params: { width: 0.4, height: 0.2, depth: 0.4 } },

  { group: '桥梁上部', label: '预制箱梁', kind: 'boxGirder', params: { length: 25, width: 8, height: 1.8 } },
  { group: '桥梁上部', label: 'T 梁', kind: 'tGirder', params: { length: 25, width: 2.4, height: 2.2 } },
  { group: '桥梁上部', label: '桥面板', kind: 'slab', params: { length: 25, width: 8, thickness: 0.25 } },
  { group: '桥梁上部', label: '桥面铺装', kind: 'deckPavement', params: { length: 25, width: 8, thickness: 0.2 } },
  { group: '桥梁上部', label: '伸缩缝', kind: 'expansionJoint', params: { length: 8, width: 0.6, height: 0.3 } },

  { group: '附属与现场', label: '防撞护栏', kind: 'parapet', params: { length: 25, height: 1.1, thickness: 0.35 } },
  { group: '附属与现场', label: '挡土墙', kind: 'retainingWall', params: { length: 20, height: 6, baseWidth: 3, topWidth: 1 } },
  { group: '附属与现场', label: '边坡', kind: 'slope', params: { length: 20, height: 5, run: 4 } },
  { group: '附属与现场', label: '排水沟', kind: 'drainage', params: { length: 50, width: 0.6, depth: 0.8 } },
  { group: '附属与现场', label: '涵洞', kind: 'culvert', params: { length: 30, width: 4, height: 3 } },
  { group: '附属与现场', label: '围挡', kind: 'siteFence', params: { length: 30, height: 2.5, thickness: 0.1 } },
  { group: '附属与现场', label: '临时板房', kind: 'siteOffice', params: { length: 20, width: 6, height: 3 } },
  { group: '附属与现场', label: '施工便道', kind: 'temporaryRoad', params: { length: 140, width: 6, thickness: 0.15 } },
  { group: '附属与现场', label: '龙门吊', kind: 'gantryCrane', params: { span: 30, height: 18, length: 8 } },
  { group: '附属与现场', label: '架桥机', kind: 'launchingGantry', params: { length: 46, width: 12, height: 18 } },
  { group: '附属与现场', label: '方柱', kind: 'column', params: { width: 2, height: 4, depth: 2 } },
  { group: '附属与现场', label: '墙', kind: 'wall', params: { length: 10, height: 3, thickness: 0.4 } },
  { group: '附属与现场', label: '梁', kind: 'beam', params: { length: 6, width: 0.5, height: 0.3 } },
]

function ensureSemanticMaterial(kind: ComponentKind, fallbackId?: MaterialId | null): MaterialId | undefined {
  const map: Partial<Record<ComponentKind, { name: string; baseColor: [number, number, number]; roughness: number; metalness: number }>> = {
    siteFence: { name: '施工围栏波纹彩钢', baseColor: [0.95, 0.96, 0.98], roughness: 0.55, metalness: 0.25 },
    siteOffice: { name: '活动板房彩钢立面', baseColor: [0.92, 0.94, 0.97], roughness: 0.52, metalness: 0.18 },
    temporaryRoad: { name: '施工便道沥青路面', baseColor: [0.36, 0.38, 0.41], roughness: 0.9, metalness: 0.04 },
    gantryCrane: { name: '龙门吊工程红钢构', baseColor: [0.84, 0.22, 0.18], roughness: 0.42, metalness: 0.55 },
    launchingGantry: { name: '架桥机工程红钢构', baseColor: [0.84, 0.22, 0.18], roughness: 0.42, metalness: 0.55 },
    deckPavement: { name: '桥面沥青铺装', baseColor: [0.32, 0.34, 0.37], roughness: 0.88, metalness: 0.05 },
  }
  const spec = map[kind]
  if (!spec) return fallbackId ?? undefined
  const existing = Object.values(sceneApi.getDocument().materials).find((m) => m.name === spec.name)
  if (existing) return existing.id
  return sceneApi.createMaterial({
    name: spec.name,
    baseColor: spec.baseColor,
    roughness: spec.roughness,
    metalness: spec.metalness,
    opacity: 1,
    doubleSided: false,
  })
}

/** 新建一个参数化构件：地上构件严格贴地置于 Y = 0 平面（与地板画布共面），地下桩基桩顶齐 0 */
export function addComponent(kind: ComponentKind, params: Record<string, number>, label: string): string {
  const doc = sceneApi.getDocument()
  const same = Object.values(doc.objects).filter((o) => o.component?.kind === kind).length
  const bounds = sceneBounds()
  const cx = bounds ? (bounds.min[0] + bounds.max[0]) / 2 : 0
  const cz = bounds ? (bounds.min[2] + bounds.max[2]) / 2 : 0
  // 桩基向下延伸，桩顶齐 Y=0；其余所有结构与临建构件底面严格落于 Y=0
  const spawnY = kind === 'pile' ? -Math.max(1, params.length ?? 12) : 0
  const matId = ensureSemanticMaterial(kind, doc.settings.defaultMaterialId)
  const id = sceneApi.createObject({
    name: `${label}${same + 1}`,
    kind: 'mesh',
    component: { kind, params },
    ...(matId ? { materialId: matId } : {}),
    transform: { position: [cx + 10 + (same % 5) * 3, spawnY, cz + (Math.floor(same / 5) % 4) * 4] },
  })
  return id as string
}

export function duplicateObject(id: string): string | null {
  const ids = sceneApi.duplicateObject(id as ObjectId, { deep: true, offset: [3, 0, 3] })
  return ids.length ? (ids[0] as string) : null
}

/** 批量复制多个选中对象（自动过滤已被父级包含的后代，单事务可 Ctrl+Z 撤销），返回新建根对象 ID 列表 */
export function duplicateObjectsBatch(objectIds: readonly string[], offset: Vec3 = [3, 0, 3]): string[] {
  const topIds = filterTopLevelIds(objectIds)
  if (!topIds.length) return []
  const created: string[] = []
  sceneApi.transaction(`复制 ${topIds.length} 个对象`, () => {
    for (const id of topIds) {
      const ids = sceneApi.duplicateObject(id, { deep: true, offset })
      if (ids[0]) created.push(ids[0] as string)
    }
  })
  return created
}

export function deleteObject(id: string): void {
  sceneApi.deleteObject(id as ObjectId)
}

/** 全部显示：一次事务，撤销能一把回到原来的显隐状态 */
export function showAllObjects(): number {
  const hidden = sceneApi.listObjects({ visibleOnly: false }).filter((o) => !o.visible)
  if (!hidden.length) return 0
  sceneApi.transaction('全部显示', () => {
    for (const o of hidden) sceneApi.updateObject(o.id as ObjectId, { visible: true })
  })
  return hidden.length
}

export function reparentObject(id: string, newParentId: string | null): void {
  const targetParent = newParentId ? sceneApi.getObject(newParentId as ObjectId) : null
  const safeParentId =
    targetParent && isWholeModelGroup(targetParent)
      ? targetParent.parentId
      : newParentId
        ? (newParentId as ObjectId)
        : null
  sceneApi.reparent(id as ObjectId, safeParentId)
}

export interface AutoCategorizeResult {
  movedCount: number
  groupCount: number
  createdGroups: number
}

/**
 * 一键自动归类整理：将根目录散落的对象（施工机械、临时便道、机位、灯光、文字指示、高亮区域、零散构件）
 * 按工程专业语义归入对应分类编组（复用同名根组，不破坏已有桥梁编组），单事务支持 Ctrl+Z 撤销。
 */
export function autoCategorizeSceneObjects(): AutoCategorizeResult {
  const moves = planAutoGroupLooseRootNodes(buildNodes(), buildRootIds())
  if (moves.length === 0) {
    return { movedCount: 0, groupCount: 0, createdGroups: 0 }
  }

  const doc = getCachedDoc()
  const existingGroupByCat = new Map<OutlineCategoryId, ObjectId>()
  const existingGroupByName = new Map<string, ObjectId>()
  for (const rid of doc.rootIds) {
    const o = doc.objects[rid]
    if (!o || o.kind !== 'group' || isWholeModelGroup(o) || isGeoMetaHostObject(o)) continue
    const catId = o.userData?.autoCategoryId
    if (typeof catId === 'string') existingGroupByCat.set(catId as OutlineCategoryId, o.id)
    existingGroupByName.set(o.name, o.id)
  }

  let movedCount = 0
  let createdGroups = 0
  const touchedGroups = new Set<string>()

  sceneApi.transaction('场景大纲自动归类', () => {
    const catGroups = new Map<OutlineCategoryId, ObjectId>()
    for (const move of moves) {
      let gid = catGroups.get(move.categoryId)
      if (!gid) {
        gid = existingGroupByCat.get(move.categoryId) ?? existingGroupByName.get(move.categoryLabel)
        if (!gid) {
          gid = sceneApi.createObject({
            name: move.categoryLabel,
            kind: 'group',
            tags: ['自动归类'],
            userData: { autoCategoryId: move.categoryId },
          })
          createdGroups++
        }
        catGroups.set(move.categoryId, gid)
      }
      sceneApi.reparent(move.objectId as ObjectId, gid)
      movedCount++
      touchedGroups.add(gid as string)
    }
  })

  return { movedCount, groupCount: touchedGroups.size, createdGroups }
}

/* ---------------- 材质（W4 / C4） ---------------- */

export function defaultMaterialId(): string | null {
  const doc = sceneApi.getDocument()
  const preferred = doc.settings.defaultMaterialId as string | undefined
  if (preferred && doc.materials[preferred]) return preferred
  return Object.keys(doc.materials)[0] ?? null
}

export function materialIdOfObject(objectId: string): string | null {
  const doc = sceneApi.getDocument()
  const obj = doc.objects[objectId]
  if (!obj) return null
  const explicit = obj.materialId as string | undefined
  if (explicit && doc.materials[explicit]) return explicit
  return defaultMaterialId()
}

/** 材质视图：带「多少网格在用」统计，供右侧材质面板（O(N+M) 单遍统计） */
export function listMaterialViews(): MaterialView[] {
  const doc = getCachedDoc()
  const defId = doc.settings.defaultMaterialId
  const countByMat = new Map<string, number>()
  const objs = doc.objects
  for (const id in objs) {
    if (!Object.prototype.hasOwnProperty.call(objs, id)) continue
    const o = objs[id]!
    if (o.kind !== 'mesh') continue
    const mid = (o.materialId ?? defId) as string | undefined
    if (mid) countByMat.set(mid, (countByMat.get(mid) ?? 0) + 1)
  }
  return Object.values(doc.materials).map((m) => ({
    id: m.id as string,
    name: m.name,
    preset: m.preset,
    baseColor: [...m.baseColor] as Vec3,
    roughness: m.roughness,
    metalness: m.metalness,
    opacity: m.opacity,
    doubleSided: m.doubleSided,
    textureScale: m.textureScale,
    usedBy: countByMat.get(m.id as string) ?? 0,
  }))
}

export function patchMaterial(id: string, patch: MaterialPatchView): void {
  sceneApi.updateMaterial(id as MaterialId, patch as MaterialPatch)
}

export function createMaterial(name: string): string {
  return sceneApi.createMaterial({ name, preset: 'custom' }) as string
}

export function deleteMaterial(id: string): void {
  sceneApi.deleteMaterial(id as MaterialId)
}

export function assignMaterialToObject(objectId: string, materialId: string | null): void {
  const obj = sceneApi.getObject(objectId as ObjectId)
  if (obj && isWholeModelGroup(obj)) {
    assignMaterialToObjects([objectId], materialId)
    return
  }
  sceneApi.assignMaterial([objectId as ObjectId], materialId ? (materialId as MaterialId) : null)
}

/** 批量将材质指定给全部选中的网格（自动展开所选分组/整体模型的子网格，跳过锁定对象与锁定图层） */
export function assignMaterialToObjects(objectIds: readonly string[], materialId: string | null): number {
  const meshIds = new Set<ObjectId>()
  const collect = (id: ObjectId): void => {
    const obj = sceneApi.getObject(id)
    if (!obj || !isObjectEditable(obj)) return
    if (obj.kind === 'mesh') {
      meshIds.add(obj.id)
      return
    }
    for (const childId of obj.children) collect(childId)
  }
  for (const id of objectIds) collect(id as ObjectId)
  if (!meshIds.size) return 0
  sceneApi.assignMaterial(Array.from(meshIds), materialId ? (materialId as MaterialId) : null)
  return meshIds.size
}

/* ---------------- 相机、灯光与氛围（W5 / C5） ---------------- */

const CAMERA_PRESET_DEFS: Array<{ id: string; label: string; dir: V3; fov: number; orthoHeight: number }> = [
  { id: 'overview', label: '全场鸟瞰', dir: [1, 0.55, 1], fov: 38, orthoHeight: 80 },
  { id: 'front', label: '正面', dir: [0.12, 0.18, 1], fov: 38, orthoHeight: 70 },
  { id: 'side', label: '侧面', dir: [1, 0.18, 0.12], fov: 38, orthoHeight: 70 },
  { id: 'top', label: '俯视', dir: [0.001, 1, 0.001], fov: 42, orthoHeight: 90 },
  { id: 'low', label: '低角度', dir: [1, 0.08, 1], fov: 48, orthoHeight: 70 },
  { id: 'back', label: '背面', dir: [-1, 0.32, -1], fov: 38, orthoHeight: 80 },
]

export function cameraPresetViews(): CameraPresetView[] {
  return CAMERA_PRESET_DEFS.map((p) => ({ id: p.id, label: p.label }))
}

function cameraIdForObject(objectId: string): CameraId | null {
  const obj = sceneApi.getObject(objectId as ObjectId)
  return obj?.cameraId ?? null
}

/** 读选中机位对应的 Camera 记录；不是机位返回 null */
export function cameraDataOf(objectId: string): CameraViewData | null {
  const cameraId = cameraIdForObject(objectId)
  if (!cameraId) return null
  const cam = sceneApi.getCamera(cameraId)
  if (!cam) return null
  return {
    id: cam.id as string,
    name: cam.name,
    projection: cam.projection,
    position: [...cam.position] as Vec3,
    target: [...cam.target] as Vec3,
    fov: cam.fov,
    orthoHeight: cam.orthoHeight,
    near: cam.near,
    far: cam.far,
  }
}

export function patchCameraOf(objectId: string, patch: CameraPatchView): void {
  const cameraId = cameraIdForObject(objectId)
  if (!cameraId) return
  sceneApi.updateCamera(cameraId, patch as Partial<Camera>)
}

/** 机位预设按当前场景包围盒自动取景，不依赖轨道相机当前状态 */
export function applyCameraPreset(objectId: string, presetId: string): void {
  const cameraId = cameraIdForObject(objectId)
  const preset = CAMERA_PRESET_DEFS.find((p) => p.id === presetId)
  if (!cameraId || !preset) return
  const current = sceneApi.getCamera(cameraId)
  const view = fitView(preset.dir, preset.fov)
  sceneApi.updateCamera(cameraId, {
    projection: current?.projection ?? 'perspective',
    position: [...view.position] as Vec3,
    target: [...view.target] as Vec3,
    fov: preset.fov,
    orthoHeight: preset.orthoHeight,
  })
}

/** 新建机位：优先采用当前视口所见视角（所见即所得），未传视角时退回默认取景 */
export function addCamera(fromView?: CameraView | null, customName?: string): string | null {
  const doc = sceneApi.getDocument()
  const view = fromView ?? fitView(CAMERA_PRESET_DEFS[0].dir, 38)
  const name = customName?.trim() || `机位${Object.keys(doc.cameras).length + 1}`
  const cameraId = sceneApi.createCamera({
    name,
    position: [
      Math.round(view.position[0] * 1000) / 1000,
      Math.round(view.position[1] * 1000) / 1000,
      Math.round(view.position[2] * 1000) / 1000,
    ],
    target: [
      Math.round(view.target[0] * 1000) / 1000,
      Math.round(view.target[1] * 1000) / 1000,
      Math.round(view.target[2] * 1000) / 1000,
    ],
    fov: Math.round(view.fov * 10) / 10,
    projection: view.projection,
    orthoHeight: view.orthoHeight,
  })
  const obj = Object.values(sceneApi.getDocument().objects).find((o) => o.cameraId === cameraId)
  return obj ? (obj.id as string) : null
}

function lightIdForObject(objectId: string): LightId | null {
  const obj = sceneApi.getObject(objectId as ObjectId)
  return obj?.lightId ?? null
}

export function lightDataOf(objectId: string): LightViewData | null {
  const lightId = lightIdForObject(objectId)
  if (!lightId) return null
  const light = sceneApi.getLight(lightId)
  if (!light) return null
  return {
    id: light.id as string,
    name: light.name,
    kind: light.kind,
    color: [...light.color] as Vec3,
    intensity: light.intensity,
    position: [...light.position] as Vec3,
    target: [...light.target] as Vec3,
    ...(light.range !== undefined ? { range: light.range } : {}),
    ...(light.groundColor ? { groundColor: [...light.groundColor] as Vec3 } : {}),
    castShadow: light.castShadow,
  }
}

export function patchLightOf(objectId: string, patch: LightPatchView): void {
  const lightId = lightIdForObject(objectId)
  if (!lightId) return
  sceneApi.updateLight(lightId, patch as Partial<Light>)
}

/** 新建默认平行光，位置取场景中心斜上方；类型可在灯光面板再切 */
export function addLight(): string | null {
  const doc = sceneApi.getDocument()
  const bounds = sceneBounds()
  const center: Vec3 = bounds
    ? [(bounds.min[0] + bounds.max[0]) / 2, (bounds.min[1] + bounds.max[1]) / 2, (bounds.min[2] + bounds.max[2]) / 2]
    : [0, 5, 0]
  const name = `灯光${Object.keys(doc.lights).length + 1}`
  const lightId = sceneApi.createLight({
    name,
    kind: 'directional',
    color: [1, 0.95, 0.88],
    intensity: 2.2,
    position: [center[0] + 70, center[1] + 90, center[2] + 55],
    target: center,
    castShadow: true,
  })
  const obj = Object.values(sceneApi.getDocument().objects).find((o) => o.lightId === lightId)
  return obj ? (obj.id as string) : null
}

/* ---------------- 时间轴 / C6（关键帧、轨道、标记） ---------------- */

function targetKindOf(obj: SceneObject | undefined): TimelineTargetKind {
  if (obj?.kind === 'camera') return 'camera'
  if (obj?.kind === 'light') return 'light'
  if (obj?.kind === 'mesh') return 'mesh'
  return 'group'
}

/** 动画切换器用的摘要，按文档顺序 */
export function listAnimationOptions(): AnimationOptionView[] {
  return sceneApi.listAnimations().map((anim) => ({
    id: anim.id as string,
    name: anim.name,
    duration: anim.duration,
    loop: anim.loop,
    keyframeCount: anim.keyframes.length,
    markerCount: anim.markers?.length ?? 0,
  }))
}

/** 给轨道视图用的只读快照；采样仍在 A 线 */
export function timelineViewOf(animationId: string | null): TimelineAnimationView | null {
  if (!animationId) return null
  const anim = sceneApi.getAnimation(animationId as AnimationId)
  if (!anim) return null
  const doc = sceneApi.getDocument()
  const keyframes: TimelineKeyframeView[] = anim.keyframes.map((kf) => {
    const obj = doc.objects[kf.targetId]
    const kind = targetKindOf(obj)
    return {
      id: kf.id,
      time: kf.time,
      targetId: kf.targetId as string,
      targetName: obj?.name ?? (kf.targetId as string),
      targetKind: kind,
      path: kf.path,
      pathLabel: PATH_LABEL[kf.path],
      value: kf.value,
      easing: kf.easing,
      ...(kf.bezier ? { bezier: [...kf.bezier] as [number, number, number, number] } : {}),
    }
  })
  const trackMap = new Map<string, TimelineTrackView>()
  for (const kf of keyframes) {
    const key = `${kf.targetId}::${kf.path}`
    const track = trackMap.get(key) ?? {
      key,
      targetId: kf.targetId,
      targetName: kf.targetName,
      targetKind: kf.targetKind,
      path: kf.path,
      pathLabel: kf.pathLabel,
      keys: [],
    }
    track.keys.push(kf)
    trackMap.set(key, track)
  }
  const tracks = [...trackMap.values()]
    .map((track) => ({ ...track, keys: [...track.keys].sort((a, b) => a.time - b.time) }))
    .sort((a, b) => a.targetName.localeCompare(b.targetName, 'zh-Hans-CN') || a.path.localeCompare(b.path))
  return {
    id: anim.id as string,
    name: anim.name,
    duration: anim.duration,
    loop: anim.loop,
    keyframes: [...keyframes].sort((a, b) => a.time - b.time),
    tracks,
    markers: [...(anim.markers ?? [])]
      .map((m) => ({ id: m.id, time: m.time, label: m.label, color: m.color ?? '#E60012' }))
      .sort((a, b) => a.time - b.time),
  }
}

/** 新关键帧的初值：当前对象记录 / 机位 / 灯光上的实际值 */
export function defaultKeyframeValue(objectId: string, path: AnimatablePath): Keyframe['value'] {
  const obj = sceneApi.getObject(objectId as ObjectId)
  if (!obj) return 0
  if (path.startsWith('camera.')) {
    const cam = obj.cameraId ? sceneApi.getCamera(obj.cameraId) : null
    if (!cam) return path === 'camera.fov' ? 38 : [0, 0, 0]
    // 机位位置/视场角从当前帧取：已有动画时打键不会突然跳回记录值
    if (path === 'camera.position' || path === 'camera.fov') {
      const frame = sceneApi.buildFrameState({
        width: 1,
        height: 1,
        time: currentTime,
        animationId: activeAnimationId,
        cameraObjectId: objectId as ObjectId,
      })
      return path === 'camera.position' ? ([...frame.camera.position] as Vec3) : frame.camera.fov
    }
    if (path === 'camera.target') return [...cam.target] as Vec3
  }
  const activeCtx = getActiveAnimationAndSample()
  const eff = effectiveTransformAt(obj, activeCtx?.sampled ?? null)
  const sampledObj = activeCtx?.sampled?.get(obj.id)
  if (path === 'light.intensity') {
    if (sampledObj?.intensity !== undefined) return sampledObj.intensity
    const light = obj.lightId ? sceneApi.getLight(obj.lightId) : null
    return light?.intensity ?? 1
  }
  if (path === 'transform.position') return eff.position
  if (path === 'transform.rotation') return eff.rotation
  if (path === 'transform.scale') return eff.scale
  if (path === 'visible') return sampledObj?.visible ?? obj.visible
  if (path === 'material.opacity') {
    const mat = obj.materialId ? sceneApi.getMaterial(obj.materialId) : null
    return mat?.opacity ?? 1
  }
  if (path === 'material.baseColor') {
    const mat = obj.materialId ? sceneApi.getMaterial(obj.materialId) : null
    return mat ? ([...mat.baseColor] as Vec3) : [1, 1, 1]
  }
  return 0
}

/** 同一轨同一时间已有键就复用，避免叠出两个菱形 */
export function addTimelineKeyframe(
  animationId: string,
  targetId: string,
  path: AnimatablePath,
  time: number,
): string | null {
  const anim = sceneApi.getAnimation(animationId as AnimationId)
  if (!anim) return null
  const t = clampNumber(time, 0, anim.duration)
  const existing = anim.keyframes.find(
    (k) => k.targetId === targetId && k.path === path && Math.abs(k.time - t) < 1e-6,
  )
  if (existing) return existing.id
  return sceneApi.setKeyframe(animationId as AnimationId, {
    time: t,
    targetId: targetId as ObjectId,
    path,
    value: defaultKeyframeValue(targetId, path),
    easing: 'easeInOut',
  })
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(Math.max(value, min), max)
}

export function updateTimelineKeyframe(animationId: string, keyframe: TimelineKeyframeView): void {
  sceneApi.setKeyframe(animationId as AnimationId, {
    id: keyframe.id,
    time: keyframe.time,
    targetId: keyframe.targetId as ObjectId,
    path: keyframe.path,
    value: keyframe.value,
    easing: keyframe.easing,
    ...(keyframe.bezier ? { bezier: [...keyframe.bezier] as [number, number, number, number] } : {}),
  })
}

export function deleteTimelineKeyframe(animationId: string, keyframeId: string): void {
  sceneApi.removeKeyframe(animationId as AnimationId, keyframeId)
}

const MARKER_COLORS = ['#E60012', '#005BAC', '#F5A623', '#39B54A', '#8E44AD', '#00A0B0']

/** 新建标记：颜色按现有数量轮换，标签默认按时间可读 */
export function addTimelineMarker(animationId: string, time: number): string | null {
  const anim = sceneApi.getAnimation(animationId as AnimationId)
  if (!anim) return null
  const count = anim.markers?.length ?? 0
  return sceneApi.setMarker(animationId as AnimationId, {
    time: clampNumber(time, 0, anim.duration),
    label: `标记 ${count + 1}`,
    color: MARKER_COLORS[count % MARKER_COLORS.length] ?? '#E60012',
  })
}

export function updateTimelineMarker(
  animationId: string,
  marker: { id: string; time: number; label: string; color: string },
): void {
  sceneApi.setMarker(animationId as AnimationId, {
    id: marker.id,
    time: marker.time,
    label: marker.label.trim() || '标记',
    color: marker.color,
  })
}

export function deleteTimelineMarker(animationId: string, markerId: string): void {
  sceneApi.removeMarker(animationId as AnimationId, markerId)
}

export function changeAnimationDuration(animationId: string, duration: number): void {
  const anim = sceneApi.getAnimation(animationId as AnimationId)
  if (!anim || !(duration > 0)) return
  sceneApi.updateAnimationDuration(animationId as AnimationId, Math.round(duration * 100) / 100)
}

export function createEmptyAnimation(name?: string, duration = 12): string {
  const count = sceneApi.listAnimations().length
  const label = name?.trim() || `自定义动画 ${count + 1}`
  return sceneApi.createAnimation(label, Math.max(1, duration)) as string
}

export function patchAnimation(
  animationId: string,
  patch: { name?: string; duration?: number; loop?: boolean }
): void {
  if (sceneApi.updateAnimation) {
    sceneApi.updateAnimation(animationId as AnimationId, patch)
  } else if (patch.duration !== undefined) {
    changeAnimationDuration(animationId, patch.duration)
  }
}

export function deleteAnimationById(animationId: string): void {
  sceneApi.deleteAnimation?.(animationId as AnimationId)
}

/** 采样某机位在当前动画时刻的实际视角（用于动画暂停或拖鼠接管镜头时无缝衔接，不跳回起点） */
export function sampledCameraViewOf(objectId: string): CameraView | null {
  const base = cameraViewOf(objectId)
  if (!base) return null
  if (!activeAnimationId) return base
  const frame = sceneApi.buildFrameState({
    width: 1280,
    height: 720,
    time: currentTime,
    animationId: activeAnimationId,
    cameraObjectId: objectId as ObjectId,
  })
  const anim = sceneApi.getAnimation(activeAnimationId)
  let target = base.target
  if (anim) {
    const tKeys = anim.keyframes
      .filter((k) => k.targetId === objectId && k.path === 'camera.target')
      .sort((a, b) => a.time - b.time)
    if (tKeys.length > 0) {
      if (currentTime <= tKeys[0]!.time) {
        target = [...(tKeys[0]!.value as Vec3)] as Vec3
      } else if (currentTime >= tKeys[tKeys.length - 1]!.time) {
        target = [...(tKeys[tKeys.length - 1]!.value as Vec3)] as Vec3
      } else {
        for (let i = 0; i < tKeys.length - 1; i++) {
          const a = tKeys[i]!, b = tKeys[i + 1]!
          if (currentTime >= a.time && currentTime <= b.time) {
            const raw = b.time > a.time ? (currentTime - a.time) / (b.time - a.time) : 1
            const k = b.easing === 'easeInOut' ? (raw < 0.5 ? 2 * raw * raw : 1 - 2 * (1 - raw) * (1 - raw)) : raw
            const va = a.value as Vec3, vb = b.value as Vec3
            target = [
              va[0] + (vb[0] - va[0]) * k,
              va[1] + (vb[1] - va[1]) * k,
              va[2] + (vb[2] - va[2]) * k,
            ]
            break
          }
        }
      }
    }
  }
  return {
    ...base,
    position: [...frame.camera.position] as Vec3,
    target,
    fov: frame.camera.fov,
  }
}

/** 找到某条动画里首个带相机轨道的机位对象 ID，供「播放自动跟镜头」使用 */
export function primaryCameraObjectOfAnimation(animationId: string | null): string | null {
  if (!animationId) return null
  const anim = sceneApi.getAnimation(animationId as AnimationId)
  if (!anim) return null
  const doc = sceneApi.getDocument()
  for (const kf of anim.keyframes) {
    if (kf.path.startsWith('camera.')) {
      const obj = doc.objects[kf.targetId]
      if (obj?.kind === 'camera') return obj.id as string
    }
  }
  return null
}

function createDedicatedAnimCamera(name: string, view: Pick<CameraView, 'position' | 'target' | 'fov'>): ObjectId {
  const cameraId = sceneApi.createCamera({
    name,
    position: [...view.position] as Vec3,
    target: [...view.target] as Vec3,
    fov: view.fov || 38,
    projection: 'perspective',
  })
  sceneApi.updateCamera(cameraId, { near: 0.5, far: 4500 })
  const obj = Object.values(sceneApi.getDocument().objects).find((o) => o.cameraId === cameraId)
  if (!obj) throw new Error('创建动画机位失败')
  return obj.id
}

function setKeyUpsert(
  animId: AnimationId,
  targetId: ObjectId,
  path: AnimatablePath,
  time: number,
  value: Keyframe['value'],
  easing: Keyframe['easing'] = 'easeInOut'
): void {
  const anim = sceneApi.getAnimation(animId)
  const hit = anim?.keyframes.find(
    (k) => k.targetId === targetId && k.path === path && Math.abs(k.time - time) < 1e-3
  )
  sceneApi.setKeyframe(animId, {
    ...(hit ? { id: hit.id } : {}),
    time: Math.round(time * 100) / 100,
    targetId,
    path,
    value,
    easing,
  })
}

/**
 * 极简「📷 录当前视角」：
 * - 没有动画时自动新建「自定义漫游」与专属漫游机位；
 * - 若播放头刚好停在上一次已打帧的同一时刻，自动向后步进 +3.0s（转视角→点录视角→转视角→点录视角，3 秒成片！）；
 * - 一次性写入 camera.position + camera.target + camera.fov。
 */
export function recordViewportCameraKeyframe(
  animationId: string | null,
  view: CameraView,
  playheadTime: number,
  autoStepSec = 3.0,
  targetCameraId?: string
): { animationId: string; cameraObjectId: string; recordedTime: number; keyframeCount: number } {
  let resultAnimId = animationId
  let resultCamId = ''
  let recordedTime = Math.max(0, playheadTime)

  sceneApi.transaction('录制当前视角关键帧', () => {
    let animId: AnimationId
    if (resultAnimId && sceneApi.getAnimation(resultAnimId as AnimationId)) {
      animId = resultAnimId as AnimationId
    } else {
      const idx = sceneApi.listAnimations().length + 1
      animId = sceneApi.createAnimation(`自定义漫游 ${idx}`, 12)
      resultAnimId = animId as string
    }

    const explicitCam =
      targetCameraId && sceneApi.getObject(targetCameraId as ObjectId)?.kind === 'camera'
        ? targetCameraId
        : null
    const existingCam = explicitCam ?? primaryCameraObjectOfAnimation(animId as string)
    const camObjId = existingCam
      ? (existingCam as ObjectId)
      : createDedicatedAnimCamera('漫游机位', view)
    resultCamId = camObjId as string

    const anim = sceneApi.getAnimation(animId)!
    const camKeys = anim.keyframes
      .filter((k) => k.targetId === camObjId && k.path === 'camera.position')
      .sort((a, b) => a.time - b.time)

    // 若刚录过这一刻且没动时间轴，自动前进 +3s 形成平滑下一镜头
    const onExisting = camKeys.some((k) => Math.abs(k.time - recordedTime) < 0.08)
    if (onExisting && autoStepSec > 0) {
      const lastT = camKeys[camKeys.length - 1]?.time ?? recordedTime
      recordedTime = Math.round((lastT + autoStepSec) * 100) / 100
      if (recordedTime > anim.duration) {
        sceneApi.updateAnimationDuration(animId, Math.ceil(recordedTime))
      }
    } else {
      recordedTime = Math.round(clampNumber(recordedTime, 0, Math.max(anim.duration, recordedTime)) * 100) / 100
    }

    const pos: Vec3 = [
      Math.round(view.position[0] * 1000) / 1000,
      Math.round(view.position[1] * 1000) / 1000,
      Math.round(view.position[2] * 1000) / 1000,
    ]
    const target: Vec3 = [
      Math.round(view.target[0] * 1000) / 1000,
      Math.round(view.target[1] * 1000) / 1000,
      Math.round(view.target[2] * 1000) / 1000,
    ]
    setKeyUpsert(animId, camObjId, 'camera.position', recordedTime, pos, 'easeInOut')
    setKeyUpsert(animId, camObjId, 'camera.target', recordedTime, target, 'easeInOut')
    setKeyUpsert(animId, camObjId, 'camera.fov', recordedTime, Math.round(view.fov * 10) / 10, 'easeInOut')
  })

  const finalAnim = sceneApi.getAnimation(resultAnimId as AnimationId)
  const keyframeCount =
    finalAnim?.keyframes.filter((k) => k.targetId === resultCamId && k.path === 'camera.position').length ?? 1
  return {
    animationId: resultAnimId!,
    cameraObjectId: resultCamId,
    recordedTime,
    keyframeCount,
  }
}

/**
 * 一键「◆ 录选中构件」：把当前选中对象的位置/旋转/缩放（或灯光强度）打在播放头位置；
 * 若无动画自动新建，省去手选属性的麻烦。
 */
export function recordSelectedObjectKeyframe(
  animationId: string | null,
  objectId: string,
  playheadTime: number
): { animationId: string; recordedTime: number; label: string } | null {
  const obj = sceneApi.getObject(objectId as ObjectId)
  if (!obj) return null
  let resultAnimId = animationId
  let recordedTime = Math.max(0, playheadTime)

  sceneApi.transaction(`记录 ${obj.name} 关键帧`, () => {
    let animId: AnimationId
    if (resultAnimId && sceneApi.getAnimation(resultAnimId as AnimationId)) {
      animId = resultAnimId as AnimationId
    } else {
      const idx = sceneApi.listAnimations().length + 1
      animId = sceneApi.createAnimation(`构件动画 ${idx}`, 10)
      resultAnimId = animId as string
    }
    const anim = sceneApi.getAnimation(animId)!
    recordedTime = Math.round(clampNumber(recordedTime, 0, anim.duration) * 100) / 100

    if (obj.kind === 'light') {
      const l = obj.lightId ? sceneApi.getLight(obj.lightId) : null
      const sampledLight = sampleAnimation(anim, recordedTime).get(obj.id)
      setKeyUpsert(animId, obj.id, 'light.intensity', recordedTime, sampledLight?.intensity ?? l?.intensity ?? 1, 'easeInOut')
    } else if (obj.kind === 'camera') {
      const c = obj.cameraId ? sceneApi.getCamera(obj.cameraId) : null
      if (c) {
        setKeyUpsert(animId, obj.id, 'camera.position', recordedTime, [...c.position] as Vec3, 'easeInOut')
        setKeyUpsert(animId, obj.id, 'camera.target', recordedTime, [...c.target] as Vec3, 'easeInOut')
        setKeyUpsert(animId, obj.id, 'camera.fov', recordedTime, c.fov, 'easeInOut')
      }
    } else {
      const sampledAtT = sampleAnimation(anim, recordedTime)
      const eff = effectiveTransformAt(obj, sampledAtT)
      setKeyUpsert(animId, obj.id, 'transform.position', recordedTime, eff.position, 'easeInOut')
      setKeyUpsert(animId, obj.id, 'transform.rotation', recordedTime, eff.rotation, 'easeInOut')
      setKeyUpsert(animId, obj.id, 'transform.scale', recordedTime, eff.scale, 'easeInOut')
    }
  })

  return { animationId: resultAnimId!, recordedTime, label: obj.name }
}

/* ---------------- 剪映（CapCut）风格片段编辑指令（全部单事务可 Ctrl+Z 撤销） ---------------- */

const CLIP_TIME_EPS = 0.02

function roundTime2(t: number): number {
  return Math.round(Math.max(0, t) * 100) / 100
}

function roundVec3(v: Vec3): Vec3 {
  return [
    Math.round(v[0] * 1000) / 1000,
    Math.round(v[1] * 1000) / 1000,
    Math.round(v[2] * 1000) / 1000,
  ]
}

function applyEaseScalar(t: number, easing: Keyframe['easing']): number {
  const x = Math.min(1, Math.max(0, t))
  if (easing === 'step') return x >= 1 ? 1 : 0
  if (easing === 'easeIn') return x * x
  if (easing === 'easeOut') return 1 - (1 - x) * (1 - x)
  if (easing === 'easeInOut') return x < 0.5 ? 2 * x * x : 1 - 2 * (1 - x) * (1 - x)
  return x
}

/** 采样某相机在指定动画时刻的完整三维姿态（位置、看向点、视场角） */
function sampleCameraPoseInAnim(animationId: AnimationId, cameraObjectId: ObjectId, time: number): CameraPoseSnapshot {
  const base = cameraViewOf(cameraObjectId as string)
  const fallbackPos: Vec3 = base?.position ?? [60, 40, 60]
  const fallbackTgt: Vec3 = base?.target ?? [0, 6, 0]
  const fallbackFov = base?.fov ?? 38

  const anim = sceneApi.getAnimation(animationId)
  if (!anim) return { position: fallbackPos, target: fallbackTgt, fov: fallbackFov }

  const sampleVec3 = (path: 'camera.position' | 'camera.target', fallback: Vec3): Vec3 => {
    const keys = anim.keyframes
      .filter((k) => k.targetId === cameraObjectId && k.path === path)
      .sort((a, b) => a.time - b.time)
    if (keys.length === 0) return [...fallback] as Vec3
    if (time <= keys[0]!.time) return [...(keys[0]!.value as Vec3)] as Vec3
    if (time >= keys[keys.length - 1]!.time) return [...(keys[keys.length - 1]!.value as Vec3)] as Vec3
    for (let i = 0; i < keys.length - 1; i++) {
      const a = keys[i]!, b = keys[i + 1]!
      if (time >= a.time && time <= b.time) {
        const raw = b.time > a.time ? (time - a.time) / (b.time - a.time) : 1
        const k = applyEaseScalar(raw, b.easing)
        const va = a.value as Vec3, vb = b.value as Vec3
        return roundVec3([
          va[0] + (vb[0] - va[0]) * k,
          va[1] + (vb[1] - va[1]) * k,
          va[2] + (vb[2] - va[2]) * k,
        ])
      }
    }
    return [...fallback] as Vec3
  }

  const sampleNum = (path: 'camera.fov', fallback: number): number => {
    const keys = anim.keyframes
      .filter((k) => k.targetId === cameraObjectId && k.path === path)
      .sort((a, b) => a.time - b.time)
    if (keys.length === 0) return fallback
    if (time <= keys[0]!.time) return Number(keys[0]!.value)
    if (time >= keys[keys.length - 1]!.time) return Number(keys[keys.length - 1]!.value)
    for (let i = 0; i < keys.length - 1; i++) {
      const a = keys[i]!, b = keys[i + 1]!
      if (time >= a.time && time <= b.time) {
        const raw = b.time > a.time ? (time - a.time) / (b.time - a.time) : 1
        const k = applyEaseScalar(raw, b.easing)
        return Math.round((Number(a.value) + (Number(b.value) - Number(a.value)) * k) * 10) / 10
      }
    }
    return fallback
  }

  return {
    position: sampleVec3('camera.position', fallbackPos),
    target: sampleVec3('camera.target', fallbackTgt),
    fov: sampleNum('camera.fov', fallbackFov),
  }
}

/** 剪映核心：✂ 在播放头位置分割当前镜头片段（按精确插值姿态一分为二，画面零跳变） */
export function splitCameraClipAt(
  animationId: string,
  cameraObjectId: string,
  splitTime: number,
): boolean {
  const animId = animationId as AnimationId
  const camId = cameraObjectId as ObjectId
  const anim = sceneApi.getAnimation(animId)
  if (!anim) return false

  const t = roundTime2(clampNumber(splitTime, 0, anim.duration))
  const posKeys = anim.keyframes
    .filter((k) => k.targetId === camId && k.path === 'camera.position')
    .sort((a, b) => a.time - b.time)
  if (posKeys.length < 2) return false
  if (t <= posKeys[0]!.time + 0.12 || t >= posKeys[posKeys.length - 1]!.time - 0.12) return false
  if (posKeys.some((k) => Math.abs(k.time - t) < 0.12)) return false

  const pose = sampleCameraPoseInAnim(animId, camId, t)
  // 继承所在片段的缓动曲线
  const nextKey = posKeys.find((k) => k.time > t)
  const easing = nextKey?.easing ?? 'easeInOut'

  sceneApi.transaction('分割镜头片段', () => {
    setKeyUpsert(animId, camId, 'camera.position', t, pose.position, easing)
    setKeyUpsert(animId, camId, 'camera.target', t, pose.target, easing)
    setKeyUpsert(animId, camId, 'camera.fov', t, pose.fov, easing)
  })
  return true
}

/** 剪映核心：⏸ 在播放头位置插入定格停顿（后续片段磁吸顺延） */
export function insertCameraFreezeAt(
  animationId: string,
  cameraObjectId: string,
  freezeTime: number,
  holdSec = 2.0,
): number | null {
  const animId = animationId as AnimationId
  const camId = cameraObjectId as ObjectId
  const anim = sceneApi.getAnimation(animId)
  if (!anim) return null

  const t = roundTime2(clampNumber(freezeTime, 0, anim.duration))
  const hold = Math.max(0.5, roundTime2(holdSec))
  const pose = sampleCameraPoseInAnim(animId, camId, t)

  sceneApi.transaction(`插入定格停顿 ${hold}s`, () => {
    const curAnim = sceneApi.getAnimation(animId)!
    const newDuration = roundTime2(Math.max(curAnim.duration + hold, t + hold))
    sceneApi.updateAnimationDuration(animId, newDuration)

    // 先将 t 之后的相机关键帧与标记整体右移 hold 秒（从后往前移避免覆盖）
    const toShiftKeys = curAnim.keyframes
      .filter((k) => k.targetId === camId && k.path.startsWith('camera.') && k.time > t + CLIP_TIME_EPS)
      .sort((a, b) => b.time - a.time)
    for (const k of toShiftKeys) {
      sceneApi.setKeyframe(animId, { ...k, time: roundTime2(k.time + hold) })
    }
    const toShiftMarkers = (curAnim.markers ?? [])
      .filter((m) => m.time > t + CLIP_TIME_EPS)
      .sort((a, b) => b.time - a.time)
    for (const m of toShiftMarkers) {
      sceneApi.setMarker(animId, { ...m, time: roundTime2(m.time + hold) })
    }

    // 写入定格起点与终点
    setKeyUpsert(animId, camId, 'camera.position', t, pose.position, 'easeOut')
    setKeyUpsert(animId, camId, 'camera.target', t, pose.target, 'easeOut')
    setKeyUpsert(animId, camId, 'camera.fov', t, pose.fov, 'easeOut')

    const endT = roundTime2(t + hold)
    setKeyUpsert(animId, camId, 'camera.position', endT, pose.position, 'linear')
    setKeyUpsert(animId, camId, 'camera.target', endT, pose.target, 'linear')
    setKeyUpsert(animId, camId, 'camera.fov', endT, pose.fov, 'linear')

    const hasMarker = (sceneApi.getAnimation(animId)?.markers ?? []).some((m) => Math.abs(m.time - t) < 0.12)
    if (!hasMarker) {
      sceneApi.setMarker(animId, { time: t, label: '定格解说', color: '#f59e0b' })
    }
  })

  return roundTime2(t + hold)
}

/** 剪映核心：↔ 拖动镜头片段右边沿调整时长（ripple=true 磁吸主轨联动后续片段；false 仅微调相邻交界） */
export function trimCameraClipDuration(
  animationId: string,
  cameraObjectId: string,
  clipStartTime: number,
  oldEndTime: number,
  newEndTime: number,
  ripple = true,
): number | null {
  const animId = animationId as AnimationId
  const camId = cameraObjectId as ObjectId
  const anim = sceneApi.getAnimation(animId)
  if (!anim) return null

  const minEnd = roundTime2(clipStartTime + 0.3)
  let targetEnd = roundTime2(Math.max(minEnd, newEndTime))
  if (Math.abs(targetEnd - oldEndTime) < 0.02) return oldEndTime

  if (!ripple) {
    // 非联动模式：不允许越过下一个镜头关键帧
    const nextKey = anim.keyframes
      .filter((k) => k.targetId === camId && k.path === 'camera.position' && k.time > oldEndTime + CLIP_TIME_EPS)
      .sort((a, b) => a.time - b.time)[0]
    if (nextKey) {
      targetEnd = Math.min(targetEnd, roundTime2(nextKey.time - 0.3))
    }
    if (targetEnd < minEnd) return null
    sceneApi.transaction('微调镜头边界', () => {
      const curAnim = sceneApi.getAnimation(animId)!
      if (targetEnd > curAnim.duration) {
        sceneApi.updateAnimationDuration(animId, Math.ceil(targetEnd))
      }
      const edgeKeys = curAnim.keyframes.filter(
        (k) => k.targetId === camId && k.path.startsWith('camera.') && Math.abs(k.time - oldEndTime) < CLIP_TIME_EPS,
      )
      for (const k of edgeKeys) {
        sceneApi.setKeyframe(animId, { ...k, time: targetEnd })
      }
      const edgeMarkers = (curAnim.markers ?? []).filter((m) => Math.abs(m.time - oldEndTime) < CLIP_TIME_EPS)
      for (const m of edgeMarkers) {
        sceneApi.setMarker(animId, { ...m, time: targetEnd })
      }
    })
    return targetEnd
  }

  const delta = roundTime2(targetEnd - oldEndTime)
  sceneApi.transaction('调整镜头时长', () => {
    const curAnim = sceneApi.getAnimation(animId)!
    const keysToShift = curAnim.keyframes
      .filter((k) => k.targetId === camId && k.path.startsWith('camera.') && k.time >= oldEndTime - CLIP_TIME_EPS)
      .sort((a, b) => (delta > 0 ? b.time - a.time : a.time - b.time))
    const markersToShift = (curAnim.markers ?? [])
      .filter((m) => m.time >= oldEndTime - CLIP_TIME_EPS)
      .sort((a, b) => (delta > 0 ? b.time - a.time : a.time - b.time))

    const maxKeyAfter = keysToShift.reduce((m, k) => Math.max(m, roundTime2(k.time + delta)), 0)
    const otherMax = curAnim.keyframes
      .filter((k) => !(k.targetId === camId && k.path.startsWith('camera.')))
      .reduce((m, k) => Math.max(m, k.time), 0)
    const nextDuration = Math.max(1, roundTime2(Math.max(curAnim.duration + delta, maxKeyAfter, otherMax)))
    if (delta > 0 && nextDuration > curAnim.duration) {
      sceneApi.updateAnimationDuration(animId, nextDuration)
    }

    for (const k of keysToShift) {
      sceneApi.setKeyframe(animId, { ...k, time: roundTime2(k.time + delta) })
    }
    for (const m of markersToShift) {
      sceneApi.setMarker(animId, { ...m, time: roundTime2(m.time + delta) })
    }

    if (delta < 0) {
      sceneApi.updateAnimationDuration(animId, nextDuration)
    }
  })

  return targetEnd
}

/** 剪映核心：修改镜头片段的速度曲线/转场（同步写入 position/target/fov 三通道） */
export function setCameraClipCurve(
  animationId: string,
  cameraObjectId: string,
  clipEndTime: number,
  easing: Keyframe['easing'],
  bezier?: [number, number, number, number],
): void {
  const animId = animationId as AnimationId
  const camId = cameraObjectId as ObjectId
  const anim = sceneApi.getAnimation(animId)
  if (!anim) return
  const targets = anim.keyframes.filter(
    (k) => k.targetId === camId && k.path.startsWith('camera.') && Math.abs(k.time - clipEndTime) < CLIP_TIME_EPS,
  )
  if (targets.length === 0) return
  sceneApi.transaction('切换镜头速度曲线', () => {
    for (const k of targets) {
      sceneApi.setKeyframe(animId, {
        ...k,
        easing,
        ...(easing === 'bezier' && bezier ? { bezier: [...bezier] as [number, number, number, number] } : {}),
      })
    }
  })
}

/** 剪映核心：用当前 3D 视口视角直接更新片段的起点或终点 */
export function overwriteCameraClipEndpoint(
  animationId: string,
  cameraObjectId: string,
  endpointTime: number,
  view: CameraView,
): void {
  const animId = animationId as AnimationId
  const camId = cameraObjectId as ObjectId
  const anim = sceneApi.getAnimation(animId)
  if (!anim) return
  const existing = anim.keyframes.find(
    (k) => k.targetId === camId && k.path === 'camera.position' && Math.abs(k.time - endpointTime) < CLIP_TIME_EPS,
  )
  const easing = existing?.easing ?? 'easeInOut'
  sceneApi.transaction('更新镜头视角', () => {
    setKeyUpsert(animId, camId, 'camera.position', endpointTime, roundVec3(view.position), easing)
    setKeyUpsert(animId, camId, 'camera.target', endpointTime, roundVec3(view.target), easing)
    setKeyUpsert(animId, camId, 'camera.fov', endpointTime, Math.round(view.fov * 10) / 10, easing)
  })
}

/** 剪映核心：⇄ 倒放当前镜头片段（互换起止视角） */
export function reverseCameraClip(
  animationId: string,
  cameraObjectId: string,
  clipStartTime: number,
  clipEndTime: number,
): boolean {
  const animId = animationId as AnimationId
  const camId = cameraObjectId as ObjectId
  const anim = sceneApi.getAnimation(animId)
  if (!anim) return false

  const startPose = sampleCameraPoseInAnim(animId, camId, clipStartTime)
  const endPose = sampleCameraPoseInAnim(animId, camId, clipEndTime)
  const startKey = anim.keyframes.find(
    (k) => k.targetId === camId && k.path === 'camera.position' && Math.abs(k.time - clipStartTime) < CLIP_TIME_EPS,
  )
  const endKey = anim.keyframes.find(
    (k) => k.targetId === camId && k.path === 'camera.position' && Math.abs(k.time - clipEndTime) < CLIP_TIME_EPS,
  )
  if (!startKey || !endKey) return false

  sceneApi.transaction('倒放镜头运镜', () => {
    setKeyUpsert(animId, camId, 'camera.position', clipStartTime, endPose.position, startKey.easing)
    setKeyUpsert(animId, camId, 'camera.target', clipStartTime, endPose.target, startKey.easing)
    setKeyUpsert(animId, camId, 'camera.fov', clipStartTime, endPose.fov, startKey.easing)

    setKeyUpsert(animId, camId, 'camera.position', clipEndTime, startPose.position, endKey.easing)
    setKeyUpsert(animId, camId, 'camera.target', clipEndTime, startPose.target, endKey.easing)
    setKeyUpsert(animId, camId, 'camera.fov', clipEndTime, startPose.fov, endKey.easing)
  })
  return true
}

/** 剪映核心：📋 复制选中镜头片段并紧接其后（后续片段磁吸顺延） */
export function duplicateCameraClip(
  animationId: string,
  cameraObjectId: string,
  clipStartTime: number,
  clipEndTime: number,
): number | null {
  const animId = animationId as AnimationId
  const camId = cameraObjectId as ObjectId
  const anim = sceneApi.getAnimation(animId)
  if (!anim) return null

  const clipDur = Math.max(0.4, roundTime2(clipEndTime - clipStartTime))
  const startPose = sampleCameraPoseInAnim(animId, camId, clipStartTime)
  const endPose = sampleCameraPoseInAnim(animId, camId, clipEndTime)
  const endKey = anim.keyframes.find(
    (k) => k.targetId === camId && k.path === 'camera.position' && Math.abs(k.time - clipEndTime) < CLIP_TIME_EPS,
  )
  const easing = endKey?.easing ?? 'easeInOut'
  const newEnd = roundTime2(clipEndTime + clipDur)

  sceneApi.transaction('复制镜头片段', () => {
    const curAnim = sceneApi.getAnimation(animId)!
    sceneApi.updateAnimationDuration(animId, Math.max(curAnim.duration + clipDur, newEnd))

    const toShiftKeys = curAnim.keyframes
      .filter((k) => k.targetId === camId && k.path.startsWith('camera.') && k.time > clipEndTime + CLIP_TIME_EPS)
      .sort((a, b) => b.time - a.time)
    for (const k of toShiftKeys) {
      sceneApi.setKeyframe(animId, { ...k, time: roundTime2(k.time + clipDur) })
    }
    const toShiftMarkers = (curAnim.markers ?? [])
      .filter((m) => m.time > clipEndTime + CLIP_TIME_EPS)
      .sort((a, b) => b.time - a.time)
    for (const m of toShiftMarkers) {
      sceneApi.setMarker(animId, { ...m, time: roundTime2(m.time + clipDur) })
    }

    // 在 clipEndTime → newEnd 复现该镜头起止动作（若起止不同先留轻微过渡或回放）
    const sameEndStart =
      Math.hypot(
        startPose.position[0] - endPose.position[0],
        startPose.position[1] - endPose.position[1],
        startPose.position[2] - endPose.position[2],
      ) < 0.05
    const dupTargetPose = sameEndStart ? endPose : startPose
    setKeyUpsert(animId, camId, 'camera.position', newEnd, dupTargetPose.position, easing)
    setKeyUpsert(animId, camId, 'camera.target', newEnd, dupTargetPose.target, easing)
    setKeyUpsert(animId, camId, 'camera.fov', newEnd, dupTargetPose.fov, easing)
  })
  return newEnd
}

/** 剪映核心：🗑 删除镜头片段（主轨磁吸补位，自动收缩后续片段） */
export function deleteCameraClip(
  animationId: string,
  cameraObjectId: string,
  clipStartTime: number,
  clipEndTime: number,
  isSinglePlaceholder = false,
  ripple = true,
): boolean {
  const animId = animationId as AnimationId
  const camId = cameraObjectId as ObjectId
  const anim = sceneApi.getAnimation(animId)
  if (!anim) return false

  sceneApi.transaction('删除镜头片段', () => {
    const curAnim = sceneApi.getAnimation(animId)!
    if (isSinglePlaceholder) {
      const toRemove = curAnim.keyframes.filter(
        (k) => k.targetId === camId && k.path.startsWith('camera.') && Math.abs(k.time - clipStartTime) < CLIP_TIME_EPS,
      )
      for (const k of toRemove) sceneApi.removeKeyframe(animId, k.id)
      return
    }

    const clipDur = Math.max(0.05, roundTime2(clipEndTime - clipStartTime))
    // 移除终点处的 3 个相机键
    const endKeys = curAnim.keyframes.filter(
      (k) => k.targetId === camId && k.path.startsWith('camera.') && Math.abs(k.time - clipEndTime) < CLIP_TIME_EPS,
    )
    for (const k of endKeys) sceneApi.removeKeyframe(animId, k.id)

    const edgeMarkers = (curAnim.markers ?? []).filter((m) => Math.abs(m.time - clipEndTime) < CLIP_TIME_EPS)
    for (const m of edgeMarkers) sceneApi.removeMarker(animId, m.id)

    if (ripple) {
      const afterAnim = sceneApi.getAnimation(animId)!
      const laterKeys = afterAnim.keyframes
        .filter((k) => k.targetId === camId && k.path.startsWith('camera.') && k.time > clipEndTime + CLIP_TIME_EPS)
        .sort((a, b) => a.time - b.time)
      for (const k of laterKeys) {
        sceneApi.setKeyframe(animId, { ...k, time: roundTime2(k.time - clipDur) })
      }
      const laterMarkers = (afterAnim.markers ?? [])
        .filter((m) => m.time > clipEndTime + CLIP_TIME_EPS)
        .sort((a, b) => a.time - b.time)
      for (const m of laterMarkers) {
        sceneApi.setMarker(animId, { ...m, time: roundTime2(m.time - clipDur) })
      }

      const finalAnim = sceneApi.getAnimation(animId)!
      const maxRemaining = finalAnim.keyframes.reduce((mx, k) => Math.max(mx, k.time), 0)
      const nextDur = Math.max(2, roundTime2(Math.max(maxRemaining, finalAnim.duration - clipDur)))
      sceneApi.updateAnimationDuration(animId, nextDur)
    }
  })
  return true
}

/** 给镜头片段重命名（借助片段起点的阶段标记持久化到 .esscene，零格式破坏） */
export function renameCameraClip(animationId: string, clipStartTime: number, label: string): void {
  const animId = animationId as AnimationId
  const anim = sceneApi.getAnimation(animId)
  if (!anim) return
  const clean = label.trim()
  if (!clean) return
  const existing = (anim.markers ?? []).find((m) => Math.abs(m.time - clipStartTime) < 0.15)
  if (existing) {
    sceneApi.setMarker(animId, { ...existing, label: clean })
  } else {
    sceneApi.setMarker(animId, { time: roundTime2(clipStartTime), label: clean, color: '#38bdf8' })
  }
}

/**
 * 剪映精华：🎬 一键追加运镜动作（推近特写 / 拉远全览 / 左环绕 / 右环绕 / 升空俯瞰 / 定格停顿）。
 * 连续点击即可像拼积木一样串出电影级工程漫游！
 */
export function appendCameraMovePreset(
  animationId: string | null,
  currentView: CameraView,
  moveKind: CameraMovePresetId,
  durationOverride?: number,
): { animationId: string; cameraObjectId: string; startTime: number; endTime: number; label: string } {
  const meta = CAMERA_MOVE_PRESETS.find((p) => p.id === moveKind) ?? CAMERA_MOVE_PRESETS[0]!
  const segDur = Math.max(0.5, roundTime2(durationOverride ?? meta.defaultDuration))

  let resultAnimId = animationId
  let resultCamId = ''
  let startTime = 0
  let endTime = segDur

  sceneApi.transaction(`添加运镜：${meta.label}`, () => {
    let animId: AnimationId
    if (resultAnimId && sceneApi.getAnimation(resultAnimId as AnimationId)) {
      animId = resultAnimId as AnimationId
    } else {
      const idx = sceneApi.listAnimations().length + 1
      animId = sceneApi.createAnimation(`剪辑漫游 ${idx}`, Math.max(10, segDur))
      resultAnimId = animId as string
    }

    const existingCam = primaryCameraObjectOfAnimation(animId as string)
    const camObjId = existingCam ? (existingCam as ObjectId) : createDedicatedAnimCamera('漫游机位', currentView)
    resultCamId = camObjId as string

    const anim = sceneApi.getAnimation(animId)!
    const camKeys = anim.keyframes
      .filter((k) => k.targetId === camObjId && k.path === 'camera.position')
      .sort((a, b) => a.time - b.time)

    let fromPose: CameraPoseSnapshot
    if (camKeys.length === 0) {
      startTime = 0
      fromPose = {
        position: roundVec3(currentView.position),
        target: roundVec3(currentView.target),
        fov: Math.round(currentView.fov * 10) / 10,
      }
      setKeyUpsert(animId, camObjId, 'camera.position', 0, fromPose.position, 'easeInOut')
      setKeyUpsert(animId, camObjId, 'camera.target', 0, fromPose.target, 'easeInOut')
      setKeyUpsert(animId, camObjId, 'camera.fov', 0, fromPose.fov, 'easeInOut')
    } else {
      startTime = roundTime2(camKeys[camKeys.length - 1]!.time)
      fromPose = sampleCameraPoseInAnim(animId, camObjId, startTime)
    }

    endTime = roundTime2(startTime + segDur)
    if (endTime > anim.duration) {
      sceneApi.updateAnimationDuration(animId, Math.ceil(endTime))
    }

    const nextPose = computeCameraMovePose(fromPose, moveKind)
    const easing: Keyframe['easing'] = moveKind === 'freeze' ? 'linear' : moveKind === 'orbitLeft' || moveKind === 'orbitRight' ? 'linear' : 'easeInOut'
    setKeyUpsert(animId, camObjId, 'camera.position', endTime, nextPose.position, easing)
    setKeyUpsert(animId, camObjId, 'camera.target', endTime, nextPose.target, easing)
    setKeyUpsert(animId, camObjId, 'camera.fov', endTime, nextPose.fov, easing)

    const existingMarker = (sceneApi.getAnimation(animId)?.markers ?? []).find((m) => Math.abs(m.time - startTime) < 0.12)
    if (!existingMarker) {
      sceneApi.setMarker(animId, {
        time: startTime,
        label: meta.label,
        color: moveKind === 'freeze' ? '#f59e0b' : '#38bdf8',
      })
    }
  })

  return {
    animationId: resultAnimId!,
    cameraObjectId: resultCamId,
    startTime,
    endTime,
    label: meta.label,
  }
}

/** 整体移动某对象在某时刻的一组变换/灯光关键帧（位置+旋转+缩放同步移动，不拆散） */
export function moveObjectKeyframeGroup(
  animationId: string,
  targetId: string,
  oldTime: number,
  newTime: number,
): void {
  const animId = animationId as AnimationId
  const anim = sceneApi.getAnimation(animId)
  if (!anim) return
  const tNext = roundTime2(clampNumber(newTime, 0, anim.duration))
  if (Math.abs(tNext - oldTime) < 0.01) return
  const group = anim.keyframes.filter(
    (k) =>
      k.targetId === targetId &&
      !k.path.startsWith('camera.') &&
      k.path !== 'visible' &&
      Math.abs(k.time - oldTime) < CLIP_TIME_EPS,
  )
  if (group.length === 0) return
  sceneApi.transaction('移动构件动作关键帧', () => {
    for (const k of group) {
      sceneApi.setKeyframe(animId, { ...k, time: tNext })
    }
  })
}

/** 整体删除某对象在某时刻的一组变换/灯光关键帧 */
export function deleteObjectKeyframeGroup(animationId: string, targetId: string, time: number): void {
  const animId = animationId as AnimationId
  const anim = sceneApi.getAnimation(animId)
  if (!anim) return
  const group = anim.keyframes.filter(
    (k) =>
      k.targetId === targetId &&
      !k.path.startsWith('camera.') &&
      k.path !== 'visible' &&
      Math.abs(k.time - time) < CLIP_TIME_EPS,
  )
  if (group.length === 0) return
  sceneApi.transaction('删除构件动作关键帧', () => {
    for (const k of group) {
      sceneApi.removeKeyframe(animId, k.id)
    }
  })
}

/** 修改某构件动作段末端的缓动曲线 */
export function setObjectSegmentCurve(
  animationId: string,
  targetId: string,
  segmentEndTime: number,
  easing: Keyframe['easing'],
): void {
  const animId = animationId as AnimationId
  const anim = sceneApi.getAnimation(animId)
  if (!anim) return
  const group = anim.keyframes.filter(
    (k) =>
      k.targetId === targetId &&
      !k.path.startsWith('camera.') &&
      k.path !== 'visible' &&
      Math.abs(k.time - segmentEndTime) < CLIP_TIME_EPS,
  )
  if (group.length === 0) return
  sceneApi.transaction('修改构件运动曲线', () => {
    for (const k of group) {
      sceneApi.setKeyframe(animId, { ...k, easing })
    }
  })
}

/** 拖动 4D 施工阶段积木块交界，成比例重排相邻两个工序阶段的全部构件显隐时刻 */
export function retimeStage4DBoundary(
  animationId: string,
  prevBoundary: number,
  oldBoundary: number,
  newBoundary: number,
  nextBoundary: number,
): boolean {
  const animId = animationId as AnimationId
  const anim = sceneApi.getAnimation(animId)
  if (!anim) return false

  const clamped = roundTime2(clampNumber(newBoundary, prevBoundary + 0.4, nextBoundary - 0.4))
  if (Math.abs(clamped - oldBoundary) < 0.03) return false

  const leftSpanOld = Math.max(0.05, oldBoundary - prevBoundary)
  const leftSpanNew = Math.max(0.05, clamped - prevBoundary)
  const rightSpanOld = Math.max(0.05, nextBoundary - oldBoundary)
  const rightSpanNew = Math.max(0.05, nextBoundary - clamped)

  sceneApi.transaction('调整 4D 施工阶段节奏', () => {
    const curAnim = sceneApi.getAnimation(animId)!
    for (const k of curAnim.keyframes) {
      if (k.path !== 'visible' || k.value !== true) continue
      if (k.time >= prevBoundary - CLIP_TIME_EPS && k.time < oldBoundary - CLIP_TIME_EPS) {
        const ratio = (k.time - prevBoundary) / leftSpanOld
        const mapped = roundTime2(prevBoundary + ratio * leftSpanNew)
        sceneApi.setKeyframe(animId, { ...k, time: mapped })
      } else if (k.time >= oldBoundary - CLIP_TIME_EPS && k.time <= nextBoundary + CLIP_TIME_EPS) {
        const ratio = (k.time - oldBoundary) / rightSpanOld
        const mapped = roundTime2(clamped + ratio * rightSpanNew)
        sceneApi.setKeyframe(animId, { ...k, time: mapped })
      }
    }
    const boundaryMarker = (curAnim.markers ?? []).find((m) => Math.abs(m.time - oldBoundary) < 0.15)
    if (boundaryMarker) {
      sceneApi.setMarker(animId, { ...boundaryMarker, time: clamped })
    }
  })
  return true
}

/* ---------------- 巨婴级「构件出现/消失 + 一键特技预设 + 往返动作」直观剪辑指令 ---------------- */

function ensureWritableAnimId(animationId: string | null, fallbackName = '自定义动画'): AnimationId {
  if (animationId && sceneApi.getAnimation(animationId as AnimationId)) {
    return animationId as AnimationId
  }
  const idx = sceneApi.listAnimations().length + 1
  return sceneApi.createAnimation(`${fallbackName} ${idx}`, 12)
}

function objectBaseSize(obj: SceneObject): { dx: number; dy: number; dz: number; minY: number } {
  if (obj.kind === 'mesh') {
    const geo = sceneApi.getGeometry(obj.id)
    if (geo) {
      const sx = Math.abs(obj.transform.scale[0] || 1)
      const sy = Math.abs(obj.transform.scale[1] || 1)
      const sz = Math.abs(obj.transform.scale[2] || 1)
      return {
        dx: Math.max(1, (geo.bounds.max[0] - geo.bounds.min[0]) * sx),
        dy: Math.max(1, (geo.bounds.max[1] - geo.bounds.min[1]) * sy),
        dz: Math.max(1, (geo.bounds.max[2] - geo.bounds.min[2]) * sz),
        minY: geo.bounds.min[1],
      }
    }
  }
  return { dx: 8, dy: 8, dz: 8, minY: 0 }
}

/**
 * 直观控制选中构件「何时出现 / 何时消失」：
 * - appear：到达 t 时现身登场（若 t > 0，则自动补齐 0:00 隐藏）
 * - disappear：到达 t 时退场消失（若此前未设显隐，则自动补齐 0:00 显示）
 * - always：清除所有显隐键，恢复全程显示
 */
export function setObjectVisibilityAt(
  animationId: string | null,
  objectIds: readonly string[],
  time: number,
  mode: 'appear' | 'disappear' | 'always',
): { animationId: string; targetIds: string[]; recordedTime: number } | null {
  const validTargets = filterTopLevelIds(objectIds)
    .map((id) => sceneApi.getObject(id))
    .filter((o): o is SceneObject => Boolean(o && o.kind !== 'camera' && !isGeoMetaHostObject(o)))
  if (validTargets.length === 0) return null

  let finalAnimId = ''
  let recordedTime = 0
  const label = mode === 'appear' ? '设置构件出现时刻' : mode === 'disappear' ? '设置构件消失时刻' : '恢复构件全程显示'

  sceneApi.transaction(label, () => {
    const animId = ensureWritableAnimId(animationId, '构件显隐动画')
    finalAnimId = animId as string
    const anim = sceneApi.getAnimation(animId)!
    const t = roundTime2(clampNumber(time, 0, anim.duration))
    recordedTime = t

    for (const obj of validTargets) {
      const curAnim = sceneApi.getAnimation(animId)!
      const visKeys = curAnim.keyframes
        .filter((k) => k.targetId === obj.id && k.path === 'visible')
        .sort((a, b) => a.time - b.time)

      if (mode === 'always') {
        for (const k of visKeys) sceneApi.removeKeyframe(animId, k.id)
        continue
      }

      if (mode === 'appear') {
        // 移除冲突的 0 时刻显示键；t > 0.05 时确保开头是隐藏态，到达 t 才现身
        if (t > 0.05) {
          const hasEarlier = visKeys.some((k) => k.time < t - CLIP_TIME_EPS)
          if (!hasEarlier) {
            setKeyUpsert(animId, obj.id, 'visible', 0, false, 'step')
          } else {
            const atZero = visKeys.find((k) => k.time <= 0.05)
            if (atZero && atZero.value === true && visKeys.length <= 1) {
              setKeyUpsert(animId, obj.id, 'visible', 0, false, 'step')
            }
          }
          setKeyUpsert(animId, obj.id, 'visible', t, true, 'step')
        } else {
          for (const k of visKeys) {
            if (k.time <= 0.05) sceneApi.removeKeyframe(animId, k.id)
          }
          setKeyUpsert(animId, obj.id, 'visible', 0, true, 'step')
        }
      } else {
        // disappear：到达 t 时消失；若此前无显示键且 t > 0.05，则从 0 开始显示直到 t
        if (t > 0.05) {
          const hasEarlier = visKeys.some((k) => k.time < t - CLIP_TIME_EPS)
          if (!hasEarlier) {
            setKeyUpsert(animId, obj.id, 'visible', 0, true, 'step')
          }
          setKeyUpsert(animId, obj.id, 'visible', t, false, 'step')
        } else {
          setKeyUpsert(animId, obj.id, 'visible', 0, false, 'step')
        }
      }
    }
  })

  return {
    animationId: finalAnimId,
    targetIds: validTargets.map((o) => o.id as string),
    recordedTime,
  }
}

/**
 * 剪映式拖拽「在场显示条」左右手柄：直觉调节单个构件的出现时间与消失时间。
 */
export function retimeObjectVisibilitySpan(
  animationId: string,
  targetId: string,
  oldStart: number,
  oldEnd: number,
  newStart: number,
  newEnd: number,
): boolean {
  const animId = animationId as AnimationId
  const anim = sceneApi.getAnimation(animId)
  if (!anim) return false

  const minGap = 0.25
  const sNext = roundTime2(clampNumber(newStart, 0, Math.max(0, newEnd - minGap)))
  const eNext = roundTime2(clampNumber(newEnd, Math.min(anim.duration, sNext + minGap), anim.duration))
  if (Math.abs(sNext - oldStart) < 0.02 && Math.abs(eNext - oldEnd) < 0.02) return false

  sceneApi.transaction('调整构件显隐时段', () => {
    const curAnim = sceneApi.getAnimation(animId)!
    const visKeys = curAnim.keyframes
      .filter((k) => k.targetId === targetId && k.path === 'visible')
      .sort((a, b) => a.time - b.time)
    const objId = targetId as ObjectId

    // 单区间（最常见）直接按新 [sNext, eNext] 精确重建显隐键，干净零冗余
    if (visKeys.length <= 3) {
      for (const k of visKeys) sceneApi.removeKeyframe(animId, k.id)
      const hideBefore = sNext > 0.05
      const hideAfter = eNext < anim.duration - 0.05
      if (!hideBefore && !hideAfter) {
        return
      }
      if (hideBefore) {
        setKeyUpsert(animId, objId, 'visible', 0, false, 'step')
        setKeyUpsert(animId, objId, 'visible', sNext, true, 'step')
      } else {
        setKeyUpsert(animId, objId, 'visible', 0, true, 'step')
      }
      if (hideAfter) {
        setKeyUpsert(animId, objId, 'visible', eNext, false, 'step')
      }
      return
    }

    // 多段区间（含闪烁等）精准迁移对应边界键
    const startMatch = visKeys.find((k) => k.value === true && Math.abs(k.time - oldStart) < 0.08)
    const endMatch = visKeys.find((k) => k.value === false && Math.abs(k.time - oldEnd) < 0.08)
    if (startMatch && Math.abs(sNext - oldStart) >= 0.02) {
      if (sNext <= 0.05) {
        const zeroFalse = visKeys.find((k) => k.value === false && k.time <= 0.05)
        if (zeroFalse) sceneApi.removeKeyframe(animId, zeroFalse.id)
        sceneApi.setKeyframe(animId, { ...startMatch, time: 0 })
      } else {
        sceneApi.setKeyframe(animId, { ...startMatch, time: sNext })
      }
    }
    if (endMatch && Math.abs(eNext - oldEnd) >= 0.02) {
      if (eNext >= anim.duration - 0.05) {
        sceneApi.removeKeyframe(animId, endMatch.id)
      } else {
        sceneApi.setKeyframe(animId, { ...endMatch, time: eNext })
      }
    }
  })
  return true
}

/** 整体左右平移某构件的一段动作片段（同时移动起点与终点键组，不改变时长与姿态） */
export function moveObjectMotionSegment(
  animationId: string,
  targetId: string,
  oldStart: number,
  oldEnd: number,
  newStart: number,
): boolean {
  const animId = animationId as AnimationId
  const anim = sceneApi.getAnimation(animId)
  if (!anim) return false
  const segDur = Math.max(0.1, roundTime2(oldEnd - oldStart))
  const clampedStart = roundTime2(clampNumber(newStart, 0, Math.max(0, anim.duration - segDur)))
  const delta = roundTime2(clampedStart - oldStart)
  if (Math.abs(delta) < 0.02) return false

  const keys = anim.keyframes
    .filter(
      (k) =>
        k.targetId === targetId &&
        !k.path.startsWith('camera.') &&
        k.path !== 'visible' &&
        (Math.abs(k.time - oldStart) < CLIP_TIME_EPS || Math.abs(k.time - oldEnd) < CLIP_TIME_EPS),
    )
    .sort((a, b) => (delta > 0 ? b.time - a.time : a.time - b.time))
  if (keys.length === 0) return false

  sceneApi.transaction('平移构件动作段', () => {
    for (const k of keys) {
      sceneApi.setKeyframe(animId, {
        ...k,
        time: roundTime2(clampNumber(k.time + delta, 0, anim.duration)),
      })
    }
  })
  return true
}

/** ⇄ 一键添加「原路返回起点」关键帧（塔吊回摆/滑移复位零门槛） */
export function addObjectReturnKeyframe(
  animationId: string,
  targetId: string,
  fromTime: number,
  durationSec = 2.5,
): number | null {
  const animId = animationId as AnimationId
  const anim = sceneApi.getAnimation(animId)
  const obj = sceneApi.getObject(targetId as ObjectId)
  if (!anim || !obj) return null

  const motionKeys = anim.keyframes
    .filter((k) => k.targetId === targetId && k.path.startsWith('transform.'))
    .sort((a, b) => a.time - b.time)
  const firstT = motionKeys[0]?.time
  const startSample = firstT !== undefined ? sampleAnimation(anim, firstT) : null
  const home = effectiveTransformAt(obj, startSample)

  const tReturn = roundTime2(Math.max(fromTime + 0.5, fromTime + durationSec))
  sceneApi.transaction(`添加「${obj.name}」往返复位动作`, () => {
    const curAnim = sceneApi.getAnimation(animId)!
    if (tReturn > curAnim.duration) {
      sceneApi.updateAnimationDuration(animId, Math.ceil(tReturn))
    }
    setKeyUpsert(animId, obj.id, 'transform.position', tReturn, home.position, 'easeInOut')
    setKeyUpsert(animId, obj.id, 'transform.rotation', tReturn, home.rotation, 'easeInOut')
    setKeyUpsert(animId, obj.id, 'transform.scale', tReturn, home.scale, 'easeInOut')
  })
  return tReturn
}

/** 一键清空指定构件在当前动画中的全部关键帧（位置/旋转/缩放/显隐） */
export function clearObjectAnimationTrack(animationId: string, targetId: string): boolean {
  const animId = animationId as AnimationId
  const anim = sceneApi.getAnimation(animId)
  if (!anim) return false
  const toRemove = anim.keyframes.filter((k) => k.targetId === targetId && !k.path.startsWith('camera.'))
  if (toRemove.length === 0) return false
  const objName = sceneApi.getObject(targetId as ObjectId)?.name ?? '构件'
  sceneApi.transaction(`清空「${objName}」动画轨道`, () => {
    for (const k of toRemove) sceneApi.removeKeyframe(animId, k.id)
  })
  return true
}

/**
 * 巨婴级一键「构件动作魔法预设」：
 * 选中任意 1 个或多个构件（含整机设备/组合模型），一键生成专业级运动或显隐特技，并自动延长总时长。
 */
export function applyObjectActionPreset(
  animationId: string | null,
  objectIds: readonly string[],
  presetId: ObjectActionPresetId,
  startTime: number,
  durationOverride?: number,
): { animationId: string; targetIds: string[]; startTime: number; endTime: number; label: string } | null {
  const validTargets = filterTopLevelIds(objectIds)
    .map((id) => sceneApi.getObject(id))
    .filter((o): o is SceneObject => Boolean(o && isObjectEditable(o) && o.kind !== 'camera' && !isGeoMetaHostObject(o)))
  if (validTargets.length === 0) return null

  const meta = OBJECT_ACTION_PRESETS.find((p) => p.id === presetId) ?? OBJECT_ACTION_PRESETS[0]!
  const segDur = Math.max(0.4, roundTime2(durationOverride ?? meta.defaultDuration))

  if (presetId === 'appearAt' || presetId === 'disappearOut') {
    const res = setObjectVisibilityAt(
      animationId,
      validTargets.map((o) => o.id as string),
      startTime,
      presetId === 'appearAt' ? 'appear' : 'disappear',
    )
    if (!res) return null
    return {
      animationId: res.animationId,
      targetIds: res.targetIds,
      startTime: res.recordedTime,
      endTime: roundTime2(res.recordedTime + 0.5),
      label: meta.label,
    }
  }

  let resultAnimId = ''
  let tStart = roundTime2(Math.max(0, startTime))
  let tEnd = roundTime2(tStart + segDur)

  sceneApi.transaction(`应用构件特技：${meta.label}`, () => {
    const animId = ensureWritableAnimId(animationId, '构件动作动画')
    resultAnimId = animId as string
    const anim = sceneApi.getAnimation(animId)!
    tStart = roundTime2(clampNumber(startTime, 0, anim.duration))
    tEnd = roundTime2(tStart + segDur)
    if (tEnd > anim.duration) {
      sceneApi.updateAnimationDuration(animId, Math.ceil(tEnd))
    }

    const groupCenter =
      validTargets.length > 1 ? computeObjectsWorldCenter(validTargets.map((o) => o.id)) : null

    for (const obj of validTargets) {
      const home: LocalTransformTuple = {
        position: [...obj.transform.position] as Vec3,
        rotation: [...obj.transform.rotation] as [number, number, number, number],
        scale: [...obj.transform.scale] as Vec3,
      }
      const sz = objectBaseSize(obj)

      if (presetId === 'hoistDrop') {
        const dropH = clampNumber(Math.max(sz.dy * 1.9, 9), 6, 36)
        if (tStart > 0.05) {
          setKeyUpsert(animId, obj.id, 'visible', 0, false, 'step')
        }
        setKeyUpsert(animId, obj.id, 'visible', tStart, true, 'step')
        setKeyUpsert(animId, obj.id, 'transform.position', tStart, [home.position[0], home.position[1] + dropH, home.position[2]], 'easeOut')
        setKeyUpsert(animId, obj.id, 'transform.rotation', tStart, home.rotation, 'easeOut')
        setKeyUpsert(animId, obj.id, 'transform.scale', tStart, home.scale, 'easeOut')
        setKeyUpsert(animId, obj.id, 'transform.position', tEnd, home.position, 'easeOut')
        setKeyUpsert(animId, obj.id, 'transform.rotation', tEnd, home.rotation, 'easeOut')
        setKeyUpsert(animId, obj.id, 'transform.scale', tEnd, home.scale, 'easeOut')
      } else if (presetId === 'slideIn') {
        const slideDist = clampNumber(Math.max(sz.dx, sz.dz, 10) * 1.35, 10, 42)
        if (tStart > 0.05) {
          setKeyUpsert(animId, obj.id, 'visible', 0, false, 'step')
        }
        setKeyUpsert(animId, obj.id, 'visible', tStart, true, 'step')
        setKeyUpsert(animId, obj.id, 'transform.position', tStart, [home.position[0] - slideDist, home.position[1], home.position[2]], 'easeInOut')
        setKeyUpsert(animId, obj.id, 'transform.rotation', tStart, home.rotation, 'easeInOut')
        setKeyUpsert(animId, obj.id, 'transform.scale', tStart, home.scale, 'easeInOut')
        setKeyUpsert(animId, obj.id, 'transform.position', tEnd, home.position, 'easeInOut')
        setKeyUpsert(animId, obj.id, 'transform.rotation', tEnd, home.rotation, 'easeInOut')
        setKeyUpsert(animId, obj.id, 'transform.scale', tEnd, home.scale, 'easeInOut')
      } else if (presetId === 'riseUp') {
        const minSy = Math.max(0.03, home.scale[1] * 0.03)
        const baseYOffset = sz.minY < -0.05 ? (home.scale[1] - minSy) * sz.minY : 0
        if (tStart > 0.05) {
          setKeyUpsert(animId, obj.id, 'visible', 0, false, 'step')
        }
        setKeyUpsert(animId, obj.id, 'visible', tStart, true, 'step')
        setKeyUpsert(animId, obj.id, 'transform.position', tStart, [home.position[0], home.position[1] + baseYOffset, home.position[2]], 'easeOut')
        setKeyUpsert(animId, obj.id, 'transform.rotation', tStart, home.rotation, 'easeOut')
        setKeyUpsert(animId, obj.id, 'transform.scale', tStart, [home.scale[0], minSy, home.scale[2]], 'easeOut')
        setKeyUpsert(animId, obj.id, 'transform.position', tEnd, home.position, 'easeOut')
        setKeyUpsert(animId, obj.id, 'transform.rotation', tEnd, home.rotation, 'easeOut')
        setKeyUpsert(animId, obj.id, 'transform.scale', tEnd, home.scale, 'easeOut')
      } else if (presetId === 'spinWork') {
        // 用 0° → 120° → 240° → 360° 三段式关键帧，防止四元数最短路径插值直接跳过完整旋转
        const baseEuler = quatToEulerDeg(home.rotation)
        const steps = [0, 120, 240, 360]
        steps.forEach((deg, idx) => {
          const ti = roundTime2(tStart + (segDur * idx) / 3)
          const rot = eulerDegToQuat([baseEuler[0], baseEuler[1] + deg, baseEuler[2]])
          setKeyUpsert(animId, obj.id, 'transform.position', ti, home.position, 'linear')
          setKeyUpsert(animId, obj.id, 'transform.rotation', ti, rot, 'linear')
          setKeyUpsert(animId, obj.id, 'transform.scale', ti, home.scale, 'linear')
        })
      } else if (presetId === 'blinkFocus') {
        const pulses = 6
        for (let i = 0; i <= pulses; i++) {
          const ti = roundTime2(tStart + (segDur * i) / pulses)
          const show = i === pulses ? true : i % 2 === 0
          setKeyUpsert(animId, obj.id, 'visible', ti, show, 'step')
        }
      } else if (presetId === 'explodeOut') {
        const objC = worldCenterOfObject(obj.id)
        let dir: Vec3 = [0, 1, 0]
        let distOut = clampNumber(Math.max(sz.dx, sz.dy, sz.dz) * 1.1, 6, 28)
        if (groupCenter) {
          const vx = objC[0] - groupCenter[0]
          const vy = objC[1] - groupCenter[1]
          const vz = objC[2] - groupCenter[2]
          const len = Math.hypot(vx, vy, vz)
          if (len > 0.25) {
            dir = [vx / len, Math.max(0.15, vy / len), vz / len]
            const nl = Math.hypot(dir[0], dir[1], dir[2]) || 1
            dir = [dir[0] / nl, dir[1] / nl, dir[2] / nl]
            distOut = clampNumber(len * 0.45 + 5, 5, 32)
          }
        }
        setKeyUpsert(animId, obj.id, 'transform.position', tStart, home.position, 'easeOut')
        setKeyUpsert(animId, obj.id, 'transform.rotation', tStart, home.rotation, 'easeOut')
        setKeyUpsert(animId, obj.id, 'transform.scale', tStart, home.scale, 'easeOut')
        setKeyUpsert(
          animId,
          obj.id,
          'transform.position',
          tEnd,
          roundVec3([
            home.position[0] + dir[0] * distOut,
            home.position[1] + dir[1] * distOut,
            home.position[2] + dir[2] * distOut,
          ]),
          'easeOut',
        )
        setKeyUpsert(animId, obj.id, 'transform.rotation', tEnd, home.rotation, 'easeOut')
        setKeyUpsert(animId, obj.id, 'transform.scale', tEnd, home.scale, 'easeOut')
      }
    }
  })

  return {
    animationId: resultAnimId,
    targetIds: validTargets.map((o) => o.id as string),
    startTime: tStart,
    endTime: tEnd,
    label: meta.label,
  }
}

/** 选中一批构件，按空间里程顺序在指定时间段内逐个依次显现 */
export function applyBatchStaggeredAppear(
  animationId: string | null,
  objectIds: readonly string[],
  startTime: number,
  totalSpanSec = 3.0,
): { animationId: string; count: number; startTime: number; endTime: number } | null {
  const validTargets = filterTopLevelIds(objectIds)
    .map((id) => sceneApi.getObject(id))
    .filter((o): o is SceneObject => Boolean(o && o.kind !== 'camera' && !isGeoMetaHostObject(o)))
  if (validTargets.length < 2) return null

  const sorted = [...validTargets].sort((a, b) => a.transform.position[0] - b.transform.position[0])
  const span = Math.max(0.8, roundTime2(totalSpanSec))
  let animIdStr = ''
  let tStart = roundTime2(Math.max(0.2, startTime))
  let tEnd = roundTime2(tStart + span)

  sceneApi.transaction(`批量依次显现 ${sorted.length} 个构件`, () => {
    const animId = ensureWritableAnimId(animationId, '分批建造动画')
    animIdStr = animId as string
    const anim = sceneApi.getAnimation(animId)!
    tStart = roundTime2(Math.max(0.2, startTime))
    tEnd = roundTime2(tStart + span)
    if (tEnd > anim.duration) {
      sceneApi.updateAnimationDuration(animId, Math.ceil(tEnd + 0.5))
    }
    const denom = Math.max(1, sorted.length - 1)
    sorted.forEach((obj, idx) => {
      const ti = roundTime2(tStart + (span * idx) / denom)
      setKeyUpsert(animId, obj.id, 'visible', 0, false, 'step')
      setKeyUpsert(animId, obj.id, 'visible', ti, true, 'step')
    })
  })

  return { animationId: animIdStr, count: sorted.length, startTime: tStart, endTime: tEnd }
}

/** 一键预设 1：全桥 / 全场 360° 航拍环绕漫游（16s 循环，8 关键视角 + 4 方位标记） */
export function createOrbitShowcaseAnimation(durationSec = 16): {
  animationId: string
  cameraObjectId: string
} {
  const bounds = sceneBounds()
  const cx = bounds ? (bounds.min[0] + bounds.max[0]) / 2 : 0
  const cy = bounds ? Math.max(6, bounds.max[1] * 0.45) : 10
  const cz = bounds ? (bounds.min[2] + bounds.max[2]) / 2 : 0
  const spanX = bounds ? Math.max(60, bounds.max[0] - bounds.min[0]) : 120
  const spanZ = bounds ? Math.max(60, bounds.max[2] - bounds.min[2]) : 120
  const rx = Math.max(85, spanX * 0.56)
  const rz = Math.max(85, spanZ * 0.72)
  const baseH = Math.max(38, Math.min(210, Math.max(spanX, spanZ) * 0.24))

  let animIdStr = ''
  let camIdStr = ''

  sceneApi.transaction('一键生成：360° 环绕航拍漫游', () => {
    const animId = sceneApi.createAnimation('全桥 360° 环绕航拍', durationSec)
    sceneApi.updateAnimation?.(animId, { loop: true })
    animIdStr = animId as string

    const steps = 8
    const posAt = (i: number): Vec3 => {
      const ang = (i / steps) * Math.PI * 2 + Math.PI * 0.25
      const waveY = Math.sin((i / steps) * Math.PI * 4) * baseH * 0.16
      return [
        Math.round((cx + Math.cos(ang) * rx) * 100) / 100,
        Math.round((cy + baseH + waveY) * 100) / 100,
        Math.round((cz + Math.sin(ang) * rz) * 100) / 100,
      ]
    }
    const target: Vec3 = [Math.round(cx * 100) / 100, Math.round(cy * 100) / 100, Math.round(cz * 100) / 100]
    const camObjId = createDedicatedAnimCamera('环绕航拍机位', { position: posAt(0), target, fov: 38 })
    camIdStr = camObjId as string

    for (let i = 0; i <= steps; i++) {
      const t = Math.round(((i / steps) * durationSec) * 100) / 100
      setKeyUpsert(animId, camObjId, 'camera.position', t, posAt(i % steps), 'linear')
      setKeyUpsert(animId, camObjId, 'camera.target', t, target, 'linear')
      setKeyUpsert(animId, camObjId, 'camera.fov', t, 38, 'linear')
    }
    const marks: Array<[number, string, string]> = [
      [0, '西南鸟瞰起点', '#38bdf8'],
      [durationSec * 0.25, '大里程纵览', '#2dd4bf'],
      [durationSec * 0.5, '背侧全景', '#a78bfa'],
      [durationSec * 0.75, '小里程回望', '#fbbf24'],
    ]
    for (const [t, label, color] of marks) {
      sceneApi.setMarker(animId, { time: Math.round(t * 100) / 100, label, color })
    }
  })

  return { animationId: animIdStr, cameraObjectId: camIdStr }
}

/** 一键预设 2：把场景中已有的工程机位自动串烧成一条电影级平滑转场漫游动画 */
export function createCameraTourAnimation(): {
  animationId: string
  cameraObjectId: string
  stopCount: number
} | null {
  const doc = sceneApi.getDocument()
  const camObjs = Object.values(doc.objects)
    .filter((o) => o.kind === 'camera' && o.cameraId && doc.cameras[o.cameraId] && !/漫游机位|航拍机位|巡航机位/.test(o.name))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
  if (camObjs.length < 2) return null

  const segSec = 3.5
  const totalSec = Math.round((camObjs.length - 1) * segSec * 10) / 10
  let animIdStr = ''
  let camIdStr = ''

  sceneApi.transaction('一键生成：工程机位串烧漫游', () => {
    const firstCam = doc.cameras[camObjs[0]!.cameraId!]!
    const animId = sceneApi.createAnimation('工程重点机位巡航', totalSec)
    sceneApi.updateAnimation?.(animId, { loop: true })
    animIdStr = animId as string

    const camObjId = createDedicatedAnimCamera('巡航机位', {
      position: [...firstCam.position] as Vec3,
      target: [...firstCam.target] as Vec3,
      fov: firstCam.fov,
    })
    camIdStr = camObjId as string

    const colors = ['#38bdf8', '#2dd4bf', '#fbbf24', '#a78bfa', '#f472b6', '#34d399', '#60a5fa']
    camObjs.forEach((o, i) => {
      const c = doc.cameras[o.cameraId!]!
      const t = Math.round(i * segSec * 100) / 100
      setKeyUpsert(animId, camObjId, 'camera.position', t, [...c.position] as Vec3, 'easeInOut')
      setKeyUpsert(animId, camObjId, 'camera.target', t, [...c.target] as Vec3, 'easeInOut')
      setKeyUpsert(animId, camObjId, 'camera.fov', t, c.fov, 'easeInOut')
      sceneApi.setMarker(animId, {
        time: t,
        label: o.name.replace(/^\d+\s*/, '').slice(0, 12),
        color: colors[i % colors.length]!,
      })
    })
  })

  return { animationId: animIdStr, cameraObjectId: camIdStr, stopCount: camObjs.length }
}

/**
 * 一键预设 3：4D 桥梁施工建造生长动画（18s）
 * 自动按真实施工工序（既有环境 → 钻孔桩基 → 承台 → 墩柱盖梁 → 主梁逐跨合拢 → 桥面铺装护栏）
 * 生成所有结构构件的渐进显隐关键帧与施工阶段标记！
 */
export function createConstruction4DAnimation(durationSec = 18): {
  animationId: string
  meshCount: number
} | null {
  const doc = sceneApi.getDocument()
  const meshes = Object.values(doc.objects).filter((o) => o.kind === 'mesh')
  if (meshes.length < 2) return null

  // 按 X 坐标排序以便同阶段沿里程方向平滑推进生长
  let minX = Infinity
  let maxX = -Infinity
  for (const m of meshes) {
    const x = m.transform.position[0]
    if (x < minX) minX = x
    if (x > maxX) maxX = x
  }
  const spanX = Math.max(1, maxX - minX)

  const stageOf = (m: SceneObject): { start: number; span: number; alwaysOn?: boolean } => {
    const text = `${m.name} ${m.layerId ?? ''} ${(m.tags ?? []).join(' ')}`
    if (/铁路|钢轨|道砟|护坡|接触网|航道|水体|晋阳西路|道路|layer-context/i.test(text)) {
      return { start: 0, span: 0, alwaysOn: true }
    }
    if (/桩基|钻孔桩|左桩|中桩|右桩|layer-piles|pile/i.test(text) && !/承台/.test(text)) {
      return { start: 1.2, span: 2.8 }
    }
    if (/承台|基础|layer-pilecaps|pileCap/i.test(text)) {
      return { start: 4.4, span: 2.2 }
    }
    if (/墩柱|盖梁|支座|桥台|layer-piers|column|pierCap/i.test(text)) {
      return { start: 7.0, span: 2.4 }
    }
    if (/钢板|小箱梁|桥面板|主梁|layer-steel|layer-boxgirder|girder/i.test(text)) {
      return { start: 9.8, span: 4.8 }
    }
    if (/铺装|护栏|中分带|伸缩缝|防抛网|layer-deck|parapet/i.test(text)) {
      return { start: 15.0, span: 1.8 }
    }
    return { start: 8.5, span: 4.0 }
  }

  let animIdStr = ''
  let animatedCount = 0

  sceneApi.transaction('一键生成：4D 桥梁施工建造动画', () => {
    const animId = sceneApi.createAnimation('全桥 4D 施工建造过程', durationSec)
    sceneApi.updateAnimation?.(animId, { loop: false })
    animIdStr = animId as string

    for (const m of meshes) {
      const st = stageOf(m)
      if (st.alwaysOn) continue
      const progress = clampNumber((m.transform.position[0] - minX) / spanX, 0, 1)
      // 离散到 0.3s 阶梯，让同联/同批构件成组流畅浮现，观感专业
      const appearAt = Math.round((st.start + progress * st.span) / 0.3) * 0.3
      const clampedT = clampNumber(appearAt, 0.3, durationSec - 0.5)
      setKeyUpsert(animId, m.id, 'visible', 0, false, 'step')
      setKeyUpsert(animId, m.id, 'visible', Math.round(clampedT * 100) / 100, true, 'step')
      animatedCount++
    }

    const phaseMarks: Array<[number, string, string]> = [
      [0, '0.既有环境就位', '#94a3b8'],
      [1.2, '1.钻孔桩基施工', '#38bdf8'],
      [4.4, '2.承台浇筑成型', '#2dd4bf'],
      [7.0, '3.墩柱盖梁施工', '#a78bfa'],
      [9.8, '4.上部主梁逐跨架设', '#fbbf24'],
      [15.0, '5.桥面系全线贯通', '#34d399'],
    ]
    for (const [t, label, color] of phaseMarks) {
      sceneApi.setMarker(animId, { time: t, label, color })
    }
  })

  return { animationId: animIdStr, meshCount: animatedCount }
}

const ATMOSPHERE_PRESETS: Array<{ id: string; label: string; state: AtmosphereState }> = [
  {
    id: 'clear',
    label: '晴天',
    state: {
      ...DEFAULT_ATMOSPHERE,
      id: 'clear',
      skyTop: [0.08, 0.25, 0.56],
      skyHorizon: [0.58, 0.72, 0.86],
      skyGround: [0.28, 0.29, 0.31],
      sunDir: [0.52, 0.62, 0.58],
      sunColor: [1, 0.96, 0.88],
      sunIntensity: 2.55,
      ambientIntensity: 0.44,
      fog: { color: [0.64, 0.74, 0.85], near: 820, far: 3400 },
      exposure: 1.06,
      technical: false,
      renderMode: 'pbr',
    },
  },
  {
    id: 'cloudy',
    label: '多云',
    state: {
      ...DEFAULT_ATMOSPHERE,
      id: 'cloudy',
      skyTop: [0.20, 0.32, 0.48],
      skyHorizon: [0.66, 0.73, 0.81],
      skyGround: [0.32, 0.34, 0.36],
      sunDir: [0.46, 0.68, 0.54],
      sunColor: [1, 0.97, 0.92],
      sunIntensity: 1.75,
      ambientIntensity: 0.62,
      fog: { color: [0.64, 0.70, 0.77], near: 520, far: 2400 },
      exposure: 1.05,
    },
  },
  {
    id: 'overcast',
    label: '阴',
    state: {
      ...DEFAULT_ATMOSPHERE,
      id: 'overcast',
      skyTop: [0.30, 0.35, 0.40],
      skyHorizon: [0.58, 0.61, 0.65],
      skyGround: [0.30, 0.31, 0.33],
      sunDir: [0.35, 0.78, 0.48],
      sunColor: [0.92, 0.94, 0.97],
      sunIntensity: 0.95,
      ambientIntensity: 0.78,
      fog: { color: [0.58, 0.61, 0.65], near: 320, far: 1800 },
      exposure: 1.08,
    },
  },
  {
    id: 'dusk',
    label: '黄昏',
    state: {
      ...DEFAULT_ATMOSPHERE,
      id: 'dusk',
      skyTop: [0.07, 0.12, 0.28],
      skyHorizon: [0.96, 0.46, 0.22],
      skyGround: [0.24, 0.18, 0.15],
      sunDir: [0.84, 0.19, 0.48],
      sunColor: [1, 0.56, 0.26],
      sunIntensity: 3.1,
      ambientIntensity: 0.28,
      fog: { color: [0.76, 0.42, 0.28], near: 460, far: 2400 },
      exposure: 1.04,
    },
  },
  {
    id: 'night',
    label: '夜景',
    state: {
      ...DEFAULT_ATMOSPHERE,
      id: 'night',
      skyTop: [0.012, 0.024, 0.065],
      skyHorizon: [0.06, 0.11, 0.20],
      skyGround: [0.03, 0.04, 0.06],
      sunDir: [-0.55, 0.58, 0.52],
      sunColor: [0.58, 0.74, 1],
      sunIntensity: 0.85,
      ambientIntensity: 0.22,
      fog: { color: [0.04, 0.075, 0.13], near: 360, far: 1800 },
      exposure: 1.24,
    },
  },
  {
    id: 'white',
    label: '白模',
    state: {
      ...DEFAULT_ATMOSPHERE,
      id: 'white',
      skyTop: [0.82, 0.84, 0.87],
      skyHorizon: [0.94, 0.95, 0.96],
      skyGround: [0.72, 0.74, 0.76],
      sunColor: [1, 1, 1],
      sunIntensity: 2.2,
      ambientIntensity: 0.7,
      fog: null,
      exposure: 1,
      technical: true,
      renderMode: 'white',
    },
  },
  {
    id: 'wireframe',
    label: '线框',
    state: {
      ...DEFAULT_ATMOSPHERE,
      id: 'wireframe',
      skyTop: [0.06, 0.08, 0.11],
      skyHorizon: [0.12, 0.15, 0.19],
      skyGround: [0.08, 0.09, 0.11],
      sunColor: [0.7, 0.85, 1],
      sunIntensity: 1.2,
      ambientIntensity: 0.4,
      fog: null,
      exposure: 1,
      technical: true,
      renderMode: 'wireframe',
    },
  },
  {
    id: 'blueprint',
    label: '蓝图',
    state: {
      ...DEFAULT_ATMOSPHERE,
      id: 'blueprint',
      skyTop: [0.02, 0.08, 0.22],
      skyHorizon: [0.04, 0.18, 0.4],
      skyGround: [0.01, 0.05, 0.14],
      sunColor: [0.55, 0.8, 1],
      sunIntensity: 1.6,
      ambientIntensity: 0.5,
      fog: null,
      exposure: 1,
      technical: true,
      renderMode: 'blueprint',
    },
  },
]

export function atmospherePresetViews(): AtmospherePresetView[] {
  return ATMOSPHERE_PRESETS.map((p) => ({
    id: p.id,
    label: p.label,
    technical: p.state.technical,
    renderMode: p.state.renderMode ?? 'pbr',
  }))
}

export function atmosphereView(): AtmosphereView {
  const atmo = sceneApi.getAtmosphere()
  return {
    id: atmo.id,
    skyTop: [...atmo.skyTop] as Vec3,
    skyHorizon: [...atmo.skyHorizon] as Vec3,
    skyGround: [...atmo.skyGround] as Vec3,
    sunDir: [...atmo.sunDir] as Vec3,
    sunColor: [...atmo.sunColor] as Vec3,
    sunIntensity: atmo.sunIntensity,
    ambientIntensity: atmo.ambientIntensity,
    fog: atmo.fog
      ? {
          color: [...atmo.fog.color] as Vec3,
          near: atmo.fog.near,
          far: atmo.fog.far,
        }
      : null,
    exposure: atmo.exposure,
    technical: atmo.technical,
    renderMode: atmo.renderMode ?? 'pbr',
  }
}

export function applyAtmospherePreset(id: string): void {
  const preset = ATMOSPHERE_PRESETS.find((p) => p.id === id)
  if (!preset) return
  const st = preset.state
  sceneApi.transaction(`切换光影氛围：${preset.label}`, () => {
    sceneApi.setAtmosphere({ ...st })
    // 联动同步场景主日光与半球环境光，让「黄金日落 / 星夜 / 阴天」真正驱动太阳角度、投影方向与金属高光！
    const doc = sceneApi.getDocument()
    const lights = Object.values(doc.lights)
    const mainSun = lights.find((l) => l.kind === 'directional' && l.castShadow) ?? lights.find((l) => l.kind === 'directional')
    if (mainSun && !st.technical) {
      const len = Math.hypot(st.sunDir[0], st.sunDir[1], st.sunDir[2]) || 1
      const dist = 340
      sceneApi.updateLight(mainSun.id, {
        position: [(st.sunDir[0] / len) * dist, (st.sunDir[1] / len) * dist, (st.sunDir[2] / len) * dist],
        color: [...st.sunColor] as Vec3,
        intensity: st.sunIntensity,
      })
    }
    const hemi = lights.find((l) => l.kind === 'hemisphere')
    if (hemi && !st.technical) {
      sceneApi.updateLight(hemi.id, {
        color: [
          Math.min(1, st.skyHorizon[0] * 0.72 + st.skyTop[0] * 0.28),
          Math.min(1, st.skyHorizon[1] * 0.72 + st.skyTop[1] * 0.28),
          Math.min(1, st.skyHorizon[2] * 0.72 + st.skyTop[2] * 0.28),
        ],
        groundColor: [...st.skyGround] as Vec3,
        intensity: Math.max(0.25, Math.min(1.15, st.ambientIntensity * 1.45)),
      })
    }
  })
}

export function patchAtmosphere(patch: AtmospherePatchView): void {
  const current = sceneApi.getAtmosphere()
  const mode = current.renderMode ?? (current.technical ? 'white' : 'pbr')
  // 渲染模式由 renderMode 决定；技术表达下微调颜色时不能退回 custom/pbr
  const keepTechnical = mode !== 'pbr'
  sceneApi.setAtmosphere({
    ...current,
    ...patch,
    id: keepTechnical ? current.id : 'custom',
  })
}



/** 几何键就是对象 id（A 线 buildFrameState 的口径） */
export function getGeometry(key: string) {
  return sceneApi.getGeometry(key as ObjectId)
}

/* ---------------- 初始取景 ---------------- */

type V3 = [number, number, number]

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}

/** 按几何包围盒和世界矩阵算全场包围盒 */
function sceneBounds(): { min: V3; max: V3 } | null {
  const frame = sceneApi.buildFrameState({ width: 1600, height: 900 })
  let min: V3 = [Infinity, Infinity, Infinity]
  let max: V3 = [-Infinity, -Infinity, -Infinity]
  let any = false
  for (const item of frame.items) {
    const geo = sceneApi.getGeometry(item.objectId)
    if (!geo) continue
    const { min: bmin, max: bmax } = geo.bounds
    const m = item.matrix as unknown as number[]
    for (let i = 0; i < 8; i++) {
      const x = i & 1 ? bmax[0] : bmin[0]
      const y = i & 2 ? bmax[1] : bmin[1]
      const z = i & 4 ? bmax[2] : bmin[2]
      const p: V3 = [
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
      ]
      any = true
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], p[k])
        max[k] = Math.max(max[k], p[k])
      }
    }
  }
  return any ? { min, max } : null
}

/**
 * 按包围盒八个角在相机右/上方向上的投影算距离，不用包围球，避免长条场景留大片空。
 */
function fitView(dirInput: V3, fov = 38): {
  position: V3
  target: V3
  fov: number
  near: number
  far: number
  projection: 'perspective'
  orthoHeight: number
} {
  const bounds = sceneBounds()
  const center: V3 = bounds
    ? [(bounds.min[0] + bounds.max[0]) / 2, (bounds.min[1] + bounds.max[1]) / 2, (bounds.min[2] + bounds.max[2]) / 2]
    : [0, 5, 0]

  const dir = norm(dirInput)
  const forward = norm([-dir[0], -dir[1], -dir[2]])
  const right = norm(cross(forward, [0, 1, 0]))
  const up = cross(right, forward)

  let halfW = 1
  let halfH = 1
  let halfD = 1
  if (bounds) {
    for (let i = 0; i < 8; i++) {
      const p: V3 = [
        i & 1 ? bounds.max[0] : bounds.min[0],
        i & 2 ? bounds.max[1] : bounds.min[1],
        i & 4 ? bounds.max[2] : bounds.min[2],
      ]
      const rel = sub(p, center)
      halfW = Math.max(halfW, Math.abs(dot(rel, right)))
      halfH = Math.max(halfH, Math.abs(dot(rel, up)))
      halfD = Math.max(halfD, Math.abs(dot(rel, forward)))
    }
  }

  const aspect = 1.5
  const vTan = Math.tan((fov * Math.PI) / 360)
  const hTan = vTan * aspect
  const distance = Math.max(halfH / vTan, halfW / hTan) * 1.18 + halfD

  return {
    position: [center[0] + dir[0] * distance, center[1] + dir[1] * distance, center[2] + dir[2] * distance],
    target: center,
    fov,
    near: 0.5,
    far: 3000,
    projection: 'perspective',
    orthoHeight: 80,
  }
}

/** 初始机位：让场景刚好占满视口 */
export function initialView(): ReturnType<typeof fitView> {
  return fitView([1, 0.55, 1])
}

/** 场景统计：对象/网格/机位/灯光/材质/关键帧 */
export function sceneCounts() {
  const doc = getCachedDoc()
  let objects = 0
  let meshes = 0
  for (const id in doc.objects) {
    if (!Object.prototype.hasOwnProperty.call(doc.objects, id)) continue
    objects++
    if (doc.objects[id]!.kind === 'mesh') meshes++
  }
  let keyframes = 0
  for (const aid in doc.animations) {
    if (!Object.prototype.hasOwnProperty.call(doc.animations, aid)) continue
    keyframes += doc.animations[aid]!.keyframes.length
  }
  return {
    objects,
    meshes,
    cameras: Object.keys(doc.cameras).length,
    lights: Object.keys(doc.lights).length,
    materials: Object.keys(doc.materials).length,
    keyframes,
  }
}

/** 把对象的可见性写回场景（走命令栈，可撤销） */
export function toggleVisible(id: string): void {
  const o = sceneApi.getObject(id as ObjectId)
  if (!o) return
  sceneApi.updateObject(id as ObjectId, { visible: !o.visible })
}

export interface SceneTourTableRowSpec {
  id: string
  label: string
  cells: string[]
  focusIds?: string[]
  focusGroupIds?: string[]
  focusNamePatterns?: string[]
  focusTags?: string[]
}

export interface SceneTourTableSpec {
  title: string
  note?: string
  columns: string[]
  rows: SceneTourTableRowSpec[]
}

export interface SceneTourChapterSpec {
  id: string
  section: string
  title: string
  description: string
  /** 优先使用的场景机位 ID（doc.cameras key 或 obj-cameraId） */
  cameraId?: string
  /** 手动绑定的直接聚焦网格 ID 列表 */
  focusIds?: string[]
  /** 聚焦分组 ID（自动展开其下全部网格） */
  focusGroupIds?: string[]
  /** 聚焦对象名称正则/关键词列表 */
  focusNamePatterns?: string[]
  /** 聚焦标签列表 */
  focusTags?: string[]
  /** 是否为节点特写全息章节（绑定在具体章节，与粒子模式互斥） */
  hologram?: boolean
  hologramLift?: number
  accentColor?: string
  /** 同步展示的数据明细表（如涉铁净距表） */
  table?: SceneTourTableSpec
  /** 三态连播时是否作为精选幕播放 */
  triModeHighlight?: boolean
  /** 持久化到场景文件的本幕专属视角 */
  savedView?: CameraView
}

export interface SceneOverviewTourPreset {
  programTitle?: string
  chapters: SceneTourChapterSpec[]
}

/** 从场景根分组 userData 中读取沙盘配置（地面标高、薄裙边、深度标尺） */
export function sceneSandtableConfig(): SandtableConfig {
  if (cachedSandtableCfg && cachedSandtableCfg.rev === docCacheRev) {
    return cachedSandtableCfg.value
  }
  const doc = getCachedDoc()
  let result: SandtableConfig = {}
  for (const obj of Object.values(doc.objects)) {
    const st = obj.userData?.sandtable
    if (st && typeof st === 'object') {
      result = st as SandtableConfig
      break
    }
  }
  cachedSandtableCfg = { rev: docCacheRev, value: result }
  return result
}

/** 从场景根分组 userData 中读取工程概况剧本配置 */
export function sceneOverviewTourConfig(): SceneOverviewTourPreset | null {
  const doc = sceneApi.getDocument()
  for (const obj of Object.values(doc.objects)) {
    const tour = obj.userData?.overviewTour
    if (tour && typeof tour === 'object' && Array.isArray((tour as SceneOverviewTourPreset).chapters)) {
      return tour as SceneOverviewTourPreset
    }
  }
  return null
}

/** 将用户编辑后的工程概况剧本（含自定义章节、全息配置、净距明细表与视角）写回当前场景文档（支持 Ctrl+S 存盘与撤销） */
export function saveOverviewTourToScene(preset: SceneOverviewTourPreset): boolean {
  const doc = sceneApi.getDocument()
  let host = Object.values(doc.objects).find((o) => o.userData?.overviewTour)
  if (!host) {
    host = doc.rootIds
      .map((id) => doc.objects[id])
      .find((o) => o && o.kind === 'group')
  }
  if (!host) {
    host = Object.values(doc.objects)[0]
  }
  if (!host) return false
  sceneApi.updateObject(host.id, {
    userData: {
      ...(host.userData ?? {}),
      overviewTour: preset,
    },
  })
  return true
}

/** 递归收集某个节点或其所在结构分组（整墩/整联）下的全部网格 ID，方便一键绑定全息或表格行 */
export function collectMeshIdsForNode(
  nodeId: string,
  scope: 'self' | 'parentGroup' = 'self'
): { label: string; meshIds: string[] } {
  const doc = sceneApi.getDocument()
  const target = doc.objects[nodeId as ObjectId]
  if (!target) return { label: '', meshIds: [] }

  let rootObj = target
  if (scope === 'parentGroup' && target.parentId) {
    const parent = doc.objects[target.parentId]
    // 不回退到全桥总根组，仅回退到具体桥墩/联跨/环境子分组
    if (parent && parent.kind === 'group' && parent.parentId !== null) {
      rootObj = parent
    }
  }

  const out: string[] = []
  const stack: ObjectId[] = [rootObj.id]
  const seen = new Set<string>()
  while (stack.length > 0) {
    const curId = stack.pop()!
    if (seen.has(curId as string)) continue
    seen.add(curId as string)
    const obj = doc.objects[curId]
    if (!obj) continue
    if (obj.kind === 'mesh') out.push(obj.id as string)
    for (const childId of obj.children) stack.push(childId)
  }
  return { label: rootObj.name, meshIds: out }
}

/** 列出当前场景中适合一键绑定的结构分组（联跨、桥墩、铁路等），降低手动找构件门槛 */
export function listQuickFocusGroups(): Array<{ id: string; name: string; meshCount: number }> {
  const doc = sceneApi.getDocument()
  const groups: Array<{ id: string; name: string; meshCount: number }> = []
  for (const obj of Object.values(doc.objects)) {
    if (obj.kind !== 'group') continue
    // 跳过最顶层唯一总根组（总根组太大不适合单幕特写）
    if (obj.parentId === null && doc.rootIds.filter((r) => doc.objects[r]?.kind === 'group').length === 1) {
      continue
    }
    const { meshIds } = collectMeshIdsForNode(obj.id as string, 'self')
    if (meshIds.length > 0) {
      groups.push({ id: obj.id as string, name: obj.name, meshCount: meshIds.length })
    }
  }
  return groups
}

/**
 * 为当前选中的桥墩/构件智能生成一条「临近铁路墩位净距」预填行：
 * 若场景中存在铁路构件，自动估算该构件到最近铁路中心线的水平距离，大幅降低手动录入成本。
 */
export function suggestClearanceRowForNode(nodeId: string): {
  label: string
  railName: string
  partType: string
  centerDist: string
  bedEdgeDist: string
  focusIds: string[]
} | null {
  const doc = sceneApi.getDocument()
  const obj = doc.objects[nodeId as ObjectId]
  if (!obj) return null

  const { label: groupLabel, meshIds } = collectMeshIdsForNode(nodeId, 'parentGroup')
  const shortCode =
    obj.name.match(/^(涉铁\d+#|\d+#)/)?.[1] ??
    groupLabel.match(/(涉铁\d+#|\d+#)/)?.[1] ??
    obj.name.slice(0, 14)

  const partType = /承台/.test(obj.name)
    ? '承台'
    : /墩柱/.test(obj.name)
      ? '墩柱'
      : /盖梁/.test(obj.name)
        ? '盖梁'
        : /桩/.test(obj.name)
          ? '桩基'
          : '结构'

  // 估算构件水平坐标中心
  const refPos = obj.transform.position
  // 1) 若场景写入了精确铁路中线参数 userData.railAxes，直接按垂距精准测算中心距与路肩边净距
  const railAxes: Array<{ name: string; cx: number; cz: number; nx: number; nz: number; halfBedW: number }> = []
  for (const o of Object.values(doc.objects)) {
    if (Array.isArray(o.userData?.railAxes)) {
      railAxes.push(...(o.userData.railAxes as typeof railAxes))
    }
  }
  const halfObj = /承台/.test(obj.name) ? 3.2 : 1.1
  let bestCenter = Infinity
  let bestEdge = Infinity
  let railName = '邻近既有铁路'

  if (railAxes.length > 0) {
    for (const rw of railAxes) {
      const perp = Math.abs((refPos[0] - rw.cx) * rw.nx + (refPos[2] - rw.cz) * rw.nz)
      const edge = perp - rw.halfBedW - halfObj
      if (edge < bestEdge) {
        bestEdge = edge
        bestCenter = perp
        railName = rw.name.replace(/（.*）/, '')
      }
    }
  } else {
    // 2) 通用兜底：检索场景中铁路相关构件估算水平距
    const railObjs = Object.values(doc.objects).filter(
      (o) => o.kind === 'mesh' && /铁路|钢轨|道砟|接触网/.test(o.name)
    )
    for (const r of railObjs) {
      const rp = r.transform.position
      const d = Math.hypot(refPos[0] - rp[0], refPos[2] - rp[2])
      if (d < bestCenter) {
        bestCenter = d
        bestEdge = Math.max(0.5, d - 6.6)
        if (/枫南/.test(r.name)) railName = '嘉兴至枫南市域铁路'
        else if (/沪昆/.test(r.name)) railName = '沪昆铁路'
        else if (/货运/.test(r.name)) railName = '货运走行线'
      }
    }
  }

  const hasDist = Number.isFinite(bestCenter) && bestCenter < 400
  const centerStr = hasDist ? `${bestCenter.toFixed(2)} m` : '待填 m'
  const edgeStr = hasDist ? `${Math.max(0.1, bestEdge).toFixed(2)} m` : '待填 m'

  return {
    label: shortCode,
    railName,
    partType,
    centerDist: centerStr,
    bedEdgeDist: edgeStr,
    focusIds: meshIds.length > 0 ? meshIds : [nodeId],
  }
}

/** 构建全场景对象语义映射（名称/图层/标签），供粒子模式按主梁/铁路/墩台/桩基分层提取 */
export function buildObjectSemanticsMap(): Map<string, { name?: string; layerId?: string; tags?: readonly string[] }> {
  const doc = getCachedDoc()
  const map = new Map<string, { name?: string; layerId?: string; tags?: readonly string[] }>()
  for (const obj of Object.values(doc.objects)) {
    if (obj.kind !== 'mesh') continue
    map.set(obj.id as string, {
      name: obj.name,
      layerId: obj.layerId as string | undefined,
      tags: obj.tags,
    })
  }
  return map
}

export { COMPONENT_LABEL }

// ── 倾斜摄影 / 实景地面图层场景接口 ─────────────────────────────────────

export type { ObliqueLayerRuntimeEntry, SceneGeoOriginCandidate }
export { subscribeObliqueRuntime, listObliqueRuntimeEntries, getObliqueRuntimeEntry }

export function getSceneGeoOrigin(): GeoOriginConfig | undefined {
  return readSceneGeoOrigin(sceneApi, getCachedDoc())
}

export function setSceneGeoOrigin(origin: GeoOriginConfig | undefined): void {
  writeSceneGeoOrigin(sceneApi, origin)
}

export function getObliqueLayers(): ObliqueLayerConfig[] {
  return readSceneObliqueLayers(sceneApi, getCachedDoc())
}

export function detectCurrentSceneGeoOrigin(): SceneGeoOriginCandidate {
  return detectSceneCandidateGeoOrigin(sceneApi)
}

export function getSceneTargetGroundY(
  getObjectBox: (id: string) => { min: [number, number, number]; max: [number, number, number] } | null,
): { y: number; sourceLabel: string } | null {
  const stGround = sceneSandtableConfig().groundY
  if (typeof stGround === 'number' && Number.isFinite(stGround)) {
    return { y: stGround, sourceLabel: '场景设计地面' }
  }
  return computeSceneModelGroundY(sceneApi, getObjectBox)
}

export async function addAndAuthorizeObliqueLayers(
  layers: ObliqueLayerConfig[],
  geoOrigin?: GeoOriginConfig,
): Promise<ObliqueLayerRuntimeEntry[]> {
  addObliqueLayersToScene(sceneApi, layers, geoOrigin, sceneFilePath)
  return Promise.all(layers.map((layer) => authorizeAndCacheObliqueLayer(layer, sceneFilePath)))
}

export function updateObliqueLayer(layerId: string, patch: Partial<ObliqueLayerConfig>): boolean {
  return updateObliqueLayerInScene(sceneApi, layerId, patch)
}

export function removeObliqueLayer(layerId: string): boolean {
  return removeObliqueLayerFromScene(sceneApi, layerId)
}

export function addObliqueZone(layerId: string, zone: FlattenCutoutZone): boolean {
  return addZoneToObliqueLayer(sceneApi, layerId, zone)
}

export function updateObliqueZone(
  layerId: string,
  zoneId: string,
  patch: Partial<FlattenCutoutZone>,
): boolean {
  return updateZoneInObliqueLayer(sceneApi, layerId, zoneId, patch)
}

export function removeObliqueZone(layerId: string, zoneId: string): boolean {
  return removeZoneFromObliqueLayer(sceneApi, layerId, zoneId)
}

export async function relocateObliqueLayerPath(
  layerId: string,
  newEntryOrDirPath: string,
): Promise<{ ok: boolean; error?: string }> {
  const layers = readSceneObliqueLayers(sceneApi)
  const target = layers.find((l) => l.id === layerId)
  if (!target) return { ok: false, error: '未找到指定图层' }

  const scan = await window.bimvz.oblique.scanSource(newEntryOrDirPath)
  if (scan.ok) {
    const matched =
      scan.source.candidates.find((c) => c.loadable && c.format === target.format) ??
      scan.source.candidates.find((c) => c.loadable)
    if (matched) {
      const sep = scan.rootDir.includes('\\') ? '\\' : '/'
      const normRoot = scan.rootDir.replace(/[\\/]+$/, '')
      const entryFilePath = `${normRoot}${sep}${matched.entryRelativePath.replace(/[\\/]+/g, sep)}`
      const dsmFilePath = matched.dsmRelativePath
        ? `${normRoot}${sep}${matched.dsmRelativePath.replace(/[\\/]+/g, sep)}`
        : undefined
      const metadataPath = matched.metadataRelativePath
        ? `${normRoot}${sep}${matched.metadataRelativePath.replace(/[\\/]+/g, sep)}`
        : undefined
      const relEntry = computeRelativePathFromScene(sceneFilePath, entryFilePath)
      const relDsm = computeRelativePathFromScene(sceneFilePath, dsmFilePath)
      updateObliqueLayerInScene(sceneApi, layerId, {
        sourceRootPath: scan.rootDir,
        entryFilePath,
        dsmFilePath,
        metadataPath,
        relativeEntryPath: relEntry,
        relativeDsmPath: relDsm,
      })
      const updated = readSceneObliqueLayers(sceneApi).find((l) => l.id === layerId)!
      const rt = await authorizeAndCacheObliqueLayer(updated, sceneFilePath)
      return rt.authState === 'authorized'
        ? { ok: true }
        : { ok: false, error: rt.errorMessage ?? '重新授权失败' }
    }
  }

  // 直接将选中路径作为入口文件重试授权
  const relEntry = computeRelativePathFromScene(sceneFilePath, newEntryOrDirPath)
  updateObliqueLayerInScene(sceneApi, layerId, {
    entryFilePath: newEntryOrDirPath,
    relativeEntryPath: relEntry,
  })
  const updated = readSceneObliqueLayers(sceneApi).find((l) => l.id === layerId)!
  const rt = await authorizeAndCacheObliqueLayer(updated, sceneFilePath)
  return rt.authState === 'authorized'
    ? { ok: true }
    : { ok: false, error: rt.errorMessage ?? '新路径中未找到有效入口文件' }
}
