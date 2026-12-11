/**
 * Three 渲染适配器：把 FrameState 画出来，仅此一件事。
 *
 * 三条纪律：
 * 1. 只读 FrameState，不回头问场景要数据。
 * 2. 视口与出图共用本适配器，禁止另写一套出片渲染。
 * 3. 几何一律来自 GeometryData 转换，不在这里 new 造型。
 */

import * as THREE from 'three'
import type {
  AnnotationItem,
  AtmosphereState,
  CameraView,
  CaptureSize,
  ClipPlaneSpec,
  GeometryData,
  HighlightZoneItem,
  Light,
  Mat4,
  Material,
  ObliqueLayerRuntimeStatus,
  RenderAdapter,
  RendererStats,
  ResolvedCamera,
  Vec3,
  ViewportCameraMarker,
  ViewportFrame,
} from './contract'
import {
  clipPlaneEquation,
  computeAdaptiveLabelWorldHeight,
  computeAdaptiveZoneLabelHeight,
  computeViewHeightAtLabel,
} from './annotation'
import { ProceduralEnvironmentRig } from './environment'
import { copyCaptureTile } from './capture'
import { toBufferGeometry } from './geometry'
import { probeWebGLHardware, type HardwareAssessment } from './hardware'
import {
  buildDraftCalloutGroup,
  buildDraftZoneGroup,
  buildHighlightZoneGroup,
  disposeZoneObject,
  resolveHighlightZoneLayouts,
  type HighlightZoneDraft,
  type ZoneTimeUniform,
} from './highlight-zone'
import { ObliqueTerrainManager } from './oblique'
import { resolveEnhanceParams, syncAAAMaterialShader, type SharedAAAShaderUniforms } from './pbr-enhance'
import { AAAPostProcessPipeline, RENDER_QUALITY_PROFILES, type RenderQualityPreset } from './postprocess'
import { createSkyDome, type SkyDome } from './sky'
import {
  gradeParticleColor,
  SandtableEngine,
  type ConcreteLookOptions,
  type ParticleQualityTier,
  type PileDisplayOptions,
  type SandtableBounds,
  type SandtableConfig,
  type SandtableVisualMode,
  type TourFocusOptions,
} from './sandtable'
import {
  MATERIAL_AAA_PROFILES,
  ProceduralTextureBank,
  resolveProceduralTexturePreset,
  SELF_COLORED_TEXTURE_PRESETS,
} from './textures'

const SELECT_COLOR = 0x4ea1ff
const MISSING_COLOR = 0xff4d4f

/** Three 的矩阵是 number[]，契约里是定长 16 元组 */
const toMat4 = (m: THREE.Matrix4): Mat4 => Array.from(m.elements) as unknown as Mat4

export class ThreeRenderAdapter implements RenderAdapter {
  private renderer: THREE.WebGLRenderer | null = null
  private readonly scene = new THREE.Scene()
  private readonly objectRoot = new THREE.Group()
  private readonly helperRoot = new THREE.Group()
  /** 标注是场景内容，不是编辑辅助；出图时不能跟着 helperRoot 一起隐藏 */
  private readonly annotationRoot = new THREE.Group()
  private readonly annotations = new Map<string, THREE.Object3D>()
  private readonly annotationPickObjects: THREE.Object3D[] = []
  /** 3D 荧光区域高亮光幕：属于场景内容，离屏出图 captureFrame 自动保留 */
  private readonly zoneRoot = new THREE.Group()
  private readonly zones = new Map<string, THREE.Group>()
  private readonly zoneBodyPickMeshes: THREE.Object3D[] = []
  private readonly zoneLabelPickSprites: THREE.Object3D[] = []
  /** 框选/多边形实时绘制草图，挂在 helperRoot 下，出图自动隐藏 */
  private readonly draftZoneRoot = new THREE.Group()
  private readonly zoneTimeUniform: ZoneTimeUniform = { value: 1.2 }
  /** 3D 摄像机可视标示（机身 + 视锥 + 视线 + 目标点 + 标签），挂在 helperRoot 下，出图自动隐藏 */
  private readonly cameraRoot = new THREE.Group()
  private readonly cameraMarkers = new Map<string, THREE.Group>()
  private readonly cameraPickMeshes: THREE.Object3D[] = []
  private camerasVisible = true
  private hoveredCameraTargetId: string | null = null
  private sky: SkyDome | null = null
  private grid: THREE.GridHelper | null = null
  /** 宽幅接收阴影的地面画布（严格位于标高 0，让构件与地板共面并清晰承接柔和阴影） */
  private groundPlane: THREE.Mesh | null = null
  private gridSpan = 1600
  private gridDivisions = 160
  private readonly textureBank = new ProceduralTextureBank()

