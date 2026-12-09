/**
 * 土方机械（4 种）与起重吊装机械（4 种）高精细圆润写实施工机械蓝图。
 *
 * 统一坐标约定：
 * - +Z 为车头 / 作业主方向，+Y 向上，整机最低点精确贴地 minY = 0（±0.02m），
 *   原点位于整机底面水平中心附近。
 * - 全部采用 10 种圆润参数化机械部件与 18 种标准 PBR 材质预设，零硬直角盒体。
 */

import type { EquipmentBlueprint, EquipmentMaterialPreset, EquipmentPartSpec } from './types.js'

type Vec3 = [number, number, number]

function round4(n: number): number {
  return Math.round(n * 10000) / 10000
}

/** 同坐标拼装工程轮胎（橡胶胎体 + 凹盘钢轮毂），底面严格贴 Y=0 */
function wheelPair(
  prefix: string,
  x: number,
  z: number,
  outerRadius: number,
  width: number,
  rimRadius: number,
  radialSegments = 26,
): EquipmentPartSpec[] {
  const pos: Vec3 = [round4(x), 0, round4(z)]
  return [
    {
      name: `${prefix}轮胎`,
      kind: 'tireWheel',
      params: { outerRadius, width, rimRadius, radialSegments, part: 'tire' },
      pos,
      material: 'tireRubber',
    },
    {
      name: `${prefix}轮毂`,
      kind: 'tireWheel',
      params: { outerRadius, width, rimRadius, radialSegments, part: 'rim' },
      pos,
      material: 'wheelRim',
    },
  ]
}

/**
 * 在三维两点 a -> b 之间精确布置圆倒角圆杆/斜撑/钢索（chamferCylinder, axis='y'）。
 * 基于标准右手 XYZ 欧拉角：Rx(rx) * Ry(0) * Rz(rz) * [0, 1, 0]^T = [-sin(rz), cos(rx)*cos(rz), sin(rx)*cos(rz)]^T。
 */
function strutBetween(
  name: string,
  a: Vec3,
  b: Vec3,
  radiusBottom: number,
  radiusTop: number,
  material: EquipmentMaterialPreset,
  bevel?: number,
  radialSegments = 14,
): EquipmentPartSpec {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const dz = b[2] - a[2]
  const len = Math.max(0.01, Math.hypot(dx, dy, dz))
  const ux = Math.max(-1, Math.min(1, dx / len))
  const rz = Math.asin(-ux)
  const rx = Math.atan2(dz, dy)
  const effBevel = bevel ?? Math.min(0.016, Math.min(radiusBottom, radiusTop) * 0.35, len * 0.12)
  return {
    name,
    kind: 'chamferCylinder',
    params: {
      radiusBottom: round4(radiusBottom),
      radiusTop: round4(radiusTop),
      height: round4(len),
      bevel: round4(effBevel),
      radialSegments,
      axis: 'y',
    },
    pos: [round4(a[0]), round4(a[1]), round4(a[2])],
    rot: [round4(rx), 0, round4(rz)],
    material,
  }
}

/** 同轴双段液压油缸（外缸筒 + 镀铬活塞杆），精确锚接两点 a -> b */
function hydraulicCylinder(
  prefix: string,
  a: Vec3,
  b: Vec3,
  barrelRadius: number,
  rodRadius: number,
  barrelMaterial: EquipmentMaterialPreset = 'darkChassis',
  barrelRatio = 0.56,
): EquipmentPartSpec[] {
  const lerp = (t: number): Vec3 => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ]
  return [
    strutBetween(`${prefix}缸筒`, a, lerp(barrelRatio), barrelRadius, barrelRadius, barrelMaterial, undefined, 16),
    strutBetween(
      `${prefix}活塞杆`,
      lerp(Math.max(0.05, barrelRatio - 0.08)),
      b,
      rodRadius,
      rodRadius,
      'chromePiston',
      undefined,
      14,
    ),
  ]
}

interface BoomHingeParams {
  length: number
  rootWidth: number
  rootHeight: number
  tipWidth: number
  tipHeight: number
  radius?: number
  arch?: number
}

/**
 * 绕根部中心铰点精确俯仰布置 taperedBoom（沿 +Z 方向），并返回端部中心点世界坐标。
 * elevRad > 0 表示向上仰起，elevRad < 0 表示向下俯伸。
 */
function boomFromHinge(
  name: string,
  hinge: Vec3,
  elevRad: number,
  params: BoomHingeParams,
  material: EquipmentMaterialPreset,
  facing: 'forward' | 'backward' = 'forward',
): { part: EquipmentPartSpec; tip: Vec3 } {
  const { length, rootWidth, rootHeight, tipWidth, tipHeight, radius = 0.06, arch = 0 } = params
  const capBevel = Math.min(radius, Math.min(rootWidth, rootHeight, tipWidth, tipHeight) * 0.32, length * 0.08)
  const hAtCap = rootHeight + (tipHeight - rootHeight) * (capBevel / length)
  const yOff = hAtCap / 2

  if (facing === 'forward') {
    const rx = -elevRad
    const pos: Vec3 = [
      round4(hinge[0]),
      round4(hinge[1] - yOff * Math.cos(rx)),
      round4(hinge[2] - yOff * Math.sin(rx)),
    ]
    const tip: Vec3 = [
      round4(hinge[0]),
      round4(hinge[1] + length * Math.sin(elevRad)),
      round4(hinge[2] + length * Math.cos(elevRad)),
    ]
    return {
      part: {
        name,
        kind: 'taperedBoom',
        params: { length, rootWidth, rootHeight, tipWidth, tipHeight, radius, arch },
        pos,
        rot: [round4(rx), 0, 0],
        material,
      },
      tip,
    }
  }

  // facing === 'backward'：先绕 Y 转 π 使 +Z 指向 -Z，再绕 X 转 +elevRad 使臂端向 -Z 且向上抬升
  const rx = elevRad
  const pos: Vec3 = [
    round4(hinge[0]),
    round4(hinge[1] - yOff * Math.cos(rx)),
    round4(hinge[2] - yOff * Math.sin(rx)),
  ]
  const tip: Vec3 = [
    round4(hinge[0]),
    round4(hinge[1] + length * Math.sin(elevRad)),
    round4(hinge[2] - length * Math.cos(elevRad)),
  ]
  return {
    part: {
      name,
      kind: 'taperedBoom',
      params: { length, rootWidth, rootHeight, tipWidth, tipHeight, radius, arch },
      pos,
      rot: [round4(rx), round4(Math.PI), 0],
      material,
    },
    tip,
  }
}

interface CabParams {
  width: number
  height: number
  depth: number
  roofDepth: number
  frontSlope: number
}

/** 贴合 cabShell 斜坡前挡、左右侧窗与后窗的隔热玻璃组件 */
function cabWindows(
  prefix: string,
  cabPos: Vec3,
  cab: CabParams,
  includeRear = true,
): EquipmentPartSpec[] {
  const [cx, cy, cz] = cabPos
  const { width: w, height: h, depth: d, roofDepth, frontSlope } = cab
  const hd = d / 2
  const beltY = h * 0.34
  const dy = h - beltY
  const slopeLen = Math.hypot(frontSlope, dy)
  const rx = -Math.atan2(frontSlope, dy)
  const ny = frontSlope / slopeLen
  const nz = dy / slopeLen
  const glassH = slopeLen * 0.78
  const glassW = w * 0.8
  const my = cy + beltY + dy * 0.52
  const mz = cz + hd - frontSlope * 0.52
  const proud = 0.012
  const frontPos: Vec3 = [
    round4(cx),
    round4(my + ny * proud - (glassH / 2) * Math.cos(rx)),
    round4(mz + nz * proud - (glassH / 2) * Math.sin(rx)),
  ]

  const zFrontTop = hd - frontSlope
  const zRearTop = Math.max(-hd, zFrontTop - roofDepth)
  const sideFrontZ = zFrontTop + frontSlope * 0.22
  const sideRearZ = Math.max(-hd + 0.14, zRearTop + 0.08)
  const sideDepth = Math.max(0.32, sideFrontZ - sideRearZ)
  const sideCenterZ = cz + (sideFrontZ + sideRearZ) / 2

  const parts: EquipmentPartSpec[] = [
    {
      name: `${prefix}前风挡玻璃`,
      kind: 'roundedBox',
      params: { width: round4(glassW), height: round4(glassH), depth: 0.04, radius: 0.016, segments: 3 },
      pos: frontPos,
      rot: [round4(rx), 0, 0],
      material: 'cabGlass',
    },
    {
      name: `${prefix}侧窗玻璃`,
      kind: 'roundedBox',
      params: {
        width: round4(w + 0.036),
        height: round4(h * 0.45),
        depth: round4(sideDepth),
        radius: 0.025,
        segments: 3,
      },
      pos: [round4(cx), round4(cy + beltY + h * 0.08), round4(sideCenterZ)],
      material: 'cabGlass',
    },
  ]

  if (includeRear) {
    parts.push({
      name: `${prefix}后窗玻璃`,
      kind: 'roundedBox',
      params: { width: round4(w * 0.72), height: round4(h * 0.38), depth: 0.04, radius: 0.016, segments: 3 },
      pos: [round4(cx), round4(cy + beltY + h * 0.12), round4(cz - hd - 0.004)],
      material: 'cabGlass',
    })
  }

  return parts
}

