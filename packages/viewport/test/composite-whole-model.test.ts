import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { ThreeRenderAdapter } from '../src/adapter'

type CompositeAdapterProbe = ThreeRenderAdapter & {
  meshes: Map<string, THREE.Mesh>
  helpers: THREE.BoxHelper[]
  compositeHelpers: Array<{ groupId: string; helper: THREE.Box3Helper; box: THREE.Box3 }>
  renderer: unknown
  perspCam: THREE.PerspectiveCamera
  syncCompositeMaps: (state: {
    compositeGroups?: Record<string, string[]>
    partToWholeMap?: Record<string, string>
  }) => void
  rebuildHelpers: () => void
}

function makePartMesh(id: string, x: number, y: number, z: number, sx = 2, sy = 2, sz = 2): THREE.Mesh {
  const geo = new THREE.BoxGeometry(sx, sy, sz)
  geo.computeBoundingBox()
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial())
  mesh.matrixAutoUpdate = false
  mesh.matrix.makeTranslation(x, y, z)
  mesh.matrixWorld.copy(mesh.matrix)
  mesh.userData.objectId = id
  return mesh
}

function setupCompositeProbe(): CompositeAdapterProbe {
  const adapter = new ThreeRenderAdapter() as unknown as CompositeAdapterProbe
  // 两个部件组成一台整体机械：底盘中心 (0, 1, 0) [x:-1..1, y:0..2, z:-1..1] + 上装 (4, 3, 0) [x:3..5, y:2..4, z:-1..1]
  adapter.meshes.set('part-base', makePartMesh('part-base', 0, 1, 0, 2, 2, 2))
  adapter.meshes.set('part-boom', makePartMesh('part-boom', 4, 3, 0, 2, 2, 2))
  adapter.meshes.set('other-mesh', makePartMesh('other-mesh', 20, 1, 0, 2, 2, 2))
  adapter.syncCompositeMaps({
    compositeGroups: {
      'equip-1': ['part-base', 'part-boom'],
    },
    partToWholeMap: {
      'part-base': 'equip-1',
      'part-boom': 'equip-1',
    },
  })
  return adapter
}

describe('视口整体装配体（构件库模型一体化）', () => {
  it('能正确识别整体装配体并汇总联合包围盒、包围球与贴地底面枢轴', () => {
    const adapter = setupCompositeProbe()

    expect(adapter.isCompositeGroup('equip-1')).toBe(true)
    expect(adapter.isCompositeGroup('other-mesh')).toBe(false)
    expect(adapter.getCompositeMemberIds('equip-1')).toEqual(['part-base', 'part-boom'])

    const box = adapter.getObjectBox('equip-1')
    expect(box).not.toBeNull()
    expect(box!.min).toEqual([-1, 0, -1])
    expect(box!.max).toEqual([5, 4, 1])

    // 贴地底面中心枢轴 = [( -1 + 5 ) / 2, 0, ( -1 + 1 ) / 2] = [2, 0, 0]
    expect(adapter.getCompositePivot('equip-1')).toEqual([2, 0, 0])

    const sphere = adapter.boundsOf('equip-1')
    expect(sphere).not.toBeNull()
    expect(sphere!.center).toEqual([2, 2, 0])
    expect(sphere!.radius).toBeGreaterThan(3)

    const many = adapter.boundsOfMany(['equip-1', 'other-mesh'])
    expect(many).not.toBeNull()
    expect(many!.center[0]).toBeCloseTo(10, 4)
  })

  it('选中整体模型时仅生成一个联合外框而非多个零散子框', () => {
    const adapter = setupCompositeProbe()
    adapter.setSelection(['equip-1'])
    adapter.rebuildHelpers()

    expect(adapter.helpers.length).toBe(0)
    expect(adapter.compositeHelpers.length).toBe(1)
    expect(adapter.compositeHelpers[0]!.groupId).toBe('equip-1')
    expect(adapter.compositeHelpers[0]!.box.min.toArray()).toEqual([-1, 0, -1])
    expect(adapter.compositeHelpers[0]!.box.max.toArray()).toEqual([5, 4, 1])
  })

  it('射线点选整体模型的任意子部件都自动归并选中整机根 ID', () => {
    const adapter = setupCompositeProbe()
    // 模拟已挂载渲染器与相机，正对 part-boom (4, 3, 0) 发射射线
    adapter.renderer = {}
    const cam = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
    cam.position.set(4, 3, 10)
    cam.lookAt(4, 3, 0)
    cam.updateMatrixWorld(true)
    cam.updateProjectionMatrix()
    adapter.perspCam = cam

    expect(adapter.pick(0, 0)).toBe('equip-1')

    // 转向普通独立网格 other-mesh (20, 1, 0)，仍原样返回网格 ID
    cam.position.set(20, 1, 10)
    cam.lookAt(20, 1, 0)
    cam.updateMatrixWorld(true)
    expect(adapter.pick(0, 0)).toBe('other-mesh')
  })
})
