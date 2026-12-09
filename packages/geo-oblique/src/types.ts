/**
 * @bimvz/geo-oblique 核心数据契约
 * 供 packages/viewport、apps/desktop 主进程与渲染进程共享。
 * 严格零浏览器/Electron 硬依赖。
 */

/** 高程基准类型 */
export type HeightDatum = 'cgcs-1985' | 'ellipsoidal' | 'local'

/** GeoTIFF 配套 DSM 高程贴合模式 */
export type DsmElevationMode = 'align-ground' | 'ellipsoidal' | 'orthometric'

/**
 * 场景大地原点配置（存于场景 userData / .esscene 中）
 *
 * 约定：
 * - 场景局部坐标系为 Three.js Y-up 右手系：X = 东，Y = 高程（上），Z = -北。
 * - `originEasting` 始终代表东坐标（E），`originNorthing` 始终代表北坐标（N）。
 * - 若原始 CAD 图纸采用 X=北、Y=东 测量惯例，将 `eastNorthSwapped` 设为 true 用于提示与显示换算。
 * - `northRotationDeg` 为项目正北相对真北的顺时针方位角（度）。
 *   正值时，真北方向在场景局部中逆时针绕 +Y 旋转 `northRotationDeg`。
 */
export interface GeoOriginConfig {
  /** 坐标系标识：如 'EPSG:4526'、Proj4 字符串、WKT 或 'ENU:lat,lon' */
  crs: string
  /** 场景原点东坐标（米，地理坐标系时为经度度） */
  originEasting: number
  /** 场景原点北坐标（米，地理坐标系时为纬度度） */
  originNorthing: number
  /** 场景原点高程（米） */
  originElevation: number
  /** 项目北相对真北顺时针方位角（度），默认 0 */
  northRotationDeg?: number
  /** 原始图纸是否为东/北互换（CAD 常见 X=北, Y=东） */
  eastNorthSwapped?: boolean
  /** 高程基准，默认 'cgcs-1985' */
  heightDatum?: HeightDatum
  /** 手动指定大地水准面高 N = h_ellip - H_ortho（米）；省略时可自动查中国 EGM96 网格 */
  geoidOffsetM?: number
}

/** 倾斜摄影/正射影像图层格式 */
export type ObliqueFormat =
  | '3dtiles'
  | 'geotiff-dom'
  | 'obj-mesh'
  | 'glb-mesh'
  | 'osgb-unsupported'

/** LOD 精细度档位 */
export type ObliqueLodQuality = 'fast' | 'hd' | 'ultra'

/** 压平/挖洞区域模式 */
export type FlattenCutoutMode = 'cutout' | 'flatten'

/**
 * 压平或挖洞区域（场景局部 XZ 平面多边形）
 */
export interface FlattenCutoutZone {
  id: string
  name: string
  mode: FlattenCutoutMode
  enabled: boolean
  /** mode === 'flatten' 时的目标压平 Y 高度（米，场景局部 Y） */
  targetY?: number
  /** 边缘羽化过渡宽度（米，默认 0） */
  featherM?: number
  /** 场景局部 XZ 顶点序列 [x, z]（至少 3 个顶点，无需重复闭合末点） */
  polygonXZ: Array<[number, number]>
}

/**
 * 单个倾斜摄影 / 实景三维地面图层配置（持久化于 .esscene，仅存路径引用）
 */
export interface ObliqueLayerConfig {
  id: string
  name: string
  format: ObliqueFormat
  /** 图层显示/隐藏开关（visible） */
  enabled: boolean

  // ── 路径引用（绝不内联二进制数据）──
  /** 数据源根目录绝对路径 */
  sourceRootPath: string
  /** 入口文件绝对路径（如 tileset.json / result.tif / model.obj / model.glb） */
  entryFilePath: string
  /** 相对 .esscene 文件的回退路径，便于项目目录整体迁移 */
  relativeEntryPath?: string
  /** 配套 DSM/DEM 高程 GeoTIFF 绝对路径（DOM+DSM 地形起伏用） */
  dsmFilePath?: string
  /** 配套 DSM/DEM 相对 .esscene 的回退路径 */
  relativeDsmPath?: string
  /** metadata.xml 绝对路径（OBJ/GLB/OSGB 坐标系与原点来源） */
  metadataPath?: string

