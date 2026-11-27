/**
 * 预处理：坐标归零、填充图案识别、图层白名单、范围裁剪。
 *
 * 真图部分按文件是否存在决定跑不跑 —— 图纸在微信目录，换机器就没了。
 */

import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { readDrawing } from '../src/parse.js'
import { clipToRect, detectHatchLayers, dropLayers, keepLayers, recenterDrawing } from '../src/prepare.js'
import type { DrawShape } from '../src/types.js'

const REAL = 'C:/Users/Administrator/Documents/xwechat_files/wxid_t1uu4ilkn5hs22_54df/msg/file/2026-11/嘉善-锁.dwg'
const hasReal = existsSync(REAL)

const gc = (c: number, v: string | number): string => String(c).padStart(3, ' ') + '\n' + String(v)

/** 造一张小图：一个承台 + 50 个一模一样的小方块（模拟填充图案） */
function buildWithHatch(): string {
  const ents: string[] = []
  ents.push([gc(0, 'LWPOLYLINE'), gc(8, '承台'), gc(90, 4), gc(70, 1), gc(10, 0), gc(20, 0), gc(10, 6), gc(20, 0), gc(10, 6), gc(20, 6), gc(10, 0), gc(20, 6)].join('\n'))
  for (let i = 0; i < 50; i++) {
    const x = (i % 10) * 0.8
    const y = Math.floor(i / 10) * 0.8
    ents.push(
      [gc(0, 'LWPOLYLINE'), gc(8, '填充图案'), gc(90, 4), gc(70, 1), gc(10, x), gc(20, y), gc(10, x + 0.5), gc(20, y), gc(10, x + 0.5), gc(20, y + 0.5), gc(10, x), gc(20, y + 0.5)].join('\n'),
    )
  }
  const header = [
    gc(0, 'SECTION'), gc(2, 'HEADER'), gc(9, '$ACADVER'), gc(1, 'AC1021'),
    gc(9, '$DWGCODEPAGE'), gc(3, 'UTF-8'), gc(0, 'ENDSEC'),
  ].join('\n')
  return [header, gc(0, 'SECTION'), gc(2, 'ENTITIES'), ents.join('\n'), gc(0, 'ENDSEC'), gc(0, 'EOF')].join('\n')
}

const loadSmall = async () => {
  const data = new TextEncoder().encode(buildWithHatch())
  return readDrawing({ name: 'hatch.dxf', data })
}

describe('填充图案识别', () => {
  it('50 个等大方块被判为填充', async () => {
    const d = await loadSmall()
    const suspects = detectHatchLayers(d)
    const hit = suspects.find((s) => s.layer === '填充图案')
    expect(hit).toBeTruthy()
    expect(hit!.count).toBe(50)
    expect(hit!.spread).toBeLessThan(0.02)
  })

  it('正常承台层不被误判', async () => {
    const d = await loadSmall()
    expect(detectHatchLayers(d).some((s) => s.layer === '承台')).toBe(false)
  })

  it('剔除后轮廓只剩承台', async () => {
    const d = await loadSmall()
    const cleaned = dropLayers(d, ['填充图案'])
    expect(cleaned.shapes).toHaveLength(1)
    expect(cleaned.shapes[0].layer).toBe('承台')
  })
})

describe('坐标归零', () => {
  it('中心搬到原点，范围对称', async () => {
    const d = await loadSmall()
    const { drawing, origin } = recenterDrawing(d)
    const cx = (drawing.core[0] + drawing.core[2]) / 2
    const cy = (drawing.core[1] + drawing.core[3]) / 2
    expect(Math.abs(cx)).toBeLessThan(1e-6)
    expect(Math.abs(cy)).toBeLessThan(1e-6)
    expect(origin.x).toBeGreaterThan(0)
  })

  it('轮廓顶点真的平移了', async () => {
    const d = await loadSmall()
    const before = d.shapes[0].pts[0]
    const { drawing } = recenterDrawing(d)
    const after = drawing.shapes[0].pts[0]
    expect(after.x).toBeCloseTo(before.x - (d.core[0] + d.core[2]) / 2, 6)
  })

  it('可以指定基点', async () => {
    const d = await loadSmall()
    const { drawing } = recenterDrawing(d, { x: 3, y: 3 })
    expect(drawing.shapes[0].pts[0]).toEqual({ x: -3, y: -3 })
  })
})

describe('白名单与裁剪', () => {
  it('只留指定图层', async () => {
    const d = await loadSmall()
    expect(keepLayers(d, ['承台']).shapes).toHaveLength(1)
  })

  it('按矩形裁掉范围外', async () => {
    const d = await loadSmall()
    const clipped = clipToRect(d, [0, 0, 7, 7])
    expect(clipped.shapes.some((s) => s.layer === '承台')).toBe(true)
    // 填充层方块延伸到 x=7.5 之后，会被裁掉一部分
    expect(clipped.shapes.filter((s) => s.layer === '填充图案').length).toBeLessThan(50)
  })
})

describe.skipIf(!hasReal)('真图（嘉善-锁.dwg）', () => {
  const loadReal = async () => {
    const buf = readFileSync(REAL)
    const ab = new ArrayBuffer(buf.byteLength)
    new Uint8Array(ab).set(buf)
    return readDrawing({ name: 'real.dwg', data: ab })
  }

  it('识别出「垫石轴线」是填充图案', async () => {
    const d = await loadReal()
    const suspects = detectHatchLayers(d)
    const hit = suspects.find((s) => s.layer === '垫石轴线')
    expect(hit).toBeTruthy()
    expect(hit!.count).toBeGreaterThan(400)
    expect(hit!.spread).toBeLessThan(0.05)
  })

  it('剔除填充后，剩下的都是真构件层', async () => {
    const d = await loadReal()
    const suspects = detectHatchLayers(d).map((s) => s.layer)
    const cleaned = dropLayers(d, suspects)
    // 桩基 174 + 承台 81 + 墩柱 56 + 垫层 51 + 钢板桩 48 应该还在
    expect(cleaned.shapes.length).toBeGreaterThan(350)
    expect(cleaned.shapes.filter((s: DrawShape) => s.layer === '桩基').length).toBe(174)
  })

  it('归零后图幅落在 ±400 米内', async () => {
    const d = await loadReal()
    const { drawing, origin } = recenterDrawing(d)
    expect(Math.abs(drawing.core[2] - drawing.core[0])).toBeLessThan(800)
    expect(Math.abs(drawing.core[0])).toBeLessThan(400)
    // 原始坐标要能还原
    expect(origin.x).toBeGreaterThan(500000)
  })
})
