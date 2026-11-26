/**
 * 规模基准：fixture 只有 24 个对象，真实工点动辄上万构件。
 * 先量出来再决定要不要做分块和 LOD —— 拍脑袋优化是白费工。
 */

import { describe, it } from 'vitest'
import { createSceneApi } from '../src/index.js'
import type { ComponentRef, SceneDocument } from '@bimvz/core-types'

const KINDS: { kind: string; params: Record<string, number> }[] = [
  { kind: 'pile', params: { diameter: 1.5, length: 12 } },
  { kind: 'pileCap', params: { width: 6, height: 2, depth: 6 } },
  { kind: 'pierShaft', params: { width: 2, height: 6, depth: 2 } },
  { kind: 'pierCap', params: { width: 8, height: 1.5, depth: 2 } },
  { kind: 'boxGirder', params: { length: 25, width: 8, height: 1.8 } },
  { kind: 'parapet', params: { length: 25, height: 1.1, thickness: 0.35 } },
]

function build(n: number): SceneDocument {
  const api = createSceneApi()
  const mat = api.createMaterial({ name: '混凝土', preset: 'concrete' })
  const group = api.createObject({ name: '批量', kind: 'group' })
  const per = 500
  for (let b = 0; b < Math.ceil(n / per); b++) {
    const count = Math.min(per, n - b * per)
    api.transaction(`批 ${b}`, () => {
      for (let i = 0; i < count; i++) {
        const k = KINDS[i % KINDS.length]
        api.createObject({
          name: `构件-${b * per + i}`,
          kind: 'mesh',
          parentId: group,
          materialId: mat,
          transform: { position: [(i % 50) * 10, 0, Math.floor(i / 50) * 10] },
          component: { kind: k.kind, params: k.params } as ComponentRef,
        })
      }
    })
  }
  return api.getDocument()
}

function ms(fn: () => void): number {
  const t0 = performance.now()
  fn()
  return performance.now() - t0
}

const mem = (): string => {
  const m = process.memoryUsage()
  return `${(m.heapUsed / 1024 / 1024).toFixed(0)} MB heap`
}

const run = (n: number): void => {
  const docStart = performance.now()
  const doc = build(n)
  const buildMs = performance.now() - docStart

  const api = createSceneApi(doc)

  // 冷：场景刚建好、第一次要全量算矩阵
  const frameColdMs = ms(() => {
    api.buildFrameState({ width: 1920, height: 1080 })
  })
  // 热：拖相机时场景没动，只换相机矩阵 —— 这是最高频路径
  const warmStart2 = performance.now()
  const REPS = 20
  for (let i = 0; i < REPS; i++) api.buildFrameState({ width: 1920, height: 1080 })
  const frameWarmMs = (performance.now() - warmStart2) / REPS

  // 冷几何：第一次把所有构件都生成一遍
  const coldStart = performance.now()
  let tris = 0
  for (const o of api.listObjects({ kind: 'mesh' })) {
    const g = api.getGeometry(o.id)
    if (g) tris += g.indices.length / 3
  }
  const coldMs = performance.now() - coldStart

  // 热几何：缓存命中
  const warmStart = performance.now()
  for (const o of api.listObjects({ kind: 'mesh' })) api.getGeometry(o.id)
  const warmMs = performance.now() - warmStart

  const serMs = ms(() => {
    api.serialize()
  })

  console.log(
    `n=${String(n).padStart(6)} | 建场景 ${buildMs.toFixed(0)}ms | frame冷 ${frameColdMs.toFixed(1)}ms | frame热 ${frameWarmMs.toFixed(2)}ms | ` +
      `几何冷 ${coldMs.toFixed(0)}ms | 几何热 ${warmMs.toFixed(0)}ms | 序列化 ${serMs.toFixed(0)}ms | ` +
      `三角 ${(tris / 1000).toFixed(0)}k | ${mem()}`,
  )
}

describe.skipIf(!process.env.BENCH)('规模基准', () => {
  it('1000 / 5000 / 20000 构件', () => {
    for (const n of [1000, 5000, 20000]) run(n)
  }, 180_000)
})
