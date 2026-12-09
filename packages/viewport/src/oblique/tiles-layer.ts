/**
 * 格式 A：3D Tiles (B3DM / GLB) 流式 LOD 渲染层（基于 3d-tiles-renderer@0.4.28）。
 *
 * 关键特性：
 * - 流式视锥调度 + LRU 显存上限控制（防止几 GB 倾斜摄影撑爆浏览器/Electron 显存）；
 * - Float64 精确落位（ECEF -> 场景局部 Y-up / metadata.xml 局部米制 / 智能居中贴地）+ 用户微调矩阵；
 * - load-model 自动注入压平/挖洞着色器、明暗对比度、toneMapped 切换与 GTAO 豁免；
 * - 调滑块/压平区域/微调偏移全部热更新，绝不销毁重载 TilesRenderer。
 */

import * as THREE from 'three'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { TilesRenderer } from '3d-tiles-renderer'
import { GLTFExtensionsPlugin } from '3d-tiles-renderer/plugins'
import {
  parseTilesetJsonHeader,
  type GeoOriginConfig,
  type Mat4Float64,
} from '@bimvz/geo-oblique'
import type { ObliqueLayerRenderItem, ObliqueLayerRuntimeStatus } from '../contract'
import {
  applyObliqueObjectStyle,
  createObliqueShaderUniforms,
  enhanceObliqueObjectTextures,
  updateObliqueShaderUniforms,
  type ObliqueMaterialStyle,
  type ObliqueShaderUniforms,
} from './flatten-cutout-shader'
import {
  IDENTITY_MAT4,
  applyMat4ToObject,
  box3ToTuple,
  composeObliqueFinalMatrix,
  computeEcefUprightMatrix,
  computeGeoOriginKey,
  computeTilesetBaseMatrix,
  detectEcefFromPosition,
  lodQualityToErrorTarget,
} from './transforms'

export interface ObliqueLayerRuntime {
  readonly id: string
  readonly root: THREE.Group
  sync(item: ObliqueLayerRenderItem, geoOrigin?: GeoOriginConfig): void
  update(camera: THREE.Camera, renderer: THREE.WebGLRenderer, targetWidth?: number, targetHeight?: number): void
  getStatus(): ObliqueLayerRuntimeStatus
  isStreaming(): boolean
  getBoundsBox3(): THREE.Box3 | null
  dispose(): void
}

const TEMP_BOX = new THREE.Box3()
const TEMP_OBB_BOX = new THREE.Box3()
const TEMP_OBB_MAT = new THREE.Matrix4()
const TEMP_WORLD_MAT = new THREE.Matrix4()
const TEMP_UPRIGHT_MAT = new THREE.Matrix4()
const TEMP_CENTER = new THREE.Vector3()
const TEMP_DRAWING_SIZE = new THREE.Vector2()

let obliqueAssetUrlResolver: ((url: string) => string) | null = null

/**
 * 配置倾斜摄影内部静态资源（如 Draco WASM 解码器）的 URL 重写器。
 * Electron 生产环境从 file:// 加载页面时，可用此钩子将 file:// 资产映射为可 fetch 的自定义协议 URL。
 */
export function setObliqueAssetUrlResolver(resolver: ((url: string) => string) | null): void {
  obliqueAssetUrlResolver = resolver
}

function computeTransformedTilesetBox(
  tr: TilesRenderer,
  groupMatrix: THREE.Matrix4,
  targetBox: THREE.Box3
): boolean {
  TEMP_OBB_BOX.makeEmpty()
  if (tr.getOrientedBoundingBox(TEMP_OBB_BOX, TEMP_OBB_MAT) && !TEMP_OBB_BOX.isEmpty()) {
    TEMP_WORLD_MAT.multiplyMatrices(groupMatrix, TEMP_OBB_MAT)
    targetBox.copy(TEMP_OBB_BOX).applyMatrix4(TEMP_WORLD_MAT)
    return !targetBox.isEmpty()
  }
  targetBox.makeEmpty()
  if (tr.getBoundingBox(targetBox) && !targetBox.isEmpty()) {
    targetBox.applyMatrix4(groupMatrix)
    return !targetBox.isEmpty()
  }
  return false
}

