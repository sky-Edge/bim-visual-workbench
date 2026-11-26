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
  AtmosphereState,
  CameraView,
  CaptureSize,
  GeometryData,
  Light,
  Mat4,
  Material,
  RenderAdapter,
  RendererStats,
  ResolvedCamera,
  Vec3,
  ViewportFrame,
} from './contract'
import { toBufferGeometry } from './geometry'
import { createSkyDome, type SkyDome } from './sky'

const SELECT_COLOR = 0x4ea1ff
const MISSING_COLOR = 0xff4d4f

/** Three 的矩阵是 number[]，契约里是定长 16 元组 */
const toMat4 = (m: THREE.Matrix4): Mat4 => Array.from(m.elements) as unknown as Mat4

export class ThreeRenderAdapter implements RenderAdapter {
  private renderer: THREE.WebGLRenderer | null = null
  private readonly scene = new THREE.Scene()
  private readonly objectRoot = new THREE.Group()
  private readonly helperRoot = new THREE.Group()
  private sky: SkyDome | null = null
  private grid: THREE.GridHelper | null = null

  private perspCam = new THREE.PerspectiveCamera(38, 1, 0.1, 4000)
  private orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 4000)

  private readonly meshes = new Map<string, THREE.Mesh>()
  private readonly geoCache = new Map<string, THREE.BufferGeometry>()
  private readonly matCache = new Map<string, THREE.MeshStandardMaterial>()
  private readonly lights = new Map<string, THREE.Light>()
  private readonly helpers: THREE.BoxHelper[] = []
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

  private selection: string[] = []
  private selectionDirty = false
  private lastState: ViewportFrame | null = null

  constructor() {
    this.scene.background = new THREE.Color(0.05, 0.07, 0.09)
    this.scene.add(this.objectRoot)
    this.scene.add(this.helperRoot)
    this.scene.add(this.perspCam)
  }

  /* ---------------- 生命周期 ---------------- */

  attach(canvas: HTMLCanvasElement): void {
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    })
    renderer.setPixelRatio(1)
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1
    this.renderer = renderer

    this.sky = createSkyDome()
    this.scene.add(this.sky.mesh)

    const grid = new THREE.GridHelper(300, 150, 0x2b3a4d, 0x1b242f)
    grid.position.y = 0.004
    const gm = grid.material as THREE.Material
    gm.transparent = true
    gm.opacity = 0.55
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
    }
  }

  dispose(): void {
    for (const mesh of this.meshes.values()) {
      this.objectRoot.remove(mesh)
    }
    this.meshes.clear()
    for (const g of this.geoCache.values()) g.dispose()
    this.geoCache.clear()
    for (const m of this.matCache.values()) m.dispose()
    this.matCache.clear()
    this.techWhite.dispose()
    this.techWire.dispose()
    this.techBlueprint.dispose()
    this.clearHelpers()
    this.sky?.dispose()
    this.grid?.geometry.dispose()
    const gridMat = this.grid?.material
    if (gridMat && !Array.isArray(gridMat)) gridMat.dispose()
    this.renderer?.dispose()
    this.renderer = null
  }

  /* ---------------- 几何与材质 ---------------- */

  setGeometry(key: string, data: GeometryData): void {
    const next = toBufferGeometry(data)
    const old = this.geoCache.get(key)
    this.geoCache.set(key, next)
    // 先把现有 mesh 全部换到新几何，再释放旧几何；顺序反了会用到已 dispose 的 buffer
    for (const mesh of this.meshes.values()) {
      if (mesh.userData.geometryKey !== key) continue
      if (mesh.userData.missingFor !== undefined) {
        mesh.geometry.dispose()
        delete mesh.userData.missingFor
      }
      mesh.geometry = next
    }
    old?.dispose()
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
    type Look = Pick<Material, 'baseColor' | 'roughness' | 'metalness' | 'opacity' | 'doubleSided' | 'emissive' | 'emissiveIntensity'>
    const spec: Look =
      (key ? state.materials[key] : null) ??
      (state.defaultMaterialId ? state.materials[state.defaultMaterialId] : null) ??
      this.fallbackSpec
    const mat = this.matCache.get(cacheKey) ?? this.createMaterial(cacheKey)
    const u = mat.userData
    // A 线每帧 clone 材质对象，引用比较必然失效；这里比较标量，值没变就不碰 GPU 状态
    const same =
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
    // 数据侧是线性空间颜色，显式声明，避免二次转换
    mat.color.setRGB(spec.baseColor[0], spec.baseColor[1], spec.baseColor[2], THREE.LinearSRGBColorSpace)
    mat.roughness = spec.roughness
    mat.metalness = spec.metalness
    mat.opacity = spec.opacity
    mat.transparent = spec.opacity < 1
    mat.side = spec.doubleSided ? THREE.DoubleSide : THREE.FrontSide
    if (spec.emissive) {
      mat.emissive.setRGB(spec.emissive[0], spec.emissive[1], spec.emissive[2], THREE.LinearSRGBColorSpace)
      mat.emissiveIntensity = spec.emissiveIntensity ?? 1
    } else {
      mat.emissive.setRGB(0, 0, 0, THREE.LinearSRGBColorSpace)
      mat.emissiveIntensity = 0
    }
    return mat
  }

  private createMaterial(cacheKey: string): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff })
    this.matCache.set(cacheKey, mat)
    return mat
  }

  /* ---------------- 相机 ---------------- */

  resolveCamera(view: CameraView): ResolvedCamera {
    const aspect = this.width / this.height
    if (view.projection === 'orthographic') {
      const h = Math.max(0.01, view.orthoHeight) / 2
      const w = h * aspect
      const cam = this.orthoCam
      cam.left = -w
      cam.right = w
      cam.top = h
      cam.bottom = -h
      cam.near = view.near
      cam.far = view.far
      cam.position.set(...view.position)
      cam.lookAt(new THREE.Vector3(...view.target))
      cam.updateProjectionMatrix()
      cam.updateMatrixWorld(true)
      return {
        viewMatrix: toMat4(cam.matrixWorldInverse),
        projectionMatrix: toMat4(cam.projectionMatrix),
        position: view.position,
        near: view.near,
        far: view.far,
        fov: view.fov,
        orthoHeight: view.orthoHeight,
        projection: 'orthographic',
      }
    }
    const cam = this.perspCam
    cam.aspect = aspect
    cam.fov = view.fov
    cam.near = view.near
    cam.far = view.far
    cam.position.set(...view.position)
    cam.lookAt(new THREE.Vector3(...view.target))
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld(true)
    return {
      viewMatrix: toMat4(cam.matrixWorldInverse),
      projectionMatrix: toMat4(cam.projectionMatrix),
      position: view.position,
      near: view.near,
      far: view.far,
      fov: view.fov,
      orthoHeight: view.orthoHeight,
      projection: 'perspective',
    }
  }

  private applyCamera(resolved: ResolvedCamera): void {
    const inverse = new THREE.Matrix4().fromArray(resolved.viewMatrix).invert()
    const pos = new THREE.Vector3()
    const quat = new THREE.Quaternion()
    const scl = new THREE.Vector3()
    inverse.decompose(pos, quat, scl)
    const cam = resolved.projection === 'orthographic' ? this.orthoCam : this.perspCam
    cam.position.copy(pos)
    cam.quaternion.copy(quat)
    cam.near = resolved.near
    cam.far = resolved.far
    if (cam instanceof THREE.PerspectiveCamera) cam.fov = resolved.fov
    cam.projectionMatrix.fromArray(resolved.projectionMatrix)
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert()
    cam.updateMatrixWorld(true)
  }

  private get activeCamera(): THREE.Camera {
    return this.lastState?.camera.projection === 'orthographic' ? this.orthoCam : this.perspCam
  }

  /* ---------------- 灯光与氛围 ---------------- */

  private applyAtmosphere(a: AtmosphereState): void {
    this.sky?.setColors(a.skyTop, a.skyHorizon, a.skyGround)
    if (this.grid) this.grid.visible = !a.technical
    if (a.fog) {
      this.scene.fog = new THREE.Fog(new THREE.Color().setRGB(...a.fog.color, THREE.LinearSRGBColorSpace), a.fog.near, a.fog.far)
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
        light.target.updateMatrixWorld()
        light.castShadow = spec.castShadow
        const shadow = light.shadow
        shadow.mapSize.set(2048, 2048)
        shadow.bias = -0.0006
        shadow.normalBias = 0.02
        const cam = shadow.camera
        cam.left = -90
        cam.right = 90
        cam.top = 90
        cam.bottom = -90
        cam.near = 1
        cam.far = 500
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

  private syncObjects(state: ViewportFrame): void {
    const alive = new Set<string>()
    const technical = this.technicalMaterial(state.atmosphere) !== null
    for (const item of state.items) {
      alive.add(item.objectId)
      let mesh = this.meshes.get(item.objectId)
      if (!mesh) {
        const geo = this.geoCache.get(item.geometryKey)
        if (!geo) {
          mesh = this.createMissing(item.geometryKey)
        } else {
          mesh = new THREE.Mesh(geo, this.materialFor(state, item.materialKey))
        }
        mesh.matrixAutoUpdate = false
        mesh.userData.objectId = item.objectId
        mesh.userData.geometryKey = item.geometryKey
        this.objectRoot.add(mesh)
        this.meshes.set(item.objectId, mesh)
      } else if (mesh.userData.missingFor !== undefined && this.geoCache.has(item.geometryKey)) {
        // 几何迟到：把红色占位换成真几何，不能一直钉着
        mesh.geometry.dispose()
        mesh.geometry = this.geoCache.get(item.geometryKey)!
        delete mesh.userData.missingFor
      }
      if (mesh.userData.geometryKey !== item.geometryKey && this.geoCache.has(item.geometryKey)) {
        mesh.geometry = this.geoCache.get(item.geometryKey)!
        mesh.userData.geometryKey = item.geometryKey
      }
      if (mesh.userData.missingFor !== undefined) {
        // 几何还没到，红色提示保留，矩阵照常更新
      }
      mesh.material = this.materialFor(state, item.materialKey)
      mesh.matrix.fromArray(item.matrix)
      mesh.matrixWorldNeedsUpdate = true
      mesh.castShadow = !technical && item.castShadow
      mesh.receiveShadow = !technical && item.receiveShadow
      mesh.visible = true
    }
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
    }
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

  /* ---------------- 选中 ---------------- */

  setSelection(objectIds: string[]): void {
    this.selection = [...objectIds]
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
  }

  private rebuildHelpers(): void {
    this.clearHelpers()
    for (const id of this.selection) {
      const mesh = this.meshes.get(id)
      if (!mesh) continue
      mesh.updateMatrixWorld(true)
      const helper = new THREE.BoxHelper(mesh, SELECT_COLOR)
      const mat = helper.material as THREE.LineBasicMaterial
      mat.depthTest = false
      mat.transparent = true
      mat.opacity = 0.9
      helper.renderOrder = 999
      this.helperRoot.add(helper)
      this.helpers.push(helper)
    }
    this.selectionDirty = false
  }

  /* ---------------- 渲染 ---------------- */

  renderFrame(state: ViewportFrame): void {
    if (!this.renderer) return
    this.lastState = state
    this.applyAtmosphere(state.atmosphere)
    this.applyLights(state.lights)
    this.syncObjects(state)
    this.applyCamera(state.camera)

    this.scene.updateMatrixWorld(true)
    if (this.selectionDirty) this.rebuildHelpers()
    for (const h of this.helpers) h.update()

    this.sky?.mesh.position.copy(this.activeCamera.position)
    this.renderer.render(this.scene, this.activeCamera)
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
    const hits = ray.intersectObjects(Array.from(this.meshes.values()), false)
    for (const hit of hits) {
      const id = hit.object.userData.objectId
      if (typeof id === 'string') return id
    }
    return null
  }

  /** 对象包围球，双击聚焦用 */
  boundsOf(objectId: string): { center: Vec3; radius: number } | null {
    const mesh = this.meshes.get(objectId)
    if (!mesh) return null
    mesh.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(mesh)
    if (box.isEmpty()) return null
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    return {
      center: [sphere.center.x, sphere.center.y, sphere.center.z],
      radius: Math.max(0.3, sphere.radius),
    }
  }

  /** 全场包围球，首次接入场景时自动取景用 */
  boundsAll(): { center: Vec3; radius: number } | null {
    if (this.meshes.size === 0) return null
    const box = new THREE.Box3()
    for (const mesh of this.meshes.values()) {
      mesh.updateMatrixWorld(true)
      box.expandByObject(mesh)
    }
    if (box.isEmpty()) return null
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    return {
      center: [sphere.center.x, sphere.center.y, sphere.center.z],
      radius: Math.max(1, sphere.radius),
    }
  }

  async captureFrame(state: ViewportFrame, size: CaptureSize): Promise<ImageBitmap> {
    if (!this.renderer) throw new Error('渲染器尚未初始化：请先 attach 画布')

    const w = Math.max(1, Math.round(size.width))
    const h = Math.max(1, Math.round(size.height))
    const target = new THREE.WebGLRenderTarget(w, h, {
      // 出图走离屏目标，不能开 MSAA：多重采样帧缓冲在部分驱动上 readPixels 会卡死
      samples: 0,
      colorSpace: THREE.SRGBColorSpace,
      type: THREE.UnsignedByteType,
    })

    // 用同一份 viewMatrix 反解位姿，按出图长宽比重算投影，保证机位不变形
    const inverse = new THREE.Matrix4().fromArray(state.camera.viewMatrix).invert()
    const pos = new THREE.Vector3()
    const quat = new THREE.Quaternion()
    const scl = new THREE.Vector3()
    inverse.decompose(pos, quat, scl)

    const cam =
      state.camera.projection === 'orthographic'
        ? new THREE.OrthographicCamera(
            -(state.camera.orthoHeight / 2) * (w / h),
            (state.camera.orthoHeight / 2) * (w / h),
            state.camera.orthoHeight / 2,
            -state.camera.orthoHeight / 2,
            state.camera.near,
            state.camera.far
          )
        : new THREE.PerspectiveCamera(state.camera.fov, w / h, state.camera.near, state.camera.far)
    cam.position.copy(pos)
    cam.quaternion.copy(quat)
    cam.updateMatrixWorld(true)

    const skyVisible = this.sky?.mesh.visible ?? false
    const background = this.scene.background
    if (size.transparent) {
      if (this.sky) this.sky.mesh.visible = false
      this.scene.background = null
    }

    const prevRatio = this.renderer.getPixelRatio()
    this.renderer.setPixelRatio(1)
    this.renderer.setRenderTarget(target)
    this.renderer.render(this.scene, cam)
    const raw = new Uint8Array(w * h * 4)
    this.renderer.readRenderTargetPixels(target, 0, 0, w, h, raw)
    this.renderer.setRenderTarget(null)
    this.renderer.setPixelRatio(prevRatio)

    if (size.transparent) {
      if (this.sky) this.sky.mesh.visible = skyVisible
      this.scene.background = background
    }

    // readPixels 原点在左下，ImageData 原点在左上，逐行翻转
    const flipped = new Uint8ClampedArray(w * h * 4)
    const rowBytes = w * 4
    for (let y = 0; y < h; y++) {
      const src = (h - 1 - y) * rowBytes
      flipped.set(raw.subarray(src, src + rowBytes), y * rowBytes)
    }
    target.dispose()

    const imageData = new ImageData(flipped, w, h)
    return createImageBitmap(imageData)
  }
}
