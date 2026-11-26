/**
 * 轨道相机：左键旋转、右键或中键平移、滚轮朝鼠标位置缩放。
 *
 * 不用 three 的 OrbitControls：那个组件的缩放默认朝场景中心，
 * 而工程用户习惯「滚轮对着哪儿就缩哪儿」，这个差别在摆构件时非常明显。
 */

import * as THREE from 'three'
import type { CameraView, Vec3 } from './contract'

type DragMode = 'none' | 'rotate' | 'pan'

export interface OrbitRigOptions {
  onChange: () => void
  minRadius?: number
  maxRadius?: number
}

export class OrbitRig {
  private readonly canvas: HTMLCanvasElement
  private readonly onChange: () => void
  private readonly minRadius: number
  private readonly maxRadius: number

  private view: CameraView
  private target = new THREE.Vector3()
  private radius = 10
  private theta = 0
  private phi = 1

  private mode: DragMode = 'none'
  private lastX = 0
  private lastY = 0
  private disposed = false

  constructor(canvas: HTMLCanvasElement, view: CameraView, options: OrbitRigOptions) {
    this.canvas = canvas
    this.view = view
    this.onChange = options.onChange
    this.minRadius = options.minRadius ?? 0.4
    this.maxRadius = options.maxRadius ?? 3000
    this.readFromView(view)

    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('pointercancel', this.onPointerUp)
    canvas.addEventListener('wheel', this.onWheel, { passive: false })
    canvas.addEventListener('contextmenu', this.onContextMenu)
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
    this.writeToView()
    this.onChange()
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
    this.phi = THREE.MathUtils.clamp(this.phi, 0.08, Math.PI - 0.08)
  }

  private writeToView(): void {
    const sinPhi = Math.sin(this.phi)
    this.view = {
      ...this.view,
      target: [this.target.x, this.target.y, this.target.z],
      position: [
        this.target.x + this.radius * sinPhi * Math.sin(this.theta),
        this.target.y + this.radius * Math.cos(this.phi),
        this.target.z + this.radius * sinPhi * Math.cos(this.theta),
      ],
    }
  }

  /** 屏幕像素 → 世界米，用于平移手感与按距离缩放 */
  private worldPerPixel(): number {
    const h = Math.max(1, this.canvas.clientHeight)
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
    if (e.button === 0 && !e.shiftKey) this.mode = 'rotate'
    else if (e.button === 1 || e.button === 2 || (e.button === 0 && e.shiftKey)) this.mode = 'pan'
    else return
    this.lastX = e.clientX
    this.lastY = e.clientY
    this.canvas.setPointerCapture(e.pointerId)
  }

  private onPointerMove = (e: PointerEvent): void => {
    if (this.mode === 'none') return
    const dx = e.clientX - this.lastX
    const dy = e.clientY - this.lastY
    this.lastX = e.clientX
    this.lastY = e.clientY

    if (this.mode === 'rotate') {
      this.theta -= dx * 0.006
      this.phi = THREE.MathUtils.clamp(this.phi - dy * 0.006, 0.08, Math.PI - 0.08)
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
    if (this.mode === 'none') return
    this.mode = 'none'
    if (this.canvas.hasPointerCapture(e.pointerId)) {
      this.canvas.releasePointerCapture(e.pointerId)
    }
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault()
    const rect = this.canvas.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const k = Math.exp(e.deltaY * 0.0015)

    // 鼠标射线：把光标下的点钉住，缩放时它不动
    const nx = (x / Math.max(1, rect.width)) * 2 - 1
    const ny = -((y / Math.max(1, rect.height)) * 2 - 1)
    const tanF = Math.tan(THREE.MathUtils.degToRad(this.view.fov) / 2)
    const aspect = rect.width / Math.max(1, rect.height)
    const { forward, right, up } = this.basis()
    const dir = forward
      .clone()
      .addScaledVector(right, nx * tanF * aspect)
      .addScaledVector(up, ny * tanF)
      .normalize()

    const origin = new THREE.Vector3(...this.view.position)
    const denom = dir.dot(forward)
    if (Math.abs(denom) > 1e-4) {
      const t = this.target.clone().sub(origin).dot(forward) / denom
      const hit = origin.clone().addScaledVector(dir, t)
      this.radius = THREE.MathUtils.clamp(this.radius * k, this.minRadius, this.maxRadius)
      // 让 hit 在缩放前后保持不动：新目标 = 光标点 + (旧目标 - 光标点) * k
      const delta = this.target.clone().sub(hit)
      this.target.copy(hit).addScaledVector(delta, k)
    } else {
      this.radius = THREE.MathUtils.clamp(this.radius * k, this.minRadius, this.maxRadius)
    }
    this.writeToView()
    this.onChange()
  }

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault()
  }
}