export class TilesObliqueLayer implements ObliqueLayerRuntime {
  readonly id: string
  readonly root = new THREE.Group()

  private readonly uniforms: ObliqueShaderUniforms = createObliqueShaderUniforms()
  private readonly onNeedsRender: () => void
  private readonly getMaxAnisotropy: () => number

  private tilesRenderer: TilesRenderer | null = null
  private dracoLoader: DRACOLoader | null = null
  private lastCamera: THREE.Camera | null = null
  private currentItem: ObliqueLayerRenderItem
  private currentGeoOrigin?: GeoOriginConfig
  private currentEntryUrl = ''
  private lastGeoKey = ''

  private hasEcefGeoRef = false
  private ecefCenter: [number, number, number] | undefined
  private rawBoundingBox: [number, number, number, number, number, number] | undefined
  private alignedBoundingBox: [number, number, number, number, number, number] | undefined
  private baseMatrix: Mat4Float64 = [...IDENTITY_MAT4] as Mat4Float64

  private state: ObliqueLayerRuntimeStatus['state'] = 'idle'
  private message?: string
  private lastTileError?: string
  private boundsLocal?: [number, number, number, number, number, number]
  private loadedTiles = 0
  private activeDownloads = 0
  private disposed = false

  constructor(
    item: ObliqueLayerRenderItem,
    geoOrigin: GeoOriginConfig | undefined,
    onNeedsRender: () => void,
    getMaxAnisotropy: () => number = () => 16
  ) {
    this.id = item.config.id
    this.currentItem = item
    this.currentGeoOrigin = geoOrigin
    this.onNeedsRender = onNeedsRender
    this.getMaxAnisotropy = getMaxAnisotropy
    this.root.name = `oblique-3dtiles-${this.id}`
    this.root.userData.skipAO = true
    this.root.userData.obliqueLayerId = this.id

    this.sync(item, geoOrigin)
  }

  private getMaterialStyle(): ObliqueMaterialStyle {
    const cfg = this.currentItem.config
    return {
      opacity: cfg.opacity,
      bypassToneMapping: cfg.bypassToneMapping !== false,
    }
  }

  sync(item: ObliqueLayerRenderItem, geoOrigin?: GeoOriginConfig): void {
    if (this.disposed) return
    this.currentItem = item
    this.currentGeoOrigin = geoOrigin

    const cfg = item.config
    this.root.visible = cfg.enabled !== false

    // 1. 始终热更新压平/挖洞/亮度/对比度 Uniform（零开销、不重建）
    updateObliqueShaderUniforms(this.uniforms, {
      zones: cfg.zones,
      brightness: cfg.brightness,
      contrast: cfg.contrast,
      opacity: cfg.opacity,
    })

    const geoKey = `${computeGeoOriginKey(geoOrigin)}|${cfg.sourceCrs ?? ''}|${cfg.autoGeoidCompensation !== false ? 1 : 0}|${item.sceneGroundY ?? 0}`
    const needReload = !this.tilesRenderer || this.currentEntryUrl !== item.entryUrl

    if (needReload) {
      this.currentEntryUrl = item.entryUrl
      this.lastGeoKey = geoKey
      this.rebuildTilesRenderer(item.entryUrl)
      return
    }

    // 2. 热更新 LOD errorTarget
    if (this.tilesRenderer) {
      this.tilesRenderer.errorTarget = lodQualityToErrorTarget(cfg.lodQuality)
    }

    // 3. 热更新地理原点基础矩阵与用户微调矩阵
    if (this.lastGeoKey !== geoKey) {
      this.lastGeoKey = geoKey
      this.recomputeBaseMatrix()
    }
    this.applyTransform()

    // 4. 热更新已加载瓦片材质的透明/色调映射属性
    if (this.tilesRenderer) {
      const style = this.getMaterialStyle()
      this.tilesRenderer.forEachLoadedModel((scene) => {
        applyObliqueObjectStyle(scene, this.uniforms, style)
      })
    }
  }