  // ── 元数据与源坐标系 ──
  /** 源数据坐标系（如 'EPSG:4526' / 'EPSG:4978' / 'ENU:30.2,120.1' / WKT） */
  sourceCrs?: string
  /** 源数据原点 [x, y, z]（来自 metadata.xml SRSOrigin 或 tileset 中心） */
  sourceOrigin?: [number, number, number]
  /** 转换到场景局部后的水平包围盒 [minX, minZ, maxX, maxZ] */
  boundsLocalXZ?: [number, number, number, number]
  /** 数据集估算总字节数 */
  fileSizeBytes?: number

  // ── 对齐微调 ──
  /** 局部 X 偏移微调（米） */
  offsetX: number
  /** 局部 Y 高程偏移微调（米） */
  offsetY: number
  /** 局部 Z 偏移微调（米） */
  offsetZ: number
  /** 绕局部 Y 轴旋转微调（度） */
  rotationDeg: number
  /** 统一缩放因子，默认 1 */
  scale: number
  /** 是否自动启用中国区 EGM96 大地水准面高程粗补偿 */
  autoGeoidCompensation?: boolean
  /** GeoTIFF 配套 DSM 高程对齐模式：align-ground 自动贴齐场景地面（默认），ellipsoidal 按椭球高+EGM96 纠偏，orthometric 按原始绝对高程 */
  dsmElevationMode?: DsmElevationMode

  // ── 画面控制 ──
  /** 不透明度 0..1，默认 1 */
  opacity: number
  /** 亮度倍率，默认 1 */
  brightness: number
  /** 对比度倍率，默认 1 */
  contrast: number
  /** 跳过 ACES ToneMapping 以还原航拍真彩色，默认 true */
  bypassToneMapping?: boolean
  /** LOD 精细度档位 */
  lodQuality: ObliqueLodQuality
  /** 启用该图层时是否自动隐藏默认网格地面 */
  hideDefaultGround?: boolean

  // ── 压平 / 挖洞 ──
  zones: FlattenCutoutZone[]
}

/** 4x4 列主序双精度矩阵（兼容 Three.js Matrix4.fromArray） */
export type Mat4Float64 = [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
]

/** 3D 坐标点元组 */
export type Vec3 = [number, number, number]

/** 2D 坐标点元组 */
export type Vec2 = [number, number]

// ── CRS 与元数据解析类型 ──────────────────────────────────────────────

/** 坐标系下拉预置项 */
export interface CrsPreset {
  code: string
  name: string
  group: 'cgcs2000-3deg' | 'cgcs2000-3deg-nozone' | 'cgcs2000-6deg' | 'utm' | 'geographic' | 'xian80' | 'beijing54'
  centralMeridian?: number
  zone?: number
  hasZonePrefix?: boolean
  proj4Def: string
}

/** 智能坐标识别结果 */
export interface CrsDetectionResult {
  /** 是否成功推断出坐标系或坐标特征 */
  detected: boolean
  /** 推荐 EPSG 编码（如 'EPSG:4526'）；未知分带时为 undefined */
  suggestedCrs?: string
  /** 候选 EPSG 列表（按可信度降序） */
  candidateCrs: string[]
  /** 置信度 */
  confidence: 'high' | 'medium' | 'low'
  /** 是否检测到 CAD 常见的东/北（X/Y）坐标互换 */
  eastNorthSwapped: boolean
  /** 规范化后的东坐标与北坐标 */
  normalizedEasting: number
  normalizedNorthing: number
  /** 识别到的高斯投影带号（如 38） */
  zone?: number
  /** 投影带宽（3 或 6 度带） */
  zoneWidthDeg?: 3 | 6
  /** 人类可读的识别说明 */
  reason: string
}