// ============================================================================
// 1. 履带式挖掘机（22t 级经典黄黑涂装）
// ============================================================================
function buildExcavator(): EquipmentBlueprint {
  const parts: EquipmentPartSpec[] = []

  // 下车行走系：双跑道圆头履带 + H 型行走架 + 回转支承
  parts.push(
    {
      name: '左履带总成',
      kind: 'crawlerTrack',
      params: { length: 4.45, width: 0.6, height: 0.9, bevel: 0.06, segments: 18 },
      pos: [-1.18, 0, -0.35],
      material: 'crawlerTrack',
    },
    {
      name: '右履带总成',
      kind: 'crawlerTrack',
      params: { length: 4.45, width: 0.6, height: 0.9, bevel: 0.06, segments: 18 },
      pos: [1.18, 0, -0.35],
      material: 'crawlerTrack',
    },
    {
      name: '下车H型支重架',
      kind: 'roundedBox',
      params: { width: 2.1, height: 0.38, depth: 1.56, radius: 0.08, segments: 4 },
      pos: [0, 0.34, -0.35],
      material: 'darkChassis',
    },
    {
      name: '回转支承齿圈',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.72, radiusBottom: 0.76, height: 0.3, bevel: 0.04, radialSegments: 28, axis: 'y' },
      pos: [0, 0.68, -0.35],
      material: 'darkChassis',
    },
  )

  // 上车回转平台 + 发动机罩 + 散热格栅 + 流线大圆弧配重
  parts.push(
    {
      name: '上车回转底台',
      kind: 'roundedBox',
      params: { width: 2.66, height: 0.26, depth: 3.16, radius: 0.09, segments: 4 },
      pos: [0, 0.96, -0.56],
      material: 'darkChassis',
    },
    {
      name: '右侧动力机身罩',
      kind: 'roundedBox',
      params: { width: 1.44, height: 0.98, depth: 2.48, radius: 0.14, segments: 4 },
      pos: [0.56, 1.16, -0.62],
      material: 'paintYellow',
    },
    {
      name: '流线发动机顶盖',
      kind: 'curvedHood',
      params: { width: 1.32, height: 0.38, depth: 1.92, noseDrop: 0.14, radius: 0.12, segments: 4 },
      pos: [0.56, 2.02, -0.78],
      rot: [0, round4(Math.PI), 0],
      material: 'paintYellow',
    },
    {
      name: '右侧散热百叶格栅',
      kind: 'roundedBox',
      params: { width: 0.05, height: 0.54, depth: 1.32, radius: 0.02, segments: 3 },
      pos: [1.28, 1.44, -0.84],
      material: 'engineGrille',
    },
    {
      name: '顶部散热网罩',
      kind: 'roundedBox',
      params: { width: 0.86, height: 0.05, depth: 0.84, radius: 0.02, segments: 3 },
      pos: [0.56, 2.36, -0.64],
      material: 'engineGrille',
    },
    {
      name: '右前液压油箱与踏板',
      kind: 'roundedBox',
      params: { width: 0.78, height: 0.76, depth: 0.72, radius: 0.1, segments: 4 },
      pos: [0.88, 1.16, 0.64],
      material: 'darkChassis',
    },
    {
      name: '尾部大圆弧配重主壳',
      kind: 'curvedCounterweight',
      params: { width: 2.72, height: 1.06, depth: 1.1, curveBulge: 0.46, bevel: 0.11, segments: 20 },
      pos: [0, 1.14, -2.18],
      material: 'paintYellow',
    },
    {
      name: '尾部防撞深灰裙边',
      kind: 'curvedCounterweight',
      params: { width: 2.76, height: 0.22, depth: 1.12, curveBulge: 0.47, bevel: 0.06, segments: 20 },
      pos: [0, 0.98, -2.19],
      material: 'darkChassis',
    },
    {
      name: '镀铬排气管',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.06, radiusBottom: 0.072, height: 0.68, bevel: 0.02, radialSegments: 16, axis: 'y' },
      pos: [0.32, 2.28, -1.32],
      material: 'chromePiston',
    },
  )

  // 左侧全景驾驶室 + 隔热玻璃 + 顶部警示灯
  const cabPos: Vec3 = [-0.74, 1.18, 0.12]
  const cabDef: CabParams = { width: 1.04, height: 1.66, depth: 1.82, roofDepth: 1.24, frontSlope: 0.36 }
  parts.push(
    {
      name: '驾驶室壳体',
      kind: 'cabShell',
      params: { ...cabDef, radius: 0.11, segments: 4 },
      pos: cabPos,
      material: 'paintYellow',
    },
    ...cabWindows('驾驶室', cabPos, cabDef, true),
    {
      name: '警示顶灯底座',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.085, radiusBottom: 0.095, height: 0.06, bevel: 0.015, radialSegments: 16, axis: 'y' },
      pos: [-0.74, 2.82, -0.18],
      material: 'darkChassis',
    },
    {
      name: '顶部琥珀警示灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.065, radiusBottom: 0.075, height: 0.16, bevel: 0.025, radialSegments: 16, axis: 'y' },
      pos: [-0.74, 2.86, -0.18],
      material: 'beaconAmber',
    },
  )

  // 工作装置：动臂支座 + 弯弧动臂 + 斗杆 + 3 组液压油缸 + 耐磨钢五齿挖斗
  parts.push({
    name: '动臂根部双耳支座',
    kind: 'roundedBox',
    params: { width: 0.72, height: 0.84, depth: 0.78, radius: 0.09, segments: 4 },
    pos: [0.12, 1.18, 0.62],
    material: 'paintYellow',
  })

  const boom = boomFromHinge(
    '弯弧主工作动臂',
    [0.12, 1.64, 0.74],
    0.66,
    { length: 4.55, rootWidth: 0.44, rootHeight: 0.66, tipWidth: 0.3, tipHeight: 0.42, radius: 0.07, arch: 0.66 },
    'paintYellow',
  )
  parts.push(boom.part)

  // 双动臂举升液压油缸
  parts.push(
    ...hydraulicCylinder('左动臂举升油缸', [-0.2, 1.32, 0.96], [-0.2, 3.06, 2.32], 0.095, 0.06, 'darkChassis', 0.54),
    ...hydraulicCylinder('右动臂举升油缸', [0.44, 1.32, 0.96], [0.44, 3.06, 2.32], 0.095, 0.06, 'darkChassis', 0.54),
  )

  // 斗杆 + 尾部油缸耳板 + 动臂斗杆铰销
  const stick = boomFromHinge(
    '斗杆',
    boom.tip,
    -0.96,
    { length: 2.72, rootWidth: 0.3, rootHeight: 0.44, tipWidth: 0.22, tipHeight: 0.26, radius: 0.055, arch: 0.08 },
    'paintYellow',
  )
  parts.push(
    stick.part,
    {
      name: '斗杆上尾耳座',
      kind: 'roundedBox',
      params: { width: 0.28, height: 0.48, depth: 0.44, radius: 0.06, segments: 3 },
      pos: [0.12, round4(boom.tip[1] + 0.04), round4(boom.tip[2] - 0.14)],
      rot: [0.45, 0, 0],
      material: 'paintYellow',
    },
    {
      name: '动臂斗杆连接销轴',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.09, radiusBottom: 0.09, height: 0.48, bevel: 0.02, radialSegments: 16, axis: 'x' },
      pos: [0.12, round4(boom.tip[1] - 0.09), boom.tip[2]],
      material: 'darkChassis',
    },
  )

  // 斗杆油缸（动臂拱背 -> 斗杆上尾）+ 铲斗油缸（沿斗杆背部 -> 铲斗连杆）
  parts.push(
    ...hydraulicCylinder(
      '斗杆液压油缸',
      [0.12, 3.84, 2.34],
      [0.12, round4(boom.tip[1] + 0.46), round4(boom.tip[2] - 0.22)],
      0.105,
      0.066,
      'darkChassis',
      0.56,
    ),
    ...hydraulicCylinder(
      '铲斗液压油缸',
      [0.12, round4(boom.tip[1] + 0.26), round4(boom.tip[2] + 0.16)],
      [0.12, round4(stick.tip[1] + 0.42), round4(stick.tip[2] + 0.14)],
      0.085,
      0.054,
      'darkChassis',
      0.58,
    ),
    strutBetween(
      '铲斗摇臂连杆',
      [0.12, round4(stick.tip[1] + 0.42), round4(stick.tip[2] + 0.14)],
      [0.12, round4(stick.tip[1] + 0.02), round4(stick.tip[2] + 0.26)],
      0.055,
      0.055,
      'darkChassis',
    ),
  )

  // 五齿耐磨钢挖斗（面向驾驶室微卷待挖姿态，双耳精准咬合斗杆端部）
  const bucketRx = -0.34
  const bucketPos: Vec3 = [0.12, round4(stick.tip[1] - 0.82), round4(stick.tip[2] + 0.18)]
  parts.push(
    {
      name: '斗杆铲斗铰接销轴',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.075, radiusBottom: 0.075, height: 0.42, bevel: 0.018, radialSegments: 16, axis: 'x' },
      pos: [0.12, round4(stick.tip[1] - 0.075), stick.tip[2]],
      material: 'darkChassis',
    },
    {
      name: '五齿耐磨钢挖斗',
      kind: 'excavatorBucket',
      params: { width: 1.16, height: 0.96, depth: 1.12, teeth: 5, style: 'excavator' },
      pos: bucketPos,
      rot: [bucketRx, round4(Math.PI), 0],
      material: 'wornSteel',
    },
  )

  return {
    id: 'excavator',
    label: '履带式挖掘机',
    category: 'earthmoving',
    categoryLabel: '土方机械',
    spec: '22t · 9.2×3.0×5.0m',
    description: '22t 级中型履带挖掘机，配备双跑道链板履带、大圆弧铸铁配重、弯弧动臂、三组镀铬液压油缸与五齿耐磨钢挖斗。',
    accentColor: '#EDA81C',
    parts,
  }
}

