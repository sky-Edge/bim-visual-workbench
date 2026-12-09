import type { CalibrationPair, CalibrationSolution, Vec3 } from './types'

const DEG2RAD = Math.PI / 180
const RAD2DEG = 180 / Math.PI

/**
 * 将解算出的配准参数应用到倾斜摄影局部点上（与 Three.js rotation.y 后平移一致）。
 */
export function applyCalibrationToPoint(
  point: Vec3,
  solution: Pick<CalibrationSolution, 'offsetX' | 'offsetY' | 'offsetZ' | 'rotationDeg'>,
): Vec3 {
  const rad = solution.rotationDeg * DEG2RAD
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const [px, py, pz] = point
  return [
    px * cos + pz * sin + solution.offsetX,
    py + solution.offsetY,
    -px * sin + pz * cos + solution.offsetZ,
  ]
}

/**
 * 1 点纯平移 / 2+ 点闭式 2D 刚体配准解算器（场景局部 Three.js Y-up 坐标）。
 *
 * 变换模型：
 *   model ≈ R_y(rotationDeg) * oblique + [offsetX, offsetY, offsetZ]
 *
 * - 1 对点：解算纯三维平移 `(dx, dy, dz)`，`rotationDeg = 0`，`rmsErrorM = 0`。
 * - 2+ 对点：使用闭式 2D Procrustes 算法求解最优绕 Y 轴旋转角 `rotationDeg`
 *   与水平平移 `(offsetX, offsetZ)`，高程 `offsetY` 取所有点对的高程差均值，
 *   并输出 3D / 水平 / 高程 RMS 误差与逐点残差。
 */
export function solveCalibration(pairs: readonly CalibrationPair[]): CalibrationSolution {
  if (!pairs || pairs.length === 0) {
    throw new Error('配准解算至少需要 1 组对应点（obliquePoint 与 modelPoint）')
  }

  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i]
    if (
      !p.obliquePoint.every(Number.isFinite) ||
      !p.modelPoint.every(Number.isFinite)
    ) {
      throw new Error(`第 ${i + 1} 组配准点包含非法数值（NaN/Infinity）`)
    }
  }

  const n = pairs.length

  // 1 对点：纯平移
  if (n === 1) {
    const [ox, oy, oz] = pairs[0].obliquePoint
    const [mx, my, mz] = pairs[0].modelPoint
    return {
      offsetX: mx - ox,
      offsetY: my - oy,
      offsetZ: mz - oz,
      rotationDeg: 0,
      rmsErrorM: 0,
      horizontalRmsErrorM: 0,
      verticalRmsErrorM: 0,
      residualsM: [0],
      pairCount: 1,
      mode: 'translation-only',
    }
  }

  // 计算质心
  let pBarX = 0
  let pBarY = 0
  let pBarZ = 0
  let qBarX = 0
  let qBarY = 0
  let qBarZ = 0

  for (const { obliquePoint: p, modelPoint: q } of pairs) {
    pBarX += p[0]
    pBarY += p[1]
    pBarZ += p[2]
    qBarX += q[0]
    qBarY += q[1]
    qBarZ += q[2]
  }

  pBarX /= n
  pBarY /= n
  pBarZ /= n
  qBarX /= n
  qBarY /= n
  qBarZ /= n

  // 闭式 2D Procrustes（Three.js Y-up: x' = x*cos + z*sin, z' = -x*sin + z*cos）
  let cSum = 0
  let sSum = 0
  for (const { obliquePoint: p, modelPoint: q } of pairs) {
    const ax = p[0] - pBarX
    const az = p[2] - pBarZ
    const bx = q[0] - qBarX
    const bz = q[2] - qBarZ
    cSum += ax * bx + az * bz
    sSum += az * bx - ax * bz
  }

  const degenerate = Math.hypot(cSum, sSum) < 1e-12
  const thetaRad = degenerate ? 0 : Math.atan2(sSum, cSum)
  const cos = Math.cos(thetaRad)
  const sin = Math.sin(thetaRad)

  const offsetX = qBarX - (pBarX * cos + pBarZ * sin)
  const offsetZ = qBarZ - (-pBarX * sin + pBarZ * cos)
  const offsetY = qBarY - pBarY
  const rotationDeg = thetaRad * RAD2DEG

  // 计算逐点残差与 RMS
  const residualsM: number[] = []
  let sq3d = 0
  let sqH = 0
  let sqV = 0

  for (const { obliquePoint: p, modelPoint: q } of pairs) {
    const rx = p[0] * cos + p[2] * sin + offsetX - q[0]
    const ry = p[1] + offsetY - q[1]
    const rz = -p[0] * sin + p[2] * cos + offsetZ - q[2]
    const dH2 = rx * rx + rz * rz
    const dV2 = ry * ry
    const d32 = dH2 + dV2
    sqH += dH2
    sqV += dV2
    sq3d += d32
    residualsM.push(Math.sqrt(d32))
  }

  return {
    offsetX,
    offsetY,
    offsetZ,
    rotationDeg,
    rmsErrorM: Math.sqrt(sq3d / n),
    horizontalRmsErrorM: Math.sqrt(sqH / n),
    verticalRmsErrorM: Math.sqrt(sqV / n),
    residualsM,
    pairCount: n,
    mode: degenerate ? 'translation-only' : 'rigid-2d-plus-y',
  }
}
