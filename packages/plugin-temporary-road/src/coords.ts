/**
 * 坐标点文本解析：把「划线 / 粘贴的坐标点」转成便道走线的点列。
 *
 * 支持的分隔符：逗号、空格、制表符、分号，可混用。
 * 每行一个点；`#` 开头是注释；空行跳过。
 *
 * 列布局可自动推断，也可用 columnHint 显式指定：
 * - xy   每行 2 个数：x, z
 * - xyz  每行 3 个数：x, z, 标高
 * - ixy  每行 3 个数：序号, x, z
 * - ixyz 每行 4 个数：序号, x, z, 标高
 */

import { SceneError } from '@bimvz/core-types'
import type { Ring2D } from './ring.js'

export type CoordLayout = 'xy' | 'xyz' | 'ixy' | 'ixyz'

export interface ParseCoordinatesOptions {
  /**
   * 显式指定列布局；省略时按「每行数字个数 + 首列是否连续递增序号」自动推断。
   */
  layout?: CoordLayout
}

export interface CoordinatesResult {
  /** 点列（XZ 平面 [x, z]） */
  points: Ring2D
  /** 若解析出标高列且各行一致，给出建议底面标高 */
  baseY?: number
  /** 实际采用的列布局 */
  layout: CoordLayout
  /** 有效点数 */
  count: number
  /** 被跳过的行数（空行 / 注释 / 解析失败） */
  skipped: number
}

const NUM_RE = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g

/** 提取一行里的所有数字 */
function numbersOf(line: string): number[] {
  const out: number[] = []
  const m = line.match(NUM_RE)
  if (!m) return out
  for (const s of m) {
    const v = Number(s)
    if (Number.isFinite(v)) out.push(v)
  }
  return out
}

/** 判断一列是否「从 1 开始的连续递增序号」，用于识别点名/序号列 */
function looksLikeIndex(col: number[]): boolean {
  if (col.length < 2) return false
  for (let i = 0; i < col.length; i++) {
    // 序号应是正整数且逐行 +1
    if (!Number.isInteger(col[i]) || col[i] < 0) return false
    if (i > 0 && col[i] !== col[i - 1] + 1) return false
  }
  return col[0] <= 1 // 序号通常从 0 或 1 起
}

/** 按每行数字个数与首列特征推断列布局 */
function inferLayout(rows: number[][]): CoordLayout {
  // 取数字个数的众数
  const tally = new Map<number, number>()
  for (const r of rows) tally.set(r.length, (tally.get(r.length) ?? 0) + 1)
  let n = 2
  let best = -1
  for (const [k, v] of tally) {
    if (v > best) {
      best = v
      n = k
    }
  }

  const first = rows.map((r) => r[0])
  const indexed = looksLikeIndex(first)

  if (n === 3) return indexed ? 'ixy' : 'xyz'
  if (n === 4) return indexed ? 'ixyz' : 'xyz'
  if (n >= 5) return 'ixyz'
  return 'xy'
}

/** 按布局从一行数字里取 (x, z, y?) */
function pick(nums: number[], layout: CoordLayout): { x: number; z: number; y?: number } {
  switch (layout) {
    case 'xyz':
      return { x: nums[0], z: nums[1], y: nums[2] }
    case 'ixy':
      return { x: nums[1], z: nums[2] }
    case 'ixyz':
      return { x: nums[1], z: nums[2], y: nums[3] }
    default:
      return { x: nums[0], z: nums[1] }
  }
}

/**
 * 解析坐标文本为便道走线点列。只提取数字，不做闭合/校验（交给 closeRing）。
 */
export function parseCoordinates(text: string, opts: ParseCoordinatesOptions = {}): CoordinatesResult {
  if (!text || !text.trim()) {
    throw new SceneError('E_INVALID_ARGUMENT', 'coordinate text is empty', {})
  }

  const rawRows: number[][] = []
  let skipped = 0
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith('//')) continue
    const nums = numbersOf(line)
    if (nums.length < 2) {
      skipped++
      continue
    }
    rawRows.push(nums)
  }

  if (!rawRows.length) {
    throw new SceneError('E_INVALID_ARGUMENT', 'no coordinate rows parsed', { skipped })
  }

  const layout = opts.layout ?? inferLayout(rawRows)

  const points: Ring2D = []
  const ys: number[] = []
  for (const nums of rawRows) {
    const { x, z, y } = pick(nums, layout)
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      skipped++
      continue
    }
    points.push([x, z])
    if (y !== undefined && Number.isFinite(y)) ys.push(y)
  }

  if (!points.length) {
    throw new SceneError('E_INVALID_ARGUMENT', 'no valid coordinates after parsing', { layout })
  }

  // 标高列：各行一致才作为建议标高，否则交回调用方决定
  let baseY: number | undefined
  if (ys.length === points.length) {
    const min = Math.min(...ys)
    const max = Math.max(...ys)
    if (max - min < 1e-6) baseY = ys[0]
  }

  return { points, ...(baseY !== undefined ? { baseY } : {}), layout, count: points.length, skipped }
}
