/**
 * 单位归一 + 包出口。
 * 出口那条最重要：B 线只能从 @bimvz/plugin-dwg 导，导不出来就是不可用。
 */

import { describe, expect, it } from 'vitest'
import {
  readDrawing,
  normalizeUnits,
  unitOptions,
  detectHatchLayers,
  dropLayers,
  recenterDrawing,
  buildScene,
  defaultPlans,
  layerSizes,
  extrudeShape,
  triangulate,
  UNIT_SCALE,
} from '../src/index.js'

const gc = (c: number, v: string | number): string => String(c).padStart(3, ' ') + '\n' + String(v)

function mmDrawing(): Uint8Array {
  // 一个 6000×6000 mm 的承台 + 一个 R750 mm 的桩
  const ents = [
    [gc(0, 'LWPOLYLINE'), gc(8, '承台'), gc(90, 4), gc(70, 1), gc(10, 0), gc(20, 0), gc(10, 6000), gc(20, 0), gc(10, 6000), gc(20, 6000), gc(10, 0), gc(20, 6000)].join('\n'),
    [gc(0, 'CIRCLE'), gc(8, '桩基'), gc(10, 9000), gc(20, 3000), gc(40, 750)].join('\n'),
    [gc(0, 'TEXT'), gc(8, '标注'), gc(10, 0), gc(20, 7000), gc(40, 300), gc(1, 'C30')].join('\n'),
  ]
  const header = [
    gc(0, 'SECTION'), gc(2, 'HEADER'), gc(9, '$ACADVER'), gc(1, 'AC1021'),
    gc(9, '$DWGCODEPAGE'), gc(3, 'UTF-8'), gc(0, 'ENDSEC'),
  ].join('\n')
  const text = [header, gc(0, 'SECTION'), gc(2, 'ENTITIES'), ents.join('\n'), gc(0, 'ENDSEC'), gc(0, 'EOF')].join('\n')
  return new TextEncoder().encode(text)
}

const loadMm = async () => readDrawing({ name: 'mm.dxf', data: mmDrawing() })

describe('单位归一', () => {
  it('毫米图纸按 mm 归一后，6000 mm 变 6 m', async () => {
    const d = await loadMm()
    const n = normalizeUnits(d, 'mm')
    const cap = n.shapes.find((s) => s.layer === '承台')!
    expect(cap.bbox[2] - cap.bbox[0]).toBeCloseTo(6, 4)
    expect(n.core[2] - n.core[0]).toBeLessThan(20)
  })

  it('面积按平方缩放', async () => {
    const d = await loadMm()
    const before = d.shapes.find((s) => s.layer === '承台')!.area
    const n = normalizeUnits(d, 'mm')
    const after = n.shapes.find((s) => s.layer === '承台')!.area
    expect(after).toBeCloseTo(before / 1_000_000, 4)
    expect(after).toBeCloseTo(36, 4) // 6m × 6m
  })

  it('圆半径也缩', async () => {
    const d = await loadMm()
    const n = normalizeUnits(d, 'mm')
    const pile = n.shapes.find((s) => s.layer === '桩基')!
    expect(pile.r).toBeCloseTo(0.75, 6)
  })

  it('字高也缩', async () => {
    const d = await loadMm()
    const n = normalizeUnits(d, 'mm')
    expect(n.texts[0].h).toBeCloseTo(0.3, 4)
  })

  it('已经是米的图纸再按 m 归一，不会二次缩放', async () => {
    const d = await loadMm()
    const once = normalizeUnits(d, 'mm')
    const twice = normalizeUnits(once, 'm')
    // 承台仍是 6 m（整幅是 9.75 m，因为桩在 9000 mm 处）
    expect(twice.shapes.find((s) => s.layer === '承台')!.bbox[2] - twice.shapes.find((s) => s.layer === '承台')!.bbox[0]).toBeCloseTo(6, 4)
    expect(twice.core[2] - twice.core[0]).toBeCloseTo(once.core[2] - once.core[0], 6)
  })

  it('归一后 sizeM 三种解释一致', async () => {
    const d = await loadMm()
    const n = normalizeUnits(d, 'mm')
    expect(n.sizeM.m).toEqual(n.sizeM.mm)
    expect(n.sizeM.cm).toEqual(n.sizeM.mm)
  })
})

describe('单位选择器数据', () => {
  it('给出三种解释与合理性判断', async () => {
    const d = await loadMm()
    const opts = unitOptions(d)
    expect(opts).toHaveLength(3)
    const mm = opts.find((o) => o.unit === 'mm')!
    const m = opts.find((o) => o.unit === 'm')!
    expect(mm.widthM).toBeLessThan(20)
    expect(mm.plausible).toBe(true)
    // 按米解释会变成 6750 米宽 —— 不合理
    expect(m.widthM).toBeGreaterThan(1000)
  })
})

describe('包出口', () => {
  it('所有 API 都能从包根导入', () => {
    expect(typeof readDrawing).toBe('function')
    expect(typeof normalizeUnits).toBe('function')
    expect(typeof unitOptions).toBe('function')
    expect(typeof detectHatchLayers).toBe('function')
    expect(typeof dropLayers).toBe('function')
    expect(typeof recenterDrawing).toBe('function')
    expect(typeof buildScene).toBe('function')
    expect(typeof defaultPlans).toBe('function')
    expect(typeof layerSizes).toBe('function')
    expect(typeof extrudeShape).toBe('function')
    expect(typeof triangulate).toBe('function')
    expect(UNIT_SCALE.mm).toBe(0.001)
  })

  it('完整链路只从包根导入就能跑', async () => {
    const { createSceneApi } = await import('@bimvz/scene-core')
    const raw = await readDrawing({ name: 'mm.dxf', data: mmDrawing() })
    const normalized = normalizeUnits(raw, 'mm')
    const cleaned = dropLayers(normalized, detectHatchLayers(normalized).map((h) => h.layer))
    const { drawing, origin } = recenterDrawing(cleaned)
    const api = createSceneApi()
    const r = buildScene(api, drawing, { layers: defaultPlans(drawing), origin })
    expect(r.objects.length).toBe(2)
    expect(api.getStats().objects).toBe(2)
  })
})
