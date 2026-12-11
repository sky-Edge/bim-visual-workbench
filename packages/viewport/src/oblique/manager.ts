/**
 * 倾斜摄影与正射实景地面总管理器（ObliqueTerrainManager）。
 *
 * 职责：
 * - 独立挂载 `terrainRoot: THREE.Group` 到 Three.js Scene（离屏出图 captureFrame 自动保留，绝不污染工程模型 `boundsAll()` 阴影范围）；
 * - 增量 diff 增删改图层：滑块/压平/挖洞/微调实时热更新，绝不重复销毁重建；
 * - 统一调度 3D Tiles 视锥 LOD、GeoTIFF DOM+DSM 与带贴图 OBJ/GLB；
 * - 提供精准射线拾取（自动跳过已挖洞 cutout 区域）、图层状态/包围盒查询、隐藏默认地面判断与大场景视野半径估算。
 */

import * as THREE from 'three'
import {
  pointInPolygonXZ,
  type FlattenCutoutZone,
  type GeoOriginConfig,
  type ObliqueFormat,
} from '@bimvz/geo-oblique'
import type { Mat4, ObliqueLayerRenderItem, ObliqueLayerRuntimeStatus, Vec3 } from '../contract'
import type { SceneExportRealityMesh } from '../model-exporter'
import { GeoTiffObliqueLayer } from './geotiff-layer'
import { MeshObliqueLayer } from './mesh-layer'
import { TilesObliqueLayer, type ObliqueLayerRuntime } from './tiles-layer'

interface ManagedLayerEntry {
  format: ObliqueFormat
  runtime: ObliqueLayerRuntime | null
  item: ObliqueLayerRenderItem
  unsupportedStatus?: ObliqueLayerRuntimeStatus
}

export interface ObliqueTerrainManagerOptions {
  /** 当异步瓦片/GeoTIFF/网格加载完成或需要重绘时通知视口刷新 */
  onNeedsRender?: () => void
  /** 查询当前 WebGL 上下文最大纹理边长 */
  getMaxTextureSize?: () => number
  /** 查询当前 WebGL 上下文最大各向异性过滤倍率 */
  getMaxAnisotropy?: () => number
}

export interface ObliquePickHit {
  point: Vec3
  distance: number
  layerId: string
}

export type LayerRuntimeFactory = (
  item: ObliqueLayerRenderItem,
  geoOrigin: GeoOriginConfig | undefined,
  onNeedsRender: () => void,
  getMaxTextureSize: () => number,
  getMaxAnisotropy?: () => number
) => ObliqueLayerRuntime | null

function defaultCreateLayerRuntime(
  item: ObliqueLayerRenderItem,
  geoOrigin: GeoOriginConfig | undefined,
  onNeedsRender: () => void,
  getMaxTextureSize: () => number,
  getMaxAnisotropy: () => number = () => 16
): ObliqueLayerRuntime | null {
  switch (item.config.format) {
    case '3dtiles':
      return new TilesObliqueLayer(item, geoOrigin, onNeedsRender, getMaxAnisotropy)
    case 'geotiff-dom':
      return new GeoTiffObliqueLayer(item, geoOrigin, onNeedsRender, getMaxTextureSize, getMaxAnisotropy)
    case 'obj-mesh':
    case 'glb-mesh':
      return new MeshObliqueLayer(item, geoOrigin, onNeedsRender, getMaxAnisotropy)
    case 'osgb-unsupported':
    default:
      return null
  }
}

function isPointCutout(x: number, z: number, zones: readonly FlattenCutoutZone[] | undefined): boolean {
  if (!zones || zones.length === 0) return false
  for (const zone of zones) {
    if (!zone.enabled || zone.mode !== 'cutout' || zone.polygonXZ.length < 3) continue
    if (pointInPolygonXZ(x, z, zone.polygonXZ)) return true
  }
  return false
}

export class ObliqueTerrainManager {
  readonly terrainRoot = new THREE.Group()

  private readonly entries = new Map<string, ManagedLayerEntry>()
  private layerOrder: string[] = []
  private onNeedsRender: () => void
  private getMaxTextureSize: () => number
  private getMaxAnisotropy: () => number
  private readonly factory: LayerRuntimeFactory
  private disposed = false

  constructor(options: ObliqueTerrainManagerOptions = {}, factory: LayerRuntimeFactory = defaultCreateLayerRuntime) {
    this.onNeedsRender = options.onNeedsRender ?? (() => {})
    this.getMaxTextureSize = options.getMaxTextureSize ?? (() => 4096)
    this.getMaxAnisotropy = options.getMaxAnisotropy ?? (() => 16)
    this.factory = factory

    this.terrainRoot.name = '__oblique_terrain_root'
    this.terrainRoot.userData.skipAO = true
  }

