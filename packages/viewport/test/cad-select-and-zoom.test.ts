import { describe, expect, it } from 'vitest'
import { normalizeWheelDeltaY } from '../src/index'

describe('滚轮缩放 deltaY 归一化', () => {
  it('兼容像素/行/页模式并限幅防跳变', () => {
    expect(normalizeWheelDeltaY({ deltaY: 100, deltaMode: 0 })).toBe(100)
    expect(normalizeWheelDeltaY({ deltaY: 3, deltaMode: 1 })).toBe(96)
    expect(normalizeWheelDeltaY({ deltaY: 1, deltaMode: 2 })).toBe(240)
    expect(normalizeWheelDeltaY({ deltaY: 9999, deltaMode: 0 })).toBe(260)
    expect(normalizeWheelDeltaY({ deltaY: -9999, deltaMode: 0 })).toBe(-260)
  })
})
