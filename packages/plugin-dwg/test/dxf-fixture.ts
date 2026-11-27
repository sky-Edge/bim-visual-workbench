/**
 * 手造的最小 DXF 样本。
 * 真实图纸还没有，先用它把解析链路跑通；有真图后再补一个快照测试。
 *
 * 内容：两个图层各一个闭合矩形、一个圆、一段未闭合线、一个文字。
 */

const gc = (code: number, value: string | number): string => String(code).padStart(3, ' ') + '\n' + String(value)

function lwpolyline(layer: string, pts: [number, number][], closed: boolean): string {
  const parts = [gc(0, 'LWPOLYLINE'), gc(8, layer), gc(90, pts.length), gc(70, closed ? 1 : 0)]
  for (const [x, y] of pts) parts.push(gc(10, x.toFixed(3)), gc(20, y.toFixed(3)))
  return parts.join('\n')
}

function circle(layer: string, x: number, y: number, r: number): string {
  return [gc(0, 'CIRCLE'), gc(8, layer), gc(10, x), gc(20, y), gc(40, r)].join('\n')
}

function line(layer: string, x1: number, y1: number, x2: number, y2: number): string {
  return [gc(0, 'LINE'), gc(8, layer), gc(10, x1), gc(20, y1), gc(11, x2), gc(21, y2)].join('\n')
}

function text(layer: string, x: number, y: number, h: number, s: string): string {
  return [gc(0, 'TEXT'), gc(8, layer), gc(10, x), gc(20, y), gc(40, h), gc(1, s)].join('\n')
}

export function buildSampleDxf(): string {
  const entities = [
    lwpolyline('承台', [[0, 0], [6, 0], [6, 6], [0, 6]], true),
    lwpolyline('墩柱', [[10, 0], [12, 0], [12, 2], [10, 2]], true),
    circle('桩基', 20, 20, 0.75),
    line('桩基', 20, 20, 28, 20),
    text('标注', 0, 8, 0.5, 'C30 混凝土'),
  ]
  // 带上 HEADER 声明 UTF-8：不加的话解析库按 ANSI 解，中文图层名会变乱码
  const header = [
    gc(0, 'SECTION'),
    gc(2, 'HEADER'),
    gc(9, '$ACADVER'),
    gc(1, 'AC1021'),
    gc(9, '$DWGCODEPAGE'),
    gc(3, 'UTF-8'),
    gc(0, 'ENDSEC'),
  ].join('\n')
  return [
    header,
    gc(0, 'SECTION'),
    gc(2, 'ENTITIES'),
    entities.join('\n'),
    gc(0, 'ENDSEC'),
    gc(0, 'EOF'),
  ].join('\n')
}

/** 写盘用（真实二进制，避免测试里反复造） */
export function buildSampleDxfBuffer(): Uint8Array {
  return new TextEncoder().encode(buildSampleDxf())
}
