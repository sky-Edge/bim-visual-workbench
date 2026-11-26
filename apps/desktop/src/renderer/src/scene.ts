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
import { createSceneApi } from '@bimvz/scene-core'
import type {
  AtmospherePatchView,
  AtmospherePresetView,
  AtmosphereView,
  CameraPatchView,
  CameraPresetView,
  CameraViewData,
  LightPatchView,
  LightViewData,
  MaterialPatchView,
  MaterialView,
  SceneNodeView,
} from '@bimvz/panels'
import type { CameraView, RenderFrameState } from '@bimvz/viewport'
import sampleScene from '../../../../../fixtures/sample-scene.json'

const initial = sampleScene as unknown as SceneDocument

/** 全局唯一的场景 API；所有写操作都必须走它 */
export const sceneApi = createSceneApi(initial)

/** 当前看向哪个机位（影响出图；预览由轨道相机覆盖） */
let activeCameraId: ObjectId | null = null

/** 时间轴只维护这两个值：引擎按 time 采样，界面不插值 */
let currentTime = 0
let activeAnimationId: AnimationId | null = null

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

export const sceneMeta = {
  name: sceneApi.getDocument().meta.name,
  projectName: sceneApi.getDocument().meta.projectName,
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

function toNodeView(o: SceneObject, doc: SceneDocument): SceneNodeView {
  return {
    id: o.id as string,
    name: o.name,
    kind: o.kind,
    parentId: (o.parentId as string | null) ?? null,
    children: o.children.map((c) => c as string),
    transform: {
      position: [...o.transform.position] as Vec3,
      rotation: [...o.transform.rotation] as [number, number, number, number],
      scale: [...o.transform.scale] as Vec3,
    },
    visible: o.visible,
    locked: o.locked,
    // A 线当前没有「冻结/可渲染」这两个字段，先按语义映射
    frozen: false,
    renderable: o.kind === 'mesh',
    componentType: o.component?.kind,
    materialName: o.kind === 'mesh' ? materialNameOf(o, doc) : undefined,
    tags: o.tags.length ? [...o.tags] : undefined,
    params: paramsOf(o),
  }
}

/** 大纲节点：按 A 线文档顺序，children 自带顺序 */
export function buildNodes(): SceneNodeView[] {
  const doc = sceneApi.getDocument()
  return sceneApi.listObjects().map((o) => toNodeView(o, doc))
}

export function buildRootIds(): string[] {
  return sceneApi.getDocument().rootIds.map((id) => id as string)
}

export function componentLabel(kind: string | undefined): string | undefined {
  return kind ? COMPONENT_LABEL[kind] ?? kind : undefined
}

/** A 线的帧：材质表、默认材质、动画采样都在引擎里，这里只传时间 */
export function getFrame(width: number, height: number): RenderFrameState {
  return sceneApi.buildFrameState({
    width,
    height,
    time: currentTime,
    animationId: activeAnimationId,
    ...(activeCameraId ? { cameraObjectId: activeCameraId } : {}),
  })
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
  sceneApi.updateObject(id as ObjectId, { name: next })
}

export function patchTransform(id: string, field: 'position' | 'scale', axis: 0 | 1 | 2, value: number): void {
  if (!Number.isFinite(value)) return
  const obj = sceneApi.getObject(id as ObjectId)
  if (!obj) return
  const arr = [...obj.transform[field]] as Vec3
  arr[axis] = value
  if (field === 'position') sceneApi.updateObject(id as ObjectId, { transform: { position: arr } })
  else sceneApi.updateObject(id as ObjectId, { transform: { scale: arr } })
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

/** 新建一个参数化构件：父级为根，材质取默认材质 */
export function addComponent(kind: ComponentKind, params: Record<string, number>, label: string): string {
  const doc = sceneApi.getDocument()
  const same = Object.values(doc.objects).filter((o) => o.component?.kind === kind).length
  const bounds = sceneBounds()
  const center: Vec3 = bounds
    ? [(bounds.min[0] + bounds.max[0]) / 2, bounds.min[1], (bounds.min[2] + bounds.max[2]) / 2]
    : [0, 0, 0]
  const id = sceneApi.createObject({
    name: `${label}${same + 1}`,
    kind: 'mesh',
    component: { kind, params },
    ...(doc.settings.defaultMaterialId ? { materialId: doc.settings.defaultMaterialId } : {}),
    transform: { position: [center[0] + 10, center[1], center[2]] },
  })
  return id as string
}

export function duplicateObject(id: string): string | null {
  const ids = sceneApi.duplicateObject(id as ObjectId, { deep: true, offset: [3, 0, 3] })
  return ids.length ? (ids[0] as string) : null
}

export function deleteObject(id: string): void {
  sceneApi.deleteObject(id as ObjectId)
}

export function reparentObject(id: string, newParentId: string | null): void {
  sceneApi.reparent(id as ObjectId, newParentId ? (newParentId as ObjectId) : null)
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

/** 材质视图：带「多少网格在用」统计，供右侧材质面板 */
export function listMaterialViews(): MaterialView[] {
  const doc = sceneApi.getDocument()
  const meshes = Object.values(doc.objects).filter((o) => o.kind === 'mesh')
  return sceneApi.listMaterials().map((m) => {
    const usedBy = meshes.filter((o) => (o.materialId ?? doc.settings.defaultMaterialId) === m.id).length
    return {
      id: m.id as string,
      name: m.name,
      preset: m.preset,
      baseColor: [...m.baseColor] as Vec3,
      roughness: m.roughness,
      metalness: m.metalness,
      opacity: m.opacity,
      doubleSided: m.doubleSided,
      textureScale: m.textureScale,
      usedBy,
    }
  })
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
  sceneApi.assignMaterial([objectId as ObjectId], materialId ? (materialId as MaterialId) : null)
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

/** 新建机位：挂到根级并返回新对象 id，供界面选中 */
export function addCamera(): string | null {
  const doc = sceneApi.getDocument()
  const view = fitView(CAMERA_PRESET_DEFS[0].dir, 38)
  const name = `机位${Object.keys(doc.cameras).length + 1}`
  const cameraId = sceneApi.createCamera({
    name,
    position: [...view.position] as Vec3,
    target: [...view.target] as Vec3,
    fov: 38,
    projection: 'perspective',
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
  if (path === 'light.intensity') {
    const light = obj.lightId ? sceneApi.getLight(obj.lightId) : null
    return light?.intensity ?? 1
  }
  if (path === 'transform.position') return [...obj.transform.position] as Vec3
  if (path === 'transform.rotation') return [...obj.transform.rotation] as [number, number, number, number]
  if (path === 'transform.scale') return [...obj.transform.scale] as Vec3
  if (path === 'visible') return obj.visible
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

const ATMOSPHERE_PRESETS: Array<{ id: string; label: string; state: AtmosphereState }> = [
  {
    id: 'clear',
    label: '晴天',
    state: {
      ...DEFAULT_ATMOSPHERE,
      id: 'clear',
    },
  },
  {
    id: 'cloudy',
    label: '多云',
    state: {
      ...DEFAULT_ATMOSPHERE,
      id: 'cloudy',
      skyTop: [0.24, 0.35, 0.48],
      skyHorizon: [0.68, 0.74, 0.8],
      skyGround: [0.35, 0.36, 0.37],
      sunColor: [1, 0.97, 0.9],
      sunIntensity: 1.6,
      ambientIntensity: 0.55,
      fog: { color: [0.65, 0.7, 0.76], near: 400, far: 2200 },
      exposure: 1.04,
    },
  },
  {
    id: 'overcast',
    label: '阴',
    state: {
      ...DEFAULT_ATMOSPHERE,
      id: 'overcast',
      skyTop: [0.32, 0.36, 0.4],
      skyHorizon: [0.58, 0.61, 0.63],
      skyGround: [0.32, 0.33, 0.34],
      sunColor: [0.9, 0.92, 0.95],
      sunIntensity: 0.8,
      ambientIntensity: 0.75,
      fog: { color: [0.58, 0.61, 0.64], near: 220, far: 1500 },
      exposure: 1.08,
    },
  },
  {
    id: 'dusk',
    label: '黄昏',
    state: {
      ...DEFAULT_ATMOSPHERE,
      id: 'dusk',
      skyTop: [0.12, 0.16, 0.32],
      skyHorizon: [0.95, 0.53, 0.28],
      skyGround: [0.28, 0.22, 0.18],
      sunDir: [0.8, 0.18, 0.45],
      sunColor: [1, 0.6, 0.32],
      sunIntensity: 2.8,
      ambientIntensity: 0.22,
      fog: { color: [0.72, 0.43, 0.32], near: 300, far: 1800 },
      exposure: 1.02,
    },
  },
  {
    id: 'night',
    label: '夜景',
    state: {
      ...DEFAULT_ATMOSPHERE,
      id: 'night',
      skyTop: [0.015, 0.025, 0.07],
      skyHorizon: [0.08, 0.12, 0.2],
      skyGround: [0.04, 0.05, 0.07],
      sunColor: [0.55, 0.65, 1],
      sunIntensity: 0.35,
      ambientIntensity: 0.12,
      fog: { color: [0.04, 0.07, 0.12], near: 250, far: 1200 },
      exposure: 1.35,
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
  sceneApi.setAtmosphere({ ...preset.state })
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
  const doc = sceneApi.getDocument()
  return {
    objects: Object.keys(doc.objects).length,
    meshes: Object.values(doc.objects).filter((o) => o.kind === 'mesh').length,
    cameras: Object.keys(doc.cameras).length,
    lights: Object.keys(doc.lights).length,
    materials: Object.keys(doc.materials).length,
    keyframes: Object.values(doc.animations).reduce((n, a) => n + a.keyframes.length, 0),
  }
}

/** 把对象的可见性写回场景（走命令栈，可撤销） */
export function toggleVisible(id: string): void {
  const o = sceneApi.getObject(id as ObjectId)
  if (!o) return
  sceneApi.updateObject(id as ObjectId, { visible: !o.visible })
}

export { COMPONENT_LABEL }
