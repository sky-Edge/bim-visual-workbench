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
  /** 是否为不可拆分的整体模型（如构件库施工机械整机，在大纲中不展开零散部件） */
  isWholeModel?: boolean
  /** 整体模型类型显示名（如 "施工机械" / "整体模型"） */
  wholeModelLabel?: string
  materialName?: string
  tags?: string[]
  /** 专用参数：键值即标签与数值，单位由 unit 决定 */
  params?: Array<{ label: string; value: number | string; unit?: string }>
  /** 若为荧光高亮区域，标注其子母层级角色与颜色 */
  zoneRole?: 'parent' | 'child' | 'standalone'
  zoneColor?: string
  /** 若为自由插入的三维文字指示，标注其颜色与标记 */
  isTextIndicator?: boolean
}

export type OutlineViewMode = 'tree' | 'category'

export interface OutlinePanelProps {
  nodes: SceneNodeView[]
  rootIds: string[]
  selectedId: string | null
  /** 多选集合（传入时大纲同步高亮全部选中项） */
  selectedIds?: string[]
  onSelect: (id: string) => void
  /** 支持 Ctrl 加选/反选、Shift 连续多选 */
  onSelectWithOp?: (ids: string[], op: 'replace' | 'add' | 'subtract' | 'toggle') => void
  onToggleVisible: (id: string) => void
  /** 批量设置显隐（自动归类模式下点击分类小眼睛时单事务批量显隐） */
  onBatchToggleVisible?: (ids: string[], visible: boolean) => void
  /** 双击一行：机位节点用来切机位，其它节点可以先聚焦 */
  onActivate?: (id: string) => void
  /** 拖拽改父子：拖到组节点＝成为子级，拖到网格＝与它同级，拖到空白＝移到根级 */
  onReparent?: (id: string, newParentId: string | null) => void
  /** 一键把根目录散落对象按自动归类结果整理进场景编组（可撤销） */
  onAutoGroupScene?: () => void
  /** 默认视图模式：'tree' 结构树 / 'category' 自动归类 */
  defaultViewMode?: OutlineViewMode
}

export interface BatchTransformDeltaInput {
  translation?: Vec3
  rotationEulerDeg?: Vec3
  scale?: Vec3
  aroundGroupCenter?: boolean
}

export interface InspectorPanelProps {
  node: SceneNodeView | null
  /** 当前多选节点集合（长度 >= 2 时切换为多选批量属性面板） */
  selectedNodes?: SceneNodeView[]
  /** 改名；不传则只读 */
  onRename?: (name: string) => void
  /** 改位置/缩放的分量；不传则只读 */
  onPatchTransform?: (field: 'position' | 'scale', axis: 0 | 1 | 2, value: number) => void
  /** 改旋转欧拉角分量（度，[绕X°, 绕Y°, 绕Z°]）；不传则只读 */
  onPatchRotation?: (axis: 0 | 1 | 2, degValue: number) => void
  /** 多选批量增量变换（平移/旋转/缩放，支持绕联合中心或各自原地） */
  onBatchTransform?: (delta: BatchTransformDeltaInput) => void
  /** 批量设置显隐 */
  onBatchVisible?: (visible: boolean) => void
  /** 批量设置锁定 */
  onBatchLocked?: (locked: boolean) => void
  /** 打开标高调整弹窗 */
  onOpenElevation?: () => void
  /** 切显隐/锁定；不传则只读 */
  onToggle?: (field: 'visible' | 'locked') => void
  /** 复制当前对象（含多选批量复制），不传则隐藏按钮 */
  onDuplicate?: () => void
  /** 删除当前对象（含多选批量删除，可撤销），不传则隐藏按钮 */
  onDelete?: () => void
  /** 选中机位对象时传相机记录，属性面板出相机参数 */
  camera?: CameraViewData | null
  /** 选中灯光对象时传灯光记录，属性面板出灯光参数 */
  light?: LightViewData | null
  cameraPresets?: CameraPresetView[]
  onPatchCamera?: (patch: CameraPatchView) => void
  onApplyCameraPreset?: (presetId: string) => void
  /** 把当前三维视口的自由视角一键写入本机位 */
  onMatchCurrentView?: () => void
  /** 立即切入本机位镜头检查取景构图 */
  onEnterCamera?: () => void
  onPatchLight?: (patch: LightPatchView) => void
  /** 选中三维网格构件时的结构工程参数（标高 / 高度或桩长 / 横坡 / 纵坡） */
  structural?: StructuralViewData | null
  onPatchStructural?: (patch: StructuralPatchView) => void
  /** 将当前工程标高与坡度一键同步到同墩同类构件 */
  onSyncStructuralToPier?: () => void
  /** 选中荧光高亮区域时传区域视图数据，属性面板出荧光高亮区域参数 */
  highlightZone?: HighlightZoneViewData | null
  onPatchHighlightZone?: (patch: HighlightZonePatchView) => void
  /** 在当前区域内直接开始绘制子级高亮区域 */
  onAddChildZone?: (parentZoneId: string, shape: 'rect' | 'polygon') => void
  /** 点击母区/子区跳转选中 */
  onSelectZone?: (zoneId: string) => void
  /** 选中三维文字指示时传视图数据，属性面板出文字指示参数 */
  textIndicator?: TextIndicatorViewData | null
  onPatchTextIndicator?: (patch: TextIndicatorPatchView) => void
  /** 选中普通标注（尺寸/引线/文字/剖切）时传视图数据，支持修改文字、色彩与字号 */
  annotation?: AnnotationViewData | null
  onPatchAnnotation?: (patch: AnnotationPatchView) => void
}

