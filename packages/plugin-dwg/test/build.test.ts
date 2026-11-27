/**
 * 端到端：真图 → 归零 → 剔填充 → 翻模 → 场景对象。
 * 这是第一次用真实图纸跑完整链路。
 */

import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { boundsSize } from '@bimvz/core-types'
import { createSceneApi } from '@bimvz/scene-core'
import { readDrawing } from '../src/parse.js'
import { detectHatchLayers, dropLayers, recenterDrawing } from '../src/prepare.js'
import { buildScene, defaultPlans, layerSizes } from '../src/build.js'

const REAL = 'C:/Users/Administrator/Documents/xwechat_files/wxid_t1uu4ilkn5hs22_54df/msg/file/2026-11/嘉善-锁.dwg'
const hasReal = existsSync(REAL)

describe.skipIf(!hasReal)('真图端到端', () => {
  const load = async () => {
    const buf = readFileSync(REAL)
    const ab = new ArrayBuffer(buf.byteLength)
    new Uint8Array(ab).set(buf)
    const raw = await readDrawing({ name: '嘉善-锁.dwg', data: ab })
    const hatch = detectHatchLayers(raw).map((h) => h.layer)
    const cleaned = dropLayers(raw, hatch)
    const { drawing, origin } = recenterDrawing(cleaned)
    return { drawing, origin, hatch, raw }
  }

  it('剔除填充后各层尺寸清单', async () => {
    const { drawing } = await load()
    const sizes = layerSizes(drawing)
    console.log('=== 剔除填充后的图层 ===')
    for (const s of sizes) console.log(`  ${s.layer.padEnd(12)} ${String(s.count).padStart(4)} 个，边长中位 ${s.medianEdge.toFixed(2)} m`)
    expect(sizes.find((s) => s.layer === '垫石轴线')).toBeUndefined()
  })

  it('翻出 400 个以上构件，耗时在秒级', async () => {
    const { drawing, origin } = await load()
    const api = createSceneApi()
    const plan = { layers: defaultPlans(drawing), origin }
    const r = buildScene(api, drawing, plan)

    console.log('=== 翻模结果 ===')
    console.log(`对象 ${r.objects.length} 个，跳过 ${r.skipped}，耗时 ${r.ms} ms`)
    for (const [layer, n] of Object.entries(r.byLayer)) console.log(`  ${layer.padEnd(12)} ${n}`)
    if (r.issues.length) for (const i of r.issues) console.log(`  问题: ${i.layer} ${i.reason} ×${i.count}`)

    expect(r.objects.length).toBeGreaterThan(400)
    expect(api.getStats().objects).toBe(r.objects.length)
    expect(r.ms).toBeLessThan(15000)
  }, 60000)

  it('桩是参数化构件，直径按圆半径分档', async () => {
    const { drawing, origin } = await load()
    const api = createSceneApi()
    buildScene(api, drawing, { layers: defaultPlans(drawing), origin })

    const piles = api.listObjects({ tags: ['dwg', '桩基'] })
    expect(piles.length).toBe(174)

    const diameters = new Set(piles.map((p) => p.component?.params.diameter))
    console.log('桩直径档位:', [...diameters].sort().map((d) => `${(d as number).toFixed(1)}m`).join(' / '))
    expect(diameters.size).toBeGreaterThanOrEqual(3)
    expect(piles.every((p) => p.component?.kind === 'pile')).toBe(true)
  })

  it('承台是挤出几何，能取到且尺寸合理', async () => {
    const { drawing, origin } = await load()
    const api = createSceneApi()
    buildScene(api, drawing, { layers: defaultPlans(drawing), origin })

    const caps = api.listObjects({ tags: ['dwg', '承台'] })
    expect(caps.length).toBe(81)
    const g = api.getGeometry(caps[0].id)
    expect(g).not.toBeNull()
    const s = boundsSize(g!.bounds)
    expect(s[1]).toBeCloseTo(2, 1)
    expect(s[0]).toBeGreaterThan(3)
  })

  it('整批可一次撤销', async () => {
    const { drawing, origin } = await load()
    const api = createSceneApi()
    const before = api.getStats().objects
    buildScene(api, drawing, { layers: defaultPlans(drawing), origin })
    expect(api.getStats().objects).toBeGreaterThan(before)
    api.undo()
    expect(api.getStats().objects).toBe(before)
  }, 60000)

  it('翻完能出帧，三角面数合理', async () => {
    const { drawing, origin } = await load()
    const api = createSceneApi()
    buildScene(api, drawing, { layers: defaultPlans(drawing), origin })
    const frame = api.buildFrameState({ width: 1920, height: 1080 })
    console.log(`帧内 ${frame.items.length} 个对象，三角面 ${(api.getStats().triangles / 1000).toFixed(1)}k`)
    expect(frame.items.length).toBeGreaterThan(400)
    expect(frame.items.every((i) => Number.isFinite(i.matrix[12]))).toBe(true)
  }, 60000)
})
