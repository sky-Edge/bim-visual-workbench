import { afterEach, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { OrbitRig, ThreeRenderAdapter, type CameraView, type ViewportCameraMarker } from '../src/index'
import { shouldOrbitIgnorePointer } from '../src/surface'

function makeFakeCanvas(): {
  canvas: HTMLCanvasElement
  emit: (type: string, event: Record<string, unknown>) => void
} {
  const listeners = new Map<string, Set<(e: unknown) => void>>()
  const canvas = {
    clientWidth: 1280,
    clientHeight: 720,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      const set = listeners.get(type) ?? new Set()
      set.add(fn)
      listeners.set(type, set)
    },
    removeEventListener: (type: string, fn: (e: unknown) => void) => {
      listeners.get(type)?.delete(fn)
    },
    setPointerCapture: () => undefined,
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
  } as unknown as HTMLCanvasElement
  return {
    canvas,
    emit: (type, event) => {
      for (const fn of listeners.get(type) ?? []) {
        fn(event)
      }
    },
  }
}

describe('变换手柄悬停不阻塞缩放/平移 + 摄像机旋转与可拖拽焦点', () => {
  const origDocument = globalThis.document

  afterEach(() => {
    if (origDocument === undefined) {
      delete (globalThis as { document?: unknown }).document
    } else {
      globalThis.document = origDocument
    }
  })

  it('悬停在变换手柄上时允许滚轮缩放与右键/中键平移，仅拦截左键以拖拽手柄', () => {
    const hoverState = {
      dragging: false,
      transforming: false,
      cameraFocusDragging: false,
      axis: 'X',
      gizmoPointerAt: 0,
      now: 1000,
      zoneDrawMode: 'none' as const,
      placeMode: false,
      isOnCameraTarget: false,
    }

    // 悬停在轴上：滚轮缩放、右键/中键平移必须放行
    expect(shouldOrbitIgnorePointer({ type: 'wheel' }, hoverState)).toBe(false)
    expect(shouldOrbitIgnorePointer({ type: 'pointerdown', button: 2 }, hoverState)).toBe(false)
    expect(shouldOrbitIgnorePointer({ type: 'pointerdown', button: 1 }, hoverState)).toBe(false)
    // 悬停在轴上：左键让位给 TransformControls
    expect(shouldOrbitIgnorePointer({ type: 'pointerdown', button: 0 }, hoverState)).toBe(true)

    // 真正拖拽手柄或拖拽相机焦点期间：全部锁定轨道相机
    expect(
      shouldOrbitIgnorePointer({ type: 'wheel' }, { ...hoverState, dragging: true }),
    ).toBe(true)
    expect(
      shouldOrbitIgnorePointer({ type: 'pointerdown', button: 2 }, { ...hoverState, transforming: true }),
    ).toBe(true)
    expect(
      shouldOrbitIgnorePointer({ type: 'pointerdown', button: 2 }, { ...hoverState, cameraFocusDragging: true }),
    ).toBe(true)

    // 鼠标落在摄像机焦点球上：左键拖拽焦点（不转相机），滚轮/右键依然放行
    const onFocusState = {
      ...hoverState,
      axis: null,
      isOnCameraTarget: true,
    }
    expect(shouldOrbitIgnorePointer({ type: 'pointerdown', button: 0 }, onFocusState)).toBe(true)
    expect(shouldOrbitIgnorePointer({ type: 'pointerdown', button: 2 }, onFocusState)).toBe(false)
    expect(shouldOrbitIgnorePointer({ type: 'wheel' }, onFocusState)).toBe(false)
  })

  it('OrbitRig 在指针悬停于手柄时仍可正常滚轮放大与右键平移视角', () => {
    const { canvas, emit } = makeFakeCanvas()
    const initial: CameraView = {
      position: [0, 10, 40],
      target: [0, 10, 0],
      fov: 38,
      near: 0.1,
      far: 2000,
      projection: 'perspective',
      orthoHeight: 60,
    }
    const rig = new OrbitRig(canvas, initial, {
      onChange: () => undefined,
      shouldIgnorePointer: (e) =>
        shouldOrbitIgnorePointer(e, {
          dragging: false,
          transforming: false,
          cameraFocusDragging: false,
          axis: 'XYZ',
          gizmoPointerAt: 0,
          now: 1000,
          zoneDrawMode: 'none',
          placeMode: false,
        }),
    })

    // 1. 滚轮向上放大（deltaY < 0）
    let prevented = false
    emit('wheel', {
      type: 'wheel',
      deltaY: -120,
      deltaMode: 0,
      clientX: 640,
      clientY: 360,
      preventDefault: () => {
        prevented = true
      },
    })
    expect(prevented).toBe(true)
    expect(rig.getView().position[2]).toBeLessThan(initial.position[2])

    // 2. 右键拖拽平移视角
    const beforePanTargetX = rig.getView().target[0]
    emit('pointerdown', { type: 'pointerdown', button: 2, shiftKey: false, clientX: 640, clientY: 360, pointerId: 1 })
    emit('pointermove', { type: 'pointermove', clientX: 740, clientY: 360, pointerId: 1 })
    emit('pointerup', { type: 'pointerup', button: 2, pointerId: 1 })
    expect(rig.getView().target[0]).not.toBeCloseTo(beforePanTargetX, 3)

    rig.dispose()
  })

  it('3D 摄像机标示支持实时预览焦点拖拽与绕机身旋转更新目标点', () => {
    // 为 Node 测试环境提供最小 2D Canvas 桩，使 makeLabelSprite 可正常创建标签
    globalThis.document = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => null,
      }),
    } as unknown as Document

    const adapter = new ThreeRenderAdapter()
    const camItem: ViewportCameraMarker = {
      objectId: 'cam-1',
      name: '桥面视角',
      position: [0, 10, 20],
      target: [0, 10, 0],
      fov: 38,
      projection: 'perspective',
      orthoHeight: 60,
      active: false,
    }
    const internal = adapter as unknown as {
      syncCameras: (items: readonly ViewportCameraMarker[], transformingIds?: ReadonlySet<string> | null) => void
      cameraMarkers: Map<string, THREE.Group>
    }
    adapter.setSelection(['cam-1'])
    internal.syncCameras([camItem], null)

    const initialPose = adapter.getCameraMarkerPose('cam-1')
    expect(initialPose).toEqual({
      position: [0, 10, 20],
      target: [0, 10, 0],
    })

    // 1. 悬停高亮焦点球状态切换
    expect(adapter.setHoveredCameraTarget('cam-1')).toBe(true)
    expect(adapter.setHoveredCameraTarget('cam-1')).toBe(false)
    expect(adapter.setHoveredCameraTarget(null)).toBe(true)

    // 2. 实时预览拖拽焦点到新目标点
    expect(adapter.previewCameraMarkerPose('cam-1', [0, 10, 20], [12, 4, -8])).toBe(true)
    expect(adapter.getCameraMarkerPose('cam-1')).toEqual({
      position: [0, 10, 20],
      target: [12, 4, -8],
    })
    const worldTgtAfterDrag = adapter.getCameraMarkerWorldTarget('cam-1')
    expect(worldTgtAfterDrag?.[0]).toBeCloseTo(12, 4)
    expect(worldTgtAfterDrag?.[1]).toBeCloseTo(4, 4)
    expect(worldTgtAfterDrag?.[2]).toBeCloseTo(-8, 4)

    // 3. 绕机身旋转 90° 后，焦点世界坐标应绕 position 旋转到新方向
    expect(adapter.previewCameraMarkerPose('cam-1', [0, 10, 20], [0, 10, 0])).toBe(true)
    const root = adapter.getTransformTarget('cam-1')
    expect(root).not.toBeNull()
    root!.rotation.y = Math.PI / 2
    root!.updateMatrixWorld(true)
    const rotatedTarget = adapter.getCameraMarkerWorldTarget('cam-1')
    // 原向量 (0, 0, -20) 绕 Y 轴正转 +90° → (-20, 0, 0)，加上 position (0, 10, 20) → (-20, 10, 20)
    expect(rotatedTarget?.[0]).toBeCloseTo(-20, 3)
    expect(rotatedTarget?.[1]).toBeCloseTo(10, 3)
    expect(rotatedTarget?.[2]).toBeCloseTo(20, 3)

    adapter.dispose()
  })
})