export type HighlightZonePatternView = 'auto' | 'grid' | 'hatch' | 'crosshatch' | 'dots'

export interface HighlightZoneViewData {
  id: string
  shape: 'rect' | 'polygon'
  label: string
  color: string
  baseY: number
  height: number
  opacity: number
  glowIntensity: number
  showLabel: boolean
  vertexCount: number
  areaSqm: number
  hierarchyRole: 'parent' | 'child' | 'standalone'
  parentZoneId: string | null
  parentZoneLabel: string | null
  childZones: Array<{ id: string; label: string; color: string }>
  availableParents: Array<{ id: string; label: string; color: string }>
  pattern: HighlightZonePatternView
}

export type HighlightZonePatchView = Partial<{
  label: string
  color: string
  baseY: number
  height: number
  opacity: number
  glowIntensity: number
  showLabel: boolean
  parentZoneId: string | null
  pattern: HighlightZonePatternView
}>

export interface TextIndicatorViewData {
  id: string
  text: string
  style: 'leader' | 'text'
  color: string
  anchor: Vec3
  lift: number
  size: number
  parentZoneId: string | null
  availableZones: Array<{ id: string; label: string; color: string }>
}

export type TextIndicatorPatchView = Partial<{
  text: string
  style: 'leader' | 'text'
  color: string
  anchor: Vec3
  lift: number
  size: number
  parentZoneId: string | null
}>

export interface AnnotationViewData {
  id: string
  type: 'text' | 'dimension' | 'leader' | 'section'
  text: string
  color: string
  size: number
}

export type AnnotationPatchView = Partial<{
  text: string
  color: string
  size: number
}>

export interface StructuralViewData {
  /** 当前底面标高（场景相对 Y，米） */
  baseY: number
  /** 当前顶面标高（场景相对 Y，米） */
  topY: number
  /** 高度或桩长（米） */
  height: number
  /** 高度字段显示文案（如 "桩长" / "承台厚" / "高度"） */
  heightLabel: string
  /** 底/顶标高语义标签（如 桩基为 "桩底标高 / 桩顶标高"，承台为 "承台底标高 / 承台顶标高"） */
  baseLabel?: string
  topLabel?: string
  /** 该结构物是否具有横坡/纵坡概念（桩基、承台、垫层、墩柱为 false，不展示以免误导） */
  showSlope?: boolean
  /** 横坡（百分比，如 2 表示 +2%） */
  crossSlopePct: number
  /** 纵坡（百分比，如 1.5 表示 +1.5%） */
  longSlopePct: number
  /** 可选：原始绝对设计底标高（海拔，只读参考） */
  absoluteBaseY?: number
  /** 可选：归属墩号（有值时可一键同步本墩同类） */
  pierLabel?: string
  /** 可选：图层名 */
  layerName?: string
  /** 本墩同类可同步数量（> 1 时显示同步按钮） */
  samePierCount?: number
}

export type StructuralPatchView = Partial<{
  baseY: number
  topY: number
  height: number
  crossSlopePct: number
  longSlopePct: number
}>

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
