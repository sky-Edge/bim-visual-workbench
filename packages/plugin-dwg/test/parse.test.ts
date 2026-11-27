/**
 * 解析验收：读得进、图层认得对、轮廓提得出来。
 */

import { describe, expect, it } from 'vitest'
import { readDrawing } from '../src/parse.js'
import { buildSampleDxf } from './dxf-fixture.js'

const load = async () => {
  const text = buildSampleDxf()
  const data = new TextEncoder().encode(text)
  return readDrawing({ name: 'sample.dxf', data })
}

describe('DXF 解析', () => {
  it('认得出是 dxf', async () => {
    const d = await load()
    expect(d.format).toBe('dxf')
    expect(d.entityCount).toBeGreaterThanOrEqual(3)
  })

  it('图层识别：4 个图层都在', async () => {
    const d = await load()
    const names = d.layers.map((l) => l.name).sort()
    expect(names).toContain('承台')
    expect(names).toContain('墩柱')
    expect(names).toContain('桩基')
    expect(names).toContain('标注')
  })

  it('闭合轮廓：两个矩形 + 一个圆', async () => {
    const d = await load()
    expect(d.shapes.length).toBe(3)
    const circles = d.shapes.filter((s) => s.kind === 'circle')
    expect(circles).toHaveLength(1)
    expect(circles[0].r).toBeCloseTo(0.75, 3)
  })

  it('承台矩形面积 = 36', async () => {
    const d = await load()
    const cap = d.shapes.find((s) => s.layer === '承台')!
    expect(cap.area).toBeCloseTo(36, 2)
    expect(cap.bbox[2] - cap.bbox[0]).toBeCloseTo(6, 3)
  })

  it('未闭合线被收进 opens，不混进 shapes', async () => {
    const d = await load()
    expect(d.opens.length).toBeGreaterThanOrEqual(1)
    expect(d.opens[0].layer).toBe('桩基')
  })

  it('文字被抽出来', async () => {
    const d = await load()
    expect(d.texts.some((t) => t.text.includes('C30'))).toBe(true)
  })

  it('单位猜测给出理由', async () => {
    const d = await load()
    expect(['m', 'mm', 'cm']).toContain(d.guess.unit)
    expect(d.guess.reason.length).toBeGreaterThan(0)
  })
})