// ============================================================================
// 2. 轮式装载机（50 级 5t 铲车）
// ============================================================================
function buildWheelLoader(): EquipmentBlueprint {
  const parts: EquipmentPartSpec[] = []
  const rWheel = 0.84
  const wWheel = 0.62
  const rRim = 0.42

  // 4 套大尺寸鼓包越野胎 + 深盘钢轮毂（底面严格贴 Y=0）
  parts.push(
    ...wheelPair('左前', -1.14, 1.62, rWheel, wWheel, rRim, 28),
    ...wheelPair('右前', 1.14, 1.62, rWheel, wWheel, rRim, 28),
    ...wheelPair('左后', -1.14, -1.66, rWheel, wWheel, rRim, 28),
    ...wheelPair('右后', 1.14, -1.66, rWheel, wWheel, rRim, 28),
  )

  // 前后驱动桥 + 铰接前后车架
  parts.push(
    {
      name: '前驱动桥桥壳',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.18, radiusBottom: 0.18, height: 2.1, bevel: 0.03, radialSegments: 18, axis: 'x' },
      pos: [0, round4(rWheel - 0.18), 1.62],
      material: 'darkChassis',
    },
    {
      name: '后驱动桥桥壳',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.18, radiusBottom: 0.18, height: 2.1, bevel: 0.03, radialSegments: 18, axis: 'x' },
      pos: [0, round4(rWheel - 0.18), -1.66],
      material: 'darkChassis',
    },
    {
      name: '前铰接工作车架',
      kind: 'roundedBox',
      params: { width: 1.32, height: 0.96, depth: 1.9, radius: 0.12, segments: 4 },
      pos: [0, 0.86, 1.08],
      material: 'paintYellow',
    },
    {
      name: '中央转向铰接销座',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.24, radiusBottom: 0.24, height: 0.86, bevel: 0.04, radialSegments: 18, axis: 'y' },
      pos: [0, 0.82, 0.02],
      material: 'darkChassis',
    },
    {
      name: '后动力底盘车架',
      kind: 'roundedBox',
      params: { width: 1.44, height: 0.72, depth: 2.48, radius: 0.12, segments: 4 },
      pos: [0, 0.8, -1.36],
      material: 'darkChassis',
    },
    {
      name: '左轮眉挡泥板',
      kind: 'roundedBox',
      params: { width: 0.88, height: 0.14, depth: 1.36, radius: 0.05, segments: 3 },
      pos: [-1.02, 1.72, 1.42],
      material: 'darkChassis',
    },
    {
      name: '右轮眉挡泥板',
      kind: 'roundedBox',
      params: { width: 0.88, height: 0.14, depth: 1.36, radius: 0.05, segments: 3 },
      pos: [1.02, 1.72, 1.42],
      material: 'darkChassis',
    },
  )

  // 后置流线引擎罩 + 散热格栅 + 圆弧尾配重 + 排气管
  parts.push(
    {
      name: '后置流线引擎罩',
      kind: 'curvedHood',
      params: { width: 1.74, height: 1.24, depth: 2.18, noseDrop: 0.24, radius: 0.18, segments: 4 },
      pos: [0, 1.38, -1.54],
      rot: [0, round4(Math.PI), 0],
      material: 'paintYellow',
    },
    {
      name: '左侧发动机散热格栅',
      kind: 'roundedBox',
      params: { width: 0.05, height: 0.56, depth: 1.38, radius: 0.02, segments: 3 },
      pos: [-0.88, 1.72, -1.6],
      material: 'engineGrille',
    },
    {
      name: '右侧发动机散热格栅',
      kind: 'roundedBox',
      params: { width: 0.05, height: 0.56, depth: 1.38, radius: 0.02, segments: 3 },
      pos: [0.88, 1.72, -1.6],
      material: 'engineGrille',
    },
    {
      name: '尾部主散热百叶网',
      kind: 'roundedBox',
      params: { width: 1.24, height: 0.68, depth: 0.06, radius: 0.02, segments: 3 },
      pos: [0, 1.66, -2.64],
      material: 'engineGrille',
    },
    {
      name: '流线铸铁尾部配重',
      kind: 'curvedCounterweight',
      params: { width: 2.16, height: 0.86, depth: 0.86, curveBulge: 0.36, bevel: 0.1, segments: 20 },
      pos: [0, 0.84, -2.78],
      material: 'paintYellow',
    },
    {
      name: '尾部警示防撞条',
      kind: 'roundedBox',
      params: { width: 1.84, height: 0.16, depth: 0.12, radius: 0.04, segments: 3 },
      pos: [0, 0.92, -3.22],
      material: 'hazardStripe',
    },
    {
      name: '镀铬排气管',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.065, radiusBottom: 0.075, height: 0.78, bevel: 0.02, radialSegments: 16, axis: 'y' },
      pos: [0.46, 2.42, -1.62],
      material: 'chromePiston',
    },
  )

  // 中置高视野驾驶室 + 隔热玻璃 + 警示顶灯 + 前工作车灯
  const cabPos: Vec3 = [0, 1.72, -0.04]
  const cabDef: CabParams = { width: 1.48, height: 1.62, depth: 1.76, roofDepth: 1.22, frontSlope: 0.34 }
  parts.push(
    {
      name: '驾驶室壳体',
      kind: 'cabShell',
      params: { ...cabDef, radius: 0.13, segments: 4 },
      pos: cabPos,
      material: 'paintYellow',
    },
    ...cabWindows('驾驶室', cabPos, cabDef, true),
    {
      name: '驾驶室琥珀警示顶灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.07, radiusBottom: 0.08, height: 0.17, bevel: 0.025, radialSegments: 16, axis: 'y' },
      pos: [0, 3.33, -0.18],
      material: 'beaconAmber',
    },
    {
      name: '左前工作大灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.085, radiusBottom: 0.085, height: 0.14, bevel: 0.02, radialSegments: 14, axis: 'z' },
      pos: [-0.62, 1.76, 1.98],
      material: 'paintWhite',
    },
    {
      name: '右前工作大灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.085, radiusBottom: 0.085, height: 0.14, bevel: 0.02, radialSegments: 14, axis: 'z' },
      pos: [0.62, 1.76, 1.98],
      material: 'paintWhite',
    },
  )

  // 双前伸动臂 + 横梁 + 双举升油缸 + 中央 Z 型翻斗油缸 + 宽大圆弧铲斗
  const leftArm = boomFromHinge(
    '左侧前伸动臂',
    [-0.64, 1.92, 1.26],
    -0.55,
    { length: 2.38, rootWidth: 0.17, rootHeight: 0.36, tipWidth: 0.15, tipHeight: 0.24, radius: 0.04, arch: 0.16 },
    'paintYellow',
  )
  const rightArm = boomFromHinge(
    '右侧前伸动臂',
    [0.64, 1.92, 1.26],
    -0.55,
    { length: 2.38, rootWidth: 0.17, rootHeight: 0.36, tipWidth: 0.15, tipHeight: 0.24, radius: 0.04, arch: 0.16 },
    'paintYellow',
  )
  parts.push(
    leftArm.part,
    rightArm.part,
    {
      name: '动臂加固横梁',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.12, radiusBottom: 0.12, height: 1.26, bevel: 0.025, radialSegments: 16, axis: 'x' },
      pos: [0, 1.32, 2.34],
      material: 'paintYellow',
    },
    ...hydraulicCylinder('左举升油缸', [-0.68, 1.12, 1.46], [-0.66, 1.44, 2.42], 0.09, 0.056, 'darkChassis', 0.56),
    ...hydraulicCylinder('右举升油缸', [0.68, 1.12, 1.46], [0.66, 1.44, 2.42], 0.09, 0.056, 'darkChassis', 0.56),
    ...hydraulicCylinder('中央翻斗油缸', [0, 2.18, 1.18], [0, 1.96, 2.36], 0.1, 0.062, 'darkChassis', 0.54),
    strutBetween('Z型摇臂上杆', [0, 1.96, 2.36], [0, 1.38, 2.52], 0.075, 0.075, 'darkChassis'),
    strutBetween('Z型翻斗拉杆', [0, 1.38, 2.52], [0, 1.08, 3.38], 0.062, 0.062, 'darkChassis'),
    {
      name: '宽大圆弧耐磨铲斗',
      kind: 'excavatorBucket',
      params: { width: 2.94, height: 1.24, depth: 1.38, teeth: 0, style: 'loader' },
      pos: [0, 0.18, 3.74],
      rot: [-0.14, 0, 0],
      material: 'wornSteel',
    },
  )

  return {
    id: 'wheelLoader',
    label: '轮式装载机',
    category: 'earthmoving',
    categoryLabel: '土方机械',
    spec: '5t · 7.7×2.94×3.50m',
    description: '50 级 5t 轮式铲车，具备四轮越野鼓包胎、前后铰接车架、后置流线引擎罩、Z 型反转摇臂连杆与 2.94m 宽幅圆弧平刃铲斗。',
    accentColor: '#EDA81C',
    parts,
  }
}

// ============================================================================
// 3. 履带式推土机（SD22 级）
// ============================================================================
function buildBulldozer(): EquipmentBlueprint {
  const parts: EquipmentPartSpec[] = []

  // 宽长跑道履带 + 支重架 + 终传动减速箱 + 主车架
  parts.push(
    {
      name: '左重型履带总成',
      kind: 'crawlerTrack',
      params: { length: 3.96, width: 0.62, height: 0.96, bevel: 0.065, segments: 18 },
      pos: [-1.06, 0, -0.15],
      material: 'crawlerTrack',
    },
    {
      name: '右重型履带总成',
      kind: 'crawlerTrack',
      params: { length: 3.96, width: 0.62, height: 0.96, bevel: 0.065, segments: 18 },
      pos: [1.06, 0, -0.15],
      material: 'crawlerTrack',
    },
    {
      name: '下车平衡支重架',
      kind: 'roundedBox',
      params: { width: 1.82, height: 0.44, depth: 2.66, radius: 0.08, segments: 4 },
      pos: [0, 0.36, -0.15],
      material: 'darkChassis',
    },
    {
      name: '后终传动驱动桥壳',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.38, radiusBottom: 0.38, height: 1.9, bevel: 0.05, radialSegments: 20, axis: 'x' },
      pos: [0, 0.14, -1.55],
      material: 'darkChassis',
    },
    {
      name: '主机体承重底箱',
      kind: 'roundedBox',
      params: { width: 1.54, height: 0.72, depth: 3.36, radius: 0.12, segments: 4 },
      pos: [0, 0.72, -0.15],
      material: 'paintYellow',
    },
  )

  // 流线前倾引擎罩 + 铸铁水箱护鼻 + 前后左右散热格栅 + 镀铬排气管
  parts.push(
    {
      name: '前倾流线发动机罩',
      kind: 'curvedHood',
      params: { width: 1.34, height: 1.1, depth: 2.12, noseDrop: 0.22, radius: 0.16, segments: 4 },
      pos: [0, 1.28, 0.62],
      material: 'paintYellow',
    },
    {
      name: '前部重型水箱护罩',
      kind: 'roundedBox',
      params: { width: 1.38, height: 1.22, depth: 0.44, radius: 0.1, segments: 4 },
      pos: [0, 1.02, 1.66],
      material: 'paintYellow',
    },
    {
      name: '前散热冲孔格栅',
      kind: 'roundedBox',
      params: { width: 1.04, height: 0.84, depth: 0.06, radius: 0.02, segments: 3 },
      pos: [0, 1.22, 1.88],
      material: 'engineGrille',
    },
    {
      name: '左侧发动机散热格栅',
      kind: 'roundedBox',
      params: { width: 0.05, height: 0.56, depth: 1.36, radius: 0.02, segments: 3 },
      pos: [-0.68, 1.56, 0.66],
      material: 'engineGrille',
    },
    {
      name: '右侧发动机散热格栅',
      kind: 'roundedBox',
      params: { width: 0.05, height: 0.56, depth: 1.36, radius: 0.02, segments: 3 },
      pos: [0.68, 1.56, 0.66],
      material: 'engineGrille',
    },
    {
      name: '竖向镀铬排气管',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.072, radiusBottom: 0.082, height: 1.08, bevel: 0.02, radialSegments: 16, axis: 'y' },
      pos: [0.34, 2.16, 0.86],
      material: 'chromePiston',
    },
    {
      name: '空滤预滤器罩',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.14, radiusBottom: 0.09, height: 0.34, bevel: 0.025, radialSegments: 16, axis: 'y' },
      pos: [-0.32, 2.24, 0.96],
      material: 'darkChassis',
    },
  )

  // 高位全景驾驶室 + 侧油箱护板 + 顶灯
  const cabPos: Vec3 = [0, 1.62, -0.88]
  const cabDef: CabParams = { width: 1.42, height: 1.58, depth: 1.56, roofDepth: 1.12, frontSlope: 0.26 }
  parts.push(
    {
      name: '高位ROPS驾驶室壳体',
      kind: 'cabShell',
      params: { ...cabDef, radius: 0.12, segments: 4 },
      pos: cabPos,
      material: 'paintYellow',
    },
    ...cabWindows('驾驶室', cabPos, cabDef, true),
    {
      name: '驾驶室顶部警示灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.07, radiusBottom: 0.08, height: 0.16, bevel: 0.025, radialSegments: 16, axis: 'y' },
      pos: [0, 3.19, -0.96],
      material: 'beaconAmber',
    },
    {
      name: '左侧燃油箱翼板',
      kind: 'roundedBox',
      params: { width: 0.34, height: 0.66, depth: 1.24, radius: 0.08, segments: 3 },
      pos: [-0.88, 1.18, -1.08],
      material: 'darkChassis',
    },
    {
      name: '右侧液压油箱翼板',
      kind: 'roundedBox',
      params: { width: 0.34, height: 0.66, depth: 1.24, radius: 0.08, segments: 3 },
      pos: [0.88, 1.18, -1.08],
      material: 'darkChassis',
    },
  )

  // 前方弧形大推土铲 + 双侧圆角推杆 + 斜撑 + 双竖向提升油缸
  const leftPush = boomFromHinge(
    '左侧重型圆角推杆',
    [-1.46, 0.56, -0.4],
    -0.05,
    { length: 2.86, rootWidth: 0.18, rootHeight: 0.26, tipWidth: 0.16, tipHeight: 0.22, radius: 0.045 },
    'paintYellow',
  )
  const rightPush = boomFromHinge(
    '右侧重型圆角推杆',
    [1.46, 0.56, -0.4],
    -0.05,
    { length: 2.86, rootWidth: 0.18, rootHeight: 0.26, tipWidth: 0.16, tipHeight: 0.22, radius: 0.045 },
    'paintYellow',
  )
  parts.push(
    {
      name: 'S形弧面大推土铲',
      kind: 'excavatorBucket',
      params: { width: 3.72, height: 1.38, depth: 0.92, teeth: 0, style: 'dozer' },
      pos: [0, 0.02, 2.68],
      material: 'wornSteel',
    },
    {
      name: '推土铲顶部防溢护板',
      kind: 'roundedBox',
      params: { width: 3.62, height: 0.16, depth: 0.12, radius: 0.04, segments: 3 },
      pos: [0, 1.32, 2.62],
      material: 'paintYellow',
    },
    leftPush.part,
    rightPush.part,
    strutBetween('左侧推铲倾斜撑杆', [-1.44, 0.62, 1.28], [-1.36, 1.12, 2.38], 0.06, 0.06, 'darkChassis'),
    strutBetween('右侧推铲倾斜撑杆', [1.44, 0.62, 1.28], [1.36, 1.12, 2.38], 0.06, 0.06, 'darkChassis'),
    ...hydraulicCylinder('左竖向提升油缸', [-0.52, 2.2, 1.84], [-0.56, 0.88, 2.38], 0.095, 0.06, 'paintYellow', 0.56),
    ...hydraulicCylinder('右竖向提升油缸', [0.52, 2.2, 1.84], [0.56, 0.88, 2.38], 0.095, 0.06, 'paintYellow', 0.56),
  )

  // 尾部重型三齿松土器
  parts.push(
    {
      name: '松土器横梁箱体',
      kind: 'roundedBox',
      params: { width: 2.04, height: 0.36, depth: 0.4, radius: 0.07, segments: 4 },
      pos: [0, 0.88, -2.54],
      material: 'paintYellow',
    },
    strutBetween('左松土器平行连杆', [-0.72, 1.06, -1.78], [-0.72, 1.04, -2.42], 0.085, 0.085, 'darkChassis'),
    strutBetween('右松土器平行连杆', [0.72, 1.06, -1.78], [0.72, 1.04, -2.42], 0.085, 0.085, 'darkChassis'),
    ...hydraulicCylinder('松土器提升油缸', [0, 1.54, -1.78], [0, 1.12, -2.52], 0.09, 0.056, 'darkChassis', 0.55),
    strutBetween('左松土齿钩', [-0.76, 1.12, -2.62], [-0.76, 0.22, -2.84], 0.085, 0.045, 'wornSteel'),
    strutBetween('中松土齿钩', [0, 1.12, -2.62], [0, 0.22, -2.84], 0.085, 0.045, 'wornSteel'),
    strutBetween('右松土齿钩', [0.76, 1.12, -2.62], [0.76, 0.22, -2.84], 0.085, 0.045, 'wornSteel'),
  )

  return {
    id: 'bulldozer',
    label: '履带式推土机',
    category: 'earthmoving',
    categoryLabel: '土方机械',
    spec: '24t · 5.9×3.72×3.35m',
    description: 'SD22 级重型履带推土机，配备宽长跑道履带、流线前倾引擎罩、双竖向液压提升油缸、3.72m 弧形大推土铲与尾部三齿松土器。',
    accentColor: '#EDA81C',
    parts,
  }
}