  private perspCam = new THREE.PerspectiveCamera(38, 1, 0.1, 4000)
  private orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 4000)

  private readonly meshes = new Map<string, THREE.Mesh>()
  private readonly geoCache = new Map<string, THREE.BufferGeometry>()
  private readonly geoKeyData = new Map<string, GeometryData>()
  private readonly sharedGeoByData = new WeakMap<GeometryData, THREE.BufferGeometry>()
  private readonly geoRefCount = new Map<THREE.BufferGeometry, number>()
  private readonly matCache = new Map<string, THREE.MeshPhysicalMaterial>()
  private readonly visibleMeshesCache: THREE.Mesh[] = []
  private visibleMeshesDirty = true
  private readonly frameMatCache = new Map<string, THREE.Material>()
  private readonly _tmpMat4 = new THREE.Matrix4()
  private readonly _tmpV3A = new THREE.Vector3()
  private readonly _tmpV3B = new THREE.Vector3()
  private readonly _tmpV3C = new THREE.Vector3()
  private readonly _tmpV3D = new THREE.Vector3()
  private readonly _tmpV3E = new THREE.Vector3()
  private readonly _tmpV3F = new THREE.Vector3()
  private readonly _tmpQuat = new THREE.Quaternion()
  private readonly _tmpBoxA = new THREE.Box3()
  private readonly _tmpBoxB = new THREE.Box3()
  private readonly _tmpSphere = new THREE.Sphere()
  private readonly _tmpColor = new THREE.Color()
  private readonly _cachedFog = new THREE.Fog(0x000000, 100, 1000)
  private lastSyncedItemsRef: ViewportFrame['items'] | null = null
  private lastSyncedMaterialsRef: ViewportFrame['materials'] | null = null
  private lastSyncedTechMode: THREE.Material | null = null
  private lastSyncedVisualMode: SandtableVisualMode | null = null
  private lastSyncedConcreteSig = ''
  private lastSyncedPileRev = -1
  private lastHadTransforming = false
  private readonly prevTransformingIds = new Set<string>()
  private lastAnnItemsRef: readonly AnnotationItem[] | null = null
  private lastAnnSelKey = ''
  private lastAnnIgnoreSel = false
  private annotationScale = 1.0
  private lastZoneItemsRef: readonly HighlightZoneItem[] | null = null
  private lastZoneSelKey = ''
  private lastZoneIgnoreSel = false
  private lastCamItemsRef: readonly ViewportCameraMarker[] | null = null
  private lastCamSelKey = ''
  private lastCamIconScale = -1
  private lastCamVisible = true
  private readonly lights = new Map<string, THREE.Light>()
  /** AAA 三点布光背侧天光柔补光（打破纯背阴面死灰感，仅写实非夜景模式激活） */
  private rimFillLight: THREE.DirectionalLight | null = null
  /** AAA 程序化 HDR 环境光（PMREM IBL）与屏幕空间后处理管线（GTAO + 选择性 Bloom + 电影调色） */
  private readonly envRig = new ProceduralEnvironmentRig()
  private readonly postProcess = new AAAPostProcessPipeline()
  private renderQuality: RenderQualityPreset = 'cinematic'
  private hardwareAssessment: HardwareAssessment | null = null
  private canvasEl: HTMLCanvasElement | null = null
  private hasWaterMaterial = false
  private boundsDirty = true
  private cachedBoundsAll: { center: Vec3; radius: number } | null = null
  private cachedWorldBox: THREE.Box3 | null = null
  private pileDisplayRev = 0
  private readonly sharedAAAUniforms: SharedAAAShaderUniforms = {
    uTime: { value: 0 },
    uEnhanceStrength: { value: 1.0 },
  }
  private readonly helpers: THREE.BoxHelper[] = []
  /** 整体模型（复合装配体）选中外框：一个整机只画一个联合包围盒，不画几十个零散子框 */
  private readonly compositeHelpers: Array<{ groupId: string; helper: THREE.Box3Helper; box: THREE.Box3 }> = []
  /** 整体模型根 ID → 下属子网格 ID 列表 */
  private readonly compositeGroups = new Map<string, string[]>()
  /** 子网格 ID → 所属整体模型根 ID */
  private readonly partToWholeMap = new Map<string, string>()
  /** C8 实时剖切：裁剪平面挂在渲染器，参考框挂在 helperRoot（出图时自动隐藏） */
  private readonly clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0)
  private clipHelper: THREE.Mesh | null = null
  /** 技术表达模式专用材质：白模、线框、蓝图，不进 matCache */
  private readonly techWhite = new THREE.MeshStandardMaterial({ color: 0xf2f3f5, roughness: 0.92, metalness: 0 })
  private readonly techWire = new THREE.MeshBasicMaterial({ color: 0x8ec8ff, wireframe: true })
  private readonly techBlueprint = new THREE.MeshBasicMaterial({ color: 0x9ad6ff, wireframe: true })
  private readonly fallbackSpec = {
    baseColor: [0.7, 0.7, 0.7] as [number, number, number],
    roughness: 0.9,
    metalness: 0,
    opacity: 1,
    doubleSided: false,
  }

  private width = 1
  private height = 1
  private pixelRatio = 1
  /** 出图目标按尺寸复用：视频逐帧导出时不能每帧新建/销毁 GPU 目标 */
  private captureTarget: THREE.WebGLRenderTarget | null = null
  private captureTargetWidth = 0
  private captureTargetHeight = 0

  private selection: string[] = []
  private selectionSet = new Set<string>()
  private selectionKey = ''
  private selectionDirty = false
  private lastState: ViewportFrame | null = null

  /** 写实 / 科技粒子沙盘特效引擎 + 混凝土调色 + 桩长示意显示（纯视口表现层，不改 A 线工程数据） */
  private readonly sandtable = new SandtableEngine()
  /** 大疆倾斜摄影 / 正射实景地面流式渲染管理器（独立 terrainRoot，不污染 boundsAll 阴影范围与主构件拾取） */
  private readonly obliqueManager = new ObliqueTerrainManager()
  private visualMode: SandtableVisualMode = 'real'
  private concreteLook: ConcreteLookOptions = { enabled: false, tint: '#bdbbb6', brightness: 1 }
  private pileDisplay: PileDisplayOptions = { mode: 'real', maxLength: 8 }
  private pileObjectIds: ReadonlySet<string> = new Set()
  /** 对象语义元数据（用于粒子模式按主梁/铁路/墩台/桩基分层提取轮廓与点云） */
  private objectSemantics = new Map<string, { name?: string; layerId?: string; tags?: readonly string[] }>()

  constructor() {
    this.scene.background = new THREE.Color(0.05, 0.07, 0.09)
    this.helperRoot.userData.skipAO = true
    this.annotationRoot.userData.skipAO = true
    this.zoneRoot.userData.skipAO = true
    this.draftZoneRoot.userData.skipAO = true
    this.scene.add(this.objectRoot)
    this.scene.add(this.obliqueManager.terrainRoot)
    this.scene.add(this.sandtable.root)
    this.helperRoot.add(this.cameraRoot)
    this.helperRoot.add(this.draftZoneRoot)
    this.scene.add(this.helperRoot)
    this.scene.add(this.annotationRoot)
    this.scene.add(this.zoneRoot)
    this.scene.add(this.perspCam)
  }

  setRenderQuality(quality: RenderQualityPreset): void {
    this.renderQuality = quality
    this.sharedAAAUniforms.uEnhanceStrength.value = RENDER_QUALITY_PROFILES[quality].materialEnhanceStrength
    if (!RENDER_QUALITY_PROFILES[quality].enablePostProcess) {
      this.postProcess.releaseGpuTargets()
    }
  }

  getRenderQuality(): RenderQualityPreset {
    return this.renderQuality
  }

  getHardwareAssessment(): HardwareAssessment | null {
    return this.hardwareAssessment
  }

  setVisualMode(mode: SandtableVisualMode): void {
    this.visualMode = mode
    this.sandtable.setMode(mode)
  }

  getVisualMode(): SandtableVisualMode {
    return this.visualMode
  }

  setSandtableBase(show: boolean): void {
    this.sandtable.setShowBase(show)
  }

  setSandtableConfig(config: SandtableConfig): void {
    this.sandtable.setConfig(config)
  }

  setParticleQualityTier(tier: ParticleQualityTier): void {
    this.sandtable.setQualityTier(tier)
  }

  getParticleQualityTier(): ParticleQualityTier {
    return this.sandtable.getQualityTier()
  }

  /** 设置工程概况焦点与节点全息；若开全息时处于粒子模式，自动降级退回写实并返回 true */
  setTourFocus(opts: TourFocusOptions | null): boolean {
    const downgraded = this.sandtable.setTourFocus(opts)
    if (downgraded) {
      this.visualMode = 'real'
    }
    return downgraded
  }

  isHologramActive(): boolean {
    return this.sandtable.isHologramActive()
  }

  getSandtableBounds(): SandtableBounds | null {
    return this.sandtable.getBounds()
  }

  computeSandtableBoardView(): { position: Vec3; target: Vec3 } | null {
    return this.sandtable.computeBoardCameraPose()
  }

  setObjectSemantics(
    map: ReadonlyMap<string, { name?: string; layerId?: string; tags?: readonly string[] }>
  ): void {
    this.objectSemantics = new Map(map)
    for (const [id, mesh] of this.meshes) {
      const meta = this.objectSemantics.get(id)
      if (meta) {
        mesh.userData.objectName = meta.name ?? ''
        mesh.userData.layerId = meta.layerId ?? ''
        mesh.userData.tags = meta.tags ?? []
      }
    }
  }

  setConcreteLook(opts: ConcreteLookOptions): void {
    this.concreteLook = { ...opts }
  }

  setPileDisplay(opts: PileDisplayOptions, pileIds?: ReadonlySet<string>): void {
    this.pileDisplay = { ...opts }
    if (pileIds) this.pileObjectIds = pileIds
    this.pileDisplayRev++
    this.boundsDirty = true
  }

  setOnRequestRender(cb: () => void): void {
    this.obliqueManager.setCallbacks({ onNeedsRender: cb })
  }

  hasActiveObliqueStreaming(): boolean {
    return this.obliqueManager.isStreaming()
  }

  getObliqueLayerStatuses(): ObliqueLayerRuntimeStatus[] {
    return this.obliqueManager.getStatuses()
  }

  getObliqueExportMeshes() {
    return this.obliqueManager.collectExportMeshes()
  }

  getObliqueLayerBounds(layerId: string): { center: Vec3; radius: number } | null {
    return this.obliqueManager.getLayerBounds(layerId)
  }

  focusObliqueLayer(layerId: string): boolean {
    return this.obliqueManager.getLayerBounds(layerId) !== null
  }

  needsContinuousAnimation(): boolean {
    if (this.sandtable.needsAnimation()) return true
    const technical = Boolean(this.lastState && this.technicalMaterial(this.lastState.atmosphere) !== null)
    if (technical) return false
    const animateAmbient = RENDER_QUALITY_PROFILES[this.renderQuality].animateAmbientDetails
    if (this.zones.size > 0 && animateAmbient) return true
    return this.hasWaterMaterial && animateAmbient
  }

  private readonly onContextLost = (e: Event): void => {
    e.preventDefault()
    this.postProcess.releaseGpuTargets()
  }

  private readonly onContextRestored = (): void => {
    this.boundsDirty = true
    if (this.renderer) {
      this.envRig.init(this.renderer)
      this.postProcess.init(this.renderer, this.scene, this.perspCam)
      this.postProcess.resize(this.width, this.height, this.pixelRatio)
    }
  }

  /* ---------------- 生命周期 ---------------- */

  attach(canvas: HTMLCanvasElement): void {
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
      })
    } catch {
      // 低配老旧驱动/核显/虚拟机降级重试：关闭默认 MSAA 与高性能强制要求，保证软件能正常打开
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: false,
        alpha: true,
        powerPreference: 'default',
        failIfMajorPerformanceCaveat: false,
        preserveDrawingBuffer: false,
      })
    }
    this.canvasEl = canvas
    canvas.addEventListener('webglcontextlost', this.onContextLost, false)
    canvas.addEventListener('webglcontextrestored', this.onContextRestored, false)

    renderer.setPixelRatio(1)
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1
    renderer.localClippingEnabled = true
    this.renderer = renderer

    this.hardwareAssessment = probeWebGLHardware(renderer)
    this.setRenderQuality(this.hardwareAssessment.recommendedQuality)
    this.obliqueManager.setCallbacks({
      getMaxTextureSize: () => this.renderer?.capabilities.maxTextureSize ?? 4096,
      getMaxAnisotropy: () => this.renderer?.capabilities.getMaxAnisotropy() ?? 16,
    })
    this.envRig.init(renderer)
    this.postProcess.init(renderer, this.scene, this.perspCam)

    // 背侧天空冷色柔补光（三点布光雕塑感）
    const rim = new THREE.DirectionalLight(0x8bb8f0, 0.34)
    rim.castShadow = false
    this.scene.add(rim)
    this.scene.add(rim.target)
    this.rimFillLight = rim

    this.sky = createSkyDome()
    this.scene.add(this.sky.mesh)

    this.rebuildGrid(this.gridSpan, this.gridDivisions)
  }

  /** 根据场景设置更新地平面画布与网格（至少 1600 m 宽幅，严格位于标高 0） */
  setGrid(span: number, divisions: number): void {
    const nextSpan = Math.max(1600, Math.min(12000, Math.round(span)))
    const cellM = span > 0 && divisions > 0 ? Math.max(2, Math.min(25, span / divisions)) : 10
    const nextDiv = Math.max(40, Math.min(400, Math.round(nextSpan / cellM)))
    if (this.grid && this.gridSpan === nextSpan && this.gridDivisions === nextDiv) return
    this.gridSpan = nextSpan
    this.gridDivisions = nextDiv
    if (this.renderer) this.rebuildGrid(nextSpan, nextDiv)
  }

  private rebuildGrid(span: number, divisions: number): void {
    if (this.grid) {
      this.scene.remove(this.grid)
      this.grid.geometry.dispose()
      const gmOld = this.grid.material
      if (Array.isArray(gmOld)) gmOld.forEach((m) => m.dispose())
      else gmOld.dispose()
      this.grid = null
    }
    if (this.groundPlane) {
      this.scene.remove(this.groundPlane)
      this.groundPlane.geometry.dispose()
      const matOld = this.groundPlane.material
      if (Array.isArray(matOld)) matOld.forEach((m) => m.dispose())
      else matOld.dispose()
      this.groundPlane = null
    }

    // 1. 宽幅接收阴影地板画布，严格贴齐 Y = 0（轻微下偏 3mm 防与 y=0 构件底面 Z-fighting）
    const groundGeo = new THREE.PlaneGeometry(span * 1.4, span * 1.4)
    groundGeo.rotateX(-Math.PI / 2)
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x161d27,
      roughness: 0.94,
      metalness: 0.02,
      transparent: true,
      opacity: 0.86,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    })
    const ground = new THREE.Mesh(groundGeo, groundMat)
    ground.position.y = -0.003
    ground.receiveShadow = true
    ground.userData.skipAO = true
    ground.name = '__ground_canvas'
    this.groundPlane = ground
    this.scene.add(ground)

    // 2. 清晰双色工程网格，严格贴齐 Y = 0
    const grid = new THREE.GridHelper(span, divisions, 0x334861, 0x1f2b3a)
    grid.position.y = 0.001
    grid.userData.skipAO = true
    const gm = grid.material as THREE.Material
    gm.transparent = true
    gm.opacity = 0.52
    const showDefaultFloor =
      !this.lastState?.atmosphere.technical &&
      this.visualMode !== 'particle' &&
      !this.sandtable.isBaseShown() &&
      !this.obliqueManager.shouldHideDefaultGround()
    grid.visible = showDefaultFloor
    ground.visible = showDefaultFloor
    this.grid = grid
    this.scene.add(grid)
  }

  resize(width: number, height: number, dpr: number): void {
    this.width = Math.max(1, width)
    this.height = Math.max(1, height)
    this.pixelRatio = Math.min(2, Math.max(1, dpr))
    if (this.renderer) {
      this.renderer.setPixelRatio(this.pixelRatio)
      this.renderer.setSize(this.width, this.height, false)
      this.postProcess.resize(this.width, this.height, this.pixelRatio)
    }
  }

  dispose(): void {
    for (const mesh of this.meshes.values()) {
      this.objectRoot.remove(mesh)
    }
    this.meshes.clear()
    this.visibleMeshesCache.length = 0
    this.visibleMeshesDirty = true
    for (const g of new Set(this.geoCache.values())) g.dispose()
    this.geoCache.clear()
    this.geoKeyData.clear()
    this.geoRefCount.clear()
    this.lastSyncedItemsRef = null
    this.lastSyncedMaterialsRef = null
    for (const m of this.matCache.values()) m.dispose()
    this.matCache.clear()
    this.techWhite.dispose()
    this.techWire.dispose()
    this.techBlueprint.dispose()
    this.clearHelpers()
    this.clearClipHelper()
    this.clearAnnotations()
    this.clearHighlightZones()
    this.setDraftZone(null)
    this.clearCameraMarkers()
    if (this.rimFillLight) {
      this.scene.remove(this.rimFillLight)
      this.scene.remove(this.rimFillLight.target)
      this.rimFillLight.dispose()
      this.rimFillLight = null
    }
    this.postProcess.dispose()
    this.envRig.dispose()
    this.scene.environment = null
    this.scene.remove(this.obliqueManager.terrainRoot)
    this.obliqueManager.dispose()
    this.sandtable.dispose()
    this.textureBank.dispose()
    this.sky?.dispose()
    this.grid?.geometry.dispose()
    const gridMat = this.grid?.material
    if (gridMat && !Array.isArray(gridMat)) gridMat.dispose()
    this.groundPlane?.geometry.dispose()
    const groundMat = this.groundPlane?.material
    if (groundMat && !Array.isArray(groundMat)) groundMat.dispose()
    this.captureTarget?.dispose()
    this.captureTarget = null
    if (this.canvasEl) {
      this.canvasEl.removeEventListener('webglcontextlost', this.onContextLost)
      this.canvasEl.removeEventListener('webglcontextrestored', this.onContextRestored)
      this.canvasEl = null
    }
    this.renderer?.dispose()
    this.renderer = null
    this.boundsDirty = true
    this.cachedBoundsAll = null
    this.cachedWorldBox = null
  }

  /* ---------------- 几何与材质 ---------------- */

  setGeometry(key: string, data: GeometryData): void {
    if (this.geoKeyData.get(key) === data && this.geoCache.has(key)) return
    let next = this.sharedGeoByData.get(data)
    if (!next) {
      next = toBufferGeometry(data)
      this.sharedGeoByData.set(data, next)
    }
    this.geoRefCount.set(next, (this.geoRefCount.get(next) ?? 0) + 1)

    const old = this.geoCache.get(key)
    this.geoCache.set(key, next)
    this.geoKeyData.set(key, data)
    // 先把现有 mesh 全部换到新几何，再释放旧几何；顺序反了会用到已 dispose 的 buffer
    for (const mesh of this.meshes.values()) {
      if (mesh.userData.geometryKey !== key) continue
      if (mesh.userData.missingFor !== undefined) {
        mesh.geometry.dispose()
        delete mesh.userData.missingFor
        this.lastSyncedItemsRef = null
      }
      mesh.geometry = next
      this.boundsDirty = true
    }
    if (old && old !== next) {
      const left = (this.geoRefCount.get(old) ?? 1) - 1
      if (left <= 0) {
        this.geoRefCount.delete(old)
        old.dispose()
      } else {
        this.geoRefCount.set(old, left)
      }
    }
  }

  /** 技术表达以 renderMode 为准；老数据没有字段时才按 technical / id 推断 */
  private technicalMaterial(a: AtmosphereState): THREE.Material | null {
    const mode = a.renderMode ?? (a.technical ? (a.id === 'wireframe' || a.id === 'blueprint' ? a.id : 'white') : 'pbr')
    if (mode === 'white') return this.techWhite
    if (mode === 'wireframe') return this.techWire
    if (mode === 'blueprint') return this.techBlueprint
    return null
  }

  private materialFor(state: ViewportFrame, key: string | null): THREE.Material {
    const tech = this.technicalMaterial(state.atmosphere)
    if (tech) return tech
    const cacheKey = key ?? '__default'
    type Look = Pick<Material, 'baseColor' | 'roughness' | 'metalness' | 'opacity' | 'doubleSided' | 'emissive' | 'emissiveIntensity'> & { name?: string }
    const spec: Look =
      (key ? state.materials[key] : null) ??
      (state.defaultMaterialId ? state.materials[state.defaultMaterialId] : null) ??
      this.fallbackSpec
    const mat = this.matCache.get(cacheKey) ?? this.createMaterial(cacheKey)
    const u = mat.userData
    const preset = resolveProceduralTexturePreset(spec.name ?? '', cacheKey)
    const lookSig =
      this.visualMode === 'particle'
        ? `particle:${preset ?? 'none'}`
        : this.concreteLook.enabled
          ? `concrete:${this.concreteLook.tint}:${this.concreteLook.brightness.toFixed(2)}:${preset ?? 'none'}`
          : `real:${preset ?? 'none'}`
    // A 线每帧 clone 材质对象，引用比较必然失效；这里比较标量，值没变就不碰 GPU 状态
    const same =
      u.bvLookSig === lookSig &&
      u.bvR === spec.baseColor[0] &&
      u.bvG === spec.baseColor[1] &&
      u.bvB === spec.baseColor[2] &&
      u.bvRough === spec.roughness &&
      u.bvMetal === spec.metalness &&
      u.bvOpacity === spec.opacity &&
      u.bvDouble === spec.doubleSided &&
      u.bvEmR === (spec.emissive?.[0] ?? null) &&
      u.bvEmG === (spec.emissive?.[1] ?? null) &&
      u.bvEmB === (spec.emissive?.[2] ?? null) &&
      u.bvEmInt === (spec.emissive ? (spec.emissiveIntensity ?? 1) : null)
    if (same) return mat
    u.bvLookSig = lookSig
    u.bvR = spec.baseColor[0]
    u.bvG = spec.baseColor[1]
    u.bvB = spec.baseColor[2]
    u.bvRough = spec.roughness
    u.bvMetal = spec.metalness
    u.bvOpacity = spec.opacity
    u.bvDouble = spec.doubleSided
    u.bvEmR = spec.emissive?.[0] ?? null
    u.bvEmG = spec.emissive?.[1] ?? null
    u.bvEmB = spec.emissive?.[2] ?? null
    u.bvEmInt = spec.emissive ? (spec.emissiveIntensity ?? 1) : null

    // 自动挂载 AAA 高清程序化 PBR 三通道贴图（Albedo + Scharr 法线贴图 + 微表面粗糙度贴图）
    const maxAniso = this.renderer?.capabilities.getMaxAnisotropy() ?? 8
    const texBundle = preset ? this.textureBank.get(preset, maxAniso) : null
    const aaaProfile = preset ? MATERIAL_AAA_PROFILES[preset] : null
    if (preset === 'water') this.hasWaterMaterial = true

    if (texBundle) {
      mat.map = texBundle.map
      mat.normalMap = texBundle.normalMap
      mat.normalScale.set(texBundle.normalScale, texBundle.normalScale)
      mat.roughnessMap = texBundle.roughnessMap
      mat.bumpMap = null
      mat.bumpScale = 0
      mat.needsUpdate = true
    } else if (mat.map || mat.normalMap || mat.roughnessMap || mat.bumpMap) {
      mat.map = null
      mat.normalMap = null
      mat.roughnessMap = null
      mat.bumpMap = null
      mat.bumpScale = 0
      mat.needsUpdate = true
    }

    // 物理表面微光学属性（清漆、微绒、折射率、IBL 反射强度）
    const isParticle = this.visualMode === 'particle'
    if (aaaProfile && !isParticle) {
      mat.envMapIntensity = aaaProfile.envMapIntensity
      mat.clearcoat = aaaProfile.clearcoat
      mat.clearcoatRoughness = aaaProfile.clearcoatRoughness
      mat.sheen = aaaProfile.sheen
      if (aaaProfile.sheenColor) {
        mat.sheenColor.setRGB(
          aaaProfile.sheenColor[0],
          aaaProfile.sheenColor[1],
          aaaProfile.sheenColor[2],
          THREE.LinearSRGBColorSpace
        )
      }
      mat.sheenRoughness = aaaProfile.sheenRoughness ?? 0.75
      mat.specularIntensity = aaaProfile.specularIntensity
      mat.ior = aaaProfile.ior
    } else {
      mat.envMapIntensity = isParticle ? 1.15 : 0.92
      mat.clearcoat = isParticle ? 0.14 : 0.0
      mat.clearcoatRoughness = 0.35
      mat.sheen = 0
      mat.specularIntensity = 0.7
      mat.ior = 1.5
    }

    // 注入世界坐标三平面采样 / 大尺度风化 / 实时流动双波纹水体着色器
    syncAAAMaterialShader(
      mat,
      resolveEnhanceParams(isParticle ? null : preset, isParticle ? null : aaaProfile),
      this.sharedAAAUniforms
    )

    let r = spec.baseColor[0]
    let g = spec.baseColor[1]
    let b = spec.baseColor[2]
    // 多彩/深色工程图案贴图本身已带完整反照率色彩与明暗，在写实模式下提亮基底防止 mat.color 二次相乘变黑或偏色
    const selfColoredTex = preset !== null && SELF_COLORED_TEXTURE_PRESETS.has(preset)
    if (isParticle) {
      ;[r, g, b] = gradeParticleColor(r, g, b)
    } else if (selfColoredTex) {
      r = Math.max(r, 0.95)
      g = Math.max(g, 0.95)
      b = Math.max(b, 0.95)
    } else if (this.concreteLook.enabled) {
      const chroma = Math.max(r, g, b) - Math.min(r, g, b)
      // 仅作用于低饱和度混凝土/灰白结构材质，不影响红蓝警示标识色
      if (chroma < 0.24) {
        const tint = this._tmpColor.set(this.concreteLook.tint)
        const br = Math.max(0.4, Math.min(1.6, this.concreteLook.brightness))
        const lum = Math.max(0.18, r * 0.28 + g * 0.54 + b * 0.18)
        r = Math.min(1, tint.r * (0.45 + lum * 0.85) * br)
        g = Math.min(1, tint.g * (0.45 + lum * 0.85) * br)
        b = Math.min(1, tint.b * (0.45 + lum * 0.85) * br)
      }
    }

    // 数据侧是线性空间颜色，显式声明，避免二次转换
    mat.color.setRGB(r, g, b, THREE.LinearSRGBColorSpace)
    mat.roughness = isParticle ? Math.min(spec.roughness, 0.68) : spec.roughness
    mat.metalness = isParticle ? Math.max(spec.metalness, 0.16) : spec.metalness
    mat.opacity = spec.opacity
    mat.transparent = spec.opacity < 1 || preset === 'water'
    mat.side = spec.doubleSided ? THREE.DoubleSide : THREE.FrontSide
    if (spec.emissive) {
      mat.emissive.setRGB(spec.emissive[0], spec.emissive[1], spec.emissive[2], THREE.LinearSRGBColorSpace)
      mat.emissiveIntensity = spec.emissiveIntensity ?? 1
    } else if (isParticle) {
      mat.emissive.setRGB(0.012, 0.042, 0.082, THREE.LinearSRGBColorSpace)
      mat.emissiveIntensity = 0.65
    } else {
      mat.emissive.setRGB(0, 0, 0, THREE.LinearSRGBColorSpace)
      mat.emissiveIntensity = 0
    }
    return mat
  }

  private createMaterial(cacheKey: string): THREE.MeshPhysicalMaterial {
    const mat = new THREE.MeshPhysicalMaterial({ color: 0xffffff })
    this.matCache.set(cacheKey, mat)
    return mat
  }

  /* ---------------- 相机 ---------------- */

  /** 当倾斜摄影覆盖数公里范围时，动态放宽相机 far（上限 80000m）以免远处实景被截断 */
  private computeEffectiveFar(baseFar: number): number {
    const obliqueR = this.obliqueManager.getMaxExtentRadius()
    if (obliqueR <= 0) return baseFar
    return Math.min(80000, Math.max(baseFar, obliqueR * 4))
  }

  resolveCamera(view: CameraView, widthOverride?: number, heightOverride?: number): ResolvedCamera {
    const wPx = Math.max(1, widthOverride ?? this.width)
    const hPx = Math.max(1, heightOverride ?? this.height)
    const aspect = wPx / hPx
    const effectiveFar = this.computeEffectiveFar(view.far)
    if (view.projection === 'orthographic') {
      const h = Math.max(0.01, view.orthoHeight) / 2
      const w = h * aspect
      const cam = this.orthoCam
      cam.left = -w
      cam.right = w
      cam.top = h
      cam.bottom = -h
      cam.near = view.near
      cam.far = effectiveFar
      cam.position.set(...view.position)
      cam.lookAt(new THREE.Vector3(...view.target))
      cam.updateProjectionMatrix()
      cam.updateMatrixWorld(true)
      return {
        viewMatrix: toMat4(cam.matrixWorldInverse),
        projectionMatrix: toMat4(cam.projectionMatrix),
        position: view.position,
        near: view.near,
        far: effectiveFar,
        fov: view.fov,
        orthoHeight: view.orthoHeight,
        projection: 'orthographic',
      }
    }
    const cam = this.perspCam
    cam.aspect = aspect
    cam.fov = view.fov
    cam.near = view.near
    cam.far = effectiveFar
    cam.position.set(...view.position)
    cam.lookAt(new THREE.Vector3(...view.target))
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld(true)
    return {
      viewMatrix: toMat4(cam.matrixWorldInverse),
      projectionMatrix: toMat4(cam.projectionMatrix),
      position: view.position,
      near: view.near,
      far: effectiveFar,
      fov: view.fov,
      orthoHeight: view.orthoHeight,
      projection: 'perspective',
    }
  }

  private applyCamera(resolved: ResolvedCamera): void {
    const inverse = this._tmpMat4.fromArray(resolved.viewMatrix).invert()
    inverse.decompose(this._tmpV3A, this._tmpQuat, this._tmpV3B)
    const cam = resolved.projection === 'orthographic' ? this.orthoCam : this.perspCam
    const effectiveFar = this.computeEffectiveFar(resolved.far)
    cam.position.copy(this._tmpV3A)
    cam.quaternion.copy(this._tmpQuat)
    cam.near = resolved.near
    cam.far = effectiveFar
    if (cam instanceof THREE.PerspectiveCamera) cam.fov = resolved.fov
    if (effectiveFar > resolved.far + 1) {
      if (cam instanceof THREE.PerspectiveCamera) {
        cam.aspect = this.width / Math.max(1, this.height)
      } else {
        const h = Math.max(0.01, resolved.orthoHeight) / 2
        const w = h * (this.width / Math.max(1, this.height))
        cam.left = -w
        cam.right = w
        cam.top = h
        cam.bottom = -h
      }
      cam.updateProjectionMatrix()
    } else {
      cam.projectionMatrix.fromArray(resolved.projectionMatrix)
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert()
    }
    cam.updateMatrixWorld(true)
  }

  private get activeCamera(): THREE.Camera {
    return this.lastState?.camera.projection === 'orthographic' ? this.orthoCam : this.perspCam
  }

  /* ---------------- 灯光与氛围 ---------------- */

  private applyAtmosphere(a: AtmosphereState): void {
    const technical = this.technicalMaterial(a) !== null
    const qualityProfile = RENDER_QUALITY_PROFILES[this.renderQuality]

    // 同步程序化 HDR 物理环境光（IBL / PMREM）
    this.envRig.sync(
      this.scene,
      { atmosphere: a, visualMode: this.visualMode, technical },
      qualityProfile.envIntensityMultiplier
    )

    if (this.visualMode === 'particle') {
      this.sky?.setColors([0.002, 0.008, 0.025], [0.015, 0.048, 0.105], [0.003, 0.012, 0.032])
      this.sky?.setStyleMode('particle')
      if (this.rimFillLight) this.rimFillLight.intensity = 0
      if (this.grid) this.grid.visible = false
      if (this.groundPlane) this.groundPlane.visible = false
      const b = this.sandtable.getBounds()
      const span = b ? Math.max(b.halfW, b.halfD) * 2 : 600
      this._cachedFog.color.setHex(0x041021)
      this._cachedFog.near = Math.max(280, span * 0.65)
      this._cachedFog.far = Math.max(2400, span * 3.4)
      this.scene.fog = this._cachedFog
      if (this.renderer) {
        this.renderer.toneMappingExposure = Math.max(0.95, a.exposure * 0.95)
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping
      }
      return
    }

    this.sky?.setColors(a.skyTop, a.skyHorizon, a.skyGround)
    const cloudCov =
      a.id === 'overcast' ? 0.86 : a.id === 'cloudy' ? 0.68 : a.id === 'dusk' ? 0.50 : a.id === 'night' ? 0.22 : 0.38
    this.sky?.setSun(a.sunDir, a.sunColor, a.sunIntensity, cloudCov)
    this.sky?.setStyleMode(technical ? 'technical' : 'real')

    // 背侧天空冷色柔补光（与太阳方向反向，赋予桥梁箱梁底面与墩柱阴影面电影级立体层次）
    if (this.rimFillLight) {
      const skyLum = a.skyTop[0] * 0.3 + a.skyTop[1] * 0.55 + a.skyTop[2] * 0.15
      const isNight = skyLum < 0.06
      if (technical) {
        this.rimFillLight.intensity = 0
      } else {
        const len = Math.hypot(a.sunDir[0], a.sunDir[1], a.sunDir[2]) || 1
        this.rimFillLight.position.set((-a.sunDir[0] / len) * 240, 120, (-a.sunDir[2] / len) * 240)
        this.rimFillLight.target.position.set(0, 0, 0)
        this.rimFillLight.target.updateMatrixWorld()
        this.rimFillLight.color.setRGB(
          Math.min(1, a.skyTop[0] * 0.7 + 0.32),
          Math.min(1, a.skyTop[1] * 0.7 + 0.42),
          Math.min(1, a.skyTop[2] * 0.7 + 0.58),
          THREE.LinearSRGBColorSpace
        )
        this.rimFillLight.intensity = isNight ? 0.16 : 0.34
      }
    }

    const showDefaultFloor =
      !a.technical && !this.sandtable.isBaseShown() && !this.obliqueManager.shouldHideDefaultGround()
    if (this.grid) this.grid.visible = showDefaultFloor
    if (this.groundPlane) this.groundPlane.visible = showDefaultFloor
    if (a.fog) {
      const obliqueR = this.obliqueManager.getMaxExtentRadius()
      const fogNear = obliqueR > 0 ? Math.max(a.fog.near, Math.min(25000, obliqueR * 1.2)) : a.fog.near
      const fogFar = obliqueR > 0 ? Math.max(a.fog.far, Math.min(80000, obliqueR * 3.8)) : a.fog.far
      this._cachedFog.color.setRGB(...a.fog.color, THREE.LinearSRGBColorSpace)
      this._cachedFog.near = fogNear
      this._cachedFog.far = fogFar
      this.scene.fog = this._cachedFog
    } else {
      this.scene.fog = null
    }
    if (this.renderer) {
      this.renderer.toneMappingExposure = a.exposure
      this.renderer.toneMapping = a.technical ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping
    }
  }

  private applyLights(specs: Light[]): void {
    const alive = new Set<string>()
    for (const spec of specs) {
      alive.add(spec.id)
      let light = this.lights.get(spec.id)
      if (!light) {
        light = this.createLight(spec)
        this.lights.set(spec.id, light)
        this.scene.add(light)
        if (light instanceof THREE.DirectionalLight) {
          this.scene.add(light.target)
        }
      }
      light.color.setRGB(spec.color[0], spec.color[1], spec.color[2], THREE.LinearSRGBColorSpace)
      light.intensity = spec.intensity
      light.position.set(...spec.position)
      if (light instanceof THREE.DirectionalLight) {
        light.target.position.set(...spec.target)
        light.castShadow = spec.castShadow

        // AAA 自适应相机聚焦 + 光空间纹素对齐柔化阴影（近景特写达厘米级锐度，远景覆盖全桥 776m 零截断且转动零抖动）
        const maxTex = this.renderer?.capabilities.maxTextureSize ?? 2048
        const desiredRes = RENDER_QUALITY_PROFILES[this.renderQuality].shadowMapSize
        const shadowRes = Math.min(desiredRes, Math.min(4096, maxTex))
        const shadow = light.shadow
        if (shadow.mapSize.x !== shadowRes || shadow.mapSize.y !== shadowRes) {
          shadow.mapSize.set(shadowRes, shadowRes)
          shadow.map?.dispose()
          shadow.map = null
        }
        shadow.bias = -0.00018
        shadow.normalBias = 0.026
        shadow.radius = 2.4

        const bounds = this.boundsAll()
        let extent = bounds ? Math.max(28, Math.min(440, bounds.radius * 1.18)) : 80
        if (bounds) {
          const sunDir = this._tmpV3A.set(
            spec.position[0] - spec.target[0],
            spec.position[1] - spec.target[1],
            spec.position[2] - spec.target[2]
          )
          if (sunDir.lengthSq() < 1e-4) sunDir.set(1, 1.4, 0.8)
          sunDir.normalize()

          const sceneCenter = this._tmpV3B.set(bounds.center[0], bounds.center[1], bounds.center[2])
          const focus = this._tmpV3C.copy(sceneCenter)
          // 当相机推近审视局部桥墩/轨道时，阴影视锥向视线前方平滑收紧，大幅提高近景阴影分辨率
          const camPos = this.activeCamera.position
          const camForward = this._tmpV3D.set(0, 0, -1).applyQuaternion(this.activeCamera.quaternion)
          const camDistToCenter = camPos.distanceTo(sceneCenter)
          if (bounds.radius > 80 && camDistToCenter < bounds.radius * 1.15) {
            const lookDist = Math.max(20, Math.min(180, camDistToCenter * 0.45))
            const nearFocus = this._tmpV3E.copy(camPos).addScaledVector(camForward, lookDist)
            const tTight = THREE.MathUtils.clamp(1 - camDistToCenter / (bounds.radius * 1.15), 0, 0.85)
            focus.lerp(nearFocus, tTight)
            const tightExtent = Math.max(46, Math.min(extent, camDistToCenter * 0.78 + 42))
            extent = THREE.MathUtils.lerp(extent, tightExtent, tTight)
          }

          // 光空间纹素对齐（Texel Snapping）：彻底消除相机平移/环绕时的阴影边缘闪烁锯齿
          const upRef = Math.abs(sunDir.y) > 0.96 ? this._tmpV3D.set(1, 0, 0) : this._tmpV3D.set(0, 1, 0)
          const lightRight = this._tmpV3E.crossVectors(upRef, sunDir).normalize()
          const lightUp = this._tmpV3F.crossVectors(sunDir, lightRight).normalize()
          const texelWorld = (extent * 2) / shadowRes
          const snapR = Math.round(focus.dot(lightRight) / texelWorld) * texelWorld
          const snapU = Math.round(focus.dot(lightUp) / texelWorld) * texelWorld
          const snapF = focus.dot(sunDir)
          focus
            .copy(lightRight)
            .multiplyScalar(snapR)
            .addScaledVector(lightUp, snapU)
            .addScaledVector(sunDir, snapF)

          const dist = Math.max(120, extent * 2.15)
          light.target.position.copy(focus)
          light.position.copy(focus).addScaledVector(sunDir, dist)
        }
        light.target.updateMatrixWorld()

        const cam = shadow.camera
        cam.left = -extent
        cam.right = extent
        cam.top = extent
        cam.bottom = -extent
        cam.near = 1
        cam.far = Math.max(520, extent * 5.0)
        cam.updateProjectionMatrix()
      }
      if (light instanceof THREE.HemisphereLight) {
        if (spec.groundColor) {
          light.groundColor.setRGB(spec.groundColor[0], spec.groundColor[1], spec.groundColor[2], THREE.LinearSRGBColorSpace)
        }
      }
    }
    for (const [id, light] of this.lights) {
      if (alive.has(id)) continue
      this.scene.remove(light)
      if (light instanceof THREE.DirectionalLight) this.scene.remove(light.target)
      light.dispose()
      this.lights.delete(id)
    }
  }

  private createLight(spec: Light): THREE.Light {
    switch (spec.kind) {
      case 'ambient':
        return new THREE.AmbientLight(0xffffff, spec.intensity)
      case 'hemisphere':
        return new THREE.HemisphereLight(0xffffff, 0x444444, spec.intensity)
      case 'point':
        // range 为 0 表示按物理距离衰减到无穷
        return new THREE.PointLight(0xffffff, spec.intensity, spec.range ?? 0, 2)
      case 'directional':
      default:
        return new THREE.DirectionalLight(0xffffff, spec.intensity)
    }
  }

  /* ---------------- 对象同步 ---------------- */

  private isTransforming(
    id: string,
    transforming: string | ReadonlySet<string> | null | undefined
  ): boolean {
    if (!transforming) return false
    return typeof transforming === 'string' ? transforming === id : transforming.has(id)
  }

  private hasAnyTransforming(transforming: string | ReadonlySet<string> | null | undefined): boolean {
    if (!transforming) return false
    return typeof transforming === 'string' ? true : transforming.size > 0
  }

  private getVisibleMeshes(): THREE.Mesh[] {
    if (!this.visibleMeshesDirty) return this.visibleMeshesCache
    this.visibleMeshesCache.length = 0
    for (const m of this.meshes.values()) {
      if (m.visible) this.visibleMeshesCache.push(m)
    }
    this.visibleMeshesDirty = false
    return this.visibleMeshesCache
  }

  private syncObjects(state: ViewportFrame, transformingIds: string | ReadonlySet<string> | null = null): boolean {
    const techMat = this.technicalMaterial(state.atmosphere)
    const technical = techMat !== null
    const hasTransforming = this.hasAnyTransforming(transformingIds)
    const concreteSig = this.concreteLook.enabled
      ? `${this.concreteLook.tint}:${this.concreteLook.brightness.toFixed(2)}`
      : ''

    // 高速 O(1) 快路径：网格列表、材质快照、画质/调色/桩长配置均未变时跳过整表遍历；
    // 拖拽手柄期间（hasTransforming=true）同样走 O(K) 零卡顿快路径：仅对被拖拽构件失效缓存，
    // 绝不在鼠标每像素移动时重算全场景包围盒 / 重建沙盘底座与纹理，等松手后一次性同步！
    const baseUnchanged =
      state.items === this.lastSyncedItemsRef &&
      state.materials === this.lastSyncedMaterialsRef &&
      techMat === this.lastSyncedTechMode &&
      this.visualMode === this.lastSyncedVisualMode &&
      concreteSig === this.lastSyncedConcreteSig &&
      this.pileDisplayRev === this.lastSyncedPileRev

    if (hasTransforming && baseUnchanged) {
      if (typeof transformingIds === 'string') {
        this.prevTransformingIds.add(transformingIds)
        const m = this.meshes.get(transformingIds)
        if (m) {
          m.userData.bvRawMatRef = undefined
          m.userData.bvRawMat = undefined
        }
      } else if (transformingIds) {
        for (const id of transformingIds) {
          this.prevTransformingIds.add(id)
          const m = this.meshes.get(id)
          if (m) {
            m.userData.bvRawMatRef = undefined
            m.userData.bvRawMat = undefined
          }
        }
      }
      this.lastHadTransforming = true
      return false
    }

    if (!hasTransforming && !this.lastHadTransforming && baseUnchanged) {
      return false
    }

    // 拖拽刚刚结束：确保此前所有参与拖拽的对象都能强制回填权威矩阵，并仅在此刻刷新一次全场景包围盒/沙盘
    const dragJustEnded = !hasTransforming && this.lastHadTransforming
    if (dragJustEnded && this.prevTransformingIds.size > 0) {
      for (const id of this.prevTransformingIds) {
        const m = this.meshes.get(id)
        if (m) {
          m.userData.bvRawMatRef = undefined
          m.userData.bvRawMat = undefined
        }
      }
      this.prevTransformingIds.clear()
    }

    this.frameMatCache.clear()
    const resolveMaterial = (materialKey: string | null): THREE.Material => {
      if (techMat) return techMat
      const cacheKey = materialKey ?? '__default'
      let mat = this.frameMatCache.get(cacheKey)
      if (!mat) {
        mat = this.materialFor(state, materialKey)
        this.frameMatCache.set(cacheKey, mat)
      }
      return mat
    }

    const items = state.items
    const alive = new Set<string>()
    let changed = dragJustEnded
    const isShortMode = this.pileDisplay.mode === 'short'
    const pileLimit = Math.max(0.5, this.pileDisplay.maxLength)

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx]!
      alive.add(item.objectId)
      let mesh = this.meshes.get(item.objectId)
      const resolvedMat = resolveMaterial(item.materialKey)
      if (!mesh) {
        const geo = this.geoCache.get(item.geometryKey)
        if (!geo) {
          mesh = this.createMissing(item.geometryKey)
        } else {
          mesh = new THREE.Mesh(geo, resolvedMat)
        }
        mesh.matrixAutoUpdate = false
        mesh.userData.objectId = item.objectId
        mesh.userData.geometryKey = item.geometryKey
        const meta = this.objectSemantics.get(item.objectId)
        if (meta) {
          mesh.userData.objectName = meta.name ?? ''
          mesh.userData.layerId = meta.layerId ?? ''
          mesh.userData.tags = meta.tags ?? []
        }
        this.objectRoot.add(mesh)
        this.meshes.set(item.objectId, mesh)
        changed = true
      } else if (mesh.userData.missingFor !== undefined && this.geoCache.has(item.geometryKey)) {
        // 几何迟到：把红色占位换成真几何，不能一直钉着
        mesh.geometry.dispose()
        mesh.geometry = this.geoCache.get(item.geometryKey)!
        delete mesh.userData.missingFor
        changed = true
      }
      if (mesh.userData.geometryKey !== item.geometryKey && this.geoCache.has(item.geometryKey)) {
        mesh.geometry = this.geoCache.get(item.geometryKey)!
        mesh.userData.geometryKey = item.geometryKey
        changed = true
      }
      if (mesh.userData.missingFor === undefined && mesh.material !== resolvedMat) {
        mesh.material = resolvedMat
      }
      // 拖手柄期间这个对象由 TransformControls 管；帧同步不能把它的矩阵盖回去
      if (this.isTransforming(item.objectId, transformingIds)) {
        // 标记缓存失效，确保拖完（或对象锁定时回弹）下一帧必然用文档权威矩阵回填
        mesh.userData.bvRawMatRef = undefined
        mesh.userData.bvRawMat = undefined
      } else {
        const isShortPile = isShortMode && this.pileObjectIds.has(item.objectId)
        const samePileRev = mesh.userData.bvPileRev === this.pileDisplayRev
        let matSame = false
        if (samePileRev) {
          if (mesh.userData.bvRawMatRef === item.matrix) {
            matSame = true
          } else {
            const prevMat = mesh.userData.bvRawMat as number[] | undefined
            if (prevMat) {
              matSame = true
              for (let k = 0; k < 16; k++) {
                if (prevMat[k] !== item.matrix[k]) {
                  matSame = false
                  break
                }
              }
            }
          }
        }
        if (!matSame) {
          mesh.matrix.fromArray(item.matrix)
          // 示意桩长显示：仅在视口里把超长桩基从承台底向下缩短到上限，不改动工程模型真实桩长
          if (isShortPile) {
            const geo = mesh.geometry
            if (!geo.boundingBox) geo.computeBoundingBox()
            const bb = geo.boundingBox
            if (bb) {
              const localH = bb.max.y - bb.min.y
              if (localH > 0.05) {
                mesh.matrix.decompose(this._tmpV3A, this._tmpQuat, this._tmpV3B)
                const worldH = localH * Math.abs(this._tmpV3B.y)
                if (worldH > pileLimit) {
                  const ratio = pileLimit / worldH
                  const nextSy = this._tmpV3B.y * ratio
                  this._tmpV3A.y += (this._tmpV3B.y - nextSy) * bb.max.y
                  this._tmpV3B.y = nextSy
                  mesh.matrix.compose(this._tmpV3A, this._tmpQuat, this._tmpV3B)
                }
              }
            }
          }
          mesh.userData.bvRawMatRef = item.matrix
          let buf = mesh.userData.bvRawMat as number[] | undefined
          if (!buf) {
            buf = new Array(16)
            mesh.userData.bvRawMat = buf
          }
          for (let k = 0; k < 16; k++) buf[k] = item.matrix[k]!
          mesh.userData.bvPileRev = this.pileDisplayRev
          mesh.matrixWorldNeedsUpdate = true
          changed = true
        }
      }
      mesh.castShadow = !technical && item.castShadow
      mesh.receiveShadow = !technical && item.receiveShadow
      if (!mesh.visible) {
        mesh.visible = true
        changed = true
      }
    }
    if (this.meshes.size > alive.size) {
      for (const [id, mesh] of this.meshes) {
        if (alive.has(id)) continue
        this.objectRoot.remove(mesh)
        if (mesh.userData.missingFor === undefined) {
          // 共享几何不在此释放，geoCache 统一管
        } else {
          mesh.geometry.dispose()
          const m = mesh.material
          if (Array.isArray(m)) m.forEach((x) => x.dispose())
          else m.dispose()
        }
        this.meshes.delete(id)
        changed = true
      }
    }
    this.lastSyncedItemsRef = items
    this.lastSyncedMaterialsRef = state.materials
    this.lastSyncedTechMode = techMat
    this.lastSyncedVisualMode = this.visualMode
    this.lastSyncedConcreteSig = concreteSig
    this.lastSyncedPileRev = this.pileDisplayRev
    this.lastHadTransforming = hasTransforming
    if (changed) {
      this.boundsDirty = true
      this.visibleMeshesDirty = true
    }
    return changed
  }

  private createMissing(key: string): THREE.Mesh {
    const geo = new THREE.BoxGeometry(1, 1, 1)
    const mat = new THREE.MeshBasicMaterial({ color: MISSING_COLOR, wireframe: true })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.userData.missingFor = key
    // 缺几何在界面上要看得见，不能静默消失
    console.warn(`[视口] 缺少几何数据：${key}，已用红色线框占位`)
    return mesh
  }

  /* ---------------- 标注 ---------------- */

  private clearAnnotations(): void {
    for (const obj of this.annotations.values()) {
      this.annotationRoot.remove(obj)
      this.disposeAnnotationObject(obj)
    }
    this.annotations.clear()
    this.annotationPickObjects.length = 0
  }

  private disposeAnnotationObject(obj: THREE.Object3D): void {
    obj.traverse((child) => {
      if (child instanceof THREE.Line || child instanceof THREE.Mesh) {
        child.geometry.dispose()
        const material = child.material
        if (Array.isArray(material)) material.forEach((m) => m.dispose())
        else material.dispose()
      } else if (child instanceof THREE.Sprite) {
        const material = child.material
        material.map?.dispose()
        material.dispose()
      }
    })
  }

  private syncAnnotations(
    items: readonly AnnotationItem[],
    transformingIds: string | ReadonlySet<string> | null = null,
    ignoreSelection = false
  ): void {
    const hasTransforming = this.hasAnyTransforming(transformingIds)
    const selKey = ignoreSelection ? '' : this.selectionKey
    if (
      items === this.lastAnnItemsRef &&
      selKey === this.lastAnnSelKey &&
      ignoreSelection === this.lastAnnIgnoreSel &&
      this.annotations.size === items.length
    ) {
      if (hasTransforming) {
        if (typeof transformingIds === 'string') {
          const cur = this.annotations.get(transformingIds)
          if (cur) cur.userData.signature = ''
        } else if (transformingIds) {
          for (const id of transformingIds) {
            const cur = this.annotations.get(id)
            if (cur) cur.userData.signature = ''
          }
        }
      }
      return
    }
    this.lastAnnItemsRef = items
    this.lastAnnSelKey = selKey
    this.lastAnnIgnoreSel = ignoreSelection

    const alive = new Set<string>()
    const selectedSet = ignoreSelection ? null : this.selectionSet
    let changed = false

    for (const item of items) {
      alive.add(item.objectId)
      const isSelected = ignoreSelection ? false : item.selected === true || Boolean(selectedSet?.has(item.objectId))
      const normalized: AnnotationItem = {
        ...item,
        selected: isSelected,
      }
      const signature = JSON.stringify(normalized)
      const current = this.annotations.get(item.objectId)
      if (current && (current.userData.signature === signature || this.isTransforming(item.objectId, transformingIds))) {
        if (this.isTransforming(item.objectId, transformingIds)) {
          current.userData.signature = ''
        }
        continue
      }
      if (current) {
        this.annotationRoot.remove(current)
        this.disposeAnnotationObject(current)
      }
      const obj = this.createAnnotationObject(normalized)
      obj.userData.signature = signature
      this.annotationRoot.add(obj)
      this.annotations.set(item.objectId, obj)
      changed = true
    }
    for (const [id, obj] of this.annotations) {
      if (alive.has(id)) continue
      this.annotationRoot.remove(obj)
      this.disposeAnnotationObject(obj)
      this.annotations.delete(id)
      changed = true
    }

    if (changed) {
      this.annotationPickObjects.length = 0
      for (const obj of this.annotations.values()) {
        obj.traverse((child) => {
          if (child.userData.annotationPickable) {
            this.annotationPickObjects.push(child)
          }
        })
      }
    }
  }

  private createAnnotationObject(item: AnnotationItem): THREE.Object3D {
    const from = new THREE.Vector3(...(item.from ?? [0, 0, 0]))
    const to = new THREE.Vector3(...(item.to ?? item.from ?? [0, 0, 0]))
    const size = Math.max(0.08, item.size ?? 0.4)
    const hexColor = item.color?.trim() || '#ffd166'
    const themeColor = new THREE.Color(hexColor)
    const selected = Boolean(item.selected)
    const group = new THREE.Group()
    group.userData.objectId = item.objectId
    group.userData.skipAO = true

    // 自由插入的三维文字指示：原点挂在 from 上，内部使用局部坐标，支持 W 手柄直接拖拽落点
    if (item.indicator) {
      group.position.copy(from)
      group.userData.isAnnotationMarker = true

      const localTo = to.clone().sub(from)
      if (localTo.lengthSq() < 1e-4) {
        localTo.set(0, Math.max(2.5, size * 6), 0)
      }

      if (item.type === 'leader') {
        // 锚点外圈光环 + 中心发光实心球（使用单位几何 + 每帧随视角自适应缩放）
        const ringGeo = new THREE.RingGeometry(0.65, 1.15, 24)
        ringGeo.rotateX(-Math.PI / 2)
        const ring = new THREE.Mesh(
          ringGeo,
          new THREE.MeshBasicMaterial({
            color: themeColor,
            transparent: true,
            opacity: selected ? 0.96 : 0.72,
            side: THREE.DoubleSide,
            depthTest: false,
            depthWrite: false,
          })
        )
        ring.position.set(0, 0.04, 0)
        ring.scale.setScalar(size)
        ring.renderOrder = 997
        ring.userData.skipAO = true
        ring.userData.annRole = 'anchorRing'
        ring.userData.annBaseSize = size
        group.add(ring)

        const dot = new THREE.Mesh(
          new THREE.SphereGeometry(1, 12, 12),
          new THREE.MeshBasicMaterial({
            color: selected ? 0xffffff : themeColor,
            depthTest: false,
            depthWrite: false,
          })
        )
        dot.scale.setScalar(size * 0.48)
        dot.renderOrder = 999
        dot.userData.objectId = item.objectId
        dot.userData.annotationPickable = true
        dot.userData.skipAO = true
        dot.userData.annRole = 'anchorDot'
        dot.userData.annBaseSize = size
        group.add(dot)

        // 引线主干 + 水平肩臂
        const armDir = localTo.x < -0.05 ? -1 : 1
        const armEnd = localTo.clone().add(new THREE.Vector3(armDir * size * 3.4, 0, 0))
        const lineMat = new THREE.LineBasicMaterial({
          color: selected ? 0xffffff : themeColor,
          transparent: true,
          opacity: 0.96,
          depthTest: false,
          depthWrite: false,
        })
        const stemLine = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), localTo, armEnd]),
          lineMat
        )
        stemLine.renderOrder = 998
        stemLine.userData.skipAO = true
        stemLine.userData.annRole = 'leaderStem'
        group.add(stemLine)

        const label = this.makeLabelSprite(item.text?.trim() || '文字指示', size, hexColor, selected, item.objectId)
        label.center.set(armDir > 0 ? 0 : 1, 0.5)
        label.position.copy(armEnd)
        group.userData.annKind = 'indicator-leader'
        group.userData.annLocalTo = [localTo.x, localTo.y, localTo.z]
        group.userData.annArmDir = armDir
        group.userData.annBaseSize = size
        group.add(label)
        return group
      }

      // 纯悬浮文字模式：底部微光锚点 + 直接悬浮铭牌
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(1, 10, 10),
        new THREE.MeshBasicMaterial({
          color: selected ? 0xffffff : themeColor,
          transparent: true,
          opacity: 0.88,
          depthTest: false,
          depthWrite: false,
        })
      )
      dot.scale.setScalar(size * 0.36)
      dot.renderOrder = 998
      dot.userData.objectId = item.objectId
      dot.userData.annotationPickable = true
      dot.userData.skipAO = true
      dot.userData.annRole = 'anchorDot'
      dot.userData.annBaseSize = size
      group.add(dot)

      const label = this.makeLabelSprite(item.text?.trim() || '文字指示', size, hexColor, selected, item.objectId)
      label.center.set(0.5, 0)
      label.position.copy(localTo)
      group.userData.annKind = 'indicator-text'
      group.userData.annLocalTo = [localTo.x, localTo.y, localTo.z]
      group.userData.annBaseSize = size
      group.add(label)
      return group
    }

    if (item.type === 'text') {
      const label = this.makeLabelSprite(item.text?.trim() || '文字标注', size, hexColor, selected, item.objectId)
      label.position.copy(from)
      group.userData.annKind = 'text'
      group.userData.annBaseSize = size
      group.add(label)
      return group
    }

    const lineMaterial = new THREE.LineBasicMaterial({
      color: themeColor,
      transparent: true,
      opacity: 0.96,
      depthTest: false,
      depthWrite: false,
    })
    const lineGeometry = new THREE.BufferGeometry().setFromPoints([from, to])
    const line = new THREE.Line(lineGeometry, lineMaterial)
    line.renderOrder = 998
    group.add(line)

    const dir = to.clone().sub(from)
    const length = dir.length()
    if (length < 1e-5) return group

    // 端部短刻线：水平尺寸竖向刻，竖向尺寸水平刻
    const tickDir =
      Math.abs(dir.x) >= Math.abs(dir.z) && Math.abs(dir.x) >= Math.abs(dir.y)
        ? new THREE.Vector3(0, 1, 0)
        : new THREE.Vector3(1, 0, 0)
    const tickHalf = size * 1.25
    const ticks = [from, to].flatMap((p) => [p.clone().addScaledVector(tickDir, tickHalf), p.clone().addScaledVector(tickDir, -tickHalf)])
    const tickGeometry = new THREE.BufferGeometry().setFromPoints([
      ticks[0]!,
      ticks[1]!,
      ticks[2]!,
      ticks[3]!,
    ])
    const tickLines = new THREE.LineSegments(tickGeometry, lineMaterial.clone())
    tickLines.renderOrder = 998
    group.add(tickLines)

    if (item.type === 'dimension') {
      const mid = from.clone().add(to).multiplyScalar(0.5)
      const labelPos = mid.clone().addScaledVector(tickDir, size * 2.4)
      const label = this.makeLabelSprite(item.text?.trim() || `${length.toFixed(2)} m`, size, hexColor, selected, item.objectId)
      label.position.copy(labelPos)
      group.userData.annKind = 'dimension'
      group.userData.annMidpoint = [mid.x, mid.y, mid.z]
      group.userData.annTickDir = [tickDir.x, tickDir.y, tickDir.z]
      group.userData.annBaseSize = size
      group.add(label)
      return group
    }

    if (item.type === 'leader') {
      // 引线端点圆球 + 水平横臂，贴合工程图引线样式
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(1, 10, 10),
        new THREE.MeshBasicMaterial({ color: themeColor, depthTest: false, depthWrite: false })
      )
      dot.position.copy(from)
      dot.scale.setScalar(size * 0.42)
      dot.renderOrder = 999
      dot.userData.objectId = item.objectId
      dot.userData.annotationPickable = true
      dot.userData.annRole = 'anchorDot'
      dot.userData.annBaseSize = size
      group.add(dot)
      const armEnd = to.clone().add(new THREE.Vector3(size * 3.2, 0, 0))
      const armGeo = new THREE.BufferGeometry().setFromPoints([to, armEnd])
      const armLine = new THREE.Line(armGeo, lineMaterial.clone())
      armLine.renderOrder = 998
      armLine.userData.annRole = 'leaderArm'
      group.add(armLine)
      const label = this.makeLabelSprite(item.text?.trim() || '引线标注', size, hexColor, selected, item.objectId)
      label.center.set(0, 0.5)
      label.position.copy(armEnd)
      group.userData.annKind = 'leader'
      group.userData.annTo = [to.x, to.y, to.z]
      group.userData.annBaseSize = size
      group.add(label)
      return group
    }

    // 剖切符号：粗主线 + 两端短折线
    const mid = from.clone().add(to).multiplyScalar(0.5)
    const sectionLabel = this.makeLabelSprite(item.text?.trim() || '剖切', size, hexColor, selected, item.objectId)
    sectionLabel.position.copy(mid.clone().addScaledVector(tickDir, size * 2.2))
    group.userData.annKind = 'section'
    group.userData.annMidpoint = [mid.x, mid.y, mid.z]
    group.userData.annTickDir = [tickDir.x, tickDir.y, tickDir.z]
    group.userData.annBaseSize = size
    group.add(sectionLabel)
    return group
  }

  private makeLabelSprite(
    text: string,
    size: number,
    hexColor = '#ffd166',
    selected = false,
    objectId?: string
  ): THREE.Sprite {
    const canvasH = 192
    let canvasW = 680
    let texture: THREE.Texture

    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas')
      const pad = 14
      const dotX = pad + 38
      const textLeft = dotX + 28
      const fontFamily = '"Microsoft YaHei", "PingFang SC", "Segoe UI", sans-serif'
      const measureCtx = canvas.getContext('2d')
      let fontSize = 72
      let measuredTextW = 240
      if (measureCtx) {
        measureCtx.font = `700 ${fontSize}px ${fontFamily}`
        measuredTextW = measureCtx.measureText(text).width
        while (measuredTextW > 1280 && fontSize > 44) {
          fontSize -= 2
          measureCtx.font = `700 ${fontSize}px ${fontFamily}`
          measuredTextW = measureCtx.measureText(text).width
        }
      }
      // 按真实文字宽度自适应画布宽高比，彻底避免长文字被横向挤压变形、短文字留大片空白
      canvasW = Math.max(300, Math.min(1680, Math.ceil(textLeft + measuredTextW + pad + 36)))
      canvas.width = canvasW
      canvas.height = canvasH

      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.clearRect(0, 0, canvasW, canvasH)
        ctx.save()
        ctx.shadowColor = hexColor
        ctx.shadowBlur = selected ? 24 : 12
        ctx.fillStyle = selected ? 'rgba(15, 32, 54, 0.96)' : 'rgba(11, 19, 32, 0.90)'
        ctx.beginPath()
        ctx.roundRect(pad, pad, canvasW - pad * 2, canvasH - pad * 2, 28)
        ctx.fill()
        ctx.strokeStyle = hexColor
        ctx.lineWidth = selected ? 6 : 3.5
        ctx.stroke()
        ctx.restore()

        // 内层玻璃高光细边
        ctx.save()
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)'
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.roundRect(pad + 4, pad + 4, canvasW - (pad + 4) * 2, canvasH - (pad + 4) * 2, 24)
        ctx.stroke()
        ctx.restore()

        // 左侧指示荧光圆点
        const dotY = canvasH / 2
        ctx.save()
        ctx.shadowColor = hexColor
        ctx.shadowBlur = 12
        ctx.fillStyle = hexColor
        ctx.beginPath()
        ctx.arc(dotX, dotY, 10, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = '#ffffff'
        ctx.beginPath()
        ctx.arc(dotX, dotY, 4, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()

        const maxTextW = canvasW - textLeft - pad - 24
        ctx.save()
        ctx.font = `700 ${fontSize}px ${fontFamily}`
        ctx.fillStyle = '#f8fafc'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.shadowColor = 'rgba(0, 0, 0, 0.72)'
        ctx.shadowBlur = 8
        if (measuredTextW > maxTextW) {
          ctx.fillText(text, textLeft, canvasH / 2 + 2, maxTextW)
        } else {
          ctx.fillText(text, textLeft, canvasH / 2 + 2)
        }
        ctx.restore()
      }
      const canvasTex = new THREE.CanvasTexture(canvas)
      canvasTex.colorSpace = THREE.SRGBColorSpace
      canvasTex.generateMipmaps = false
      canvasTex.minFilter = THREE.LinearFilter
      canvasTex.magFilter = THREE.LinearFilter
      texture = canvasTex
    } else {
      const data = new Uint8Array([255, 209, 102, 255])
      texture = new THREE.DataTexture(data, 1, 1)
      texture.needsUpdate = true
    }

    const aspect = canvasW / canvasH
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    })
    const sprite = new THREE.Sprite(material)
    const fallbackH = size * 2.25
    sprite.scale.set(fallbackH * aspect, fallbackH, 1)
    sprite.renderOrder = 999
    sprite.userData.skipAO = true
    sprite.userData.annRole = 'label'
    sprite.userData.annBaseSize = size
    sprite.userData.annAspect = aspect
    if (objectId) {
      sprite.userData.objectId = objectId
      sprite.userData.annotationPickable = true
    }
    return sprite
  }

  /**
   * 随相机视角缩放与移动实时更新标注文字与区域悬浮牌的世界尺度：
   * 拉远看全线时自动放大保持清晰可读，拉近看细部时自动缩小不挡模型，并尊重用户设置的单条/全局字号。
   */
  private updateAnnotationScales(cam: THREE.Camera): void {
    const hasAnnotations = this.annotationRoot.visible && this.annotations.size > 0
    const hasZones = this.zoneRoot.visible && this.zones.size > 0
    if (!hasAnnotations && !hasZones) return

    const camForward = this._tmpV3A.set(0, 0, -1).applyQuaternion(cam.quaternion).normalize()
    const cameraPos: Vec3 = [cam.position.x, cam.position.y, cam.position.z]
    const cameraForward: Vec3 = [camForward.x, camForward.y, camForward.z]
    const isOrtho = cam instanceof THREE.OrthographicCamera
    const projection: 'perspective' | 'orthographic' = isOrtho ? 'orthographic' : 'perspective'
    const fovDeg = cam instanceof THREE.PerspectiveCamera ? cam.fov : 38
    const orthoHeight = isOrtho ? Math.abs(cam.top - cam.bottom) : 60
    const cameraZoom =
      cam instanceof THREE.PerspectiveCamera || cam instanceof THREE.OrthographicCamera ? cam.zoom : 1

    if (hasAnnotations) {
      for (const obj of this.annotations.values()) {
        const annKind = obj.userData.annKind as string | undefined
        const localTo = obj.userData.annLocalTo as Vec3 | undefined
        const mid = obj.userData.annMidpoint as Vec3 | undefined
        const toPt = obj.userData.annTo as Vec3 | undefined

        const anchorPos: Vec3 =
          annKind === 'indicator-leader' || annKind === 'indicator-text'
            ? [
                obj.position.x + (localTo?.[0] ?? 0),
                obj.position.y + (localTo?.[1] ?? 0),
                obj.position.z + (localTo?.[2] ?? 0),
              ]
            : annKind === 'dimension' || annKind === 'section'
              ? mid ?? [obj.position.x, obj.position.y, obj.position.z]
              : annKind === 'leader'
                ? toPt ?? [obj.position.x, obj.position.y, obj.position.z]
                : [obj.position.x, obj.position.y, obj.position.z]

        let labelSprite: THREE.Sprite | null = null
        let dotMesh: THREE.Mesh | null = null
        let ringMesh: THREE.Mesh | null = null
        let stemLine: THREE.Line | null = null
        let armLine: THREE.Line | null = null

        for (const child of obj.children) {
          const role = child.userData.annRole
          if (role === 'label' && child instanceof THREE.Sprite) labelSprite = child
          else if (role === 'anchorDot' && child instanceof THREE.Mesh) dotMesh = child
          else if (role === 'anchorRing' && child instanceof THREE.Mesh) ringMesh = child
          else if (role === 'leaderStem' && child instanceof THREE.Line) stemLine = child
          else if (role === 'leaderArm' && child instanceof THREE.Line) armLine = child
        }

        if (!labelSprite) continue
        const baseSize =
          typeof labelSprite.userData.annBaseSize === 'number'
            ? labelSprite.userData.annBaseSize
            : typeof obj.userData.annBaseSize === 'number'
              ? obj.userData.annBaseSize
              : 0.48
        const aspect = typeof labelSprite.userData.annAspect === 'number' ? labelSprite.userData.annAspect : 4.0

        const worldH = computeAdaptiveLabelWorldHeight({
          labelWorldPos: anchorPos,
          cameraPos,
          cameraForward,
          projection,
          fovDeg,
          orthoHeight,
          cameraZoom,
          baseSize,
          globalScale: this.annotationScale,
        })
        labelSprite.scale.set(worldH * aspect, worldH, 1)

        if (dotMesh) {
          dotMesh.scale.setScalar(Math.max(0.04, worldH * 0.115))
        }
        if (ringMesh) {
          ringMesh.scale.setScalar(Math.max(0.08, worldH * 0.24))
        }

        if (annKind === 'indicator-leader' && localTo) {
          const armDir = obj.userData.annArmDir === -1 ? -1 : 1
          const elbowY = Math.max(localTo[1], worldH * 0.65)
          const armEndX = localTo[0] + armDir * worldH * 0.42
          if (stemLine) {
            const posAttr = stemLine.geometry.getAttribute('position')
            if (posAttr instanceof THREE.BufferAttribute && posAttr.count >= 3) {
              posAttr.setXYZ(1, localTo[0], elbowY, localTo[2])
              posAttr.setXYZ(2, armEndX, elbowY, localTo[2])
              posAttr.needsUpdate = true
              stemLine.geometry.computeBoundingSphere()
            }
          }
          labelSprite.position.set(armEndX, elbowY, localTo[2])
        } else if (annKind === 'indicator-text' && localTo) {
          labelSprite.position.set(localTo[0], Math.max(localTo[1], worldH * 0.22), localTo[2])
        } else if ((annKind === 'dimension' || annKind === 'section') && mid) {
          const tick = (obj.userData.annTickDir as Vec3 | undefined) ?? [0, 1, 0]
          const offset = Math.max(baseSize * 2.2, worldH * 0.65)
          labelSprite.position.set(
            mid[0] + tick[0] * offset,
            mid[1] + tick[1] * offset,
            mid[2] + tick[2] * offset
          )
        } else if (annKind === 'leader' && toPt) {
          const armEndX = toPt[0] + worldH * 0.42
          if (armLine) {
            const posAttr = armLine.geometry.getAttribute('position')
            if (posAttr instanceof THREE.BufferAttribute && posAttr.count >= 2) {
              posAttr.setXYZ(1, armEndX, toPt[1], toPt[2])
              posAttr.needsUpdate = true
              armLine.geometry.computeBoundingSphere()
            }
          }
          labelSprite.position.set(armEndX, toPt[1], toPt[2])
        }
      }
      this.annotationRoot.updateMatrixWorld(true)
    }

    if (hasZones) {
      for (const grp of this.zones.values()) {
        const label = grp.getObjectByName('zone-label')
        if (!(label instanceof THREE.Sprite)) continue
        const baseScaleY = typeof label.userData.zoneBaseScaleY === 'number' ? label.userData.zoneBaseScaleY : 3.5
        const aspect = typeof label.userData.zoneAspect === 'number' ? label.userData.zoneAspect : 4.2
        const labelWorldPos: Vec3 = [label.position.x, label.position.y, label.position.z]
        const viewH = computeViewHeightAtLabel({
          labelWorldPos,
          cameraPos,
          cameraForward,
          projection,
          fovDeg,
          orthoHeight,
          cameraZoom,
        })
        const zoneH = computeAdaptiveZoneLabelHeight(viewH, baseScaleY, this.annotationScale)
        label.scale.set(zoneH * aspect, zoneH, 1)
      }
      this.zoneRoot.updateMatrixWorld(true)
    }
  }

  setAnnotationsVisible(visible: boolean): void {
    this.annotationRoot.visible = visible
  }

  /* ---------------- 荧光高亮区域 ---------------- */

  private clearHighlightZones(): void {
    for (const grp of this.zones.values()) {
      this.zoneRoot.remove(grp)
      disposeZoneObject(grp)
    }
    this.zones.clear()
    this.zoneBodyPickMeshes.length = 0
    this.zoneLabelPickSprites.length = 0
  }

  private syncHighlightZones(items: readonly HighlightZoneItem[], ignoreSelection = false): void {
    const selKey = ignoreSelection ? '' : this.selectionKey
    if (
      items === this.lastZoneItemsRef &&
      selKey === this.lastZoneSelKey &&
      ignoreSelection === this.lastZoneIgnoreSel
    ) {
      return
    }
    this.lastZoneItemsRef = items
    this.lastZoneSelKey = selKey
    this.lastZoneIgnoreSel = ignoreSelection

    const alive = new Set<string>()
    const selectedSet = ignoreSelection ? null : this.selectionSet
    let changed = false

    const resolvedItems = resolveHighlightZoneLayouts(items)

    for (const item of resolvedItems) {
      if (item.points.length < 3) continue
      alive.add(item.objectId)
      const isSelected = ignoreSelection ? false : item.selected === true || Boolean(selectedSet?.has(item.objectId))
      const normalized: HighlightZoneItem = {
        ...item,
        selected: isSelected,
      }
      const sig = JSON.stringify([
        normalized.shape,
        normalized.points.map((p) => [Math.round(p[0] * 1000), Math.round(p[1] * 1000)]),
        Math.round(normalized.baseY * 1000),
        Math.round(normalized.height * 1000),
        normalized.color,
        normalized.label,
        normalized.opacity ?? null,
        normalized.glowIntensity ?? null,
        normalized.labelOffset ?? null,
        normalized.showLabel ?? true,
        normalized.hierarchyRole ?? null,
        normalized.hierarchyDepth ?? 0,
        normalized.parentZoneId ?? null,
        normalized.parentZoneLabel ?? null,
        normalized.parentZoneColor ?? null,
        normalized.parentZoneAnchor ?? null,
        normalized.childCount ?? 0,
        normalized.pattern ?? null,
        normalized.contourStyle ?? null,
        normalized.layerOffsetY ?? null,
        normalized.anchorXZ ?? null,
        normalized.labelOffsetXZ ?? null,
        isSelected,
      ])
      const existing = this.zones.get(item.objectId)
      if (existing?.userData.zoneSig === sig) continue
      if (existing) {
        this.zoneRoot.remove(existing)
        disposeZoneObject(existing)
      }
      const grp = buildHighlightZoneGroup(normalized, this.zoneTimeUniform)
      grp.userData.zoneSig = sig
      this.zoneRoot.add(grp)
      this.zones.set(item.objectId, grp)
      changed = true
    }

    for (const [id, grp] of this.zones) {
      if (alive.has(id)) continue
      this.zoneRoot.remove(grp)
      disposeZoneObject(grp)
      this.zones.delete(id)
      changed = true
    }

    if (changed) {
      this.zoneBodyPickMeshes.length = 0
      this.zoneLabelPickSprites.length = 0
      for (const grp of this.zones.values()) {
        grp.traverse((child) => {
          if (child instanceof THREE.Sprite && child.userData.zoneLabelPickable) {
            this.zoneLabelPickSprites.push(child)
          } else if (child instanceof THREE.Mesh && child.userData.zonePickable) {
            this.zoneBodyPickMeshes.push(child)
          }
        })
      }
    }
  }

  /** 更新框选/多边形实时绘制草图；传 null 清除草图 */
  setDraftZone(draft: HighlightZoneDraft | null): void {
    while (this.draftZoneRoot.children.length > 0) {
      const child = this.draftZoneRoot.children[this.draftZoneRoot.children.length - 1]!
      this.draftZoneRoot.remove(child)
      disposeZoneObject(child)
    }
    if (!draft) return
    const grp = buildDraftZoneGroup(draft, this.zoneTimeUniform)
    this.draftZoneRoot.add(grp)
  }

  /** 更新三维文字指示放置模式下的光标预览锚点；传 null 清除 */
  setDraftCallout(point: Vec3 | null, color?: string): void {
    while (this.draftZoneRoot.children.length > 0) {
      const child = this.draftZoneRoot.children[this.draftZoneRoot.children.length - 1]!
      this.draftZoneRoot.remove(child)
      disposeZoneObject(child)
    }
    if (!point) return
    const grp = buildDraftCalloutGroup(point, color)
    this.draftZoneRoot.add(grp)
  }

  /** 当前场景/沙盘地面标高（无沙盘时为 0） */
  getGroundY(): number {
    return this.sandtable.getBounds()?.minY ?? 0
  }

  /** 射线与水平地面 Y=y 求交，带地平线平行与超远交点保护 */
  pickGroundPoint(nx: number, ny: number, y?: number): [number, number] | null {
    if (!this.renderer) return null
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(nx, ny), this.activeCamera)
    if (Math.abs(ray.ray.direction.y) < 0.01) return null
    const planeY = y ?? this.getGroundY()
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeY)
    const hit = new THREE.Vector3()
    if (!ray.ray.intersectPlane(groundPlane, hit)) return null
    const bounds = this.boundsAll()
    const maxDist = Math.min(15000, Math.max(4000, (bounds?.radius ?? 100) * 16))
    const dist = hit.distanceTo(ray.ray.origin)
    if (!Number.isFinite(hit.x) || !Number.isFinite(hit.z) || dist > maxDist) return null
    return [hit.x, hit.z]
  }

  /** 将世界坐标投影到画布相对 CSS 像素位置（超出相机前后裁剪面时返回 null） */
  projectWorldToScreen(point: Vec3): { x: number; y: number } | null {
    const p = new THREE.Vector3(point[0], point[1], point[2]).project(this.activeCamera)
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) return null
    if (p.z < -1 || p.z > 1) return null
    return {
      x: ((p.x + 1) * 0.5) * this.width,
      y: ((1 - p.y) * 0.5) * this.height,
    }
  }

  /** 3D 视口内摄像机机身与视锥体的显示开关（离屏出图时始终自动隐藏） */
  setCamerasVisible(visible: boolean): void {
    this.camerasVisible = visible
    this.cameraRoot.visible = visible
  }

  private disposeObjectTree(root: THREE.Object3D): void {
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
        obj.geometry.dispose()
        const m = obj.material
        if (Array.isArray(m)) m.forEach((x) => x.dispose())
        else m.dispose()
      } else if (obj instanceof THREE.Sprite) {
        obj.material.map?.dispose()
        obj.material.dispose()
      }
    })
  }

  private clearCameraMarkers(): void {
    for (const grp of this.cameraMarkers.values()) {
      this.cameraRoot.remove(grp)
      this.disposeObjectTree(grp)
    }
    this.cameraMarkers.clear()
    this.cameraPickMeshes.length = 0
  }

  /** 同步 3D 摄像机可视实体（机身、视锥金字塔、观察虚线、目标点光球与机位名标牌） */
  private syncCameras(
    items: readonly ViewportCameraMarker[],
    transformingIds: string | ReadonlySet<string> | null = null
  ): void {
    this.cameraRoot.visible = this.camerasVisible
    const hasTransforming = this.hasAnyTransforming(transformingIds)
    const sceneRadius = this.boundsAll()?.radius ?? 50
    const iconScale = Math.max(0.75, Math.min(4.2, sceneRadius * 0.022))
    if (
      items === this.lastCamItemsRef &&
      this.selectionKey === this.lastCamSelKey &&
      iconScale === this.lastCamIconScale &&
      this.camerasVisible === this.lastCamVisible
    ) {
      if (hasTransforming) {
        if (typeof transformingIds === 'string') {
          const existing = this.cameraMarkers.get(transformingIds)
          if (existing) existing.userData.camSig = ''
        } else if (transformingIds) {
          for (const id of transformingIds) {
            const existing = this.cameraMarkers.get(id)
            if (existing) existing.userData.camSig = ''
          }
        }
      }
      return
    }
    this.lastCamItemsRef = items
    this.lastCamSelKey = this.selectionKey
    this.lastCamIconScale = iconScale
    this.lastCamVisible = this.camerasVisible

    const alive = new Set<string>()
    const selectedSet = this.selectionSet

    for (const item of items) {
      if (item.active) continue
      alive.add(item.objectId)
      const isSelected = selectedSet.has(item.objectId)
      const sig = JSON.stringify([
        item.name,
        item.position.map((v) => Math.round(v * 100)),
        item.target.map((v) => Math.round(v * 100)),
        Math.round(item.fov * 10),
        item.projection,
        Math.round(item.orthoHeight * 10),
        isSelected,
        Math.round(iconScale * 10),
      ])
      const existing = this.cameraMarkers.get(item.objectId)
      // 正在被 TransformControls 拖拽时不重建，避免打断手柄拖动
      if (existing && (existing.userData.camSig === sig || this.isTransforming(item.objectId, transformingIds))) {
        if (this.isTransforming(item.objectId, transformingIds)) {
          existing.userData.camSig = ''
        }
        continue
      }
      if (existing) {
        this.cameraRoot.remove(existing)
        this.disposeObjectTree(existing)
      }
      const built = this.buildCameraMarker(item, isSelected, iconScale)
      built.userData.camSig = sig
      built.userData.objectId = item.objectId
      built.userData.isCameraMarker = true
      this.cameraRoot.add(built)
      this.cameraMarkers.set(item.objectId, built)
    }

    for (const [id, grp] of this.cameraMarkers) {
      if (alive.has(id)) continue
      this.cameraRoot.remove(grp)
      this.disposeObjectTree(grp)
      this.cameraMarkers.delete(id)
    }

    // 刷新可点击拾取的机身网格列表
    this.cameraPickMeshes.length = 0
    if (this.camerasVisible) {
      for (const grp of this.cameraMarkers.values()) {
        grp.traverse((child) => {
          if (child instanceof THREE.Mesh && child.userData.camPickable) {
            this.cameraPickMeshes.push(child)
          }
        })
      }
    }
  }

  private buildCameraMarker(item: ViewportCameraMarker, selected: boolean, s: number): THREE.Group {
    const root = new THREE.Group()
    const pos = new THREE.Vector3(...item.position)
    const tgt = new THREE.Vector3(...item.target)
    const dir = tgt.clone().sub(pos)
    const dist = Math.max(0.5, dir.length())
    const isTargetHovered = this.hoveredCameraTargetId === item.objectId

    // 把根节点放在相机位置，方便 TransformControls 移动/旋转手柄直接挂在 root 上！
    root.position.copy(pos)
    const bodyColor = selected ? 0x38bdf8 : 0xf59e0b
    const lineColor = selected ? 0x7dd3fc : 0xfbbf24

    // 1. 面向目标点的摄像机机身与视锥子组
    const rig = new THREE.Group()
    const localTgt = tgt.clone().sub(pos)
    if (localTgt.lengthSq() > 1e-6) {
      rig.lookAt(localTgt)
    }

    const bodyMat = new THREE.MeshStandardMaterial({
      color: bodyColor,
      roughness: 0.35,
      metalness: 0.3,
      emissive: new THREE.Color(bodyColor),
      emissiveIntensity: selected ? 0.38 : 0.16,
    })
    const darkMat = new THREE.MeshStandardMaterial({
      color: 0x16202e,
      roughness: 0.45,
      metalness: 0.5,
    })

    // 摄像机机身主体
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.4 * s, 0.95 * s, 1.8 * s), bodyMat)
    body.userData.objectId = item.objectId
    body.userData.camPickable = true
    body.userData.camPart = 'body'
    rig.add(body)

    // 镜头筒（朝向 +Z 即 lookAt 目标方向）
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.46 * s, 0.32 * s, 0.72 * s, 16), darkMat)
    lens.rotation.x = Math.PI / 2
    lens.position.z = 1.2 * s
    lens.userData.objectId = item.objectId
    lens.userData.camPickable = true
    lens.userData.camPart = 'body'
    rig.add(lens)

    // 顶部取景器小块（指示相机正上方）
    const topCap = new THREE.Mesh(new THREE.BoxGeometry(0.68 * s, 0.36 * s, 0.86 * s), darkMat)
    topCap.position.set(0, 0.65 * s, -0.1 * s)
    topCap.userData.objectId = item.objectId
    topCap.userData.camPickable = true
    topCap.userData.camPart = 'body'
    rig.add(topCap)

    // 2. 真实视场角视锥金字塔线框（+Z 方向展开，带顶部上方向小三角）
    const frustumDepth = Math.max(3.6 * s, Math.min(26, dist * 0.28))
    const aspect = 16 / 9
    let halfH: number
    let halfW: number
    if (item.projection === 'orthographic') {
      halfH = Math.max(1.2 * s, Math.min(14, item.orthoHeight * 0.12))
      halfW = halfH * aspect
    } else {
      const fovRad = THREE.MathUtils.degToRad(Math.max(10, Math.min(115, item.fov)))
      halfH = Math.tan(fovRad * 0.5) * frustumDepth
      halfW = halfH * aspect
    }
    const z0 = 1.45 * s
    const z1 = z0 + frustumDepth
    const cTL = new THREE.Vector3(-halfW, halfH, z1)
    const cTR = new THREE.Vector3(halfW, halfH, z1)
    const cBR = new THREE.Vector3(halfW, -halfH, z1)
    const cBL = new THREE.Vector3(-halfW, -halfH, z1)
    const apex = new THREE.Vector3(0, 0, z0)
    const upTip = new THREE.Vector3(0, halfH + Math.max(0.65 * s, halfH * 0.24), z1)
    const upL = new THREE.Vector3(-halfW * 0.28, halfH, z1)
    const upR = new THREE.Vector3(halfW * 0.28, halfH, z1)

    const frustumPts = [
      apex, cTL, apex, cTR, apex, cBR, apex, cBL,
      cTL, cTR, cTR, cBR, cBR, cBL, cBL, cTL,
      upL, upTip, upR, upTip,
    ]
    const frustumGeo = new THREE.BufferGeometry().setFromPoints(frustumPts)
    const frustumMat = new THREE.LineBasicMaterial({
      color: lineColor,
      transparent: true,
      opacity: selected ? 0.92 : 0.55,
    })
    const frustumLines = new THREE.LineSegments(frustumGeo, frustumMat)
    rig.add(frustumLines)
    root.add(rig)

    // 3. 从相机直达观察目标点 target 的虚线 + 可拖拽焦点球
    const sightGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), localTgt])
    const sightMat = new THREE.LineDashedMaterial({
      color: lineColor,
      dashSize: Math.max(0.8, s * 0.9),
      gapSize: Math.max(0.5, s * 0.55),
      transparent: true,
      opacity: selected ? 0.85 : 0.42,
    })
    const sightLine = new THREE.Line(sightGeo, sightMat)
    sightLine.computeLineDistances()
    root.add(sightLine)

    const targetGroup = new THREE.Group()
    targetGroup.position.copy(localTgt)

    const targetAccent = selected || isTargetHovered ? 0x22d3ee : lineColor
    const targetDot = new THREE.Mesh(
      new THREE.SphereGeometry(Math.max(0.36 * s, 0.30), 14, 14),
      new THREE.MeshBasicMaterial({
        color: targetAccent,
        transparent: true,
        opacity: selected || isTargetHovered ? 0.98 : 0.72,
      })
    )
    targetDot.scale.setScalar(isTargetHovered ? 1.24 : 1)
    targetDot.userData.objectId = item.objectId
    targetDot.userData.camPickable = true
    targetDot.userData.camPart = 'target'
    targetGroup.add(targetDot)

    const targetRing = new THREE.Mesh(
      new THREE.TorusGeometry(Math.max(0.58 * s, 0.48), Math.max(0.055 * s, 0.045), 10, 28),
      new THREE.MeshBasicMaterial({
        color: targetAccent,
        transparent: true,
        opacity: isTargetHovered ? 0.95 : selected ? 0.75 : 0.35,
        depthWrite: false,
      })
    )
    targetRing.rotation.x = Math.PI / 2
    targetRing.scale.setScalar(isTargetHovered ? 1.18 : 1)
    targetGroup.add(targetRing)

    const targetHitSphere = new THREE.Mesh(
      new THREE.SphereGeometry(Math.max(0.72 * s, 0.58), 10, 10),
      new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
      })
    )
    targetHitSphere.userData.objectId = item.objectId
    targetHitSphere.userData.camPickable = true
    targetHitSphere.userData.camPart = 'target'
    targetGroup.add(targetHitSphere)

    const targetLabel = this.makeLabelSprite('🎯 焦点', Math.max(0.62, s * 0.5), '#22d3ee', true)
    targetLabel.position.set(0, Math.max(0.95 * s, 0.85), 0)
    targetLabel.visible = selected || isTargetHovered
    targetGroup.add(targetLabel)

    root.add(targetGroup)

    // 4. 机位名称浮空标牌
    const label = this.makeLabelSprite(`📷 ${item.name}`, Math.max(0.9, s * 0.72))
    label.position.set(0, 1.85 * s, 0)
    root.add(label)

    root.userData.camPose = {
      position: [...item.position] as Vec3,
      target: [...item.target] as Vec3,
      selected,
      lineColor,
      rig,
      sightLine,
      targetGroup,
      targetDot,
      targetRing,
      targetLabel,
    }

    return root
  }

  /** 同步整体模型映射（子部件 → 整机归并，以及整机 → 子网格集合） */
  private syncCompositeMaps(state: ViewportFrame): void {
    const nextGroups = state.compositeGroups
    const nextParts = state.partToWholeMap

    let selectedCompositeChanged = false
    if (this.selection.length > 0) {
      for (const id of this.selection) {
        const prev = this.compositeGroups.get(id)
        const next = nextGroups?.[id]
        if (Boolean(prev) !== Boolean(next)) {
          selectedCompositeChanged = true
          break
        }
        if (prev && next) {
          if (prev.length !== next.length) {
            selectedCompositeChanged = true
            break
          }
          for (let i = 0; i < prev.length; i++) {
            if (prev[i] !== next[i]) {
              selectedCompositeChanged = true
              break
            }
          }
          if (selectedCompositeChanged) break
        }
      }
    }

    this.compositeGroups.clear()
    if (nextGroups) {
      for (const [groupId, memberIds] of Object.entries(nextGroups)) {
        if (memberIds.length > 0) {
          this.compositeGroups.set(groupId, memberIds)
        }
      }
    }

    this.partToWholeMap.clear()
    if (nextParts) {
      for (const [partId, wholeId] of Object.entries(nextParts)) {
        this.partToWholeMap.set(partId, wholeId)
      }
    }

    if (selectedCompositeChanged) {
      this.selectionDirty = true
    }
  }

  /** 判断对象是否为视口已知的整体装配体（如构件库施工机械整机） */
  isCompositeGroup(objectId: string): boolean {
    return this.compositeGroups.has(objectId)
  }

  /** 获取整体装配体下属的已挂载子网格 ID 列表 */
  getCompositeMemberIds(objectId: string): string[] {
    const members = this.compositeGroups.get(objectId)
    if (!members) return []
    const out: string[] = []
    for (const id of members) {
      if (this.meshes.has(id)) out.push(id)
    }
    return out
  }

  /** 计算整体装配体所有子网格的联合世界包围盒 */
  private computeCompositeBox3(objectId: string, out = new THREE.Box3()): THREE.Box3 | null {
    const members = this.compositeGroups.get(objectId)
    if (!members || members.length === 0) return null
    out.makeEmpty()
    const tmp = new THREE.Box3()
    for (const id of members) {
      const mesh = this.meshes.get(id)
      if (!mesh) continue
      const geo = mesh.geometry
      if (!geo.boundingBox) geo.computeBoundingBox()
      if (!geo.boundingBox || geo.boundingBox.isEmpty()) continue
      mesh.updateMatrixWorld(true)
      tmp.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld)
      out.union(tmp)
    }
    return out.isEmpty() ? null : out
  }

  /** 整体装配体的贴地底面中心枢轴 [cx, minY, cz]，用于单选整机旋转/缩放时保持履带/轮胎贴地 */
  getCompositePivot(objectId: string): Vec3 | null {
    const box = this.computeCompositeBox3(objectId)
    if (!box) return null
    return [(box.min.x + box.max.x) * 0.5, box.min.y, (box.min.z + box.max.z) * 0.5]
  }

  /** 世界坐标轴对齐包围盒；尺寸标注按最长边取长度（支持单网格与整体模型） */
  getObjectBox(objectId: string): { min: Vec3; max: Vec3 } | null {
    const mesh = this.meshes.get(objectId)
    if (mesh) {
      mesh.updateMatrixWorld(true)
      const box = new THREE.Box3().setFromObject(mesh)
      if (box.isEmpty()) return null
      return {
        min: [box.min.x, box.min.y, box.min.z],
        max: [box.max.x, box.max.y, box.max.z],
      }
    }
    const compBox = this.computeCompositeBox3(objectId)
    if (!compBox) return null
    return {
      min: [compBox.min.x, compBox.min.y, compBox.min.z],
      max: [compBox.max.x, compBox.max.y, compBox.max.z],
    }
  }

  /* ---------------- 选中 ---------------- */

  getMesh(objectId: string): THREE.Mesh | null {
    return this.meshes.get(objectId) ?? null
  }

  /** 返回可用于 TransformControls 拖拽的目标对象（普通网格、3D 摄像机标示或三维文字指示） */
  getTransformTarget(objectId: string): THREE.Object3D | null {
    return this.meshes.get(objectId) ?? this.cameraMarkers.get(objectId) ?? this.annotations.get(objectId) ?? null
  }

  /** 拾取可见 3D 摄像机机身或焦点球（返回命中部位 'body' | 'target'） */
  pickCameraHandle(nx: number, ny: number): { objectId: string; part: 'body' | 'target' } | null {
    if (!this.renderer || !this.camerasVisible || this.cameraPickMeshes.length === 0) return null
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(nx, ny), this.activeCamera)
    const camHits = ray.intersectObjects(this.cameraPickMeshes, false)
    for (const hit of camHits) {
      const id = hit.object.userData.objectId
      if (typeof id === 'string') {
        return {
          objectId: id,
          part: hit.object.userData.camPart === 'target' ? 'target' : 'body',
        }
      }
    }
    return null
  }

  /** 高亮/取消高亮鼠标悬停中的摄像机焦点球（无需重建几何，O(1) 切换） */
  setHoveredCameraTarget(objectId: string | null): boolean {
    if (this.hoveredCameraTargetId === objectId) return false
    const prevId = this.hoveredCameraTargetId
    this.hoveredCameraTargetId = objectId
    const updateOne = (id: string | null): void => {
      if (!id) return
      const grp = this.cameraMarkers.get(id)
      const pose = grp?.userData.camPose as
        | {
            selected: boolean
            lineColor: number
            targetDot: THREE.Mesh
            targetRing: THREE.Mesh
            targetLabel: THREE.Sprite | null
          }
        | undefined
      if (!pose) return
      const hovered = this.hoveredCameraTargetId === id
      const activeAccent = pose.selected || hovered ? 0x22d3ee : pose.lineColor
      const dotMat = pose.targetDot.material as THREE.MeshBasicMaterial
      dotMat.color.setHex(activeAccent)
      dotMat.opacity = pose.selected || hovered ? 0.98 : 0.72
      pose.targetDot.scale.setScalar(hovered ? 1.24 : 1)
      const ringMat = pose.targetRing.material as THREE.MeshBasicMaterial
      ringMat.color.setHex(activeAccent)
      ringMat.opacity = hovered ? 0.95 : pose.selected ? 0.75 : 0.35
      pose.targetRing.scale.setScalar(hovered ? 1.18 : 1)
      if (pose.targetLabel) {
        pose.targetLabel.visible = pose.selected || hovered
      }
    }
    updateOne(prevId)
    updateOne(objectId)
    return true
  }

  /** 读取 3D 摄像机标记当前位姿（世界坐标） */
  getCameraMarkerPose(objectId: string): { position: Vec3; target: Vec3 } | null {
    const grp = this.cameraMarkers.get(objectId)
    const pose = grp?.userData.camPose as { position: Vec3; target: Vec3 } | undefined
    if (!grp || !pose) return null
    return {
      position: [...pose.position] as Vec3,
      target: [...pose.target] as Vec3,
    }
  }

  /** 读取 3D 摄像机焦点球当前的世界坐标（用于旋转手柄结束写回新 target） */
  getCameraMarkerWorldTarget(objectId: string): Vec3 | null {
    const grp = this.cameraMarkers.get(objectId)
    const pose = grp?.userData.camPose as { targetGroup: THREE.Group } | undefined
    if (!grp || !pose) return null
    grp.updateMatrixWorld(true)
    const out = new THREE.Vector3()
    pose.targetGroup.getWorldPosition(out)
    return [out.x, out.y, out.z]
  }

  /** 实时预览摄像机机身/焦点位置变化（保持视锥与视线同步朝向 target） */
  previewCameraMarkerPose(objectId: string, position: Vec3, target: Vec3): boolean {
    const grp = this.cameraMarkers.get(objectId)
    const pose = grp?.userData.camPose as
      | {
          position: Vec3
          target: Vec3
          rig: THREE.Group
          sightLine: THREE.Line
          targetGroup: THREE.Group
        }
      | undefined
    if (!grp || !pose) return false
    grp.position.set(position[0], position[1], position[2])
    grp.quaternion.identity()
    grp.updateMatrix()
    grp.updateMatrixWorld(true)

    const localTgt = new THREE.Vector3(
      target[0] - position[0],
      target[1] - position[1],
      target[2] - position[2]
    )
    pose.rig.quaternion.identity()
    if (localTgt.lengthSq() > 1e-6) {
      pose.rig.lookAt(localTgt)
    }
    pose.rig.updateMatrix()
    pose.rig.updateMatrixWorld(true)

    const posAttr = pose.sightLine.geometry.getAttribute('position') as THREE.BufferAttribute
    posAttr.setXYZ(0, 0, 0, 0)
    posAttr.setXYZ(1, localTgt.x, localTgt.y, localTgt.z)
    posAttr.needsUpdate = true
    pose.sightLine.geometry.computeBoundingSphere()
    pose.sightLine.computeLineDistances()

    pose.targetGroup.position.copy(localTgt)
    pose.targetGroup.updateMatrix()
    pose.targetGroup.updateMatrixWorld(true)

    pose.position = [position[0], position[1], position[2]]
    pose.target = [target[0], target[1], target[2]]
    return true
  }

  getCamera(): THREE.Camera {
    return this.activeCamera
  }

  attachHelper(object: THREE.Object3D): void {
    this.helperRoot.add(object)
  }

  detachHelper(object: THREE.Object3D): void {
    this.helperRoot.remove(object)
  }

  setSelection(objectIds: string[]): void {
    this.selection = [...objectIds]
    this.selectionSet = new Set(objectIds)
    this.selectionKey = objectIds.join('\0')
    this.selectionDirty = true
  }

  private clearHelpers(): void {
    for (const h of this.helpers) {
      this.helperRoot.remove(h)
      h.geometry.dispose()
      const m = h.material
      if (Array.isArray(m)) m.forEach((x) => x.dispose())
      else m.dispose()
    }
    this.helpers.length = 0
    for (const entry of this.compositeHelpers) {
      this.helperRoot.remove(entry.helper)
      entry.helper.geometry.dispose()
      const m = entry.helper.material
      if (Array.isArray(m)) m.forEach((x) => x.dispose())
      else m.dispose()
    }
    this.compositeHelpers.length = 0
  }

  private rebuildHelpers(): void {
    this.clearHelpers()
    for (const id of this.selection) {
      const mesh = this.meshes.get(id)
      if (mesh) {
        mesh.updateMatrixWorld(true)
        const helper = new THREE.BoxHelper(mesh, SELECT_COLOR)
        const mat = helper.material as THREE.LineBasicMaterial
        mat.depthTest = false
        mat.transparent = true
        mat.opacity = 0.9
        helper.renderOrder = 999
        this.helperRoot.add(helper)
        this.helpers.push(helper)
        continue
      }
      if (this.compositeGroups.has(id)) {
        const box = this.computeCompositeBox3(id)
        if (!box) continue
        const helper = new THREE.Box3Helper(box, SELECT_COLOR)
        const mat = helper.material as THREE.LineBasicMaterial
        mat.depthTest = false
        mat.transparent = true
        mat.opacity = 0.9
        helper.renderOrder = 999
        this.helperRoot.add(helper)
        this.compositeHelpers.push({ groupId: id, helper, box })
      }
    }
    this.selectionDirty = false
  }

  private clearClipHelper(): void {
    if (!this.clipHelper) return
    this.helperRoot.remove(this.clipHelper)
    this.clipHelper.geometry.dispose()
    const mat = this.clipHelper.material
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose())
    else mat.dispose()
    this.clipHelper = null
  }

  /** 应用 C8 实时剖切面：视口渲染与离屏出图复用同一条裁剪管线 */
  private applyClip(clip: ClipPlaneSpec | undefined): void {
    if (!this.renderer) return
    if (!clip || !clip.enabled) {
      this.renderer.clippingPlanes = []
      if (this.clipHelper) this.clipHelper.visible = false
      return
    }
    const eq = clipPlaneEquation(clip)
    this.clipPlane.set(new THREE.Vector3(...eq.normal), eq.constant)
    this.renderer.clippingPlanes = [this.clipPlane]

    if (!this.clipHelper) {
      const geo = new THREE.PlaneGeometry(1, 1)
      const mat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.12,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
      const mesh = new THREE.Mesh(geo, mat)
      mesh.renderOrder = 990
      this.clipHelper = mesh
      this.helperRoot.add(mesh)
    }
    const bounds = this.boundsAll()
    const extent = bounds ? Math.max(20, bounds.radius * 2.6) : 120
    const cx = bounds?.center[0] ?? 0
    const cy = bounds?.center[1] ?? 0
    const cz = bounds?.center[2] ?? 0
    this.clipHelper.visible = true
    this.clipHelper.scale.set(extent, extent, 1)
    if (clip.axis === 'x') {
      this.clipHelper.rotation.set(0, Math.PI / 2, 0)
      this.clipHelper.position.set(clip.position, cy, cz)
    } else if (clip.axis === 'y') {
      this.clipHelper.rotation.set(-Math.PI / 2, 0, 0)
      this.clipHelper.position.set(cx, clip.position, cz)
    } else {
      this.clipHelper.rotation.set(0, 0, 0)
      this.clipHelper.position.set(cx, cy, clip.position)
    }
  }

  /* ---------------- 渲染 ---------------- */

  renderFrame(state: ViewportFrame, transformingIds: string | ReadonlySet<string> | null = null): void {
    if (!this.renderer) return
    this.lastState = state
    const nowSec = performance.now() * 0.001
    this.sharedAAAUniforms.uTime.value = nowSec % 4096
    this.zoneTimeUniform.value = nowSec % 4096
    this.sharedAAAUniforms.uEnhanceStrength.value =
      this.visualMode === 'particle'
        ? 0.35
        : RENDER_QUALITY_PROFILES[this.renderQuality].materialEnhanceStrength

    this.annotationScale =
      typeof state.annotationScale === 'number' && Number.isFinite(state.annotationScale)
        ? Math.max(0.4, Math.min(3.0, state.annotationScale))
        : 1.0
    this.obliqueManager.sync(state.obliqueLayers, state.geoOrigin)
    this.applyCamera(state.camera)
    this.applyAtmosphere(state.atmosphere)
    this.syncCompositeMaps(state)
    const objectsChanged = this.syncObjects(state, transformingIds)
    if (objectsChanged && this.selection.some((id) => this.compositeGroups.has(id))) {
      this.selectionDirty = true
    }
    // 先同步场景对象与相机，再更新平行光自适应纹素对齐阴影视锥
    this.applyLights(state.lights)
    this.syncAnnotations(state.annotations ?? [], transformingIds)
    this.syncHighlightZones(state.highlightZones ?? [])
    this.syncCameras(state.cameras ?? [], transformingIds)
    this.applyClip(state.clip)

    this.scene.updateMatrixWorld(false)
    this.updateAnnotationScales(this.activeCamera)
    this.obliqueManager.update(this.activeCamera, this.renderer)
    const bounds = this.boundsAll()
    this.sandtable.update(
      this.meshes.values(),
      this.activeCamera,
      this.width,
      this.height,
      this.pixelRatio,
      nowSec,
      this.cachedWorldBox,
      objectsChanged
    )
    if (this.selectionDirty) this.rebuildHelpers()
    for (const h of this.helpers) h.update()
    for (const entry of this.compositeHelpers) {
      const updated = this.computeCompositeBox3(entry.groupId, entry.box)
      entry.helper.visible = updated !== null
      if (updated) entry.helper.updateMatrixWorld(true)
    }

    this.sky?.setTime(nowSec)
    this.sky?.mesh.position.copy(this.activeCamera.position)

    const technical = this.technicalMaterial(state.atmosphere) !== null
    const center = bounds ? new THREE.Vector3(...bounds.center) : new THREE.Vector3(0, 0, 0)
    const camDist = this.activeCamera.position.distanceTo(center)
    const usedAAA =
      !technical &&
      this.postProcess.render({
        camera: this.activeCamera,
        quality: this.renderQuality,
        isParticle: this.visualMode === 'particle',
        exposure: this.renderer.toneMappingExposure,
        cameraDistance: camDist,
      })

    if (!usedAAA) {
      this.renderer.render(this.scene, this.activeCamera)
    }
  }

  stats(): RendererStats {
    const info = this.renderer?.info
    return {
      drawCalls: info?.render.calls ?? 0,
      triangles: info?.render.triangles ?? 0,
      geometries: info?.memory.geometries ?? 0,
      textures: info?.memory.textures ?? 0,
    }
  }

  /* ---------------- 拾取与出图 ---------------- */

  pick(nx: number, ny: number): string | null {
    if (!this.renderer) return null
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(nx, ny), this.activeCamera)
    // 优先拾取可见的 3D 摄像机机身，方便直接点选调整机位
    if (this.camerasVisible && this.cameraPickMeshes.length > 0) {
      const camHits = ray.intersectObjects(this.cameraPickMeshes, false)
      for (const hit of camHits) {
        const id = hit.object.userData.objectId
        if (typeof id === 'string') return id
      }
    }
    // 其次拾取三维文字指示与标注标牌（depthTest: false），点击直接选中编辑
    if (this.annotationRoot.visible && this.annotationPickObjects.length > 0) {
      const annHits = ray.intersectObjects(this.annotationPickObjects, false)
      for (const hit of annHits) {
        const id = hit.object.userData.objectId
        if (typeof id === 'string') return id
      }
    }
    // 顶部悬浮文字牌（depthTest: false）次优先，点中标牌直接选中高亮区域
    if (this.zoneLabelPickSprites.length > 0) {
      const labelHits = ray.intersectObjects(this.zoneLabelPickSprites, false)
      for (const hit of labelHits) {
        const id = hit.object.userData.objectId
        if (typeof id === 'string') return id
      }
    }
    // 主场景构件网格优先于区域底面/光幕，避免遮挡模型内部构件点选
    const visibleMeshes = this.getVisibleMeshes()
    if (visibleMeshes.length > 0) {
      const hits = ray.intersectObjects(visibleMeshes, false)
      for (const hit of hits) {
        const id = hit.object.userData.objectId
        if (typeof id === 'string') return this.partToWholeMap.get(id) ?? id
      }
    }
    // 未命中主网格时检测荧光区域底面与光幕
    if (this.zoneBodyPickMeshes.length > 0) {
      const zoneHits = ray.intersectObjects(this.zoneBodyPickMeshes, false)
      for (const hit of zoneHits) {
        const id = hit.object.userData.objectId
        if (typeof id === 'string') return id
      }
    }
    return null
  }

  /** 仅对倾斜摄影 / 正射地面层射线拾取（供图上 2 点配准与地形高程探测） */
  pickObliquePoint(nx: number, ny: number): [number, number, number] | null {
    if (!this.renderer) return null
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(nx, ny), this.activeCamera)
    const hit = this.obliqueManager.pick(ray)
    return hit ? hit.point : null
  }

  /** 仅对工程模型（this.meshes）射线拾取，不含倾斜摄影地面层（供图上 2 点配准） */
  pickModelPoint(nx: number, ny: number): [number, number, number] | null {
    if (!this.renderer) return null
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(nx, ny), this.activeCamera)
    const visibleMeshes = this.getVisibleMeshes()
    if (visibleMeshes.length === 0) return null
    const hits = ray.intersectObjects(visibleMeshes, false)
    if (hits.length === 0) return null
    const p = hits[0]!.point
    return [p.x, p.y, p.z]
  }

  /** 拾取光标下真实三维表面世界坐标（同时纳入工程模型与倾斜摄影地面层，方便滚轮缩放钉住实景地面） */
  pickWorldPoint(nx: number, ny: number): Vec3 | null {
    if (!this.renderer) return null
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(nx, ny), this.activeCamera)

    let bestPoint: Vec3 | null = null
    let bestDist = Infinity

    const visibleMeshes = this.getVisibleMeshes()
    if (visibleMeshes.length > 0) {
      const hits = ray.intersectObjects(visibleMeshes, false)
      if (hits.length > 0) {
        const hit = hits[0]!
        bestDist = hit.distance
        bestPoint = [hit.point.x, hit.point.y, hit.point.z]
      }
    }

    const obliqueHit = this.obliqueManager.pick(ray)
    if (obliqueHit && obliqueHit.distance < bestDist) {
      bestDist = obliqueHit.distance
      bestPoint = obliqueHit.point
    }

    if (bestPoint) return bestPoint

    // 兜底：若光标落在沙盘地平面上，返回与地面平面的交点
    const groundY = this.sandtable.getBounds()?.minY ?? 0
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -groundY)
    const hitGround = new THREE.Vector3()
    const maxGroundDist = Math.max(8000, this.computeEffectiveFar(8000))
    if (ray.ray.intersectPlane(groundPlane, hitGround)) {
      const dist = hitGround.distanceTo(this.activeCamera.position)
      if (dist > 0.2 && dist < maxGroundDist) {
        return [hitGround.x, hitGround.y, hitGround.z]
      }
    }
    return null
  }

  /** 对象包围球，双击或按 F 聚焦用（同时支持网格、整体模型、3D 摄像机标示、三维文字指示与荧光高亮区域） */
  boundsOf(objectId: string): { center: Vec3; radius: number } | null {
    const target =
      this.meshes.get(objectId) ??
      this.cameraMarkers.get(objectId) ??
      this.zones.get(objectId) ??
      this.annotations.get(objectId)
    if (target) {
      target.updateMatrixWorld(true)
      const box = new THREE.Box3().setFromObject(target)
      if (box.isEmpty()) return null
      const sphere = box.getBoundingSphere(new THREE.Sphere())
      return {
        center: [sphere.center.x, sphere.center.y, sphere.center.z],
        radius: Math.max(0.8, sphere.radius),
      }
    }
    const compBox = this.computeCompositeBox3(objectId)
    if (!compBox) return null
    const sphere = compBox.getBoundingSphere(new THREE.Sphere())
    return {
      center: [sphere.center.x, sphere.center.y, sphere.center.z],
      radius: Math.max(0.8, sphere.radius),
    }
  }

  /** 全场包围球（带脏标记缓存 + 局部包围盒矩阵直算，避免相机环绕时每帧遍历 880+ 网格） */
  boundsAll(): { center: Vec3; radius: number } | null {
    if (this.meshes.size === 0) {
      this.cachedBoundsAll = null
      this.cachedWorldBox = null
      this.boundsDirty = false
      return null
    }
    if (!this.boundsDirty && this.cachedBoundsAll) {
      return this.cachedBoundsAll
    }
    const box = (this.cachedWorldBox ??= new THREE.Box3()).makeEmpty()
    const tmp = this._tmpBoxA
    for (const mesh of this.meshes.values()) {
      if (!mesh.visible) continue
      const geo = mesh.geometry
      if (!geo.boundingBox) geo.computeBoundingBox()
      if (!geo.boundingBox || geo.boundingBox.isEmpty()) continue
      mesh.updateMatrixWorld(false)
      tmp.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld)
      box.union(tmp)
    }
    this.boundsDirty = false
    if (box.isEmpty()) {
      this.cachedBoundsAll = null
      this.cachedWorldBox = null
      return null
    }
    const sphere = box.getBoundingSphere(this._tmpSphere)
    this.cachedBoundsAll = {
      center: [sphere.center.x, sphere.center.y, sphere.center.z],
      radius: Math.max(1, sphere.radius),
    }
    return this.cachedBoundsAll
  }

  /** 指定一批对象的联合包围球，用于精准聚焦翻模组、整体模型、多选对象、机位或高亮区域 */
  boundsOfMany(objectIds: readonly string[]): { center: Vec3; radius: number } | null {
    const box = new THREE.Box3()
    const tmp = new THREE.Box3()
    for (const id of objectIds) {
      const target =
        this.meshes.get(id) ??
        this.cameraMarkers.get(id) ??
        this.zones.get(id) ??
        this.annotations.get(id)
      if (target) {
        target.updateMatrixWorld(true)
        box.expandByObject(target)
        continue
      }
      if (this.compositeGroups.has(id)) {
        const compBox = this.computeCompositeBox3(id, tmp)
        if (compBox) box.union(compBox)
      }
    }
    if (box.isEmpty()) return null
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    return {
      center: [sphere.center.x, sphere.center.y, sphere.center.z],
      radius: Math.max(0.5, sphere.radius),
    }
  }

  /** 指定一批对象的联合世界轴对齐包围盒（用于「点哪移哪」精准底面贴合落位） */
  getWorldBoxOfMany(objectIds: readonly string[]): { min: Vec3; max: Vec3; center: Vec3 } | null {
    const box = new THREE.Box3()
    const tmp = new THREE.Box3()
    for (const id of objectIds) {
      const target =
        this.meshes.get(id) ??
        this.cameraMarkers.get(id) ??
        this.zones.get(id) ??
        this.annotations.get(id)
      if (target) {
        target.updateMatrixWorld(true)
        box.expandByObject(target)
        continue
      }
      if (this.compositeGroups.has(id)) {
        const compBox = this.computeCompositeBox3(id, tmp)
        if (compBox) box.union(compBox)
      }
    }
    if (box.isEmpty()) return null
    const center = box.getCenter(new THREE.Vector3())
    return {
      min: [box.min.x, box.min.y, box.min.z],
      max: [box.max.x, box.max.y, box.max.z],
      center: [center.x, center.y, center.z],
    }
  }

  async captureFrame(state: ViewportFrame, size: CaptureSize): Promise<ImageBitmap> {
    if (!this.renderer) throw new Error('渲染器尚未初始化：请先 attach 画布')

    const nowSec = performance.now() * 0.001
    this.annotationScale =
      typeof state.annotationScale === 'number' && Number.isFinite(state.annotationScale)
        ? Math.max(0.4, Math.min(3.0, state.annotationScale))
        : 1.0
    this.obliqueManager.sync(state.obliqueLayers, state.geoOrigin)
    this.applyAtmosphere(state.atmosphere)
    this.syncCompositeMaps(state)
    const objectsChanged = this.syncObjects(state)
    this.applyLights(state.lights)
    this.syncAnnotations(state.annotations ?? [], null, true)
    this.syncHighlightZones(state.highlightZones ?? [], true)
    this.applyClip(state.clip)
    this.scene.updateMatrixWorld(false)
    this.boundsAll()
    const w = Math.max(1, Math.round(size.width))
    const h = Math.max(1, Math.round(size.height))
    const samples = size.supersample ? 2 : 1
    // 4K 按 7680×4320 的采样密度分块渲染，限制单块显存，不依赖驱动的 MSAA readPixels。
    const tileLimit = Math.max(1, Math.floor(Math.min(size.supersample ? 2048 : Infinity, this.renderer.capabilities.maxTextureSize) / samples))
    const tileWidth = Math.min(w, tileLimit)
    const tileHeight = Math.min(h, tileLimit)
    const targetWidth = tileWidth * samples
    const targetHeight = tileHeight * samples
    if (!this.captureTarget || this.captureTargetWidth !== targetWidth || this.captureTargetHeight !== targetHeight) {
      this.captureTarget?.dispose()
      this.captureTarget = new THREE.WebGLRenderTarget(targetWidth, targetHeight, {
        // 出图走离屏目标，不能开 MSAA：多重采样帧缓冲在部分驱动上 readPixels 会卡死
        samples: 0,
        colorSpace: THREE.SRGBColorSpace,
        type: THREE.UnsignedByteType,
      })
      this.captureTargetWidth = targetWidth
      this.captureTargetHeight = targetHeight
    }
    const target = this.captureTarget

    // 用同一份 viewMatrix 反解位姿，按出图长宽比重算投影，保证机位不变形
    const inverse = new THREE.Matrix4().fromArray(state.camera.viewMatrix).invert()
    const pos = new THREE.Vector3()
    const quat = new THREE.Quaternion()
    const scl = new THREE.Vector3()
    inverse.decompose(pos, quat, scl)

    const effectiveFar = this.computeEffectiveFar(state.camera.far)
    const cam =
      state.camera.projection === 'orthographic'
        ? new THREE.OrthographicCamera(
            -(state.camera.orthoHeight / 2) * (w / h),
            (state.camera.orthoHeight / 2) * (w / h),
            state.camera.orthoHeight / 2,
            -state.camera.orthoHeight / 2,
            state.camera.near,
            effectiveFar
          )
        : new THREE.PerspectiveCamera(state.camera.fov, w / h, state.camera.near, effectiveFar)
    cam.position.copy(pos)
    cam.quaternion.copy(quat)
    cam.updateMatrixWorld(true)

    const prevSkyPos = this.sky ? this.sky.mesh.position.clone() : null
    if (this.sky) {
      this.sky.setTime(nowSec)
      this.sky.mesh.position.copy(cam.position)
    }

    const skyVisible = this.sky?.mesh.visible ?? false
    const background = this.scene.background
    const helpersVisible = this.helperRoot.visible
    const gridVisible = this.grid?.visible ?? false
    const groundVisible = this.groundPlane?.visible ?? false
    // 出图不带选择框/悬停高亮：预览与导出共用场景，但 helper 只属于编辑态
    this.helperRoot.visible = false
    if (size.transparent) {
      if (this.sky) this.sky.mesh.visible = false
      if (this.grid) this.grid.visible = false
      if (this.groundPlane) this.groundPlane.visible = false
      this.scene.background = null
    }

    const previousTarget = this.renderer.getRenderTarget()
    const raw = new Uint8Array(targetWidth * targetHeight * 4)
    const flipped = new Uint8ClampedArray(w * h * 4)
    try {
      // LOD、标注和沙盘按完整画幅更新一次，避免各瓦片的构图或文字尺寸发生变化。
      this.obliqueManager.update(cam, this.renderer, w * samples, h * samples)
      this.sandtable.update(this.meshes.values(), cam, w, h, samples, nowSec, this.cachedWorldBox, objectsChanged)
      this.updateAnnotationScales(cam)
      for (let y = 0; y < h; y += tileHeight) {
        for (let x = 0; x < w; x += tileWidth) {
          const tw = Math.min(tileWidth, w - x)
          const th = Math.min(tileHeight, h - y)
          cam.setViewOffset(w * samples, h * samples, x * samples, y * samples, tw * samples, th * samples)
          target.viewport.set(0, 0, tw * samples, th * samples)
          this.renderer.setRenderTarget(target)
          this.renderer.render(this.scene, cam)
          this.renderer.readRenderTargetPixels(target, 0, 0, tw * samples, th * samples, raw)
          copyCaptureTile(raw, flipped, w, x, y, tw, th, samples)
        }
      }
    } finally {
      this.renderer.setRenderTarget(previousTarget)
      if (this.lastState) {
        this.annotationScale =
          typeof this.lastState.annotationScale === 'number' && Number.isFinite(this.lastState.annotationScale)
            ? Math.max(0.4, Math.min(3.0, this.lastState.annotationScale))
            : 1.0
        this.updateAnnotationScales(this.activeCamera)
      }
      this.helperRoot.visible = helpersVisible
      if (this.sky && prevSkyPos) this.sky.mesh.position.copy(prevSkyPos)
      if (this.sky) this.sky.mesh.visible = skyVisible
      if (this.grid) this.grid.visible = gridVisible
      if (this.groundPlane) this.groundPlane.visible = groundVisible
      this.scene.background = background
    }

    const imageData = new ImageData(flipped, w, h)
    return createImageBitmap(imageData)
  }
}
