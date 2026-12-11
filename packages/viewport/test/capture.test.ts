import { describe, expect, it } from 'vitest'
import { copyCaptureTile } from '../src/capture'

describe('高清出图瓦片合成', () => {
  it('原生出图翻转 WebGL 的行顺序', () => {
    const raw = new Uint8Array([0, 0, 255, 255, 255, 0, 0, 255])
    const output = new Uint8ClampedArray(8)
    copyCaptureTile(raw, output, 1, 0, 0, 1, 2, 1)
    expect([...output]).toEqual([255, 0, 0, 255, 0, 0, 255, 255])
  })

  it('四个子像素合成覆盖率，细边缘不再只有全亮或全暗', () => {
    const raw = new Uint8Array([
      255, 255, 255, 255, 0, 0, 0, 255,
      0, 0, 0, 255, 0, 0, 0, 255,
    ])
    const output = new Uint8ClampedArray(4)
    copyCaptureTile(raw, output, 1, 0, 0, 1, 1, 2)
    expect([...output]).toEqual([64, 64, 64, 255])
  })

  it('透明底保留边缘颜色，不产生黑边', () => {
    const raw = new Uint8Array([
      255, 80, 40, 255, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
    ])
    const output = new Uint8ClampedArray(4)
    copyCaptureTile(raw, output, 1, 0, 0, 1, 1, 2)
    expect([...output]).toEqual([255, 80, 40, 64])
  })

  it('非整块画幅拼接时坐标准确，边缘瓦片不覆盖相邻区域', () => {
    const output = new Uint8ClampedArray(3 * 3 * 4)
    for (let y = 0; y < 3; y += 2) {
      for (let x = 0; x < 3; x += 2) {
        const width = Math.min(2, 3 - x)
        const height = Math.min(2, 3 - y)
        const raw = new Uint8Array(width * height * 16)
        for (let row = 0; row < height * 2; row++) {
          for (let col = 0; col < width * 2; col++) {
            const index = (row * width * 2 + col) * 4
            raw.set([x + Math.floor(col / 2), y + height - 1 - Math.floor(row / 2), 90, 255], index)
          }
        }
        copyCaptureTile(raw, output, 3, x, y, width, height, 2)
      }
    }
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) {
        expect([...output.slice((y * 3 + x) * 4, (y * 3 + x + 1) * 4)]).toEqual([x, y, 90, 255])
      }
    }
  })
})
