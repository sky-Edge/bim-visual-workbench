/**
 * 视口侧类型（B 线自有部分）。
 *
 * 场景契约一律从 @bimvz/core-types 取。A 线 W4 后合同已冻结，
 * RenderFrameState 自带 materials + defaultMaterialId，B 侧不再包壳。
 */

import type {
  AtmosphereState,
  Bounds3,
  ColorRGB,
  GeometryData,
  Light,
  Mat4,
  Material,
  Quat,
  RenderFrameState,
  RenderItem,
  ResolvedCamera,
  Transform,
  Vec3,
} from '@bimvz/core-types'
import type { GeoOriginConfig, ObliqueLayerConfig } from '@bimvz/geo-oblique'

export type {
  AtmosphereState,
  Bounds3,
  ColorRGB,
  GeoOriginConfig,
  GeometryData,
  Light,
  Mat4,
  Material,
  ObliqueLayerConfig,
  Quat,
  RenderFrameState,
  RenderItem,
  ResolvedCamera,
  Transform,
  Vec3,
}

/** 相机位姿：轨道控制器只维护这几个量，矩阵由适配器算 */
export interface CameraView {
  position: Vec3
  target: Vec3
  fov: number
  near: number
  far: number
  projection: 'perspective' | 'orthographic'
  orthoHeight: number
}

/** 标注对象：A 线只存载荷，B 线负责画出来 */
export interface AnnotationItem {
  objectId: string
  type: 'text' | 'dimension' | 'leader' | 'section'
  text?: string
  from?: Vec3
  to?: Vec3
  size?: number
  /** 可选主题色（CSS hex，默认工程金 '#ffd166'） */
  color?: string
  /** 当前是否选中（视口高亮指示） */
  selected?: boolean
  /** 是否为自由插入的三维文字指示（带锚点光环、可拾取、支持拖拽移动） */
  indicator?: boolean
}

/** C8 实时剖切面配置：视口预览与离屏出图共用同一组裁剪面 */
export interface ClipPlaneSpec {
  enabled: boolean
  axis: 'x' | 'y' | 'z'
  /** 剖切面沿该轴的坐标位置（米） */
  position: number
  /** 翻转保留侧 */
  flipped?: boolean
}

/** 视口内 3D 摄像机可视标示（机身 + 视锥 + 视线 + 目标点，出图时自动隐藏） */
export interface ViewportCameraMarker {
  objectId: string
  name: string
  position: Vec3
  target: Vec3
  fov: number
  projection: 'perspective' | 'orthographic'
  orthoHeight: number
  /** 是否正处于该机位内部视角（在机位内部时隐藏自身机身避免挡镜头） */
  active?: boolean
}

/** 区域高亮框选形状：地面矩形或自由多边形 */
export type HighlightZoneShape = 'rect' | 'polygon'

/** 区域高亮底面填充图案（auto = 按子母层级与重叠关系自动错开分配） */
export type HighlightZonePattern = 'auto' | 'grid' | 'hatch' | 'crosshatch' | 'dots'

/** 视口交互框选绘制模式（road = 施工便道走线；callout = 拾取三维表面插入文字指示） */
export type ZoneDrawMode = 'none' | 'rect' | 'polygon' | 'road' | 'callout'

/** 三维文字指示点击落点结果 */
export interface CalloutDraftResult {
  /** 拾取到的 3D 表面或地面世界坐标 [x, y, z] */
  position: Vec3
  /** 落点在画布中的相对像素位置（用于定位悬浮编辑条） */
  screenAnchor?: { x: number; y: number }
}

/** 3D 场景荧光区域高亮围幕数据（渲染输入） */
export interface HighlightZoneItem {
  objectId: string
  shape: HighlightZoneShape
  /** 地面闭合轮廓点集（XZ 平面世界坐标，单位米，>= 3 点） */
  points: Array<[number, number]>
  /** 底面标高（世界 Y，米） */
  baseY: number
  /** 向上光幕高度（米） */
  height: number
  /** 荧光主色（CSS hex，如 '#00f5d4'） */
  color: string
  /** 文字标识 */
  label: string
  /** 光幕不透明度系数（0.15~1.0，默认 0.72） */
  opacity?: number
  /** 荧光发光倍率（0.5~3.0，默认 1.45） */
  glowIntensity?: number
  /** 文字牌相对光幕顶部的额外抬高（米，默认 1.5） */
  labelOffset?: number
  /** 是否显示文字标识（默认 true） */
  showLabel?: boolean
  /** 当前是否选中 */
  selected?: boolean
  /** 所属母区 ID（存在时作为子级区域渲染） */
  parentZoneId?: string | null
  /** 所属母区名称（用于在子区悬浮牌展示层级归属） */
  parentZoneLabel?: string
  /** 所属母区主题色（用于在子区标牌与归属连线着色） */
  parentZoneColor?: string
  /** 所属母区世界锚点（用于绘制子母归属引导线） */
  parentZoneAnchor?: Vec3
  /** 层级角色（由布局器或场景层计算：parent = 含子区的母区，child = 子区，standalone = 独立区） */
  hierarchyRole?: 'parent' | 'child' | 'standalone'
  /** 嵌套深度（0 = 顶层，1 = 子区，2+ = 深层子区） */
  hierarchyDepth?: number
  /** 下属直接子区数量 */
  childCount?: number
  /** 底面图案模式（默认 'auto'） */
  pattern?: HighlightZonePattern
  /** 边界线样式（solid = 实线双边；dashed = 流动虚线，默认按子母级与重叠自动分配） */
  contourStyle?: 'solid' | 'dashed'
  /** 底面防 Z-fighting 微抬高（米，由布局器按层级与重叠度自动计算） */
  layerOffsetY?: number
  /** 导引线在地面/光幕的起点 XZ 坐标（默认质心；母区有子区时自动避让到外缘） */
  anchorXZ?: [number, number]
  /** 悬浮文字牌相对锚点的防重叠 XZ 偏移（米） */
  labelOffsetXZ?: [number, number]
}

