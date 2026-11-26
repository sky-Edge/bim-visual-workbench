import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { ThreeRenderAdapter } from '../src/adapter'
import { makeBoxData } from '../src/geometry'

type AdapterProbe = {
  meshes: Map<string, THREE.Mesh>
  geoCache: Map<string, THREE.BufferGeometry>
  matCache: Map<string, THREE.MeshStandardMaterial>
  setGeometry: (key: string, data: ReturnType<typeof makeBoxData>) => void
  syncObjects: (state: unknown) => void
  materialFor: (state: unknown, key: string | null) => THREE.Material
}

function probe(): AdapterProbe {
  return new ThreeRenderAdapter() as unknown as AdapterProbe
}

describe('适配器几何热替换', () => {
  it('改几何时已有 mesh 同步换 buffer，红色占位也一起换掉', () => {
    const a = probe()
    const placeholder = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
    placeholder.userData.geometryKey = 'pile-1'
    placeholder.userData.missingFor = 'pile-1'
    a.meshes.set('pile-1', placeholder)

    a.setGeometry('pile-1', makeBoxData(2, 3, 4))
    expect(placeholder.geometry).toBe(a.geoCache.get('pile-1'))
    expect(placeholder.userData.missingFor).toBeUndefined()

    const first = placeholder.geometry
    a.setGeometry('pile-1', makeBoxData(4, 5, 6))
    expect(placeholder.geometry).not.toBe(first)
    expect(placeholder.geometry).toBe(a.geoCache.get('pile-1'))
  })

  it('缓存里补到几何后，下一帧把红色占位换成真几何', () => {
    const a = probe()
    const placeholder = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
    placeholder.userData.geometryKey = 'pile-2'
    placeholder.userData.missingFor = 'pile-2'
    a.meshes.set('pile-2', placeholder)
    a.geoCache.set('pile-2', new THREE.BoxGeometry(2, 3, 4))

    a.syncObjects({
      items: [
        {
          objectId: 'pile-2',
          geometryKey: 'pile-2',
          materialKey: null,
          matrix: new THREE.Matrix4().toArray(),
          castShadow: false,
          receiveShadow: false,
        },
      ],
      atmosphere: { id: 'clear', technical: false },
      materials: {},
      defaultMaterialId: null,
    })

    expect(placeholder.geometry).toBe(a.geoCache.get('pile-2'))
    expect(placeholder.userData.missingFor).toBeUndefined()
  })
})

describe('适配器材质缓存', () => {
  it('材质值没变时不再写 THREE 材质属性', () => {
    const a = probe()
    const spec = {
      baseColor: [0.72, 0.73, 0.74] as [number, number, number],
      roughness: 0.9,
      metalness: 0,
      opacity: 1,
      doubleSided: false,
    }
    const state = { atmosphere: { id: 'clear', technical: false }, materials: { m: spec }, defaultMaterialId: 'm' }
    const mat = a.materialFor(state, 'm') as THREE.MeshStandardMaterial
    const setRGB = vi.spyOn(mat.color, 'setRGB')

    a.materialFor(
      { atmosphere: { id: 'clear', technical: false }, materials: { m: { ...spec, baseColor: [...spec.baseColor] } }, defaultMaterialId: 'm' },
      'm',
    )
    expect(setRGB).not.toHaveBeenCalled()

    a.materialFor(
      { atmosphere: { id: 'clear', technical: false }, materials: { m: { ...spec, roughness: 0.4 } }, defaultMaterialId: 'm' },
      'm',
    )
    expect(mat.roughness).toBe(0.4)

    a.materialFor(
      { atmosphere: { id: 'clear', technical: false }, materials: { m: { ...spec, baseColor: [1, 0, 0] } }, defaultMaterialId: 'm' },
      'm',
    )
    expect(mat.color.r).toBe(1)
    expect(mat.color.g).toBe(0)
  })
})
