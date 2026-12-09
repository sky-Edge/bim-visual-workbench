/**
 * C8 工程图框、PDF 封装与 C7 PPT 占位符定制单测
 */

import { describe, expect, it } from 'vitest'
import {
  applyPptPlaceholders,
  buildPptDeck,
  buildPptx,
  computeSheetLayout,
  mmToPdfPoints,
  sheetSpecOf,
  wrapJpegAsPdf,
} from '../src/index'

describe('C8 工程图框与 PDF 封装', () => {
  it('computeSheetLayout 生成合法的内外图框、绘图区与标题栏且不越界', () => {
    const spec = sheetSpecOf('A3')
    const layout = computeSheetLayout(spec.widthPx, spec.heightPx)
    expect(layout.inner.x).toBeGreaterThan(layout.outer.x)
    expect(layout.viewport.x).toBeGreaterThan(layout.inner.x)
    expect(layout.viewport.x + layout.viewport.w).toBeLessThan(layout.inner.x + layout.inner.w)
    expect(layout.titleBlock.x + layout.titleBlock.w).toBe(layout.inner.x + layout.inner.w)
    expect(layout.titleBlock.y + layout.titleBlock.h).toBe(layout.inner.y + layout.inner.h)
  })

  it('mmToPdfPoints 准确换算 A4 横向尺寸', () => {
    expect(mmToPdfPoints(297)).toBeCloseTo(841.89, 1)
    expect(mmToPdfPoints(210)).toBeCloseTo(595.28, 1)
  })

  it('wrapJpegAsPdf 产出带标准头、MediaBox、DCTDecode、xref 与 EOF 的 PDF 字节', () => {
    // 最小合法 JPEG 头尾样本（仅测试 PDF 容器封装结构）
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9])
    const pdf = wrapJpegAsPdf(fakeJpeg, 2480, 1754, 297, 210)
    const text = new TextDecoder('latin1').decode(pdf)
    expect(text.startsWith('%PDF-1.4\n')).toBe(true)
    expect(text).toContain('/MediaBox [0 0 841.89 595.28]')
    expect(text).toContain('/Filter /DCTDecode')
    expect(text).toContain('/Width 2480 /Height 1754')
    expect(text).toContain('xref\n0 6\n')
    expect(text.endsWith('%%EOF\n')).toBe(true)
  })

  it('wrapJpegAsPdf 拒绝非 JPEG 输入', () => {
    expect(() => wrapJpegAsPdf(new Uint8Array([1, 2, 3, 4]), 100, 100, 297, 210)).toThrow(/JPEG/)
  })
})

describe('C7 PPT 占位符替换与版式定制', () => {
  const TINY_JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q=='

  it('支持 {{项目名}}/{{部位}}/{{汇报人}}/{{机位数}} 占位符与双图对比页', async () => {
    const slides = buildPptDeck({
      projectName: '沪昆跨线桥',
      partName: '主跨钢箱梁',
      dateText: '2026-11-29',
      title: '{{项目名}} · {{部位}}汇报',
      subtitle: '编制：{{汇报人}} · 共 {{机位数}} 个机位',
      presenter: '一局工程技术部',
      summaryLines: ['主跨 80 m 上跨营业线', '采用步履式顶推工艺'],
      includeTwoUp: true,
      includeQuad: false,
      stats: [{ label: '对象', value: '42' }],
      cameras: [
        { name: '主视角', data: TINY_JPG },
        { name: '顶推节点', data: TINY_JPG },
      ],
    })

    expect(slides[0].title).toBe('沪昆跨线桥 · 主跨钢箱梁汇报')
    expect(slides[0].subtitle).toBe('编制：一局工程技术部 · 共 2 个机位')
    expect(slides.some((s) => s.kind === 'two-up')).toBe(true)
    expect(slides.some((s) => s.kind === 'quad')).toBe(false)

    // 动态加载 PptxGenJS 产出真实 zip/pptx 字节
    const bytes = await buildPptx(slides)
    expect(bytes[0]).toBe(0x50) // 'P'
    expect(bytes[1]).toBe(0x4b) // 'K'
    expect(bytes.byteLength).toBeGreaterThan(2000)
  })

  it('applyPptPlaceholders 保留未定义变量原样不破坏文案', () => {
    const out = applyPptPlaceholders(
      [{ kind: 'cover', title: '{{项目名}} / {{未知字段}}' }],
      { 项目名: '测试工程' }
    )
    expect(out[0].title).toBe('测试工程 / {{未知字段}}')
  })
})
