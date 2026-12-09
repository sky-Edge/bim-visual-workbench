/**
 * 格式 C：带贴图 OBJ (+MTL) / GLB / GLTF + metadata.xml 倾斜摄影分块渲染层。
 *
 * 关键特性：
 * - 完整保留 MTL / glTF 航拍贴图纹理（自动解析 `bimvz-oblique://root/<token>/...` 同目录相对贴图路径）；
 * - 结合 `metadata.xml` 的 `<SRS>` / `<SRSOrigin>` 与 `geoOrigin` 在 Float64 下精确扣除大坐标后落位；
 * - 无 `geoOrigin` 时自动将分块联合包围盒居中贴地；
 * - 统一挂载压平/挖洞与亮度/对比度着色器，滑块与偏移实时热更新。
 */

import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js'
import {
  computeLocalMetersToSceneOffset,
  multiplyMatrix4Float64,
  parseMetadataXml,
  type GeoOriginConfig,
  type Mat4Float64,
} from '@bimvz/geo-oblique'
import type { ObliqueLayerRenderItem, ObliqueLayerRuntimeStatus } from '../contract'
import {
  applyObliqueObjectStyle,
  createObliqueShaderUniforms,
  disposeObjectSubtree,
  enhanceObliqueObjectTextures,
  updateObliqueShaderUniforms,
  type ObliqueMaterialStyle,
  type ObliqueShaderUniforms,
} from './flatten-cutout-shader'
import {
  IDENTITY_MAT4,
  applyMat4ToObject,
  box3ToTuple,
  buildTranslationMatrix,
  composeObliqueFinalMatrix,
  computeGeoOriginKey,
} from './transforms'
import type { ObliqueLayerRuntime } from './tiles-layer'

/** Z-up (E, N, Up) -> Three.js Y-up (E, Up, -N) 列主序矩阵 */
const ZUP_TO_YUP_MAT4: Mat4Float64 = [
  1, 0,  0, 0,
  0, 0, -1, 0,
  0, 1,  0, 0,
  0, 0,  0, 1,
]

/** glTF Y-up (E, Up, -N) -> Z-up (E, N, Up) 列主序矩阵（供右乘 localMetersToScene 矩阵） */
const YUP_TO_ZUP_MAT4: Mat4Float64 = [
  1,  0, 0, 0,
  0,  0, 1, 0,
  0, -1, 0, 0,
  0,  0, 0, 1,
]

function dirnameUrl(url: string): string {
  const idx = url.lastIndexOf('/')
  return idx >= 0 ? url.slice(0, idx + 1) : ''
}

function extractMtllibName(objText: string): string | null {
  const head = objText.slice(0, 4096)
  const lines = head.split(/\r?\n/)
  for (const raw of lines) {
    const line = raw.trim()
    if (line.toLowerCase().startsWith('mtllib ')) {
      const name = line.slice(7).trim()
      if (name) return name
    }
  }
  return null
}

export class MeshObliqueLayer implements ObliqueLayerRuntime {
  readonly id: string
  readonly root = new THREE.Group()

  private readonly contentGroup = new THREE.Group()
  private readonly uniforms: ObliqueShaderUniforms = createObliqueShaderUniforms()
  private readonly onNeedsRender: () => void
  private readonly getMaxAnisotropy: () => number

  private currentItem: ObliqueLayerRenderItem
  private currentGeoOrigin?: GeoOriginConfig
  private lastLoadSignature = ''
  private lastGeoKey = ''
  private abortController: AbortController | null = null
  private loadGeneration = 0

  private baseMatrix: Mat4Float64 = [...IDENTITY_MAT4] as Mat4Float64
  private rawContentBox: [number, number, number, number, number, number] | undefined
  private isGlbFormat = false

  private state: ObliqueLayerRuntimeStatus['state'] = 'idle'
  private message?: string
  private boundsLocal?: [number, number, number, number, number, number]
  private loadedTiles = 0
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

    this.root.name = `oblique-mesh-${this.id}`
    this.root.userData.skipAO = true
    this.root.userData.obliqueLayerId = this.id
    this.contentGroup.userData.skipAO = true
    this.root.add(this.contentGroup)

