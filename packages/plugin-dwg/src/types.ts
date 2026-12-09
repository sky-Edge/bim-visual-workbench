/**
 * 图纸翻模的中性模型。
 *
 * 只保留体量生成需要的东西：闭合轮廓、圆、未闭合线、文字标注、图层统计。
 * 不给界面塞几万个实体对象 —— 界面只读统计和抽样。
 *
 * 这份模型来自 v0.11，字段经过真图（桥梁布置图、支架图）打磨过，沿用不改。
 */

export interface Pt {
  x: number
  y: number
}

/** 单位选择 */
export type UnitChoice = 'm' | 'mm' | 'cm'

export const UNIT_SCALE: Record<UnitChoice, number> = { m: 1, mm: 0.001, cm: 0.01 }

/** 一个可以作为体量底面的闭合轮廓（或圆） */
export interface DrawShape {
  id: number
  layer: string
  kind: 'poly' | 'circle'
  pts: Pt[]
  center?: Pt
  r?: number
  area: number
  /** [minX, minY, maxX, maxY] */
  bbox: [number, number, number, number]
  /** 来自 HATCH 边界（填充面），不是独立闭合多段线 */
  fromHatch?: boolean
  /** 由多段线/直线端点自动串接闭合（推定轮廓） */
  fromChain?: boolean
  /** 内部孔洞轮廓（如空心涵洞、带内孔承台） */
  holes?: Pt[][]
}

/** 未闭合的折线/直线，用于串接成环或列为问题 */
export interface DrawOpen {
  id: number
  layer: string
  pts: Pt[]
}

export interface DrawText {
  layer: string
  text: string
  at: Pt
  h: number
}

export interface LayerStat {
  name: string
  entities: number
  closedPolys: number
  openPolys: number
  lines: number
  hatches: number
  circles: number
  texts: number
  inserts: number
  /** 独立点（POINT 实体）个数，用来做点位翻模 */
  points?: number
  bbox: [number, number, number, number] | null
  /** 闭合轮廓的尺寸样本（图纸单位）：[面积, 长边]，最多 400 个 */
  polySizes?: [number, number][]
  /** 圆的半径样本（图纸单位），最多 400 个 */
  radii?: number[]
}

export interface Drawing {
  fileName: string
  fileSize: number
  format: 'dwg' | 'dxf'
  version: string
  /** 整幅包围盒（含飞点） */
  bbox: [number, number, number, number]
  /** 稳健范围：去掉 2% 离群点后的图面范围，取景与单位判断用它 */
  core: [number, number, number, number]
  layers: LayerStat[]
  shapes: DrawShape[]
  opens: DrawOpen[]
  /** 独立点（POINT 实体），点位翻模用 */
  points: { layer: string; at: Pt }[]
  texts: DrawText[]
  entityCount: number
  expandedCount: number
  parseMs: number
  /** 按单位换算后的图幅范围（米） */
  sizeM: Record<UnitChoice, { w: number; h: number }>
  guess: { unit: UnitChoice; reason: string }
  warnings: string[]
  /** 图纸全部图层的原始名字（含被忽略的系统图层），用于映射表 */
  layerNames: string[]
}
