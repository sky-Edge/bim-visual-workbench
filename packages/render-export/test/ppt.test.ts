import { describe, expect, it } from 'vitest'
import { buildPptDeck, buildPptx, PPT_TEMPLATE_KINDS, pptxFileName } from '../src/index'

const image = { data: 'data:image/jpeg;base64,AAAA', caption: '机位 A' }

describe('PPT 页面模板', () => {
  it('导出八类模板标识', () => {
    expect(PPT_TEMPLATE_KINDS).toHaveLength(8)
    expect(new Set(PPT_TEMPLATE_KINDS).size).toBe(8)
  })

  it('默认汇报包含封面、概览、机位页、速览与封底', () => {
    const slides = buildPptDeck({
      projectName: '跨线桥',
      partName: '主桥',
      dateText: '2026-11-27',
      stats: [],
      cameras: [
        { name: '机位 A', data: image.data },
        { name: '机位 B', data: image.data },
      ],
    })
    expect(slides.map((s) => s.kind)).toEqual([
      'cover',
      'overview',
      'section',
      'single',
      'single',
      'quad',
      'closing',
    ])
    expect(slides[0]?.title).toBe('跨线桥')
    expect(slides.at(-1)?.kind).toBe('closing')
  })

  it('无机位时补一页出图说明', () => {
    const slides = buildPptDeck({
      projectName: '空场景',
      partName: '全场',
      dateText: '2026-11-27',
      stats: [],
      cameras: [],
    })
    expect(slides.map((s) => s.kind)).toContain('process')
  })
})

describe('PPT 文件生成', () => {
  it('八类页面都能写进同一个 pptx', async () => {
    const slides = PPT_TEMPLATE_KINDS.map((kind, index) => ({
      kind,
      title: `模板 ${kind}`,
      subtitle: '页面测试',
      body: kind === 'process' ? ['一', '二', '三'] : ['正文'],
      stats: kind === 'overview' ? [{ label: '对象', value: String(index + 1) }] : [],
      images: kind === 'single' || kind === 'two-up' ? [image] : [],
      footer: '测试项目',
    }))
    const bytes = await buildPptx(slides)
    expect(bytes.length).toBeGreaterThan(0)
    expect(String.fromCharCode(bytes[0]!, bytes[1]!)).toBe('PK')
  }, 30000)

  it('PPT 文件名带项目与部位，并压掉非法字符', () => {
    expect(pptxFileName('A/B 项目', '主桥', '20261127_120000')).toBe('A_B 项目_主桥_BIM汇报_20261127_120000.pptx')
  })
})