// ============================================================================
// 4. 平地机（180 级六轮三轴）
// ============================================================================
function buildMotorGrader(): EquipmentBlueprint {
  const parts: EquipmentPartSpec[] = []
  const rWheel = 0.68
  const wWheel = 0.44
  const rRim = 0.34

  // 六轮三轴：前轴 2 套 + 后双平衡桥 4 套（全部精确贴地 Y=0）
  parts.push(
    ...wheelPair('左前', -1.04, 3.35, rWheel, wWheel, rRim, 26),
    ...wheelPair('右前', 1.04, 3.35, rWheel, wWheel, rRim, 26),
    ...wheelPair('左中', -1.08, -1.75, rWheel, wWheel, rRim, 26),
    ...wheelPair('右中', 1.08, -1.75, rWheel, wWheel, rRim, 26),
    ...wheelPair('左后', -1.08, -3.15, rWheel, wWheel, rRim, 26),
    ...wheelPair('右后', 1.08, -3.15, rWheel, wWheel, rRim, 26),
  )

  // 前转向桥 + 前配重块 + 后双桥平衡箱
  parts.push(
    {
      name: '前转向桥桥梁',
      kind: 'roundedBox',
      params: { width: 1.96, height: 0.24, depth: 0.3, radius: 0.06, segments: 3 },
      pos: [0, 0.56, 3.35],
      material: 'darkChassis',
    },
    {
      name: '前端铸铁配重保险杠',
      kind: 'roundedBox',
      params: { width: 1.24, height: 0.52, depth: 0.48, radius: 0.1, segments: 4 },
      pos: [0, 0.66, 3.74],
      material: 'darkChassis',
    },
    {
      name: '前鹅颈转向立柱',
      kind: 'roundedBox',
      params: { width: 0.46, height: 0.94, depth: 0.54, radius: 0.09, segments: 4 },
      pos: [0, 0.72, 3.35],
      material: 'paintYellow',
    },
    {
      name: '左后双桥平衡箱',
      kind: 'roundedBox',
      params: { width: 0.34, height: 0.48, depth: 1.86, radius: 0.1, segments: 4 },
      pos: [-0.82, 0.44, -2.45],
      material: 'darkChassis',
    },
    {
      name: '右后双桥平衡箱',
      kind: 'roundedBox',
      params: { width: 0.34, height: 0.48, depth: 1.86, radius: 0.1, segments: 4 },
      pos: [0.82, 0.44, -2.45],
      material: 'darkChassis',
    },
    {
      name: '后桥主减速器壳',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.22, radiusBottom: 0.22, height: 1.66, bevel: 0.03, radialSegments: 18, axis: 'x' },
      pos: [0, round4(rWheel - 0.22), -2.45],
      material: 'darkChassis',
    },
  )

  // 修长拱形鹅颈前机架 + 刀架鞍座
  const gooseneck = boomFromHinge(
    '修长鹅颈前机架',
    [0, 1.4, -0.82],
    0.0,
    { length: 4.3, rootWidth: 0.44, rootHeight: 0.5, tipWidth: 0.36, tipHeight: 0.42, radius: 0.08, arch: 0.42 },
    'paintYellow',
  )
  parts.push(
    gooseneck.part,
    {
      name: '油缸摇架横梁',
      kind: 'roundedBox',
      params: { width: 1.36, height: 0.24, depth: 0.38, radius: 0.06, segments: 3 },
      pos: [0, 1.72, 1.12],
      material: 'paintYellow',
    },
  )

  // 腹部回转齿盘 + A 型牵引架 + 斜置圆弧刮土刀片 + 双倾斜提升液压杆
  parts.push(
    strutBetween('左牵引A型梁', [0, 0.96, 3.16], [-0.58, 0.88, 1.08], 0.075, 0.075, 'darkChassis'),
    strutBetween('右牵引A型梁', [0, 0.96, 3.16], [0.58, 0.88, 1.08], 0.075, 0.075, 'darkChassis'),
    {
      name: '腹部回转齿盘',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.72, radiusBottom: 0.72, height: 0.18, bevel: 0.03, radialSegments: 28, axis: 'y' },
      pos: [0, 0.7, 1.08],
      material: 'darkChassis',
    },
    {
      name: '斜置圆弧刮土刀片',
      kind: 'excavatorBucket',
      params: { width: 3.66, height: 0.64, depth: 0.42, teeth: 0, style: 'dozer' },
      pos: [0, 0.04, 1.06],
      rot: [0, 0.42, 0],
      material: 'wornSteel',
    },
    ...hydraulicCylinder('左刀片提升油缸', [-0.58, 1.82, 1.12], [-0.62, 0.86, 1.08], 0.078, 0.048, 'paintYellow', 0.54),
    ...hydraulicCylinder('右刀片提升油缸', [0.58, 1.82, 1.12], [0.62, 0.86, 1.08], 0.078, 0.048, 'paintYellow', 0.54),
  )

  // 中置高视野驾驶室 + 隔热玻璃 + 警示顶灯
  const cabPos: Vec3 = [0, 1.52, -0.78]
  const cabDef: CabParams = { width: 1.42, height: 1.72, depth: 1.68, roofDepth: 1.18, frontSlope: 0.34 }
  parts.push(
    {
      name: '中置高视野驾驶室',
      kind: 'cabShell',
      params: { ...cabDef, radius: 0.12, segments: 4 },
      pos: cabPos,
      material: 'paintYellow',
    },
    ...cabWindows('驾驶室', cabPos, cabDef, true),
    {
      name: '驾驶室顶部警示灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.07, radiusBottom: 0.08, height: 0.16, bevel: 0.025, radialSegments: 16, axis: 'y' },
      pos: [0, 3.24, -0.88],
      material: 'beaconAmber',
    },
  )

  // 后置动力舱 + 散热格栅 + 镀铬排气管 + 尾部警示条
  parts.push(
    {
      name: '后部动力车架',
      kind: 'roundedBox',
      params: { width: 1.28, height: 0.54, depth: 2.58, radius: 0.1, segments: 4 },
      pos: [0, 0.92, -2.56],
      material: 'darkChassis',
    },
    {
      name: '后置流线动力舱罩',
      kind: 'curvedHood',
      params: { width: 1.48, height: 1.2, depth: 2.26, noseDrop: 0.24, radius: 0.16, segments: 4 },
      pos: [0, 1.38, -2.62],
      rot: [0, round4(Math.PI), 0],
      material: 'paintYellow',
    },
    {
      name: '左侧动力舱散热格栅',
      kind: 'roundedBox',
      params: { width: 0.05, height: 0.56, depth: 1.42, radius: 0.02, segments: 3 },
      pos: [-0.75, 1.72, -2.66],
      material: 'engineGrille',
    },
    {
      name: '右侧动力舱散热格栅',
      kind: 'roundedBox',
      params: { width: 0.05, height: 0.56, depth: 1.42, radius: 0.02, segments: 3 },
      pos: [0.75, 1.72, -2.66],
      material: 'engineGrille',
    },
    {
      name: '尾部散热格栅',
      kind: 'roundedBox',
      params: { width: 1.08, height: 0.66, depth: 0.06, radius: 0.02, segments: 3 },
      pos: [0, 1.66, -3.76],
      material: 'engineGrille',
    },
    {
      name: '尾部反光警示保险杠',
      kind: 'roundedBox',
      params: { width: 1.62, height: 0.24, depth: 0.22, radius: 0.06, segments: 3 },
      pos: [0, 1.0, -3.86],
      material: 'hazardStripe',
    },
    {
      name: '镀铬排气管',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.065, radiusBottom: 0.075, height: 0.88, bevel: 0.02, radialSegments: 16, axis: 'y' },
      pos: [0.38, 2.38, -2.56],
      material: 'chromePiston',
    },
  )

  return {
    id: 'motorGrader',
    label: '平地机',
    category: 'earthmoving',
    categoryLabel: '土方机械',
    spec: '15.5t · 8.0×3.47×3.40m',
    description: '180 级六轮三轴平地机，具备修长拱形鹅颈前机架、腹部回转齿盘、3.66m 斜置圆弧刮土刀片与双倾斜提升液压缸。',
    accentColor: '#EDA81C',
    parts,
  }
}

