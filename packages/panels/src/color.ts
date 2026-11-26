/** 面板通用颜色换算：core-types 的 ColorRGB 是线性色，取色器是 sRGB。 */

export type ColorTuple = [number, number, number]

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

/** 线性色 → sRGB 0~255 */
export function linToSrgb(v: number): number {
  const c = clamp01(v)
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055))
}

/** 线性色 → #RRGGBB */
export function colorToHex(color: ColorTuple): string {
  const [r, g, b] = color.map(linToSrgb)
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`
}

/** #RRGGBB → 线性色；非法输入退回中灰 */
export function hexToColor(hex: string): ColorTuple {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return [0.5, 0.5, 0.5]
  const int = parseInt(m[1], 16)
  const srgb = [(int >> 16) & 255, (int >> 8) & 255, int & 255].map((n) => n / 255)
  return srgb.map((c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))) as ColorTuple
}