/** DJI Terra / ContextCapture metadata.xml 解析结果 */
export interface ParsedMetadataXml {
  /** 原始 <SRS> 文本 */
  srsRaw: string
  /** 标准化后的坐标系标识（如 'EPSG:4526' / 'ENU:30.2,120.1' / WKT） */
  crs: string
  /** SRS 类型 */
  srsKind: 'epsg' | 'enu' | 'wkt' | 'proj4' | 'unknown'
  /** 若为 ENU:lat,lon 则解析出的纬度、经度、可选高度 */
  enuOrigin?: { latDeg: number; lonDeg: number; heightM: number }
  /** <SRSOrigin> 解析出的三维原点 [x, y, z] */
  srsOrigin: Vec3
  /** 其他可选属性（如 version、tile 信息） */
  version?: string
}

/** World File (.tfw / .jgw / .pgw) 6 参数仿射变换 */
export interface WorldFileAffine {
  /** A: 像素 X 方向宽度（米/像素或度/像素） */
  pixelSizeX: number
  /** D: 行旋转项 */
  rotationY: number
  /** B: 列旋转项 */
  rotationX: number
  /** E: 像素 Y 方向高度（通常为负值） */
  pixelSizeY: number
  /** C: 左上角像素中心 X 坐标 */
  originX: number
  /** F: 左上角像素中心 Y 坐标 */
  originY: number
}

/** 3D Tiles tileset.json 头部解析结果 */
export interface ParsedTilesetHeader {
  assetVersion?: string
  tilesetVersion?: string
  geometricError?: number
  /** root.transform 列主序 16 元素矩阵（ECEF） */
  rootTransform?: Mat4Float64
  /** root.boundingVolume 类型 */
  boundingVolumeType?: 'region' | 'box' | 'sphere'
  /** 若为 region: [westRad, southRad, eastRad, northRad, minHeight, maxHeight] */
  region?: [number, number, number, number, number, number]
  /** 若为 box: 12 元素数组 */
  box?: number[]
  /** 若为 sphere: [cx, cy, cz, r] */
  sphere?: [number, number, number, number]
  /** 推算出的地理中心 [lonDeg, latDeg, heightM] */
  centerGeographic?: [number, number, number]
  /** 推算出的 ECEF 中心 [X, Y, Z] */
  centerEcef?: Vec3
  /** 是否自带有效 ECEF / 地理参考 */
  hasGeoReference: boolean
  /** 估算覆盖水平尺寸（米，近似值） */
  estimatedExtentM?: number
}

// ── 大疆智图目录识别类型 ──────────────────────────────────────────────

/** 扫描输入中的单个文件条目 */
export interface DjiScanFileEntry {
  /** 相对根目录的路径（支持 `/` 或 `\`，内部统一规范为 `/`） */
  relativePath: string
  /** 文件大小（字节） */
  sizeBytes: number
}

/** 传给目录分类器的输入（纯数据，无 fs 依赖） */
export interface DjiScanInput {
  /** 用户选择的根目录路径（仅用于生成推荐信息与展示名称） */
  rootPath: string
  /** 扫描出的所有文件列表 */
  files: DjiScanFileEntry[]
  /** 关键小文件的 UTF-8 文本内容，key 为与 files 中匹配的相对路径（正斜杠或反斜杠均可） */
  textContents?: Record<string, string>
}

/** 识别出的单个候选图层 */
export interface DetectedDjiCandidate {
  format: ObliqueFormat
  /** 推荐展示名称 */
  label: string
  /** 推荐理由 */
  reason: string
  /** 优先级分（越高越推荐，0 表示不可直接加载如纯 OSGB） */
  priority: number
  /** 是否可直接加载渲染 */
  loadable: boolean
  /** 入口文件相对路径 */
  entryRelativePath: string
  /** 配套 DSM 相对路径（DOM+DSM 时） */
  dsmRelativePath?: string
  /** 配套 metadata.xml 相对路径 */
  metadataRelativePath?: string
  /** 配套 World File (.tfw/.jgw/.pgw) 相对路径 */
  worldFileRelativePath?: string
  /** 辅助文件列表（如其余分块 OBJ / MTL / 纹理计数） */
  tileCount?: number
  /** 估算该候选数据集总大小（字节） */
  totalSizeBytes: number
  /** 自动识别出的源坐标系 */
  sourceCrs?: string
  /** 自动识别出的源原点 [x, y, z] */
  sourceOrigin?: Vec3
  /** 自动识别出的地理中心 [lonDeg, latDeg, heightM] */
  centerGeographic?: [number, number, number]
  /** 解析出的 metadata.xml 详情 */
  metadata?: ParsedMetadataXml
  /** 解析出的 tileset.json 详情 */
  tilesetHeader?: ParsedTilesetHeader
  /** 解析出的 World File 详情 */
  worldFile?: WorldFileAffine
}