  private rebuildTilesRenderer(entryUrl: string): void {
    this.disposeTilesRenderer()
    this.hasEcefGeoRef = false
    this.ecefCenter = undefined
    this.rawBoundingBox = undefined
    this.alignedBoundingBox = undefined
    this.boundsLocal = undefined
    this.loadedTiles = 0
    this.activeDownloads = 0
    this.message = undefined
    this.lastTileError = undefined

    if (!entryUrl) {
      this.state = 'error'
      this.message = '缺少 3D Tiles 入口 URL'
      return
    }

    this.state = 'loading'

    const tr = new TilesRenderer(entryUrl)
    const dracoManager = new THREE.LoadingManager()
    if (obliqueAssetUrlResolver) {
      dracoManager.setURLModifier(obliqueAssetUrlResolver)
    }
    const dracoLoader = new DRACOLoader(dracoManager)
    this.dracoLoader = dracoLoader
    // 3d-tiles-renderer@0.4.28 GLTFExtensionsPlugin.dispose() 在 autoDispose=true 时会无条件调用 ktxLoader.dispose()，
    // 未传 ktxLoader 时会抛出空指针；由本层自行释放 dracoLoader
    tr.registerPlugin(
      new GLTFExtensionsPlugin({
        dracoLoader,
        autoDispose: false,
      })
    )

    tr.errorTarget = lodQualityToErrorTarget(this.currentItem.config.lodQuality)
    tr.maxDepth = 28
    tr.displayActiveTiles = false
    tr.autoDisableRendererCulling = true

    // 放宽 LRU 缓存上限，避免中远景高 LOD 瓦片被提前逐出导致切换或糊边
    tr.lruCache.maxSize = 1200
    tr.lruCache.minSize = 750
    tr.lruCache.maxBytesSize = 1024 * 1024 * 1024
    tr.lruCache.minBytesSize = 600 * 1024 * 1024

    tr.group.userData.skipAO = true
    tr.group.userData.obliqueLayerId = this.id

    tr.addEventListener('load-root-tileset', (ev) => {
      if (this.disposed || this.tilesRenderer !== tr) return
      this.handleRootTilesetLoaded(tr, ev.tileset as unknown as Record<string, unknown>)
    })

    tr.addEventListener('tiles-load-start', () => {
      if (this.disposed || this.tilesRenderer !== tr) return
      this.activeDownloads++
      this.onNeedsRender()
    })

    tr.addEventListener('tiles-load-end', () => {
      if (this.disposed || this.tilesRenderer !== tr) return
      this.activeDownloads = Math.max(0, this.activeDownloads - 1)
      this.refreshStatsAndBounds()
      if (this.activeDownloads === 0 && this.loadedTiles === 0 && this.lastTileError && !this.isStreaming()) {
        this.state = 'error'
        this.message = this.lastTileError
      }
      this.onNeedsRender()
    })

    tr.addEventListener('load-model', (ev) => {
      if (this.disposed || this.tilesRenderer !== tr) return
      this.lastTileError = undefined
      if (this.state === 'error') {
        this.state = 'ready'
        this.message = undefined
      }
      enhanceObliqueObjectTextures(ev.scene, this.getMaxAnisotropy())
      applyObliqueObjectStyle(ev.scene, this.uniforms, this.getMaterialStyle())
      if (!this.hasEcefGeoRef && !this.rawBoundingBox && !this.currentGeoOrigin) {
        this.captureRawBoundsFromRenderer(tr)
        this.recomputeBaseMatrix()
        this.applyTransform()
      }
      this.refreshStatsAndBounds()
      this.onNeedsRender()
    })

    tr.addEventListener('tile-visibility-change', () => {
      if (this.disposed || this.tilesRenderer !== tr) return
      this.refreshStatsAndBounds()
      this.onNeedsRender()
    })

    tr.addEventListener('needs-update', () => {
      if (this.disposed || this.tilesRenderer !== tr) return
      this.onNeedsRender()
    })

    tr.addEventListener('load-error', (ev) => {
      if (this.disposed || this.tilesRenderer !== tr) return
      const errMsg = ev.error?.message || '3D Tiles 加载失败'
      console.warn('[TilesObliqueLayer] tile load error:', errMsg, ev.url)
      // 仅根节点加载失败时立即置图层为 error；子瓦片错误先记录，若最终没有任何瓦片成功加载再向 UI 提示
      if (!tr.rootTileset) {
        this.state = 'error'
        this.message = errMsg
      } else {
        this.lastTileError = errMsg
      }
      this.onNeedsRender()
    })

    this.tilesRenderer = tr
    this.root.add(tr.group)
    this.recomputeBaseMatrix()
    this.applyTransform()
    this.onNeedsRender()
  }

