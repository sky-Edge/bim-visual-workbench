/**
 * 轨道相机：左键旋转、右键或中键平移、滚轮朝鼠标位置缩放。
 *
 * 工程级无卡死滚轮缩放：
 * - 透视模式：优先沿光标射线精准锁定 3D 构件表面深度缩放；推近到近距时自动平滑前推（Dolly-Through），绝不撞空气墙卡死；
 * - 正交模式：同步缩放 orthoHeight 并钉住光标下世界点，手感与 AutoCAD 一致；
 * - 动态近远裁剪面自适应，从 10cm 轨道扣件特写到 10km 全桥鸟瞰全程丝滑。
 */

import * as THREE from 'three'
import type { CameraView, Vec3 } from './contract'

type DragMode = 'none' | 'rotate' | 'pan'

export interface OrbitRigOptions {
  onChange: () => void
  /** 指针正压在变换手柄或区域框选左键绘制时，轨道相机按事件选择性让位 */
  shouldIgnorePointer?: (event: PointerEvent | WheelEvent) => boolean
  /** 射线拾取光标下真实三维表面点（提供时滚轮缩放以真实构件为深度锚点，永不卡死） */
  pickWorldPoint?: (nx: number, ny: number) => Vec3 | null
  minRadius?: number
  maxRadius?: number
}

/** 统一不同鼠标滚轮 / 触控板 / 行滚动模式的 deltaY，防止跳变或过慢 */
export function normalizeWheelDeltaY(e: { deltaY: number; deltaMode?: number }): number {
  let dy = Number.isFinite(e.deltaY) ? e.deltaY : 0
  if (e.deltaMode === 1) dy *= 32
  else if (e.deltaMode === 2) dy *= 240
  return THREE.MathUtils.clamp(dy, -260, 260)
}

export class OrbitRig {
  private readonly canvas: HTMLCanvasElement
  private readonly onChange: () => void
  private readonly shouldIgnorePointer: ((event: PointerEvent | WheelEvent) => boolean) | undefined
  private readonly pickWorldPoint: ((nx: number, ny: number) => Vec3 | null) | undefined
  private readonly minRadius: number
  private readonly maxRadius: number

  private view: CameraView
  private target = new THREE.Vector3()
  private radius = 10
  private theta = 0
  private phi = 1

  private mode: DragMode = 'none'
  private rightButtonDown = false
  private flyKeys = new Set<string>()
  private flyBoost = false
  private flySlow = false
  private lastX = 0
  private lastY = 0
  private disposed = false