/** 框选绘制完成后的几何与屏幕定位结果 */
export interface ZoneDraftResult {
  shape: HighlightZoneShape
  points: Array<[number, number]>
  baseY: number
  /** 区域中心在画布中的相对像素位置（用于定位悬浮编辑条） */
  screenAnchor?: { x: number; y: number }
}

/** 当前区域框选交互状态 */
export interface ZoneDrawState {
  mode: ZoneDrawMode
  /** 当前正在绘制中的顶点数（多边形）或 0/2（矩形） */
  vertexCount: number
  /** 是否正在绘制草图过程中 */
  drawing: boolean
}

/** 施工便道走线绘制结果：地面闭合多边形 → 便道中线点列 */
export interface RoadRingResult {
  /** 走线闭合点列（XZ 平面世界坐标，米，>= 3 点） */
  points: Array<[number, number]>
  /** 底面标高（世界 Y，米） */
  baseY: number
}

/** 倾斜摄影 / 正射地面图层渲染输入（由主进程协议白名单转换后的流式 URL，不含裸磁盘路径） */
export interface ObliqueLayerRenderItem {
  config: ObliqueLayerConfig
  /** 入口 URL（如 bimvz-oblique://root/<token>/tileset.json 或 result.tif） */
  entryUrl: string
  /** 配套 DSM/DEM 高程 GeoTIFF URL */
  dsmUrl?: string
  /** World File (.tfw/.jgw/.pgw) 文本内容（当 GeoTIFF 缺少 GeoKeys 时回退） */
  worldFileText?: string
  /** 配套 .prj WKT 坐标系定义文本（当 GeoTIFF 缺 EPSG 或为 32767 自定义投影时回退） */
  prjText?: string
  /** DJI Terra / ContextCapture metadata.xml 文本内容 */
  metadataXmlText?: string
  /** 多分块 OBJ / GLB 入口 URL 列表 */
  meshUrls?: string[]
  /** 场景默认基准地面 Y（无 GeoOrigin 智能居中贴地或 DSM 自动贴地时参考，默认 0） */
  sceneGroundY?: number
  /** 现有工程模型水平包围盒中心 [centerX, centerZ]（无 GeoOrigin 智能居中模式水平对准模型用） */
  sceneModelCenterXZ?: [number, number]
}

/** 倾斜摄影图层运行时加载状态 */
export interface ObliqueLayerRuntimeStatus {
  id: string
  state: 'idle' | 'loading' | 'ready' | 'error'
  message?: string
  /** 转换到场景局部后的三维包围盒 [minX, minY, minZ, maxX, maxY, maxZ] */
  boundsLocal?: [number, number, number, number, number, number]
  /** 图层当前在场景中的稳健地面参考高程 Y（过滤 DSM 极端飞点，供一键高程贴合使用） */
  groundYLocal?: number
  /** 已加载瓦片/分块数量 */
  loadedTiles?: number
}

/**
 * 渲染一帧的全部输入：A 线 RenderFrameState + B 线标注、剖切、机位、区域荧光光幕与倾斜摄影实景地面。
 * annotations / clip / cameras / highlightZones / geoOrigin / obliqueLayers 不放进 RenderItem，避免污染 A 线冻结的帧契约。
 */
export type ViewportFrame = RenderFrameState & {
  annotations?: AnnotationItem[]
  /** 全局标注文字大小倍率（默认 1.0，范围 0.4~3.0） */
  annotationScale?: number
  clip?: ClipPlaneSpec
  cameras?: ViewportCameraMarker[]
  highlightZones?: HighlightZoneItem[]
  geoOrigin?: GeoOriginConfig
  obliqueLayers?: ObliqueLayerRenderItem[]
  /** 整体模型/装配体根 ID → 下属可渲染子网格 ID 列表（供视口作为单个整体高亮、求包围盒、聚焦与变换） */
  compositeGroups?: Record<string, string[]>
  /** 子网格 ID → 所属整体模型根 ID（视口射线拾取与双击聚焦自动归并为整机） */
  partToWholeMap?: Record<string, string>
}

export interface CaptureSize {
  width: number
  height: number
  transparent?: boolean
  /** 正式图片采用 2×2 超采样；缩略预览与视频可关闭以保证速度。 */
  supersample?: boolean
}

/**
 * 渲染适配器。B 线实现，A 线不参与。
 *
 * 与文档契约的差异（ICR-B-001）：renderFrame 去掉 scene 参数，
 * 因为 FrameState 里已经有算好的 items，再传文档只会让两边各读一半。
 */
export interface RenderAdapter {
  attach(canvas: HTMLCanvasElement): void
  /** transformingIds 由 B 线变换手柄传入：拖动中的对象（单选或多选集合）不让帧矩阵覆盖 */
  renderFrame(state: ViewportFrame, transformingIds?: string | ReadonlySet<string> | null): void
  captureFrame(state: ViewportFrame, size: CaptureSize): Promise<ImageBitmap>
  dispose(): void

  /** 以下为 B 线扩展，不属于冻结契约 */
  resize(width: number, height: number, dpr: number): void
  resolveCamera(view: CameraView): ResolvedCamera
  setSelection(objectIds: string[]): void
  pick(nx: number, ny: number): string | null
  setGeometry(key: string, data: GeometryData): void
  stats(): RendererStats
}

export interface RendererStats {
  drawCalls: number
  triangles: number
  geometries: number
  textures: number
}