    this.sync(item, geoOrigin)
  }

  private getMaterialStyle(): ObliqueMaterialStyle {
    const cfg = this.currentItem.config
    return {
      opacity: cfg.opacity,
      bypassToneMapping: cfg.bypassToneMapping !== false,
    }
  }

  private resolveUrls(item: ObliqueLayerRenderItem): string[] {
    if (item.meshUrls && item.meshUrls.length > 0) {
      return item.meshUrls.filter((u) => typeof u === 'string' && u.length > 0)
    }
    return item.entryUrl ? [item.entryUrl] : []
  }

  sync(item: ObliqueLayerRenderItem, geoOrigin?: GeoOriginConfig): void {
    if (this.disposed) return
    this.currentItem = item
    this.currentGeoOrigin = geoOrigin

    const cfg = item.config
    this.root.visible = cfg.enabled !== false
    this.isGlbFormat = cfg.format === 'glb-mesh' || /\.gl(?:b|tf)(?:\?|$)/i.test(item.entryUrl)

    updateObliqueShaderUniforms(this.uniforms, {
      zones: cfg.zones,
      brightness: cfg.brightness,
      contrast: cfg.contrast,
      opacity: cfg.opacity,
    })

    const urls = this.resolveUrls(item)
    const loadSig = `${cfg.format}|${urls.join(',')}`
    const geoKey = `${computeGeoOriginKey(geoOrigin)}|${cfg.sourceCrs ?? ''}|${item.metadataXmlText ?? ''}|${cfg.autoGeoidCompensation !== false ? 1 : 0}|${item.sceneGroundY ?? 0}`

    if (loadSig !== this.lastLoadSignature) {
      this.lastLoadSignature = loadSig
      this.lastGeoKey = geoKey
      void this.loadAsync(urls)
      return
    }

    if (geoKey !== this.lastGeoKey) {
      this.lastGeoKey = geoKey
      this.recomputeBaseMatrix()
    }
    this.applyTransform()
    applyObliqueObjectStyle(this.contentGroup, this.uniforms, this.getMaterialStyle())
  }

  private async loadAsync(urls: string[]): Promise<void> {
    this.abortController?.abort()
    const controller = new AbortController()
    this.abortController = controller
    const gen = ++this.loadGeneration

    this.state = 'loading'
    this.message = urls.length > 1 ? `正在加载 ${urls.length} 个实景分块…` : '正在加载实景三维网格…'
    this.onNeedsRender()

    if (urls.length === 0) {
      this.state = 'error'
      this.message = '缺少 OBJ/GLB 入口 URL'
      this.onNeedsRender()
      return
    }

    const loadedObjects: THREE.Object3D[] = []
    const gltfLoader = new GLTFLoader()

    try {
      for (const url of urls) {
        if (this.disposed || gen !== this.loadGeneration) {
          loadedObjects.forEach((o) => disposeObjectSubtree(o))
          return
        }

        const isGlb = /\.gl(?:b|tf)(?:\?|$)/i.test(url) || this.currentItem.config.format === 'glb-mesh'
        let chunk: THREE.Object3D

        if (isGlb) {
          const gltf = await gltfLoader.loadAsync(url)
          chunk = gltf.scene
        } else {
          chunk = await this.loadObjWithMtl(url, controller.signal)
        }

        if (this.disposed || gen !== this.loadGeneration) {
          disposeObjectSubtree(chunk)
          loadedObjects.forEach((o) => disposeObjectSubtree(o))
          return
        }

        chunk.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            if (!obj.geometry.getAttribute('normal')) {
              obj.geometry.computeVertexNormals()
            }
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
            for (const m of mats) {
              const std = m as THREE.MeshStandardMaterial
              if (std && std.map && std.map.colorSpace !== THREE.SRGBColorSpace) {
                std.map.colorSpace = THREE.SRGBColorSpace
                std.map.needsUpdate = true
              }
            }
          }
        })

        loadedObjects.push(chunk)
      }

      if (this.disposed || gen !== this.loadGeneration) {
        loadedObjects.forEach((o) => disposeObjectSubtree(o))
        return
      }

      this.clearContent()
      for (const obj of loadedObjects) {
        this.contentGroup.add(obj)
      }
      this.loadedTiles = loadedObjects.length

      // 在单位矩阵下采样原始包围盒（用于无 geoOrigin 的智能居中）
      applyMat4ToObject(this.contentGroup, IDENTITY_MAT4)
      const rawBox = new THREE.Box3().setFromObject(this.contentGroup)
      this.rawContentBox = box3ToTuple(rawBox)

      this.recomputeBaseMatrix()
      this.applyTransform()
      enhanceObliqueObjectTextures(this.contentGroup, this.getMaxAnisotropy())
      applyObliqueObjectStyle(this.contentGroup, this.uniforms, this.getMaterialStyle())

      this.state = 'ready'
      this.message = undefined
      this.onNeedsRender()
    } catch (err) {
      loadedObjects.forEach((o) => disposeObjectSubtree(o))
      if (controller.signal.aborted || this.disposed || gen !== this.loadGeneration) return
      this.state = 'error'
      this.message = err instanceof Error ? err.message : '实景网格加载失败'
      this.onNeedsRender()
    }
  }

  private async loadObjWithMtl(objUrl: string, signal: AbortSignal): Promise<THREE.Object3D> {
    const resp = await fetch(objUrl, { signal })
    if (!resp.ok) throw new Error(`读取 OBJ 失败 (${resp.status})`)
    const objText = await resp.text()
    const objLoader = new OBJLoader()

    const mtlName = extractMtllibName(objText)
    if (mtlName) {
      try {
        const mtlUrl = new URL(mtlName, objUrl).href
        const mtlResp = await fetch(mtlUrl, { signal })
        if (mtlResp.ok) {
          const mtlText = await mtlResp.text()
          const mtlLoader = new MTLLoader()
          const baseDir = dirnameUrl(mtlUrl)
          mtlLoader.setResourcePath(baseDir)
          const materials = mtlLoader.parse(mtlText, baseDir)
          materials.preload()
          objLoader.setMaterials(materials)
        }
      } catch {
        // MTL 缺失时回退默认材质，不阻断 OBJ 几何加载
      }
    }

    return objLoader.parse(objText)
  }

  private recomputeBaseMatrix(): void {
    const cfg = this.currentItem.config
    const geoOrigin = this.currentGeoOrigin
    const applyGeoid = cfg.autoGeoidCompensation !== false

    let crs = cfg.sourceCrs
    let origin = cfg.sourceOrigin
    if (this.currentItem.metadataXmlText) {
      try {
        const parsed = parseMetadataXml(this.currentItem.metadataXmlText)
        if (parsed.crs && parsed.srsKind !== 'unknown') crs = parsed.crs
        if (parsed.srsOrigin) origin = parsed.srsOrigin
      } catch {
        /* ignore invalid xml */
      }
    }

    if (geoOrigin && crs && origin) {
      const local = computeLocalMetersToSceneOffset(crs, origin, geoOrigin, {
        applyGeoidCompensation: applyGeoid,
      })
      // glTF 顶点本身为 Y-up，右乘 YUP_TO_ZUP_MAT4 再接入 local.matrix；大疆 OBJ 为 Z-up 直接使用 local.matrix
      this.baseMatrix = this.isGlbFormat
        ? multiplyMatrix4Float64(local.matrix, YUP_TO_ZUP_MAT4)
        : local.matrix
      return
    }

    // 无 GeoOrigin 智能居中模式
    const groundY = this.currentItem.sceneGroundY ?? 0
    if (this.rawContentBox) {
      const [minX, minY, minZ, maxX, maxY, maxZ] = this.rawContentBox
      if (this.isGlbFormat) {
        const cx = (minX + maxX) * 0.5
        const cz = (minZ + maxZ) * 0.5
        this.baseMatrix = buildTranslationMatrix(-cx, groundY - minY, -cz)
      } else {
        // 大疆智图 OBJ 常见 Z-up：先转 Y-up (x, z, -y)，再居中贴地
        const cx = (minX + maxX) * 0.5
        const cz = -(minY + maxY) * 0.5
        const yMin = minZ
        const centerMat = buildTranslationMatrix(-cx, groundY - yMin, -cz)
        this.baseMatrix = multiplyMatrix4Float64(centerMat, ZUP_TO_YUP_MAT4)
      }
      return
    }

    this.baseMatrix = this.isGlbFormat ? ([...IDENTITY_MAT4] as Mat4Float64) : ([...ZUP_TO_YUP_MAT4] as Mat4Float64)
  }

  private applyTransform(): void {
    const finalMat = composeObliqueFinalMatrix(this.baseMatrix, this.currentItem.config)
    applyMat4ToObject(this.contentGroup, finalMat)
    this.refreshBounds()
  }

  private refreshBounds(): void {
    if (this.contentGroup.children.length === 0) {
      this.boundsLocal = undefined
      return
    }
    this.contentGroup.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(this.contentGroup)
    this.boundsLocal = box3ToTuple(box)
  }

  private clearContent(): void {
    disposeObjectSubtree(this.contentGroup)
    this.contentGroup.clear()
    this.rawContentBox = undefined
    this.boundsLocal = undefined
    this.loadedTiles = 0
  }

  update(_camera: THREE.Camera, _renderer: THREE.WebGLRenderer): void {
    // 静态实景网格无需每帧调度
  }

  isStreaming(): boolean {
    return this.state === 'loading'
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

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.abortController?.abort()
    this.abortController = null
    this.clearContent()
  }
}