// ============================================================================
// 5. 汽车起重机（25t/50t 级四桥全地面汽车吊）
// ============================================================================
function buildMobileCrane(): EquipmentBlueprint {
  const parts: EquipmentPartSpec[] = []
  const rWheel = 0.6
  const wWheel = 0.38
  const rRim = 0.3
  const axlesZ = [3.95, 2.55, -1.95, -3.35]

  // 4 桥 8 套越野工程轮胎与轮毂 + 桥壳（严格贴地 Y=0）
  axlesZ.forEach((z, idx) => {
    parts.push(
      ...wheelPair(`第${idx + 1}桥左`, -1.14, z, rWheel, wWheel, rRim, 24),
      ...wheelPair(`第${idx + 1}桥右`, 1.14, z, rWheel, wWheel, rRim, 24),
      {
        name: `第${idx + 1}桥车桥轴壳`,
        kind: 'chamferCylinder',
        params: { radiusTop: 0.14, radiusBottom: 0.14, height: 2.1, bevel: 0.025, radialSegments: 14, axis: 'x' },
        pos: [0, round4(rWheel - 0.14), z],
        material: 'darkChassis',
      },
    )
  })

  // 重型下车大梁 + 低矮流线下车驾驶室
  parts.push(
    {
      name: '下车重载底盘大梁',
      kind: 'roundedBox',
      params: { width: 2.48, height: 0.46, depth: 9.8, radius: 0.1, segments: 4 },
      pos: [0, 0.92, 0.32],
      material: 'darkChassis',
    },
    {
      name: '低矮流线下车驾驶室',
      kind: 'curvedHood',
      params: { width: 2.46, height: 1.32, depth: 2.12, noseDrop: 0.24, radius: 0.18, segments: 4 },
      pos: [0, 0.92, 5.14],
      material: 'paintYellow',
    },
    {
      name: '下车前风挡玻璃',
      kind: 'roundedBox',
      params: { width: 2.1, height: 0.66, depth: 0.05, radius: 0.02, segments: 3 },
      pos: [0, 1.46, 6.19],
      rot: [-0.22, 0, 0],
      material: 'cabGlass',
    },
    {
      name: '下车侧窗玻璃',
      kind: 'roundedBox',
      params: { width: 2.5, height: 0.56, depth: 1.16, radius: 0.025, segments: 3 },
      pos: [0, 1.48, 5.18],
      material: 'cabGlass',
    },
    {
      name: '下车散热前格栅',
      kind: 'roundedBox',
      params: { width: 1.66, height: 0.36, depth: 0.06, radius: 0.02, segments: 3 },
      pos: [0, 1.06, 6.21],
      material: 'engineGrille',
    },
    {
      name: '前部警示保险杠',
      kind: 'roundedBox',
      params: { width: 2.52, height: 0.28, depth: 0.26, radius: 0.06, segments: 3 },
      pos: [0, 0.68, 6.24],
      material: 'hazardStripe',
    },
  )

  // 4 组展开的黄黑警示支腿 + 镀铬垂直油缸 + 圆盘接地垫脚（底面贴 Y=0）
  parts.push(
    {
      name: '前展开警示支腿箱',
      kind: 'roundedBox',
      params: { width: 4.86, height: 0.26, depth: 0.36, radius: 0.05, segments: 3 },
      pos: [0, 0.78, 1.3],
      material: 'hazardStripe',
    },
    {
      name: '后展开警示支腿箱',
      kind: 'roundedBox',
      params: { width: 4.86, height: 0.26, depth: 0.36, radius: 0.05, segments: 3 },
      pos: [0, 0.78, -4.16],
      material: 'hazardStripe',
    },
  )
  const pads: Array<[string, number, number]> = [
    ['左前', -2.3, 1.3],
    ['右前', 2.3, 1.3],
    ['左后', -2.3, -4.16],
    ['右后', 2.3, -4.16],
  ]
  for (const [label, px, pz] of pads) {
    parts.push(
      {
        name: `${label}支腿液压缸`,
        kind: 'chamferCylinder',
        params: { radiusTop: 0.09, radiusBottom: 0.09, height: 0.76, bevel: 0.02, radialSegments: 14, axis: 'y' },
        pos: [px, 0.08, pz],
        material: 'chromePiston',
      },
      {
        name: `${label}支腿圆盘垫脚`,
        kind: 'chamferCylinder',
        params: { radiusTop: 0.28, radiusBottom: 0.3, height: 0.09, bevel: 0.02, radialSegments: 18, axis: 'y' },
        pos: [px, 0, pz],
        material: 'darkChassis',
      },
    )
  }

  // 上车回转支承 + 转台机房 + 弧形配重 + 上车操纵室
  const upCabPos: Vec3 = [-0.84, 1.62, 0.02]
  const upCabDef: CabParams = { width: 0.92, height: 1.54, depth: 1.68, roofDepth: 1.18, frontSlope: 0.34 }
  parts.push(
    {
      name: '上车回转支承',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.88, radiusBottom: 0.92, height: 0.24, bevel: 0.035, radialSegments: 28, axis: 'y' },
      pos: [0, 1.36, -0.58],
      material: 'darkChassis',
    },
    {
      name: '上车回转机房',
      kind: 'roundedBox',
      params: { width: 2.34, height: 0.96, depth: 3.62, radius: 0.14, segments: 4 },
      pos: [0, 1.56, -1.12],
      material: 'paintYellow',
    },
    {
      name: '上车侧散热格栅',
      kind: 'roundedBox',
      params: { width: 0.05, height: 0.52, depth: 1.48, radius: 0.02, segments: 3 },
      pos: [1.18, 1.82, -1.35],
      material: 'engineGrille',
    },
    {
      name: '上车弧形铸铁配重',
      kind: 'curvedCounterweight',
      params: { width: 2.42, height: 0.92, depth: 1.08, curveBulge: 0.4, bevel: 0.1, segments: 20 },
      pos: [0, 1.56, -3.22],
      material: 'darkChassis',
    },
    {
      name: '上车起重操纵室',
      kind: 'cabShell',
      params: { ...upCabDef, radius: 0.1, segments: 4 },
      pos: upCabPos,
      material: 'paintYellow',
    },
    ...cabWindows('上车操纵室', upCabPos, upCabDef, false),
    {
      name: '上车警示顶灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.068, radiusBottom: 0.078, height: 0.16, bevel: 0.024, radialSegments: 16, axis: 'y' },
      pos: [-0.84, 3.15, -0.1],
      material: 'beaconAmber',
    },
    {
      name: '主臂根部铰座',
      kind: 'roundedBox',
      params: { width: 0.88, height: 1.12, depth: 1.1, radius: 0.1, segments: 4 },
      pos: [0.18, 1.88, -1.96],
      material: 'paintYellow',
    },
  )

  // 3 节逐级收窄的圆角仰角伸缩主吊臂 + 粗大变幅油缸 + 臂头滑轮与吊钩
  const elev = 0.68
  const boom1 = boomFromHinge(
    '一节基本主吊臂',
    [0.18, 2.58, -1.96],
    elev,
    { length: 6.4, rootWidth: 0.64, rootHeight: 0.78, tipWidth: 0.56, tipHeight: 0.68, radius: 0.09 },
    'paintYellow',
  )
  const overlap = 0.45
  const s2Start: Vec3 = [
    boom1.tip[0],
    round4(boom1.tip[1] - overlap * Math.sin(elev)),
    round4(boom1.tip[2] - overlap * Math.cos(elev)),
  ]
  const boom2 = boomFromHinge(
    '二节伸缩中臂',
    s2Start,
    elev,
    { length: 4.8, rootWidth: 0.48, rootHeight: 0.6, tipWidth: 0.42, tipHeight: 0.52, radius: 0.075 },
    'paintWhite',
  )
  const s3Start: Vec3 = [
    boom2.tip[0],
    round4(boom2.tip[1] - overlap * Math.sin(elev)),
    round4(boom2.tip[2] - overlap * Math.cos(elev)),
  ]
  const boom3 = boomFromHinge(
    '三节伸缩顶臂',
    s3Start,
    elev,
    { length: 4.2, rootWidth: 0.36, rootHeight: 0.44, tipWidth: 0.3, tipHeight: 0.36, radius: 0.06 },
    'paintYellow',
  )
  const headTip = boom3.tip
  const ropeLen = 5.6

  parts.push(
    boom1.part,
    boom2.part,
    boom3.part,
    ...hydraulicCylinder('粗大主变幅油缸', [0.18, 1.82, 0.36], [0.18, 4.92, 1.12], 0.16, 0.105, 'darkChassis', 0.54),
    {
      name: '臂头滑轮架',
      kind: 'roundedBox',
      params: { width: 0.44, height: 0.48, depth: 0.52, radius: 0.06, segments: 3 },
      pos: [headTip[0], round4(headTip[1] - 0.24), round4(headTip[2] + 0.08)],
      material: 'darkChassis',
    },
    {
      name: '臂头起升滑轮',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.22, radiusBottom: 0.22, height: 0.36, bevel: 0.03, radialSegments: 20, axis: 'x' },
      pos: [headTip[0], round4(headTip[1] - 0.22), round4(headTip[2] + 0.18)],
      material: 'wornSteel',
    },
    {
      name: '主起升钢丝绳左',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.025, radiusBottom: 0.025, height: ropeLen, bevel: 0.005, radialSegments: 10, axis: 'y' },
      pos: [round4(headTip[0] - 0.09), round4(headTip[1] - ropeLen - 0.08), round4(headTip[2] + 0.2)],
      material: 'wornSteel',
    },
    {
      name: '主起升钢丝绳右',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.025, radiusBottom: 0.025, height: ropeLen, bevel: 0.005, radialSegments: 10, axis: 'y' },
      pos: [round4(headTip[0] + 0.09), round4(headTip[1] - ropeLen - 0.08), round4(headTip[2] + 0.2)],
      material: 'wornSteel',
    },
    {
      name: '警示滑轮吊钩体',
      kind: 'roundedBox',
      params: { width: 0.42, height: 0.62, depth: 0.26, radius: 0.07, segments: 3 },
      pos: [headTip[0], round4(headTip[1] - ropeLen - 0.64), round4(headTip[2] + 0.2)],
      material: 'hazardStripe',
    },
    {
      name: '锻钢吊钩钩身',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.07, radiusBottom: 0.045, height: 0.36, bevel: 0.02, radialSegments: 14, axis: 'y' },
      pos: [headTip[0], round4(headTip[1] - ropeLen - 0.96), round4(headTip[2] + 0.2)],
      rot: [0.35, 0, 0],
      material: 'wornSteel',
    },
  )

  return {
    id: 'mobileCrane',
    label: '汽车起重机',
    category: 'crane',
    categoryLabel: '起重吊装',
    spec: '50t · 14.3×5.2×11.9m',
    description: '50t 级四桥八轮全地面汽车吊，配备展开式黄黑警示支腿、低矮流线下车驾驶室、三节逐级收窄圆角主臂与变幅油缸吊钩组。',
    accentColor: '#EDA81C',
    parts,
  }
}