/** 纯 OSGB 目录引导信息 */
export interface OsgbGuidanceInfo {
  detectedOsgbCount: number
  metadataRelativePath?: string
  sourceCrs?: string
  sourceOrigin?: Vec3
  /** 同级是否存在可直接加载的 B3DM / DOM / OBJ */
  hasLoadableSibling: boolean
  /** 给用户的清晰操作步骤说明 */
  message: string
  steps: string[]
}

/** 大疆智图目录智能识别总结果 */
export interface DetectedDjiSource {
  rootPath: string
  /** 是否识别为典型大疆智图成果目录 */
  isDjiTerraStructure: boolean
  /** 按推荐度排序的候选图层列表 */
  candidates: DetectedDjiCandidate[]
  /** 推荐主入口（优先 3D Tiles > GeoTIFF DOM+DSM > GLB > OBJ；若仅有 OSGB 则指向 OSGB 提示项） */
  recommended?: DetectedDjiCandidate
  /** 汇总自动识别出的坐标系 */
  detectedCrs?: string
  /** 汇总自动识别出的原点 */
  detectedOrigin?: Vec3
  /** 汇总地理中心 [lonDeg, latDeg, heightM] */
  detectedCenterGeographic?: [number, number, number]
  /** 整个扫描目录的总字节数 */
  totalSizeBytes: number
  /** 同级可切换格式提示（如同时存在 3D Tiles 与 DOM 正射） */
  siblingFormatHints: string[]
  /** 检测到 OSGB 时的友好引导信息 */
  osgbGuidance?: OsgbGuidanceInfo
  /** 附加警告（例如缺 metadata.xml / 缺地理参考等） */
  warnings: string[]
}

// ── 2 点 / 多点配准类型 ──────────────────────────────────────────────

/** 单组图上配准对应点（均在场景局部 Three.js Y-up 坐标下） */
export interface CalibrationPair {
  /** 倾斜摄影上的特征点 [x, y, z]（未应用新配准偏移前的局部坐标） */
  obliquePoint: Vec3
  /** BIM/CAD 模型上的对应特征点 [x, y, z] */
  modelPoint: Vec3
}

/** 配准解算结果 */
export interface CalibrationSolution {
  /** 局部 X 平移（米） */
  offsetX: number
  /** 局部 Y 高程平移（米） */
  offsetY: number
  /** 局部 Z 平移（米） */
  offsetZ: number
  /** 绕场景 +Y 轴的旋转角（度，与 Three.js rotation.y 符号一致） */
  rotationDeg: number
  /** 3D 均方根误差 RMS（米） */
  rmsErrorM: number
  /** 水平 XZ 均方根误差（米） */
  horizontalRmsErrorM: number
  /** 高程 Y 均方根误差（米） */
  verticalRmsErrorM: number
  /** 每对点的 3D 残差（米） */
  residualsM: number[]
  /** 参与解算的点对数 */
  pairCount: number
  /** 解算模式：1 对点纯平移，2+ 对点 2D 刚体 + 高程平均 */
  mode: 'translation-only' | 'rigid-2d-plus-y'
}

/** 构造默认 ObliqueLayerConfig 的辅助函数 */
export function createDefaultObliqueLayerConfig(
  partial: Pick<ObliqueLayerConfig, 'id' | 'name' | 'format' | 'sourceRootPath' | 'entryFilePath'> &
    Partial<ObliqueLayerConfig>,
): ObliqueLayerConfig {
  return {
    enabled: true,
    offsetX: 0,
    offsetY: 0,
    offsetZ: 0,
    rotationDeg: 0,
    scale: 1,
    autoGeoidCompensation: true,
    opacity: 1,
    brightness: 1,
    contrast: 1,
    bypassToneMapping: true,
    lodQuality: 'hd',
    hideDefaultGround: true,
    zones: [],
    ...partial,
  }
}
