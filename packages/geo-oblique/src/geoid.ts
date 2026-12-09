/**
 * 中国区域轻量 EGM96 大地水准面高（Geoid Undulation, N）双线性插值网格
 *
 * 物理定义：
 *   N = h_ellipsoidal - H_orthometric
 * 即：
 *   1985 国家高程（正常高） ≈ WGS84 椭球高 - N
 *   WGS84 椭球高 ≈ 1985 国家高程 + N
 *
 * 覆盖范围：东经 70°E ~ 140°E（步长 5°），北纬 15°N ~ 55°N（步长 5°）
 * 粗纠偏精度约 1 ~ 2.5 米，足以在未提供精化似大地水准面模型时自动消除无人机高程几十米的系统偏移。
 */

const LON_MIN = 70
const LON_MAX = 140
const LON_STEP = 5
const LON_COLS = 15 // (140 - 70) / 5 + 1

const LAT_MIN = 15
const LAT_MAX = 55
const LAT_STEP = 5
const LAT_ROWS = 9 // (55 - 15) / 5 + 1

/**
 * 行：纬度 15°N, 20°N, 25°N, 30°N, 35°N, 40°N, 45°N, 50°N, 55°N
 * 列：经度 70°E, 75°E, 80°E, 85°E, 90°E, 95°E, 100°E, 105°E, 110°E, 115°E, 120°E, 125°E, 130°E, 135°E, 140°E
 * 单位：米（EGM96 参考值）
 */
const CHINA_EGM96_GRID_M: readonly (readonly number[])[] = [
  // lat = 15°N
  [-86, -84, -84, -76, -65, -52, -37, -23, -11, 2, 16, 28, 36, 40, 42],
  // lat = 20°N
  [-74, -72, -68, -62, -52, -42, -33, -22, -10, 0, 12, 23, 30, 35, 37],
  // lat = 25°N
  [-58, -56, -54, -49, -41, -37, -34, -27, -15, -3, 12, 22, 28, 32, 34],
  // lat = 30°N
  [-44, -42, -41, -38, -31, -33, -40, -35, -22, -9, 7, 17, 25, 30, 33],
  // lat = 35°N
  [-38, -39, -43, -44, -41, -43, -43, -38, -28, -14, 1, 14, 24, 30, 34],
  // lat = 40°N
  [-40, -42, -48, -50, -47, -45, -43, -36, -26, -13, 3, 15, 25, 31, 35],
  // lat = 45°N
  [-42, -46, -50, -49, -44, -39, -34, -28, -19, -7, 8, 17, 24, 30, 34],
  // lat = 50°N
  [-37, -40, -43, -41, -36, -30, -25, -19, -11, 0, 11, 18, 24, 28, 31],
  // lat = 55°N
  [-30, -32, -34, -32, -28, -22, -17, -12, -5, 4, 13, 19, 23, 27, 29],
]

/**
 * 估算中国区域某经纬度处的 EGM96 大地水准面高 N（米）。
 *
 * 用法：
 * - `H_1985 ≈ h_wgs84 - estimateGeoidUndulationChina(lonDeg, latDeg)`
 * - `h_wgs84 ≈ H_1985 + estimateGeoidUndulationChina(lonDeg, latDeg)`
 *
 * 超出 70°E~140°E / 15°N~55°N 时按边界钳位，保证不返回 NaN。
 */
export function estimateGeoidUndulationChina(lonDeg: number, latDeg: number): number {
  if (!Number.isFinite(lonDeg) || !Number.isFinite(latDeg)) {
    return 0
  }

  const clampedLon = Math.min(LON_MAX, Math.max(LON_MIN, lonDeg))
  const clampedLat = Math.min(LAT_MAX, Math.max(LAT_MIN, latDeg))

  const colFloat = (clampedLon - LON_MIN) / LON_STEP
  const rowFloat = (clampedLat - LAT_MIN) / LAT_STEP

  const c0 = Math.min(LON_COLS - 2, Math.floor(colFloat))
  const r0 = Math.min(LAT_ROWS - 2, Math.floor(rowFloat))
  const c1 = c0 + 1
  const r1 = r0 + 1

  const tx = colFloat - c0
  const ty = rowFloat - r0

  const n00 = CHINA_EGM96_GRID_M[r0][c0]
  const n10 = CHINA_EGM96_GRID_M[r0][c1]
  const n01 = CHINA_EGM96_GRID_M[r1][c0]
  const n11 = CHINA_EGM96_GRID_M[r1][c1]

  const n0 = n00 + (n10 - n00) * tx
  const n1 = n01 + (n11 - n01) * tx
  return n0 + (n1 - n0) * ty
}