// ============================================================================
// 6. 随车起重运输车（12t 级三桥随车吊）
// ============================================================================
function buildBoomTruck(): EquipmentBlueprint {
  const parts: EquipmentPartSpec[] = []
  const rWheel = 0.54
  const wWheel = 0.36
  const rRim = 0.27

  // 3 桥 6 套卡车工程胎 + 钢轮毂 + 车桥（精确贴地 Y=0）
  const truckAxlesZ = [3.16, -1.75, -3.05]
  const truckAxleNames = ['前', '中', '后']
  truckAxlesZ.forEach((z, idx) => {
    parts.push(
      ...wheelPair(`左${truckAxleNames[idx]}`, -1.04, z, rWheel, wWheel, rRim, 24),
      ...wheelPair(`右${truckAxleNames[idx]}`, 1.04, z, rWheel, wWheel, rRim, 24),
      {
        name: `${truckAxleNames[idx]}桥车桥轴壳`,
        kind: 'chamferCylinder',
        params: { radiusTop: 0.12, radiusBottom: 0.12, height: 1.92, bevel: 0.02, radialSegments: 14, axis: 'x' },
        pos: [0, round4(rWheel - 0.12), z],
        material: 'darkChassis',
      },
    )
  })

  // 重卡底盘纵梁 + 侧置油箱
  parts.push(
    {
      name: '卡车底盘大梁',
      kind: 'roundedBox',
      params: { width: 0.98, height: 0.34, depth: 8.56, radius: 0.06, segments: 3 },
      pos: [0, 0.78, 0.06],
      material: 'darkChassis',
    },
    {
      name: '右侧燃油箱',
      kind: 'roundedBox',
      params: { width: 0.46, height: 0.44, depth: 1.18, radius: 0.08, segments: 3 },
      pos: [0.8, 0.62, 0.48],
      material: 'darkChassis',
    },
    {
      name: '左侧工具蓄电池箱',
      kind: 'roundedBox',
      params: { width: 0.46, height: 0.44, depth: 1.18, radius: 0.08, segments: 3 },
      pos: [-0.8, 0.62, 0.48],
      material: 'darkChassis',
    },
  )

  // 蓝白双色圆润重卡车头 + 风挡 + 散热前格栅 + 圆角保险杠
  parts.push(
    {
      name: '工程蓝圆润重卡车头',
      kind: 'curvedHood',
      params: { width: 2.42, height: 1.82, depth: 2.18, noseDrop: 0.22, radius: 0.18, segments: 4 },
      pos: [0, 1.04, 3.22],
      material: 'paintBlue',
    },
    {
      name: '车头乳白流线导流顶罩',
      kind: 'curvedHood',
      params: { width: 2.24, height: 0.48, depth: 1.76, noseDrop: 0.18, radius: 0.14, segments: 4 },
      pos: [0, 2.66, 3.06],
      material: 'paintWhite',
    },
    {
      name: '车头前风挡玻璃',
      kind: 'roundedBox',
      params: { width: 2.04, height: 0.78, depth: 0.05, radius: 0.02, segments: 3 },
      pos: [0, 1.88, 4.3],
      rot: [-0.12, 0, 0],
      material: 'cabGlass',
    },
    {
      name: '车头两侧车窗玻璃',
      kind: 'roundedBox',
      params: { width: 2.46, height: 0.72, depth: 1.24, radius: 0.025, segments: 3 },
      pos: [0, 1.9, 3.24],
      material: 'cabGlass',
    },
    {
      name: '车头散热进气前格栅',
      kind: 'roundedBox',
      params: { width: 1.68, height: 0.64, depth: 0.06, radius: 0.025, segments: 3 },
      pos: [0, 1.24, 4.32],
      material: 'engineGrille',
    },
    {
      name: '圆角乳白前保险杠',
      kind: 'roundedBox',
      params: { width: 2.48, height: 0.36, depth: 0.34, radius: 0.09, segments: 4 },
      pos: [0, 0.66, 4.36],
      material: 'paintWhite',
    },
    {
      name: '左前车灯',
      kind: 'roundedBox',
      params: { width: 0.34, height: 0.18, depth: 0.08, radius: 0.04, segments: 3 },
      pos: [-0.94, 0.78, 4.52],
      material: 'beaconAmber',
    },
    {
      name: '右前车灯',
      kind: 'roundedBox',
      params: { width: 0.34, height: 0.18, depth: 0.08, radius: 0.04, segments: 3 },
      pos: [0.94, 0.78, 4.52],
      material: 'beaconAmber',
    },
    {
      name: '车顶警示灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.07, radiusBottom: 0.08, height: 0.16, bevel: 0.025, radialSegments: 16, axis: 'y' },
      pos: [0, 3.12, 3.16],
      material: 'beaconAmber',
    },
  )

  // 中置随车吊回转立柱 + 前支腿 + 两节工程红折臂 + 镀铬油缸 + 吊钩
  parts.push(
    {
      name: '随车吊前支腿警示箱',
      kind: 'roundedBox',
      params: { width: 3.64, height: 0.24, depth: 0.32, radius: 0.05, segments: 3 },
      pos: [0, 0.82, 1.66],
      material: 'hazardStripe',
    },
    {
      name: '左前支腿液压缸',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.08, radiusBottom: 0.08, height: 0.8, bevel: 0.02, radialSegments: 14, axis: 'y' },
      pos: [-1.72, 0.08, 1.66],
      material: 'chromePiston',
    },
    {
      name: '左前支腿接地垫板',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.22, radiusBottom: 0.24, height: 0.08, bevel: 0.02, radialSegments: 16, axis: 'y' },
      pos: [-1.72, 0, 1.66],
      material: 'darkChassis',
    },
    {
      name: '右前支腿液压缸',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.08, radiusBottom: 0.08, height: 0.8, bevel: 0.02, radialSegments: 14, axis: 'y' },
      pos: [1.72, 0.08, 1.66],
      material: 'chromePiston',
    },
    {
      name: '右前支腿接地垫板',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.22, radiusBottom: 0.24, height: 0.08, bevel: 0.02, radialSegments: 16, axis: 'y' },
      pos: [1.72, 0, 1.66],
      material: 'darkChassis',
    },
    {
      name: '随车吊回转立柱',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.26, radiusBottom: 0.3, height: 1.56, bevel: 0.045, radialSegments: 22, axis: 'y' },
      pos: [0, 1.06, 1.66],
      material: 'paintRed',
    },
    {
      name: '回转立柱顶铰座',
      kind: 'roundedBox',
      params: { width: 0.64, height: 0.52, depth: 0.68, radius: 0.08, segments: 4 },
      pos: [0, 2.38, 1.66],
      material: 'paintRed',
    },
  )

  const innerBoom = boomFromHinge(
    '一节主折臂',
    [0, 2.66, 1.66],
    0.76,
    { length: 3.16, rootWidth: 0.34, rootHeight: 0.4, tipWidth: 0.28, tipHeight: 0.32, radius: 0.055 },
    'paintRed',
    'backward',
  )
  const outerBoom = boomFromHinge(
    '二节伸缩折臂',
    innerBoom.tip,
    -0.18,
    { length: 2.68, rootWidth: 0.26, rootHeight: 0.3, tipWidth: 0.18, tipHeight: 0.22, radius: 0.045 },
    'paintRed',
    'backward',
  )
  parts.push(
    innerBoom.part,
    outerBoom.part,
    ...hydraulicCylinder('主折臂变幅油缸', [0, 1.48, 1.54], [0, 3.68, 0.52], 0.095, 0.06, 'darkChassis', 0.55),
    ...hydraulicCylinder(
      '二节折臂展开油缸',
      [0, round4(innerBoom.tip[1] - 0.55), round4(innerBoom.tip[2] + 0.55)],
      [0, round4(innerBoom.tip[1] - 0.18), round4(innerBoom.tip[2] - 0.85)],
      0.075,
      0.048,
      'darkChassis',
      0.56,
    ),
    {
      name: '随车吊起升钢索',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.022, radiusBottom: 0.022, height: 1.35, bevel: 0.005, radialSegments: 10, axis: 'y' },
      pos: [0, round4(outerBoom.tip[1] - 1.38), outerBoom.tip[2]],
      material: 'wornSteel',
    },
    {
      name: '随车吊警示吊钩',
      kind: 'roundedBox',
      params: { width: 0.28, height: 0.42, depth: 0.2, radius: 0.05, segments: 3 },
      pos: [0, round4(outerBoom.tip[1] - 1.76), outerBoom.tip[2]],
      material: 'hazardStripe',
    },
  )

  // 后部圆角低栏板货箱 + 黄黑反光边条
  parts.push(
    {
      name: '后货箱重载底板',
      kind: 'roundedBox',
      params: { width: 2.48, height: 0.18, depth: 5.64, radius: 0.05, segments: 3 },
      pos: [0, 1.08, -1.78],
      material: 'darkChassis',
    },
    {
      name: '左低栏板箱壁',
      kind: 'roundedBox',
      params: { width: 0.1, height: 0.58, depth: 5.6, radius: 0.04, segments: 3 },
      pos: [-1.19, 1.24, -1.78],
      material: 'paintBlue',
    },
    {
      name: '右低栏板箱壁',
      kind: 'roundedBox',
      params: { width: 0.1, height: 0.58, depth: 5.6, radius: 0.04, segments: 3 },
      pos: [1.19, 1.24, -1.78],
      material: 'paintBlue',
    },
    {
      name: '后尾栏板',
      kind: 'roundedBox',
      params: { width: 2.46, height: 0.58, depth: 0.1, radius: 0.04, segments: 3 },
      pos: [0, 1.24, -4.55],
      material: 'paintBlue',
    },
    {
      name: '货箱前挡板',
      kind: 'roundedBox',
      params: { width: 2.46, height: 0.72, depth: 0.1, radius: 0.04, segments: 3 },
      pos: [0, 1.24, 1.0],
      material: 'paintBlue',
    },
    {
      name: '左侧货箱警示边条',
      kind: 'roundedBox',
      params: { width: 0.05, height: 0.14, depth: 5.56, radius: 0.02, segments: 3 },
      pos: [-1.25, 1.1, -1.78],
      material: 'hazardStripe',
    },
    {
      name: '右侧货箱警示边条',
      kind: 'roundedBox',
      params: { width: 0.05, height: 0.14, depth: 5.56, radius: 0.02, segments: 3 },
      pos: [1.25, 1.1, -1.78],
      material: 'hazardStripe',
    },
  )

  return {
    id: 'boomTruck',
    label: '随车起重运输车',
    category: 'crane',
    categoryLabel: '起重吊装',
    spec: '12t · 9.2×3.9×5.0m',
    description: '12t 级三桥随车吊，采用蓝白圆润重卡车头、中置工程红双节折臂随车吊、液压展开前支腿与后部低栏板警示货箱。',
    accentColor: '#2970C2',
    parts,
  }
}

