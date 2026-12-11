/** 将离屏瓦片翻转并按覆盖率合并到最终图片，透明边缘不会混入黑色。 */
export function copyCaptureTile(
  raw: Uint8Array,
  output: Uint8ClampedArray,
  outputWidth: number,
  x: number,
  y: number,
  width: number,
  height: number,
  samples: 1 | 2
): void {
  if (samples === 1) {
    const rowBytes = width * 4
    for (let row = 0; row < height; row++) {
      const source = (height - 1 - row) * rowBytes
      output.set(raw.subarray(source, source + rowBytes), ((y + row) * outputWidth + x) * 4)
    }
    return
  }
  const sourceWidth = width * samples
  const sourceHeight = height * samples
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      let alpha = 0
      let red = 0
      let green = 0
      let blue = 0
      for (let sy = 0; sy < samples; sy++) {
        const sourceRow = sourceHeight - 1 - (row * samples + sy)
        for (let sx = 0; sx < samples; sx++) {
          const i = (sourceRow * sourceWidth + col * samples + sx) * 4
          const a = raw[i + 3]!
          alpha += a
          red += raw[i]! * a
          green += raw[i + 1]! * a
          blue += raw[i + 2]! * a
        }
      }
      const dest = ((y + row) * outputWidth + x + col) * 4
      output[dest] = alpha ? red / alpha : 0
      output[dest + 1] = alpha ? green / alpha : 0
      output[dest + 2] = alpha ? blue / alpha : 0
      output[dest + 3] = alpha / (samples * samples)
    }
  }
}
