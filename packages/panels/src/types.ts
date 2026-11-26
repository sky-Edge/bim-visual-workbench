/**
 * 面板侧的数据视图。
 *
 * W0 用假数据渲染；W1 换成 core-types 的 SceneObject 时，
 * 字段名与这里保持一致，只换数据来源，不改组件。
 */

export type Vec3 = [number, number, number]
export type Quat = [number, number, number, number]

export type NodeKind = 'mesh' | 'camera' | 'light' | 'group' | 'annotation'

export interface TransformView {
  position: Vec3
  rotation: Quat
  scale: Vec3
}

export interface SceneNodeView {
  id: string
  name: string
  kind: NodeKind
  parentId: string | null
  children: string[]
  transform: TransformView
  visible: boolean
  locked: boolean
  frozen: boolean
  renderable: boolean
  /** 参数化构件的类型键，决定属性面板出哪张参数表 */
  componentType?: string
  materialName?: string
  tags?: string[]
  /** 专用参数：键值即标签与数值，单位由 unit 决定 */
  params?: Array<{ label: string; value: number | string; unit?: string }>
}

export interface OutlinePanelProps {
  nodes: SceneNodeView[]
  rootIds: string[]
  selectedId: string | null
  onSelect: (id: string) => void
  onToggleVisible: (id: string) => void
  /** 双击一行：机位节点用来切机位，其它节点可以先聚焦 */
  onActivate?: (id: string) => void
  /** 拖拽改父子：拖到组节点＝成为子级，拖到网格＝与它同级，拖到空白＝移到根级 */
  onReparent?: (id: string, newParentId: string | null) => void
}

export interface InspectorPanelProps {
  node: SceneNodeView | null
  /** 改名；不传则只读 */
  onRename?: (name: string) => void
  /** 改位置/缩放的分量；不传则只读 */
  onPatchTransform?: (field: 'position' | 'scale', axis: 0 | 1 | 2, value: number) => void
  /** 切显隐/锁定；不传则只读 */
  onToggle?: (field: 'visible' | 'locked') => void
  /** 复制当前对象（含子对象），不传则隐藏按钮 */
  onDuplicate?: () => void
  /** 删除当前对象（可撤销），不传则隐藏按钮 */
  onDelete?: () => void
  /** 选中机位对象时传相机记录，属性面板出相机参数 */
  camera?: CameraViewData | null
  /** 选中灯光对象时传灯光记录，属性面板出灯光参数 */
  light?: LightViewData | null
  cameraPresets?: CameraPresetView[]
  onPatchCamera?: (patch: CameraPatchView) => void
  onApplyCameraPreset?: (presetId: string) => void
  onPatchLight?: (patch: LightPatchView) => void
}

export interface CameraViewData {
  id: string
  name: string
  projection: 'perspective' | 'orthographic'
  position: Vec3
  target: Vec3
  fov: number
  orthoHeight: number
  near: number
  far: number
}

export type CameraPatchView = Partial<{
  projection: 'perspective' | 'orthographic'
  position: Vec3
  target: Vec3
  fov: number
  orthoHeight: number
  near: number
  far: number
}>

export interface CameraPresetView {
  id: string
  label: string
}

export type LightKindView = 'directional' | 'ambient' | 'hemisphere' | 'point'

export interface LightViewData {
  id: string
  name: string
  kind: LightKindView
  color: Vec3
  intensity: number
  position: Vec3
  target: Vec3
  range?: number
  groundColor?: Vec3
  castShadow: boolean
}

export type LightPatchView = Partial<{
  kind: LightKindView
  color: Vec3
  intensity: number
  position: Vec3
  target: Vec3
  range: number
  groundColor: Vec3
  castShadow: boolean
}>

export interface AtmosphereView {
  id: string
  skyTop: Vec3
  skyHorizon: Vec3
  skyGround: Vec3
  sunDir: Vec3
  sunColor: Vec3
  sunIntensity: number
  ambientIntensity: number
  fog: { color: Vec3; near: number; far: number } | null
  exposure: number
  technical: boolean
  renderMode?: 'pbr' | 'white' | 'wireframe' | 'blueprint'
}

export type AtmospherePatchView = Partial<Omit<AtmosphereView, 'id'>>

export interface AtmospherePresetView {
  id: string
  label: string
  technical: boolean
  renderMode?: 'pbr' | 'white' | 'wireframe' | 'blueprint'
}

export interface AtmospherePanelProps {
  atmosphere: AtmosphereView
  presets: AtmospherePresetView[]
  onApplyPreset: (id: string) => void
  onPatch: (patch: AtmospherePatchView) => void
}

/** 材质面板的只读视图，字段与 core-types Material 对齐 */
export interface MaterialView {
  id: string
  name: string
  preset: string
  baseColor: Vec3
  roughness: number
  metalness: number
  opacity: number
  doubleSided: boolean
  textureScale: number
  /** 有多少个网格对象正在用这个材质 */
  usedBy: number
}

export type MaterialPatchView = {
  name?: string
  baseColor?: Vec3
  roughness?: number
  metalness?: number
  opacity?: number
  doubleSided?: boolean
  textureScale?: number
}

export interface MaterialPanelProps {
  materials: MaterialView[]
  selectedMaterialId: string | null
  /** 当前选中的场景对象名；没有选中时为 null */
  selectedObjectName: string | null
  onSelectMaterial: (id: string) => void
  onPatchMaterial: (id: string, patch: MaterialPatchView) => void
  /** 把当前材质指定给选中对象 */
  onAssignToSelected: () => void
  onCreateMaterial: () => void
  onDeleteMaterial: (id: string) => void
  /** 场景默认材质不能删：删了会让未显式指定材质的对象失去回落目标 */
  canDeleteMaterial: boolean
}