// ============================================================================
// 7. 履带起重机（80t 级工程红桁架臂履带吊）
// ============================================================================
function buildCrawlerCrane(): EquipmentBlueprint {
  const parts: EquipmentPartSpec[] = []

  // 加长宽体履带底盘 + 回转支承
  parts.push(
    {
      name: '左加长宽体履带',
      kind: 'crawlerTrack',
      params: { length: 6.2, width: 0.86, height: 1.12, bevel: 0.075, segments: 18 },
      pos: [-1.92, 0, -0.2],
      material: 'crawlerTrack',
    },
    {
      name: '右加长宽体履带',
      kind: 'crawlerTrack',
      params: { length: 6.2, width: 0.86, height: 1.12, bevel: 0.075, segments: 18 },
      pos: [1.92, 0, -0.2],
      material: 'crawlerTrack',
    },
    {
      name: '下车宽体中央车架',
      kind: 'roundedBox',
      params: { width: 3.36, height: 0.56, depth: 2.92, radius: 0.1, segments: 4 },
      pos: [0, 0.42, -0.2],
      material: 'darkChassis',
    },
    {
      name: '重型回转支承',
      kind: 'chamferCylinder',
      params: { radiusTop: 1.18, radiusBottom: 1.22, height: 0.3, bevel: 0.04, radialSegments: 32, axis: 'y' },
      pos: [0, 0.94, -0.2],
      material: 'darkChassis',
    },
  )

  // 工程红圆润主机房 + 散热格栅 + 重型弧形大配重 + 前置驾驶室
  const cabPos: Vec3 = [1.14, 1.46, 1.62]
  const cabDef: CabParams = { width: 1.02, height: 1.74, depth: 1.96, roofDepth: 1.36, frontSlope: 0.38 }
  parts.push(
    {
      name: '上车回转主台架',
      kind: 'roundedBox',
      params: { width: 3.06, height: 0.28, depth: 5.2, radius: 0.08, segments: 4 },
      pos: [0, 1.2, -0.66],
      material: 'darkChassis',
    },
    {
      name: '工程红圆润主机房',
      kind: 'roundedBox',
      params: { width: 2.92, height: 1.48, depth: 4.16, radius: 0.18, segments: 4 },
      pos: [0, 1.44, -0.86],
      material: 'paintRed',
    },
    {
      name: '主机房流线顶罩',
      kind: 'curvedHood',
      params: { width: 2.66, height: 0.46, depth: 3.44, noseDrop: 0.16, radius: 0.14, segments: 4 },
      pos: [0, 2.82, -1.04],
      rot: [0, round4(Math.PI), 0],
      material: 'paintRed',
    },
    {
      name: '左侧散热百叶格栅',
      kind: 'roundedBox',
      params: { width: 0.05, height: 0.72, depth: 1.86, radius: 0.02, segments: 3 },
      pos: [-1.47, 1.92, -1.24],
      material: 'engineGrille',
    },
    {
      name: '右侧散热百叶格栅',
      kind: 'roundedBox',
      params: { width: 0.05, height: 0.72, depth: 1.86, radius: 0.02, segments: 3 },
      pos: [1.47, 1.92, -1.24],
      material: 'engineGrille',
    },
    {
      name: '重型下层铸铁配重',
      kind: 'curvedCounterweight',
      params: { width: 3.22, height: 0.78, depth: 1.38, curveBulge: 0.48, bevel: 0.1, segments: 22 },
      pos: [0, 1.36, -3.28],
      material: 'darkChassis',
    },
    {
      name: '重型上层工程红配重',
      kind: 'curvedCounterweight',
      params: { width: 3.12, height: 0.74, depth: 1.3, curveBulge: 0.45, bevel: 0.1, segments: 22 },
      pos: [0, 2.12, -3.24],
      material: 'paintRed',
    },
    {
      name: '镀铬排气烟囱',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.075, radiusBottom: 0.088, height: 0.88, bevel: 0.02, radialSegments: 16, axis: 'y' },
      pos: [0.68, 3.16, -1.96],
      material: 'chromePiston',
    },
    {
      name: '全景操作驾驶室',
      kind: 'cabShell',
      params: { ...cabDef, radius: 0.11, segments: 4 },
      pos: cabPos,
      material: 'paintRed',
    },
    ...cabWindows('驾驶室', cabPos, cabDef, true),
    {
      name: '驾驶室顶部警示灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.07, radiusBottom: 0.08, height: 0.16, bevel: 0.025, radialSegments: 16, axis: 'y' },
      pos: [1.14, 3.19, 1.48],
      material: 'beaconAmber',
    },
  )

  // 后倾 A 型门架
  const gantryL: Vec3 = [-0.74, 5.48, -2.56]
  const gantryR: Vec3 = [0.74, 5.48, -2.56]
  parts.push(
    strutBetween('左A型门架前撑杆', [-1.06, 2.86, -0.46], gantryL, 0.11, 0.1, 'darkChassis'),
    strutBetween('右A型门架前撑杆', [1.06, 2.86, -0.46], gantryR, 0.11, 0.1, 'darkChassis'),
    strutBetween('左A型门架后拉撑', [-1.06, 2.86, -2.86], gantryL, 0.095, 0.09, 'darkChassis'),
    strutBetween('右A型门架后拉撑', [1.06, 2.86, -2.86], gantryR, 0.095, 0.09, 'darkChassis'),
    {
      name: 'A型门架顶滑轮横梁',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.16, radiusBottom: 0.16, height: 1.84, bevel: 0.03, radialSegments: 18, axis: 'x' },
      pos: [0, round4(gantryL[1] - 0.16), gantryL[2]],
      material: 'paintRed',
    },
  )

  // 大仰角细长四弦管桁架主臂（高真实感空间桁架结构）
  const rootC: Vec3 = [0, 2.24, 1.32]
  const boomLen = 17.4
  const elev = 1.15
  const sinE = Math.sin(elev)
  const cosE = Math.cos(elev)
  // 局部基向量：沿臂轴 dir = (0, sinE, cosE)，臂面法向 up = (0, cosE, -sinE)
  const boomPt = (s: number, lx: number, ly: number): Vec3 => [
    round4(rootC[0] + lx),
    round4(rootC[1] + s * sinE + ly * cosE),
    round4(rootC[2] + s * cosE - ly * sinE),
  ]

  const hw = 0.56
  const hh = 0.54
  const corners: Array<[string, number, number]> = [
    ['左上主弦杆', -hw, hh],
    ['右上主弦杆', hw, hh],
    ['左下主弦杆', -hw, -hh],
    ['右下主弦杆', hw, -hh],
  ]
  for (const [label, cx, cy] of corners) {
    parts.push(
      strutBetween(label, boomPt(0, cx, cy), boomPt(boomLen, cx, cy), 0.068, 0.062, 'paintRed', 0.015, 12),
    )
  }

  // 桁架腹杆（交替斜撑 + 节间横撑，勾勒出逼真的钢桁架韵律）
  const bayStations = [0.6, 3.8, 7.0, 10.2, 13.4, 16.6]
  for (let i = 0; i < bayStations.length - 1; i++) {
    const s0 = bayStations[i]
    const s1 = bayStations[i + 1]
    const flip = i % 2 === 0 ? 1 : -1
    parts.push(
      strutBetween(`左腹斜杆${i + 1}`, boomPt(s0, -hw, -hh * flip), boomPt(s1, -hw, hh * flip), 0.036, 0.036, 'paintRed', 0.008, 8),
      strutBetween(`右腹斜杆${i + 1}`, boomPt(s0, hw, -hh * flip), boomPt(s1, hw, hh * flip), 0.036, 0.036, 'paintRed', 0.008, 8),
      strutBetween(`上腹斜杆${i + 1}`, boomPt(s0, -hw * flip, hh), boomPt(s1, hw * flip, hh), 0.034, 0.034, 'paintWhite', 0.008, 8),
    )
  }

  // 臂头滑轮箱 + 双斜拉钢索 + 垂吊大吊钩
  const tipC = boomPt(boomLen, 0, 0)
  const hookRopeLen = 11.2
  parts.push(
    {
      name: '桁架臂头滑轮箱',
      kind: 'roundedBox',
      params: { width: 1.24, height: 0.72, depth: 0.76, radius: 0.08, segments: 3 },
      pos: [0, round4(tipC[1] - 0.32), round4(tipC[2] + 0.06)],
      material: 'paintRed',
    },
    {
      name: '臂头双联起升滑轮',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.36, radiusBottom: 0.36, height: 0.94, bevel: 0.035, radialSegments: 22, axis: 'x' },
      pos: [0, round4(tipC[1] - 0.34), round4(tipC[2] + 0.18)],
      material: 'wornSteel',
    },
    strutBetween('左侧斜拉变幅钢索', gantryL, boomPt(boomLen, -hw * 0.9, hh * 0.9), 0.03, 0.03, 'wornSteel', 0.005, 8),
    strutBetween('右侧斜拉变幅钢索', gantryR, boomPt(boomLen, hw * 0.9, hh * 0.9), 0.03, 0.03, 'wornSteel', 0.005, 8),
    {
      name: '垂吊钢丝绳左',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.028, radiusBottom: 0.028, height: hookRopeLen, bevel: 0.005, radialSegments: 10, axis: 'y' },
      pos: [-0.14, round4(tipC[1] - hookRopeLen - 0.16), round4(tipC[2] + 0.24)],
      material: 'wornSteel',
    },
    {
      name: '垂吊钢丝绳右',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.028, radiusBottom: 0.028, height: hookRopeLen, bevel: 0.005, radialSegments: 10, axis: 'y' },
      pos: [0.14, round4(tipC[1] - hookRopeLen - 0.16), round4(tipC[2] + 0.24)],
      material: 'wornSteel',
    },
    {
      name: '重型警示滑轮吊钩体',
      kind: 'roundedBox',
      params: { width: 0.58, height: 0.84, depth: 0.34, radius: 0.08, segments: 3 },
      pos: [0, round4(tipC[1] - hookRopeLen - 0.96), round4(tipC[2] + 0.24)],
      material: 'hazardStripe',
    },
    {
      name: '重型锻钢大吊钩',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.095, radiusBottom: 0.055, height: 0.48, bevel: 0.025, radialSegments: 14, axis: 'y' },
      pos: [0, round4(tipC[1] - hookRopeLen - 1.38), round4(tipC[2] + 0.24)],
      rot: [0.35, 0, 0],
      material: 'wornSteel',
    },
  )

  return {
    id: 'crawlerCrane',
    label: '履带起重机',
    category: 'crane',
    categoryLabel: '起重吊装',
    spec: '80t · 12.9×4.7×18.5m',
    description: '80t 级工程红履带吊，配备加长宽体履带、重型双层圆弧配重、后倾 A 型门架、17.4m 四弦管空间桁架主臂与双斜拉钢索。',
    accentColor: '#C72621',
    parts,
  }
}

