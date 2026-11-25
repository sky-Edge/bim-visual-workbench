/**
 * 上部结构五种：箱梁、T 梁、桥面板、桥面铺装、伸缩缝。
 * 箱梁和 T 梁按"能看出截面形状"的精度做 —— 底板、腹板、翼缘分开建，
 * 剖开的时候不是一块实心豆腐。
 */

import { SceneError, type GeometryData } from '@bimvz/core-types'
import { GeoBuilder } from './builder.js'

const need = (name: string, v: number): number => {
  if (!Number.isFinite(v) || v <= 0) {
    throw new SceneError('E_INVALID_ARGUMENT', `${name} must be positive`, { name, v })
  }
  return v
}

export interface BoxGirderParams {
  length: number
  width: number
  height: number
  /** 腹板厚度，缺省取宽度的 5% */
  webThickness?: number
  /** 底板厚度，缺省取高度的 15% */
  bottomThickness?: number
  /** 两侧翼缘外挑，缺省 0 */
  cantilever?: number
}
/** 箱梁：底板 + 两腹板 + 顶板 + 外挑翼缘 */
export function makeBoxGirder(p: BoxGirderParams): GeometryData {
  const L = need('length', p.length)
  const W = need('width', p.width)
  const H = need('height', p.height)
  const tw = Math.max(0.12, p.webThickness ?? W * 0.05)
  const tb = Math.max(0.12, p.bottomThickness ?? H * 0.15)
  const tt = Math.max(0.12, H - tb - H * 0.45)
  const cw = Math.max(0, p.cantilever ?? W * 0.12)
  const b = new GeoBuilder()
  // 底板
  b.box(L, tb, W)
  // 两腹板
  b.box(L, H - tb - tt, tw, 0, tb, -W / 2 + tw / 2 + cw)
  b.box(L, H - tb - tt, tw, 0, tb, W / 2 - tw / 2 - cw)
  // 顶板（含两侧翼缘，比箱体宽）
  b.box(L, tt, W, 0, tb + (H - tb - tt), 0)
  return b.build()
}

export interface TGirderParams {
  length: number
  width: number
  height: number
  /** 腹板宽度（顺桥向看不出来，是横桥向厚度） */
  webWidth?: number
  /** 翼缘板厚 */
  flangeThickness?: number
}
/** T 梁：腹板 + 顶翼缘 */
export function makeTGirder(p: TGirderParams): GeometryData {
  const L = need('length', p.length)
  const W = need('width', p.width)
  const H = need('height', p.height)
  const tw = Math.max(0.15, p.webWidth ?? W * 0.35)
  const tf = Math.max(0.1, p.flangeThickness ?? H * 0.18)
  return new GeoBuilder()
    .box(L, H - tf, tw)
    .box(L, tf, W, 0, H - tf, 0)
    .build()
}

export interface SlabParams {
  length: number
  width: number
  thickness: number
}
/** 桥面板 / 现浇板 */
export function makeSlab(p: SlabParams): GeometryData {
  return new GeoBuilder().box(need('length', p.length), need('thickness', p.thickness), need('width', p.width)).build()
}

export interface DeckPavementParams {
  length: number
  width: number
  thickness: number
}
/** 桥面铺装：薄层，比结构板更薄 */
export function makeDeckPavement(p: DeckPavementParams): GeometryData {
  return new GeoBuilder().box(need('length', p.length), need('thickness', p.thickness), need('width', p.width)).build()
}

export interface ExpansionJointParams {
  /** 沿桥宽方向的长度 */
  length: number
  /** 顺桥向宽度 */
  width: number
  /** 构造高度（嵌入梁体的深度） */
  height: number
}
/** 伸缩缝：缝体 + 两侧齿板 */
export function makeExpansionJoint(p: ExpansionJointParams): GeometryData {
  const L = need('length', p.length)
  const W = need('width', p.width)
  const H = need('height', p.height)
  const pl = W * 0.36
  return new GeoBuilder()
    .box(L, H, pl, 0, 0, -W / 2 + pl / 2)
    .box(L, H, pl, 0, 0, W / 2 - pl / 2)
    .box(L, H * 0.6, W - pl * 2, 0, H * 0.2, 0)
    .build()
}