  private handleRootTilesetLoaded(tr: TilesRenderer, rawTileset: Record<string, unknown>): void {
    try {
      const header = parseTilesetJsonHeader(rawTileset)
      this.ecefCenter = header.centerEcef
      this.hasEcefGeoRef =
        header.hasGeoReference ||
        (header.centerEcef !== undefined && detectEcefFromPosition(...header.centerEcef))
    } catch {
      this.hasEcefGeoRef = false
      this.ecefCenter = undefined
    }

    // 在单位矩阵下读取一次 tileset 原始包围盒，供 ECEF 二次校验与无 GeoOrigin 智能居中
    this.captureRawBoundsFromRenderer(tr)
    if (this.rawBoundingBox) {
      const [minX, minY, minZ, maxX, maxY, maxZ] = this.rawBoundingBox
      const cx = (minX + maxX) * 0.5
      const cy = (minY + maxY) * 0.5
      const cz = (minZ + maxZ) * 0.5
      if (detectEcefFromPosition(cx, cy, cz)) {
        this.hasEcefGeoRef = true
        if (!this.ecefCenter) this.ecefCenter = [cx, cy, cz]
      }
    }

    // 若为 ECEF 地理参考，在 ENU Y-up 旋正矩阵下实测精确局部包围盒（供无 geoOrigin 智能居中精确贴地）
    if (this.hasEcefGeoRef && this.ecefCenter) {
      this.captureAlignedBoundsFromRenderer(tr, this.ecefCenter)
    }

    this.state = 'ready'
    this.message = undefined
    this.recomputeBaseMatrix()
    this.applyTransform()
    this.refreshStatsAndBounds()
    this.onNeedsRender()
  }

  private captureAlignedBoundsFromRenderer(tr: TilesRenderer, ecefCenter: [number, number, number]): void {
    const uprightMat = computeEcefUprightMatrix(ecefCenter)
    TEMP_UPRIGHT_MAT.fromArray(uprightMat)
    TEMP_BOX.makeEmpty()
    if (computeTransformedTilesetBox(tr, TEMP_UPRIGHT_MAT, TEMP_BOX)) {
      this.alignedBoundingBox = box3ToTuple(TEMP_BOX)
    }
  }

  private captureRawBoundsFromRenderer(tr: TilesRenderer): void {
    const saved = tr.group.matrix.clone()
    tr.group.matrixAutoUpdate = false
    tr.group.matrix.identity()
    tr.group.matrixWorldNeedsUpdate = true
    tr.group.updateMatrixWorld(true)

    TEMP_BOX.makeEmpty()
    if (tr.getBoundingBox(TEMP_BOX) && !TEMP_BOX.isEmpty()) {
      this.rawBoundingBox = box3ToTuple(TEMP_BOX)
    }

    tr.group.matrix.copy(saved)
    tr.group.matrixWorldNeedsUpdate = true
    tr.group.updateMatrixWorld(true)
  }

