import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import type { SceneDocument } from '@bimvz/core-types'
import { createSceneApi } from '@bimvz/scene-core'
import { toBufferGeometry } from '../src/geometry'

const load = (): SceneDocument =>
  JSON.parse(readFileSync(new URL('../../../fixtures/sample-scene.json', import.meta.url), 'utf8')) as SceneDocument

describe('B→A 集成：fixture 能直接喂视口', () => {
  const api = createSceneApi(load())
  const frame = api.buildFrameState({ width: 800, height: 600 })

  it('18 个网格全部有几何，没有红色占位', () => {
    expect(frame.items).toHaveLength(18)
    for (const item of frame.items) {
      const geo = api.getGeometry(item.objectId)
      expect(geo, `对象 ${item.objectId} 缺几何`).not.toBeNull()
      expect(geo!.positions.length).toBeGreaterThan(0)
      expect(geo!.indices.length % 3).toBe(0)
    }
  })

  it('世界矩阵全部是有限数', () => {
    for (const item of frame.items) {
      expect(item.matrix).toHaveLength(16)
      expect(item.matrix.every((n) => Number.isFinite(n))).toBe(true)
    }
  })

  it('全场包围球在合理量级（取景用）', () => {
    const box = new THREE.Box3()
    for (const item of frame.items) {
      const geo = api.getGeometry(item.objectId)
      if (!geo) continue
      const mesh = new THREE.Mesh(toBufferGeometry(geo))
      mesh.matrixAutoUpdate = false
      mesh.matrix.fromArray(item.matrix)
      mesh.updateMatrixWorld(true)
      box.expandByObject(mesh)
    }
    expect(box.isEmpty()).toBe(false)
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    // fixture 是 140m 便道 + 75m 桥，半径不该小于 20m，也不该大于 200m
    expect(sphere.radius).toBeGreaterThan(20)
    expect(sphere.radius).toBeLessThan(200)
    console.log('bounds', box.min.toArray(), box.max.toArray(), 'radius', sphere.radius.toFixed(1), 'center', sphere.center.toArray())
  })

  it('材质键全部能在材质表里解析', () => {
    const materials = api.listMaterials()
    const ids = new Set(materials.map((m) => m.id as string))
    for (const item of frame.items) {
      if (item.materialKey === null) continue
      expect(ids.has(item.materialKey), `材质 ${item.materialKey} 不存在`).toBe(true)
    }
  })
})