  constructor(canvas: HTMLCanvasElement, view: CameraView, options: OrbitRigOptions) {
    this.canvas = canvas
    this.view = view
    this.onChange = options.onChange
    this.shouldIgnorePointer = options.shouldIgnorePointer
    this.pickWorldPoint = options.pickWorldPoint
    this.minRadius = options.minRadius ?? 0.12
    this.maxRadius = options.maxRadius ?? 15000
    this.readFromView(view)

    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('pointercancel', this.onPointerUp)
    canvas.addEventListener('wheel', this.onWheel, { passive: false })
    canvas.addEventListener('contextmenu', this.onContextMenu)
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDown)
      window.addEventListener('keyup', this.onKeyUp)
      window.addEventListener('blur', this.onWindowBlur)
    }
  }

  getView(): CameraView {
    return this.view
  }

  /** 从外部相机参数重置（例如切机位预设） */
  setView(view: CameraView): void {
    this.view = view
    this.readFromView(view)
    this.onChange()
  }

  /** 把相机对准一个包围球 */
  focus(center: Vec3, radius: number): void {
    this.target.set(center[0], center[1], center[2])
    this.radius = Math.min(this.maxRadius, Math.max(this.minRadius, radius * 2.6))
    if (this.view.projection === 'orthographic') {
      this.view = {
        ...this.view,
        orthoHeight: THREE.MathUtils.clamp(radius * 2.4, 1, 20000),
      }
    }
    this.writeToView()
    this.onChange()
  }

  /** 右键按住 + WASD/QE 无人机飞行漫游是否处于激活态 */
  isFlyActive(): boolean {
    return this.rightButtonDown && this.flyKeys.size > 0
  }

  /** 每帧推进无人机飞行位移（按当前轨道距离自适应飞行速度，近处微调精细、远处大范围飞得快） */
  stepFly(dtSec: number): boolean {
    if (!this.isFlyActive()) return false
    const dt = Math.min(0.08, Math.max(0.001, dtSec))
    const { forward, right } = this.basis()
    const move = new THREE.Vector3()
    if (this.flyKeys.has('w')) move.add(forward)
    if (this.flyKeys.has('s')) move.sub(forward)
    if (this.flyKeys.has('d')) move.add(right)
    if (this.flyKeys.has('a')) move.sub(right)
    if (this.flyKeys.has('e')) move.y += 1
    if (this.flyKeys.has('q')) move.y -= 1
    if (move.lengthSq() < 1e-8) return false
    move.normalize()

    const baseSpeed = THREE.MathUtils.clamp(this.radius * 0.62, 4, 240)
    const mult = this.flyBoost ? 3.0 : this.flySlow ? 0.25 : 1.0
    const dist = baseSpeed * mult * dt
    this.target.addScaledVector(move, dist)
    this.writeToView()
    this.onChange()
    return true
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    const c = this.canvas
    c.removeEventListener('pointerdown', this.onPointerDown)
    c.removeEventListener('pointermove', this.onPointerMove)
    c.removeEventListener('pointerup', this.onPointerUp)
    c.removeEventListener('pointercancel', this.onPointerUp)
    c.removeEventListener('wheel', this.onWheel)
    c.removeEventListener('contextmenu', this.onContextMenu)
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDown)
      window.removeEventListener('keyup', this.onKeyUp)
      window.removeEventListener('blur', this.onWindowBlur)
    }
    this.flyKeys.clear()
    this.rightButtonDown = false
  }

  /* ---------------- 内部 ---------------- */

  private readFromView(view: CameraView): void {
    const p = new THREE.Vector3(...view.position)
    this.target.set(...view.target)
    const dir = p.clone().sub(this.target)
    const len = dir.length()
    this.radius = Math.min(this.maxRadius, Math.max(this.minRadius, len || 10))
    this.theta = Math.atan2(dir.x, dir.z)
    this.phi = Math.acos(THREE.MathUtils.clamp(dir.y / (len || 1), -1, 1))
    this.phi = THREE.MathUtils.clamp(this.phi, 0.04, Math.PI - 0.04)
  }

  private writeToView(): void {
    const sinPhi = Math.sin(this.phi)
    const dynamicNear = THREE.MathUtils.clamp(this.radius * 0.008, 0.05, 0.5)
    const dynamicFar = Math.max(4500, this.radius * 8, this.view.orthoHeight * 6)
    this.view = {
      ...this.view,
      near: dynamicNear,
      far: dynamicFar,
      target: [this.target.x, this.target.y, this.target.z],
      position: [
        this.target.x + this.radius * sinPhi * Math.sin(this.theta),
        this.target.y + this.radius * Math.cos(this.phi),
        this.target.z + this.radius * sinPhi * Math.cos(this.theta),
      ],
    }
  }

  /** 屏幕像素 → 世界米，用于平移手感与按距离缩放（兼容透视与正交） */
  private worldPerPixel(): number {
    const h = Math.max(1, this.canvas.clientHeight)
    if (this.view.projection === 'orthographic') {
      return Math.max(0.25, this.view.orthoHeight) / h
    }
    const fov = THREE.MathUtils.degToRad(this.view.fov)
    return (2 * this.radius * Math.tan(fov / 2)) / h
  }

  private basis(): { forward: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3 } {
    const forward = this.target
      .clone()
      .sub(new THREE.Vector3(...this.view.position))
      .normalize()
    const worldUp = new THREE.Vector3(0, 1, 0)
    const right = new THREE.Vector3().crossVectors(forward, worldUp)
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0)
    right.normalize()
    const up = new THREE.Vector3().crossVectors(right, forward).normalize()
    return { forward, right, up }
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (this.shouldIgnorePointer?.(e)) return
    if (e.button === 0 && !e.shiftKey) {
      this.mode = 'rotate'
    } else if (e.button === 1 || e.button === 2 || (e.button === 0 && e.shiftKey)) {
      this.mode = 'pan'
      if (e.button === 2) this.rightButtonDown = true
    } else {
      return
    }
    this.lastX = e.clientX
    this.lastY = e.clientY
    try {
      this.canvas.setPointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
  }

  private onPointerMove = (e: PointerEvent): void => {
    if (this.mode === 'none') return
    const dx = e.clientX - this.lastX
    const dy = e.clientY - this.lastY
    this.lastX = e.clientX
    this.lastY = e.clientY

    if (this.mode === 'rotate') {
      this.theta -= dx * 0.006
      this.phi = THREE.MathUtils.clamp(this.phi - dy * 0.006, 0.04, Math.PI - 0.04)
    } else if (this.isFlyActive()) {
      // 无人机飞行中拖动右键：原地第一人称转头环视（眼睛位置不变，旋转朝向目标点）
      const eye = new THREE.Vector3(...this.view.position)
      this.theta -= dx * 0.0045
      this.phi = THREE.MathUtils.clamp(this.phi - dy * 0.0045, 0.06, Math.PI - 0.06)
      const sinPhi = Math.sin(this.phi)
      this.target.set(
        eye.x - this.radius * sinPhi * Math.sin(this.theta),
        eye.y - this.radius * Math.cos(this.phi),
        eye.z - this.radius * sinPhi * Math.cos(this.theta),
      )
    } else {
      const wpp = this.worldPerPixel()
      const { right, up } = this.basis()
      this.target.addScaledVector(right, -dx * wpp)
      this.target.addScaledVector(up, dy * wpp)
    }
    this.writeToView()
    this.onChange()
  }

  private onPointerUp = (e: PointerEvent): void => {
    if (e.button === 2) {
      this.rightButtonDown = false
      this.flyKeys.clear()
    }
    if (this.mode === 'none') return
    this.mode = 'none'
    this.rightButtonDown = false
    this.flyKeys.clear()
    if (this.canvas.hasPointerCapture(e.pointerId)) {
      this.canvas.releasePointerCapture(e.pointerId)
    }
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.rightButtonDown) return
    const tag = (e.target as HTMLElement | null)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
    this.flyBoost = e.shiftKey
    this.flySlow = e.altKey
    const k = e.key.toLowerCase()
    if (k === 'w' || k === 'a' || k === 's' || k === 'd' || k === 'q' || k === 'e') {
      e.preventDefault()
      this.flyKeys.add(k)
      this.onChange()
    }
  }

  private onKeyUp = (e: KeyboardEvent): void => {
    this.flyBoost = e.shiftKey
    this.flySlow = e.altKey
    const k = e.key.toLowerCase()
    if (this.flyKeys.has(k)) {
      this.flyKeys.delete(k)
    }
  }

  private onWindowBlur = (): void => {
    this.rightButtonDown = false
    this.flyKeys.clear()
    this.flyBoost = false
    this.flySlow = false
  }

  private onWheel = (e: WheelEvent): void => {
    if (this.shouldIgnorePointer?.(e)) return
    e.preventDefault()
    const rect = this.canvas.getBoundingClientRect()
    const width = Math.max(1, rect.width)
    const height = Math.max(1, rect.height)
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const nx = (x / width) * 2 - 1
    const ny = -((y / height) * 2 - 1)

    const dy = normalizeWheelDeltaY(e)
    if (Math.abs(dy) < 1e-4) return
    const k = Math.exp(dy * 0.00145)
    const { forward, right, up } = this.basis()
    const aspect = width / height

    // 1) 正交视图：直接缩放 orthoHeight 并钉住光标下世界点（AutoCAD 原生手感）
    if (this.view.projection === 'orthographic') {
      const oldH = Math.max(0.25, this.view.orthoHeight)
      const nextH = THREE.MathUtils.clamp(oldH * k, 0.25, 25000)
      const actualK = nextH / oldH
      const worldX = (nx * oldH * aspect) / 2
      const worldY = (ny * oldH) / 2
      const shift = 1 - actualK
      this.target.addScaledVector(right, worldX * shift)
      this.target.addScaledVector(up, worldY * shift)
      this.view = { ...this.view, orthoHeight: nextH }
      this.writeToView()
      this.onChange()
      return
    }

    // 2) 透视视图：优先按光标下真实 3D 表面点为锚点缩放 + 近距自动平滑前推（彻底解决滚不动卡死）
    const tanF = Math.tan(THREE.MathUtils.degToRad(this.view.fov) / 2)
    const dir = forward
      .clone()
      .addScaledVector(right, nx * tanF * aspect)
      .addScaledVector(up, ny * tanF)
      .normalize()

    const origin = new THREE.Vector3(...this.view.position)
    const surfaceHitArr = this.pickWorldPoint?.(nx, ny) ?? null
    const surfaceHit = surfaceHitArr ? new THREE.Vector3(...surfaceHitArr) : null
    const surfDist = surfaceHit ? origin.distanceTo(surfaceHit) : 0
    const validSurface =
      surfaceHit !== null &&
      surfDist > 0.05 &&
      surfaceHit.clone().sub(origin).dot(forward) > 0.05

    if (validSurface && surfaceHit) {
      // 光标指在真实模型上：若已贴近表面仍继续放大，平滑前推目标点穿透观察细节
      if (k < 1 && surfDist * k < this.minRadius * 1.4) {
        const dolly = Math.max(0.18, surfDist * (1 - k))
        this.target.addScaledVector(dir, dolly)
        this.radius = Math.max(this.minRadius, Math.min(this.radius, Math.max(this.minRadius * 2, surfDist)))
        this.writeToView()
        this.onChange()
        return
      }

      // 将相机位置围绕真实表面点缩放，并让 target 同步落在合理景深上，避免 target 遗留在 0.4m 或 600m 造成卡顿
      const nextSurfDist = THREE.MathUtils.clamp(surfDist * k, this.minRadius, this.maxRadius)
      const actualK = nextSurfDist / surfDist
      const nextPos = surfaceHit.clone().addScaledVector(origin.clone().sub(surfaceHit), actualK)
      // 计算新的合理轨道半径：若旧半径与真实表面距离相差过大，平滑拉回真实表面深度
      const targetProj = Math.max(this.minRadius, this.target.clone().sub(origin).dot(forward))
      const blendedRadius =
        targetProj < surfDist * 0.25 || targetProj > surfDist * 4
          ? nextSurfDist
          : THREE.MathUtils.clamp(this.radius * actualK, this.minRadius, this.maxRadius)
      this.radius = blendedRadius
      this.target.copy(nextPos).addScaledVector(forward, this.radius)
      this.writeToView()
      this.onChange()
      return
    }

    // 3) 光标指向天空/空白区域：按当前轨道平面缩放；推近撞底时自动前推（Dolly-Through）永不卡死
    const denom = dir.dot(forward)
    const oldRadius = Math.max(this.minRadius, this.radius)
    if (k < 1 && oldRadius * k <= this.minRadius * 1.35) {
      // 已经很近且继续往前滚：沿光标方向平滑前推，不再死锁在 minRadius！
      const dollyStep = Math.max(0.65, oldRadius * 2.2 * (1 - k))
      this.target.addScaledVector(dir, dollyStep)
      this.radius = Math.max(this.minRadius, Math.min(oldRadius, 2.0))
      this.writeToView()
      this.onChange()
      return
    }

    const nextRadius = THREE.MathUtils.clamp(oldRadius * k, this.minRadius, this.maxRadius)
    const actualK = nextRadius / oldRadius
    this.radius = nextRadius

    if (Math.abs(denom) > 1e-4 && Math.abs(actualK - 1) > 1e-6) {
      const t = this.target.clone().sub(origin).dot(forward) / denom
      const hit = origin.clone().addScaledVector(dir, t)
      const delta = this.target.clone().sub(hit)
      this.target.copy(hit).addScaledVector(delta, actualK)
    }
    this.writeToView()
    this.onChange()
  }

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault()
  }
}
