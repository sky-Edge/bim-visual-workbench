import { describe, expect, it } from 'vitest'
import { composeMatrix } from '@bimvz/core-types'
import { ThreeRenderAdapter } from '../src/adapter'
import { makeBoxData } from '../src/geometry'
import { OrbitRig } from '../src/orbit-rig'
import type { CameraView, ViewportFrame } from '../src/contract'

function makeTestFrame(items: ViewportFrame['items']): ViewportFrame {
  return {
    width: 800,
    height: 600,
    quality: 'preview',
    transparentBackground: false,
    camera: {
      viewMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -20, 1],
      projectionMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      position: [0, 0, 20],
      near: 0.1,
      far: 2000,
      fov: 38,
      orthoHeight: 40,
      projection: 'perspective',
    },
    atmosphere: {
      id: 'clear',
      name: '晴天',
      skyTop: [0.2, 0.4, 0.8],
      skyHorizon: [0.7, 0.8, 0.95],
      skyGround: [0.3, 0.3, 0.3],
      sunDir: [1, 1, 1],
      sunColor: [1, 0.98, 0.94],
      sunIntensity: 1.8,
      exposure: 1,
      fog: null,
      technical: false,
      renderMode: 'pbr',
    },
    lights: [],
    materials: {},
    defaultMaterialId: null,
    items,
  }
}

describe('大范围无卡顿拖拽快路径 + 点哪移哪包围盒 + 自定义宽高比相机解析', () => {
  it('resolveCamera 支持按出图目标尺寸独立计算纵横比，所见即所得不变形', () => {
    const adapter = new ThreeRenderAdapter()
    adapter.resize(800, 800, 1)
    const view: CameraView = {
      position: [30, 20, 30],
      target: [0, 0, 0],
      fov: 40,
      near: 0.1,
      far: 2000,
      projection: 'perspective',
      orthoHeight: 60,
    }
    const square = adapter.resolveCamera(view)
    const hd = adapter.resolveCamera(view, 1920, 1080)
    // 透视投影矩阵 [0] = f / aspect，[5] = f；因此 aspect = m[5] / m[0]
    const squareAspect = square.projectionMatrix[5] / square.projectionMatrix[0]
    const hdAspect = hd.projectionMatrix[5] / hd.projectionMatrix[0]
    expect(squareAspect).toBeCloseTo(1, 3)
    expect(hdAspect).toBeCloseTo(16 / 9, 3)
    adapter.dispose()
  })

  it('拖拽期间 syncObjects 走 O(K) 零重算快路径，松手后一次性回填权威矩阵并标脏包围盒', () => {
    const adapter = new ThreeRenderAdapter()
    adapter.setGeometry('box', makeBoxData(2, 4, 2))
    const items: ViewportFrame['items'] = [
      {
        objectId: 'a',
        geometryKey: 'box',
        materialKey: null,
        matrix: composeMatrix([0, 2, 0], [0, 0, 0, 1], [1, 1, 1]),
        castShadow: true,
        receiveShadow: true,
      },
      {
        objectId: 'b',
        geometryKey: 'box',
        materialKey: null,
        matrix: composeMatrix([10, 2, 0], [0, 0, 0, 1], [1, 1, 1]),
        castShadow: true,
        receiveShadow: true,
      },
    ]
    const frame = makeTestFrame(items)

    // 首次同步建立网格与包围盒缓存
    const internal = adapter as unknown as {
      syncObjects: (state: ViewportFrame, transformingIds?: ReadonlySet<string> | null) => boolean
    }
    expect(internal.syncObjects(frame, null)).toBe(true)
    const initialBounds = adapter.boundsAll()
    expect(initialBounds).not.toBeNull()

    // 模拟拖拽中每像素触发：items 引用未变且 transformingIds 非空 → 直接返回 false，不标脏包围盒、不触发沙盘重建
    const dragging = new Set(['a'])
    expect(internal.syncObjects(frame, dragging)).toBe(false)
    expect(internal.syncObjects(frame, dragging)).toBe(false)

    // 模拟松手落盘后下一帧：items 更新且 transformingIds 为空 → 返回 true，一次性刷新包围盒
    const movedItems: ViewportFrame['items'] = [
      {
        ...items[0]!,
        matrix: composeMatrix([120, 2, 0], [0, 0, 0, 1], [1, 1, 1]),
      },
      items[1]!,
    ]
    expect(internal.syncObjects(makeTestFrame(movedItems), null)).toBe(true)
    const boxA = adapter.getWorldBoxOfMany(['a'])
    expect(boxA).not.toBeNull()
    expect(boxA!.center[0]).toBeCloseTo(120, 3)
    expect(boxA!.min[1]).toBeCloseTo(2, 3)
    expect(boxA!.max[1]).toBeCloseTo(6, 3)

    adapter.dispose()
  })

  it('OrbitRig 右键 + WASD/QE 无人机飞行漫游平滑推进视角并在松开后停止', () => {
    const listeners = new Map<string, Set<(e: unknown) => void>>()
    const fakeCanvas = {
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

    const initial: CameraView = {
      position: [0, 10, 40],
      target: [0, 10, 0],
      fov: 38,
      near: 0.1,
      far: 2000,
      projection: 'perspective',
      orthoHeight: 60,
    }
    let changes = 0
    const rig = new OrbitRig(fakeCanvas, initial, { onChange: () => changes++ })

    expect(rig.isFlyActive()).toBe(false)
    // 按下鼠标右键
    for (const fn of listeners.get('pointerdown') ?? []) {
      fn({ button: 2, shiftKey: false, clientX: 640, clientY: 360, pointerId: 1 })
    }
    // 模拟按下 W 键向前飞（node 环境下直接调用私有回调验证数学与状态机）
    const rigAny = rig as unknown as { onKeyDown: (e: unknown) => void }
    let prevented = false
    rigAny.onKeyDown({
      key: 'w',
      shiftKey: false,
      altKey: false,
      target: null,
      preventDefault: () => {
        prevented = true
      },
    })
    expect(prevented).toBe(true)
    expect(rig.isFlyActive()).toBe(true)

    const stepped = rig.stepFly(0.05)
    expect(stepped).toBe(true)
    // 相机原本朝 -Z 方向看，按 W 后 position.z 与 target.z 都应减小
    expect(rig.getView().position[2]).toBeLessThan(initial.position[2])
    expect(rig.getView().target[2]).toBeLessThan(initial.target[2])
    expect(changes).toBeGreaterThan(0)

    // 松开右键立刻停止飞行
    for (const fn of listeners.get('pointerup') ?? []) {
      fn({ button: 2, pointerId: 1 })
    }
    expect(rig.isFlyActive()).toBe(false)
    expect(rig.stepFly(0.05)).toBe(false)
    rig.dispose()
  })
})