  setCallbacks(options: ObliqueTerrainManagerOptions): void {
    if (options.onNeedsRender) this.onNeedsRender = options.onNeedsRender
    if (options.getMaxTextureSize) this.getMaxTextureSize = options.getMaxTextureSize
    if (options.getMaxAnisotropy) this.getMaxAnisotropy = options.getMaxAnisotropy
  }

  /**
   * 增量 diff 同步所有倾斜摄影图层与场景地理原点。
   * - 图层未删且 format 不变：直接调用 `runtime.sync(item, geoOrigin)` 热更新参数；
   * - 图层新增或 format 改变：创建对应格式运行时并挂入 `terrainRoot`；
   * - 图层移除：释放其全部 GPU 资源并从 `terrainRoot` 移除。
   */
  sync(layers?: readonly ObliqueLayerRenderItem[], geoOrigin?: GeoOriginConfig): void {
    if (this.disposed) return

    const nextList = layers ?? []
    const aliveIds = new Set<string>()
    const nextOrder: string[] = []

    for (const item of nextList) {
      const id = item.config.id
      if (!id || aliveIds.has(id)) continue
      aliveIds.add(id)
      nextOrder.push(id)

      const existing = this.entries.get(id)
      if (existing && existing.format === item.config.format) {
        existing.item = item
        if (existing.runtime) {
          existing.runtime.sync(item, geoOrigin)
        }
        continue
      }

      // 格式变更时先彻底释放旧实例
      if (existing) {
        this.removeEntry(id, existing)
      }

      if (item.config.format === 'osgb-unsupported') {
        this.entries.set(id, {
          format: item.config.format,
          runtime: null,
          item,
          unsupportedStatus: {
            id,
            state: 'error',
            message: 'OSGB 原始格式暂不支持直接流式渲染，请在大疆智图导出为 3D Tiles (B3DM) 或 GeoTIFF (DOM+DSM)',
          },
        })
        continue
      }

      const runtime = this.factory(
        item,
        geoOrigin,
        () => this.onNeedsRender(),
        () => this.getMaxTextureSize(),
        () => this.getMaxAnisotropy()
      )
      if (runtime) {
        this.terrainRoot.add(runtime.root)
      }
      this.entries.set(id, {
        format: item.config.format,
        runtime,
        item,
      })
    }

    // 清理已删除图层
    for (const [id, entry] of Array.from(this.entries.entries())) {
      if (!aliveIds.has(id)) {
        this.removeEntry(id, entry)
      }
    }

    this.layerOrder = nextOrder
  }

  private removeEntry(id: string, entry: ManagedLayerEntry): void {
    if (entry.runtime) {
      this.terrainRoot.remove(entry.runtime.root)
      entry.runtime.dispose()
    }
    this.entries.delete(id)
  }

  /** 每帧或离屏 captureFrame 前驱动 3D Tiles 视锥调度 */
  update(camera: THREE.Camera, renderer: THREE.WebGLRenderer, targetWidth?: number, targetHeight?: number): void {
    if (this.disposed || this.entries.size === 0) return
    for (const entry of this.entries.values()) {
      if (entry.runtime && entry.item.config.enabled !== false) {
        entry.runtime.update(camera, renderer, targetWidth, targetHeight)
      }
    }
  }

  /** 是否存在任意已启用且可见、要求隐藏默认工程网格地面的图层 */
  shouldHideDefaultGround(): boolean {
    for (const entry of this.entries.values()) {
      if (
        entry.runtime &&
        entry.item.config.enabled !== false &&
        entry.item.config.hideDefaultGround === true
      ) {
        return true
      }
    }
    return false
  }

  /** 是否存在任意已启用且可见的实景地面图层 */
  hasVisibleLayers(): boolean {
    for (const entry of this.entries.values()) {
      if (entry.runtime && entry.item.config.enabled !== false) return true
    }
    return false
  }

  /** 是否有图层正在异步加载/流式下载瓦片（供视口 RAF 持续驱动直至收敛） */
  isStreaming(): boolean {
    for (const entry of this.entries.values()) {
      if (entry.runtime && entry.item.config.enabled !== false && entry.runtime.isStreaming()) {
        return true
      }
    }
    return false
  }