// ============================================================================
// 8. 塔式起重机（QTZ63 工地标配塔吊）
// ============================================================================
function buildTowerCrane(): EquipmentBlueprint {
  const parts: EquipmentPartSpec[] = []

  // 底部稳固基座 + 4 块基础压重块（底面严格贴 Y=0）
  parts.push(
    {
      name: '塔吊钢筋混凝土基础座',
      kind: 'roundedBox',
      params: { width: 4.4, height: 0.72, depth: 4.4, radius: 0.12, segments: 4 },
      pos: [0, 0, 0],
      material: 'darkChassis',
    },
    {
      name: '基础压重块左前',
      kind: 'roundedBox',
      params: { width: 1.44, height: 0.64, depth: 1.44, radius: 0.08, segments: 3 },
      pos: [-1.24, 0.7, 1.24],
      material: 'paintWhite',
    },
    {
      name: '基础压重块右前',
      kind: 'roundedBox',
      params: { width: 1.44, height: 0.64, depth: 1.44, radius: 0.08, segments: 3 },
      pos: [1.24, 0.7, 1.24],
      material: 'paintWhite',
    },
    {
      name: '基础压重块左后',
      kind: 'roundedBox',
      params: { width: 1.44, height: 0.64, depth: 1.44, radius: 0.08, segments: 3 },
      pos: [-1.24, 0.7, -1.24],
      material: 'paintWhite',
    },
    {
      name: '基础压重块右后',
      kind: 'roundedBox',
      params: { width: 1.44, height: 0.64, depth: 1.44, radius: 0.08, segments: 3 },
      pos: [1.24, 0.7, -1.24],
      material: 'paintWhite',
    },
  )

  // 红白交替分段塔身标准节（4 根通高角弦主柱 + 6 级红白交替水平圈梁与正面/侧面斜撑）
  const mastHalf = 0.76
  const mastTop = 20.5
  const mastCorners: Array<[string, number, number]> = [
    ['塔身左前主弦柱', -mastHalf, mastHalf],
    ['塔身右前主弦柱', mastHalf, mastHalf],
    ['塔身左后主弦柱', -mastHalf, -mastHalf],
    ['塔身右后主弦柱', mastHalf, -mastHalf],
  ]
  for (const [label, mx, mz] of mastCorners) {
    parts.push({
      name: label,
      kind: 'chamferCylinder',
      params: { radiusTop: 0.088, radiusBottom: 0.095, height: 19.86, bevel: 0.02, radialSegments: 14, axis: 'y' },
      pos: [mx, 0.68, mz],
      material: 'paintRed',
    })
  }

  // 6 段红白交替标准节腰环与对角斜撑
  const sectionHeights = [1.2, 4.3, 7.4, 10.5, 13.6, 16.7]
  sectionHeights.forEach((y0, idx) => {
    const isWhite = idx % 2 === 1
    const mat: EquipmentMaterialPreset = isWhite ? 'paintWhite' : 'paintRed'
    const y1 = y0 + 3.1
    const sign = isWhite ? 1 : -1
    parts.push(
      {
        name: `标准节水平环框${idx + 1}`,
        kind: 'roundedBox',
        params: { width: 1.66, height: 0.22, depth: 1.66, radius: 0.04, segments: 3 },
        pos: [0, round4(y0), 0],
        material: mat,
      },
      strutBetween(
        `标准节前斜撑${idx + 1}`,
        [-mastHalf * sign, y0 + 0.1, mastHalf],
        [mastHalf * sign, y1 - 0.1, mastHalf],
        0.045,
        0.045,
        mat,
        0.008,
        8,
      ),
      strutBetween(
        `标准节右斜撑${idx + 1}`,
        [mastHalf, y0 + 0.1, -mastHalf * sign],
        [mastHalf, y1 - 0.1, mastHalf * sign],
        0.045,
        0.045,
        mat,
        0.008,
        8,
      ),
    )
  })

  // 爬升套架 + 回转平台 + 侧挂全景司机室
  const cabPos: Vec3 = [1.74, 20.96, 0.56]
  const cabDef: CabParams = { width: 1.18, height: 1.88, depth: 1.78, roofDepth: 1.34, frontSlope: 0.28 }
  parts.push(
    {
      name: '液压顶升爬升套架',
      kind: 'roundedBox',
      params: { width: 2.16, height: 2.38, depth: 2.16, radius: 0.09, segments: 4 },
      pos: [0, 17.92, 0],
      material: 'paintYellow',
    },
    {
      name: '塔顶回转支承',
      kind: 'chamferCylinder',
      params: { radiusTop: 1.06, radiusBottom: 1.1, height: 0.56, bevel: 0.04, radialSegments: 28, axis: 'y' },
      pos: [0, mastTop - 0.12, 0],
      material: 'darkChassis',
    },
    {
      name: '上回转转台平台',
      kind: 'roundedBox',
      params: { width: 2.1, height: 0.68, depth: 2.36, radius: 0.1, segments: 4 },
      pos: [0, 20.88, 0],
      material: 'paintRed',
    },
    {
      name: '司机室悬挑托架',
      kind: 'roundedBox',
      params: { width: 0.84, height: 0.22, depth: 1.46, radius: 0.04, segments: 3 },
      pos: [1.18, 20.92, 0.54],
      material: 'darkChassis',
    },
    {
      name: '侧挂全景司机室',
      kind: 'cabShell',
      params: { ...cabDef, radius: 0.12, segments: 4 },
      pos: cabPos,
      material: 'paintWhite',
    },
    ...cabWindows('司机室', cabPos, cabDef, true),
    {
      name: '司机室警示顶灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.07, radiusBottom: 0.08, height: 0.16, bevel: 0.025, radialSegments: 16, axis: 'y' },
      pos: [1.74, 22.84, 0.44],
      material: 'beaconAmber',
    },
  )

  // 尖顶塔帽（四棱锥管架 + 航空障碍警示灯）
  const apex: Vec3 = [0, 26.6, 0]
  const capBaseY = 21.52
  parts.push(
    strutBetween('塔帽左前斜腿', [-0.86, capBaseY, 0.86], apex, 0.085, 0.075, 'paintRed'),
    strutBetween('塔帽右前斜腿', [0.86, capBaseY, 0.86], apex, 0.085, 0.075, 'paintRed'),
    strutBetween('塔帽左后斜腿', [-0.86, capBaseY, -0.86], apex, 0.085, 0.075, 'paintRed'),
    strutBetween('塔帽右后斜腿', [0.86, capBaseY, -0.86], apex, 0.085, 0.075, 'paintRed'),
    {
      name: '塔帽顶部滑轮盖帽',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.24, radiusBottom: 0.3, height: 0.42, bevel: 0.04, radialSegments: 18, axis: 'y' },
      pos: [0, 26.42, 0],
      material: 'paintRed',
    },
    {
      name: '塔顶航空警示灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.09, radiusBottom: 0.1, height: 0.24, bevel: 0.03, radialSegments: 16, axis: 'y' },
      pos: [0, 26.82, 0],
      material: 'beaconAmber',
    },
  )

  // 20.5m 水平三角形桁架主起重臂（三根通长圆管弦杆 + 分段红白加强横框）
  const jibRootZ = 0.72
  const jibTipZ = 20.8
  parts.push(
    strutBetween('主臂左下弦杆', [-0.64, 21.66, jibRootZ], [-0.44, 21.66, jibTipZ], 0.078, 0.068, 'paintRed'),
    strutBetween('主臂右下弦杆', [0.64, 21.66, jibRootZ], [0.44, 21.66, jibTipZ], 0.078, 0.068, 'paintRed'),
    strutBetween('主臂顶部主弦杆', [0, 23.08, jibRootZ], [0, 22.46, jibTipZ], 0.082, 0.07, 'paintWhite'),
  )
  const jibFramesZ = [4.6, 8.8, 13.0, 17.2, 20.6]
  jibFramesZ.forEach((fz, idx) => {
    const t = (fz - jibRootZ) / (jibTipZ - jibRootZ)
    const hw = 0.64 + (0.44 - 0.64) * t
    const topY = 23.08 + (22.46 - 23.08) * t
    const mat: EquipmentMaterialPreset = idx % 2 === 0 ? 'paintWhite' : 'paintRed'
    parts.push(
      strutBetween(`主臂三角横撑左${idx + 1}`, [-hw, 21.66, fz], [0, topY, fz], 0.044, 0.044, mat, 0.008, 8),
      strutBetween(`主臂三角横撑右${idx + 1}`, [hw, 21.66, fz], [0, topY, fz], 0.044, 0.044, mat, 0.008, 8),
    )
  })

  // 后平衡臂 + 起升卷扬机 + 多块圆角混凝土配重 + 前后拉杆
  parts.push(
    {
      name: '后平衡臂主梁',
      kind: 'roundedBox',
      params: { width: 1.4, height: 0.44, depth: 8.4, radius: 0.07, segments: 4 },
      pos: [0, 21.48, -4.65],
      material: 'paintRed',
    },
    {
      name: '后起升卷扬机房',
      kind: 'roundedBox',
      params: { width: 1.16, height: 0.86, depth: 1.48, radius: 0.1, segments: 4 },
      pos: [0, 21.9, -3.18],
      material: 'darkChassis',
    },
    {
      name: '平衡配重块1',
      kind: 'roundedBox',
      params: { width: 1.68, height: 1.88, depth: 0.46, radius: 0.08, segments: 3 },
      pos: [0, 21.18, -6.48],
      material: 'paintWhite',
    },
    {
      name: '平衡配重块2',
      kind: 'roundedBox',
      params: { width: 1.68, height: 1.88, depth: 0.46, radius: 0.08, segments: 3 },
      pos: [0, 21.18, -7.06],
      material: 'paintWhite',
    },
    {
      name: '平衡配重块3',
      kind: 'roundedBox',
      params: { width: 1.68, height: 1.88, depth: 0.46, radius: 0.08, segments: 3 },
      pos: [0, 21.18, -7.64],
      material: 'paintWhite',
    },
    {
      name: '平衡配重块4',
      kind: 'roundedBox',
      params: { width: 1.68, height: 1.88, depth: 0.46, radius: 0.08, segments: 3 },
      pos: [0, 21.18, -8.22],
      material: 'paintWhite',
    },
    strutBetween('前起重臂中拉杆', [0, 26.48, 0.14], [0, 22.8, 9.6], 0.036, 0.036, 'wornSteel', 0.006, 8),
    strutBetween('前起重臂远端拉杆', [0, 26.48, 0.14], [0, 22.56, 17.6], 0.036, 0.036, 'wornSteel', 0.006, 8),
    strutBetween('后平衡臂左拉杆', [-0.14, 26.48, -0.14], [-0.58, 21.92, -8.28], 0.042, 0.042, 'wornSteel', 0.006, 8),
    strutBetween('后平衡臂右拉杆', [0.14, 26.48, -0.14], [0.58, 21.92, -8.28], 0.042, 0.042, 'wornSteel', 0.006, 8),
  )

  // 变幅小车 + 垂吊钢丝绳 + 黄黑警示吊钩
  const trolleyZ = 13.8
  const hookDrop = 10.6
  parts.push(
    {
      name: '变幅运行小车',
      kind: 'roundedBox',
      params: { width: 1.34, height: 0.44, depth: 1.16, radius: 0.07, segments: 3 },
      pos: [0, 21.3, trolleyZ],
      material: 'paintYellow',
    },
    {
      name: '塔吊起升钢丝绳左',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.026, radiusBottom: 0.026, height: hookDrop, bevel: 0.005, radialSegments: 10, axis: 'y' },
      pos: [-0.14, round4(21.32 - hookDrop), trolleyZ],
      material: 'wornSteel',
    },
    {
      name: '塔吊起升钢丝绳右',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.026, radiusBottom: 0.026, height: hookDrop, bevel: 0.005, radialSegments: 10, axis: 'y' },
      pos: [0.14, round4(21.32 - hookDrop), trolleyZ],
      material: 'wornSteel',
    },
    {
      name: '塔吊警示滑轮吊钩体',
      kind: 'roundedBox',
      params: { width: 0.48, height: 0.72, depth: 0.28, radius: 0.07, segments: 3 },
      pos: [0, round4(21.32 - hookDrop - 0.68), trolleyZ],
      material: 'hazardStripe',
    },
    {
      name: '塔吊锻钢大吊钩',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.08, radiusBottom: 0.048, height: 0.42, bevel: 0.02, radialSegments: 14, axis: 'y' },
      pos: [0, round4(21.32 - hookDrop - 1.06), trolleyZ],
      rot: [0.35, 0, 0],
      material: 'wornSteel',
    },
  )

  return {
    id: 'towerCrane',
    label: '塔式起重机',
    category: 'crane',
    categoryLabel: '起重吊装',
    spec: 'QTZ63 · 臂长29.6m · 塔高27.1m',
    description: 'QTZ63 工地标配平头/尖顶塔吊，具备混凝土配重基座、红白交替塔身标准节、黄色爬升套架、侧挂全景司机室、20.5m 三角桁架主臂与变幅吊钩。',
    accentColor: '#C72621',
    parts,
  }
}

/** 土方机械（4 种）与起重吊装机械（4 种）施工机械蓝图集合 */
export const EARTHMOVING_AND_CRANE_BLUEPRINTS: readonly EquipmentBlueprint[] = [
  buildExcavator(),
  buildWheelLoader(),
  buildBulldozer(),
  buildMotorGrader(),
  buildMobileCrane(),
  buildBoomTruck(),
  buildCrawlerCrane(),
  buildTowerCrane(),
] as const