  private recomputeBaseMatrix(): void {
    this.baseMatrix = computeTilesetBaseMatrix({
      hasEcefGeoRef: this.hasEcefGeoRef,
      geoOrigin: this.currentGeoOrigin,
      config: this.currentItem.config,
      metadataXmlText: this.currentItem.metadataXmlText,
      ecefCenter: this.ecefCenter,
      rawBoundingBox: this.rawBoundingBox,
      alignedBoundingBox: this.alignedBoundingBox,
      sceneGroundY: this.currentItem.sceneGroundY ?? 0,
    })
  }

  private applyTransform(): void {
    if (!this.tilesRenderer) return
    const finalMat = composeObliqueFinalMatrix(this.baseMatrix, this.currentItem.config)
    applyMat4ToObject(this.tilesRenderer.group, finalMat)
    this.refreshStatsAndBounds()
  }

  private refreshStatsAndBounds(): void {
    const tr = this.tilesRenderer
    if (!tr) return
    this.loadedTiles = tr.visibleTiles.size > 0 ? tr.visibleTiles.size : tr.activeTiles.size

    TEMP_BOX.makeEmpty()
    if (computeTransformedTilesetBox(tr, tr.group.matrix, TEMP_BOX)) {
      // 若坐标未落回小范围（如 ECEF 原始未配准），过滤掉极端地球半径避免污染相机
      TEMP_BOX.getCenter(TEMP_CENTER)
      if (TEMP_CENTER.length() < 5_000_000) {
        this.boundsLocal = box3ToTuple(TEMP_BOX)
      }
    }
  }

  update(camera: THREE.Camera, renderer: THREE.WebGLRenderer, targetWidth?: number, targetHeight?: number): void {
    const tr = this.tilesRenderer
    if (!tr || !this.root.visible || this.disposed) return

    if (this.lastCamera && this.lastCamera !== camera) {
      tr.deleteCamera(this.lastCamera)
    }
    tr.setCamera(camera)
    if (targetWidth && targetHeight) {
      tr.setResolution(camera, targetWidth, targetHeight)
    } else if (typeof renderer.getDrawingBufferSize === 'function') {
      renderer.getDrawingBufferSize(TEMP_DRAWING_SIZE)
      if (TEMP_DRAWING_SIZE.x > 0 && TEMP_DRAWING_SIZE.y > 0) {
        tr.setResolution(camera, TEMP_DRAWING_SIZE.x, TEMP_DRAWING_SIZE.y)
      } else {
        tr.setResolutionFromRenderer(camera, renderer)
      }
    } else {
      tr.setResolutionFromRenderer(camera, renderer)
    }
    this.lastCamera = camera

    tr.update()
    const visibleCount = tr.visibleTiles.size > 0 ? tr.visibleTiles.size : tr.activeTiles.size
    if (visibleCount !== this.loadedTiles) {
      this.loadedTiles = visibleCount
    }
  }

  isStreaming(): boolean {
    if (!this.tilesRenderer || !this.root.visible) return false
    if (this.state === 'loading' || this.activeDownloads > 0) return true
    const tr = this.tilesRenderer
    return tr.downloadQueue.running || tr.parseQueue.running || tr.processNodeQueue.running
  }

  getStatus(): ObliqueLayerRuntimeStatus {
    return {
      id: this.id,
      state: this.state,
      message: this.message,
      boundsLocal: this.boundsLocal ? [...this.boundsLocal] : undefined,
      loadedTiles: this.loadedTiles,
    }
  }

  getBoundsBox3(): THREE.Box3 | null {
    if (!this.boundsLocal) return null
    const [minX, minY, minZ, maxX, maxY, maxZ] = this.boundsLocal
    return new THREE.Box3(new THREE.Vector3(minX, minY, minZ), new THREE.Vector3(maxX, maxY, maxZ))
  }

  private disposeTilesRenderer(): void {
    if (!this.tilesRenderer) return
    this.root.remove(this.tilesRenderer.group)
    this.tilesRenderer.dispose()
    this.tilesRenderer = null
    this.dracoLoader?.dispose()
    this.dracoLoader = null
    this.lastCamera = null
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.disposeTilesRenderer()
  }
}