  /**
   * 估算全部可见倾斜摄影图层覆盖的最大半径（相对场景原点），
   * 供 ThreeRenderAdapter 动态放宽相机 far 裁剪面与大气雾距。
   */
  getMaxExtentRadius(): number {
    let maxR = 0
    for (const entry of this.entries.values()) {
      if (!entry.runtime || entry.item.config.enabled === false) continue
      const st = entry.runtime.getStatus()
      if (!st.boundsLocal) continue
      const [minX, minY, minZ, maxX, maxY, maxZ] = st.boundsLocal
      const cornerMax = Math.max(
        Math.hypot(minX, minY, minZ),
        Math.hypot(maxX, maxY, maxZ),
        Math.hypot(minX, maxY, maxZ),
        Math.hypot(maxX, minY, minZ)
      )
      if (Number.isFinite(cornerMax) && cornerMax > maxR) {
        maxR = cornerMax
      }
    }
    return maxR
  }

  /** 返回全部图层运行时状态（按传入顺序） */
  getStatuses(): ObliqueLayerRuntimeStatus[] {
    const out: ObliqueLayerRuntimeStatus[] = []
    for (const id of this.layerOrder) {
      const entry = this.entries.get(id)
      if (!entry) continue
      if (entry.runtime) {
        out.push(entry.runtime.getStatus())
      } else if (entry.unsupportedStatus) {
        out.push({ ...entry.unsupportedStatus })
      }
    }
    return out
  }

  /** 返回指定图层的包围球，用于一键飞到图层范围 */
  getLayerBounds(layerId: string): { center: Vec3; radius: number } | null {
    const entry = this.entries.get(layerId)
    if (!entry?.runtime) return null
    const box = entry.runtime.getBoundsBox3()
    if (!box || box.isEmpty()) return null
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    return {
      center: [sphere.center.x, sphere.center.y, sphere.center.z],
      radius: Math.max(2, sphere.radius),
    }
  }

  /**
   * 仅对可见的倾斜摄影/正射地面层做射线拾取（自动剔除位于已启用 cutout 挖洞区内的命中点）。
   */
  pick(raycaster: THREE.Raycaster): ObliquePickHit | null {
    if (this.entries.size === 0) return null

    let bestHit: ObliquePickHit | null = null

    for (const entry of this.entries.values()) {
      if (!entry.runtime || entry.item.config.enabled === false || !entry.runtime.root.visible) continue
      const hits = raycaster.intersectObject(entry.runtime.root, true)
      for (const hit of hits) {
        if (bestHit && hit.distance >= bestHit.distance) break
        const p = hit.point
        if (isPointCutout(p.x, p.z, entry.item.config.zones)) continue
        bestHit = {
          point: [p.x, p.y, p.z],
          distance: hit.distance,
          layerId: entry.item.config.id,
        }
        break
      }
    }

    return bestHit
  }

  /**
   * 收集当前所有已启用且可见的实景网格（含 3D Tiles 当前激活 LOD 瓦片、GeoTIFF 地形与 OBJ/GLB 分块），
   * 自动跳过被 LOD 调度隐藏的祖先/子代节点，供模型导出引擎克隆并应用压平/挖洞后一起导出。
   */
  collectExportMeshes(): SceneExportRealityMesh[] {
    if (this.disposed || this.entries.size === 0) return []
    this.terrainRoot.updateMatrixWorld(true)
    const out: SceneExportRealityMesh[] = []

    for (const id of this.layerOrder) {
      const entry = this.entries.get(id)
      if (!entry?.runtime || entry.item.config.enabled === false || !entry.runtime.root.visible) continue
      const cfg = entry.item.config

      const visitVisible = (node: THREE.Object3D): void => {
        if (!node.visible) return
        if (node instanceof THREE.Mesh && node.geometry) {
          const pos = node.geometry.getAttribute('position')
          if (pos && pos.count >= 3) {
            out.push({
              name: node.name || cfg.name || cfg.id,
              layerId: cfg.id,
              layerName: cfg.name || cfg.id,
              geometry: node.geometry,
              material: node.material,
              worldMatrix: Array.from(node.matrixWorld.elements) as Mat4,
              zones: cfg.zones,
              brightness: cfg.brightness,
              contrast: cfg.contrast,
              opacity: cfg.opacity,
            })
          }
        }
        for (const child of node.children) {
          visitVisible(child)
        }
      }

      visitVisible(entry.runtime.root)
    }

    return out
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const [id, entry] of Array.from(this.entries.entries())) {
      this.removeEntry(id, entry)
    }
    this.layerOrder = []
    this.terrainRoot.clear()
  }
}
