import { describe, expect, it } from 'vitest'
import { colorToHex, hexToColor, linToSrgb } from '../src/color'

describe('颜色换算', () => {
  it('线性端点映射到 sRGB 端点', () => {
    expect(colorToHex([0, 0, 0])).toBe('#000000')
    expect(colorToHex([1, 1, 1])).toBe('#ffffff')
    expect(linToSrgb(0.5)).toBe(188)
  })

  it('sRGB 主色还原为线性色', () => {
    expect(hexToColor('#ff0000')).toEqual([1, 0, 0])
    expect(hexToColor('#ffffff')).toEqual([1, 1, 1])
    expect(hexToColor('#000000')).toEqual([0, 0, 0])
  })

  it('线性 ↔ 十六进制往返误差不超过 1 个色阶', () => {
    for (const hex of ['#5586b3', '#c4d7e7', '#9ea0a2', '#fff9f1', '#275081']) {
      expect(colorToHex(hexToColor(hex))).toBe(hex)
    }
  })

  it('非法输入退回中灰', () => {
    expect(hexToColor('red')).toEqual([0.5, 0.5, 0.5])
    expect(hexToColor('#12345')).toEqual([0.5, 0.5, 0.5])
  })
})
