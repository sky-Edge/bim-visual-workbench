/**
 * 混凝土机械（2）+ 桩工基础（2）+ 路面压实（2）+ 运输高空现场（5）= 11 种施工机械蓝图。
 *
 * 统一坐标约定：
 * - +Z 为车头 / 作业主方向，+Y 向上，底面最低点严格贴地（minY = 0），原点在底面水平中心附近。
 * - 全程采用 10 种圆润参数化机械部件（零直角 box），并严格使用 18 种标准 PBR 材质预设。
 */

import type { EquipmentBlueprint, EquipmentMaterialPreset, EquipmentPartSpec } from './types.js'

type Vec3 = [number, number, number]

const round4 = (n: number): number => Math.round(n * 10000) / 10000

/**
 * 在同一坐标拼装一对鼓包工程轮胎与内凹钢制轮毂（轴沿 X，底面贴 Y = 0）。
 */
function wheelParts(
  prefix: string,
  x: number,
  z: number,
  outerRadius: number,
  width: number,
  rimRadius: number,
  radialSegments = 28,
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
 * 按桥距批量生成左右对称车轮（含轮胎 + 轮毂）。
 */
function axleWheels(
  axleName: string,
  halfTrack: number,
  z: number,
  outerRadius: number,
  width: number,
  rimRadius: number,
): EquipmentPartSpec[] {
  return [
    ...wheelParts(`${axleName}左`, -halfTrack, z, outerRadius, width, rimRadius),
    ...wheelParts(`${axleName}右`, halfTrack, z, outerRadius, width, rimRadius),
  ]
}

/**
 * 精确连接两点 A -> B 的端面倒圆圆柱（油缸 / 斜撑 / 支柱，XYZ 欧拉序精确对齐）。
 */
function strutBetween(
  name: string,
  a: Vec3,
  b: Vec3,
  radiusBottom: number,
  radiusTop: number,
  material: EquipmentMaterialPreset,
  bevel = 0.02,
  radialSegments = 18,
): EquipmentPartSpec {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const dz = b[2] - a[2]
  const len = Math.max(0.05, Math.hypot(dx, dy, dz))
  const ux = Math.max(-1, Math.min(1, dx / len))
  const rz = -Math.asin(ux)
  const rx = Math.atan2(dz, dy)
  return {
    name,
    kind: 'chamferCylinder',
    params: {
      radiusTop,
      radiusBottom,
      height: round4(len),
      bevel: Math.min(bevel, Math.min(radiusTop, radiusBottom) * 0.45, len * 0.15),
      radialSegments,
      axis: 'y',
    },
    pos: [round4(a[0]), round4(a[1]), round4(a[2])],
    rot: [round4(rx), 0, round4(rz)],
    material,
  }
}

/**
 * 在 YZ 平面内沿两点 A -> B 生成两段式伸缩液压油缸（外缸筒 + 镀铬活塞杆，重叠无缝衔接）。
 */
function hydraulicCylinder(
  prefix: string,
  a: Vec3,
  b: Vec3,
  barrelRadius: number,
  rodRadius: number,
  barrelMaterial: EquipmentMaterialPreset = 'darkChassis',
): EquipmentPartSpec[] {
  const midBarrel: Vec3 = [
    a[0] + (b[0] - a[0]) * 0.58,
    a[1] + (b[1] - a[1]) * 0.58,
    a[2] + (b[2] - a[2]) * 0.58,
  ]
  const startRod: Vec3 = [
    a[0] + (b[0] - a[0]) * 0.48,
    a[1] + (b[1] - a[1]) * 0.48,
    a[2] + (b[2] - a[2]) * 0.48,
  ]
  return [
    strutBetween(`${prefix}缸筒`, a, midBarrel, barrelRadius, barrelRadius, barrelMaterial, 0.025, 18),
    strutBetween(`${prefix}活塞杆`, startRod, b, rodRadius, rodRadius, 'chromePiston', 0.015, 16),
  ]
}

/**
 * 绕根部中心铰点 pivot 俯仰定位一根直线 taperedBoom（arch = 0），并返回其精确端头中心坐标。
 * rx < 0 表示前端（+Z）向上抬升，rx > 0 表示前端向下俯倾。
 */
function boomFromPivot(
  name: string,
  pivot: Vec3,
  rx: number,
  length: number,
  rootWidth: number,
  rootHeight: number,
  tipWidth: number,
  tipHeight: number,
  radius: number,
  material: EquipmentMaterialPreset,
): { part: EquipmentPartSpec; tip: Vec3 } {
  const cy = Math.max(rootHeight, tipHeight) / 2
  const cosR = Math.cos(rx)
  const sinR = Math.sin(rx)
  const pos: Vec3 = [
    round4(pivot[0]),
    round4(pivot[1] - cy * cosR),
    round4(pivot[2] - cy * sinR),
  ]
  const tip: Vec3 = [
    round4(pivot[0]),
    round4(pivot[1] - length * sinR),
    round4(pivot[2] + length * cosR),
  ]
  return {
    part: {
      name,
      kind: 'taperedBoom',
      params: { length, rootWidth, rootHeight, tipWidth, tipHeight, radius, arch: 0 },
      pos,
      rot: [round4(rx), 0, 0],
      material,
    },
    tip,
  }
}

// ============================================================================
// 1. 混凝土搅拌运输车（concreteMixer）
// ============================================================================
function buildConcreteMixer(): EquipmentBlueprint {
  const parts: EquipmentPartSpec[] = [
    // 4 桥 8 套工程轮胎 + 钢轮毂（底面严格贴 Y = 0）
    ...axleWheels('一桥', 1.02, 3.35, 0.54, 0.34, 0.29),
    ...axleWheels('二桥', 1.02, 1.95, 0.54, 0.34, 0.29),
    ...axleWheels('三桥', 1.02, -1.75, 0.54, 0.46, 0.29),
    ...axleWheels('四桥', 1.02, -3.1, 0.54, 0.46, 0.29),

    // 重卡主车架、副车架与前圆润保险杠
    {
      name: '重卡主车架大梁',
      kind: 'roundedBox',
      params: { width: 1.56, height: 0.34, depth: 8.3, radius: 0.08, segments: 4 },
      pos: [0, 0.88, -0.05],
      material: 'darkChassis',
    },
    {
      name: '搅拌罐深灰副车架',
      kind: 'roundedBox',
      params: { width: 1.38, height: 0.24, depth: 5.8, radius: 0.07, segments: 4 },
      pos: [0, 1.18, -1.25],
      material: 'darkChassis',
    },
    {
      name: '前圆润保险杠',
      kind: 'roundedBox',
      params: { width: 2.46, height: 0.44, depth: 0.44, radius: 0.14, segments: 4 },
      pos: [0, 0.54, 4.42],
      material: 'paintWhite',
    },

    // 流线白色重卡车头（curvedHood + cabShell + 格栅 + 车窗）
    {
      name: '重卡流线车头下围',
      kind: 'curvedHood',
      params: { width: 2.42, height: 1.18, depth: 2.25, noseDrop: 0.16, radius: 0.18, segments: 4 },
      pos: [0, 1.02, 3.35],
      material: 'paintWhite',
    },
    {
      name: '重卡驾驶室上舱',
      kind: 'cabShell',
      params: {
        width: 2.34,
        height: 1.32,
        depth: 2.1,
        roofDepth: 1.48,
        frontSlope: 0.36,
        radius: 0.18,
        segments: 4,
      },
      pos: [0, 2.06, 3.24],
      material: 'paintWhite',
    },
    {
      name: '前散热进气格栅',
      kind: 'roundedBox',
      params: { width: 1.72, height: 0.6, depth: 0.16, radius: 0.05, segments: 3 },
      pos: [0, 1.3, 4.44],
      material: 'engineGrille',
    },
    {
      name: '前全景挡风玻璃',
      kind: 'roundedBox',
      params: { width: 2.08, height: 0.86, depth: 0.14, radius: 0.05, segments: 3 },
      pos: [0, 2.5, 4.1],
      rot: [-0.26, 0, 0],
      material: 'cabGlass',
    },
    {
      name: '驾驶室两侧车窗',
      kind: 'roundedBox',
      params: { width: 2.38, height: 0.66, depth: 1.18, radius: 0.06, segments: 3 },
      pos: [0, 2.46, 3.28],
      material: 'cabGlass',
    },

    // 倾斜 12°（0.21 rad）红白螺旋大滚筒 + 驱动座 + 托轮架 + 水箱 + 料斗 + 溜槽
    {
      name: '红白螺旋搅拌滚筒',
      kind: 'mixerDrum',
      params: { length: 5.5, maxRadius: 1.14, frontRadius: 0.64, rearRadius: 0.54, radialSegments: 32 },
      pos: [0, 1.36, -0.92],
      rot: [0.21, 0, 0],
      material: 'mixerSpiral',
    },
    {
      name: '前减速驱动支架座',
      kind: 'roundedBox',
      params: { width: 1.18, height: 1.38, depth: 0.74, radius: 0.14, segments: 4 },
      pos: [0, 1.28, 1.86],
      material: 'darkChassis',
    },
    {
      name: '后双托轮龙门支架',
      kind: 'roundedBox',
      params: { width: 1.74, height: 1.66, depth: 0.54, radius: 0.1, segments: 4 },
      pos: [0, 1.28, -3.52],
      material: 'darkChassis',
    },
    {
      name: '顶部圆柱气压水箱',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.34, radiusBottom: 0.34, height: 1.78, bevel: 0.08, radialSegments: 24, axis: 'x' },
      pos: [0, 2.66, 1.72],
      material: 'paintWhite',
    },
    {
      name: '尾部高位加料斗',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.52, radiusBottom: 0.24, height: 0.68, bevel: 0.05, radialSegments: 24, axis: 'y' },
      pos: [0, 3.2, -3.86],
      material: 'wornSteel',
    },
    {
      name: '尾部斜置卸料溜槽',
      kind: 'taperedBoom',
      params: {
        length: 1.48,
        rootWidth: 0.38,
        rootHeight: 0.22,
        tipWidth: 0.26,
        tipHeight: 0.16,
        radius: 0.05,
        arch: 0,
      },
      pos: [0, 2.36, -3.55],
      rot: [-0.42, Math.PI, 0],
      material: 'wornSteel',
    },
    {
      name: '尾部检修踏板平台',
      kind: 'roundedBox',
      params: { width: 2.3, height: 0.2, depth: 0.72, radius: 0.06, segments: 3 },
      pos: [0, 1.16, -3.96],
      material: 'darkChassis',
    },

    // 侧面圆管警示防护栏、油箱、尾防撞栏与车顶警示灯
    {
      name: '左侧安全防护反光栏',
      kind: 'roundedBox',
      params: { width: 0.1, height: 0.34, depth: 2.65, radius: 0.04, segments: 3 },
      pos: [-1.18, 0.58, 0.08],
      material: 'hazardStripe',
    },
    {
      name: '右侧安全防护反光栏',
      kind: 'roundedBox',
      params: { width: 0.1, height: 0.34, depth: 2.65, radius: 0.04, segments: 3 },
      pos: [1.18, 0.58, 0.08],
      material: 'hazardStripe',
    },
    {
      name: '车侧圆柱液压油箱',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.25, radiusBottom: 0.25, height: 1.15, bevel: 0.06, radialSegments: 20, axis: 'z' },
      pos: [0.92, 0.6, 0.25],
      material: 'darkChassis',
    },
    {
      name: '尾部黄黑警示防撞栏',
      kind: 'roundedBox',
      params: { width: 2.32, height: 0.28, depth: 0.22, radius: 0.06, segments: 3 },
      pos: [0, 0.8, -4.16],
      material: 'hazardStripe',
    },
    {
      name: '车顶工程警示灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.1, radiusBottom: 0.13, height: 0.18, bevel: 0.04, radialSegments: 18, axis: 'y' },
      pos: [0, 3.36, 3.4],
      material: 'beaconAmber',
    },
  ]

  return {
    id: 'concreteMixer',
    label: '混凝土搅拌运输车',
    category: 'concrete',
    categoryLabel: '混凝土机械',
    spec: '12m³ · 9.6×2.5×3.9m',
    description: '12 方四桥重型混凝土搅拌罐车，倾斜 12° 红白螺旋双锥滚筒配流线重卡车头与高位加料溜槽。',
    accentColor: '#d9382e',
    parts,
  }
}

// ============================================================================
// 2. 混凝土臂架泵车（concretePump）
// ============================================================================
function buildConcretePump(): EquipmentBlueprint {
  // 4 节 M/拱形折叠臂架精确运动学串联
  const turretPivot: Vec3 = [0, 2.64, 1.55]
  const b1 = boomFromPivot('一节主泵臂', turretPivot, -1.94, 5.9, 0.62, 0.72, 0.48, 0.56, 0.09, 'paintGreen')
  const b2 = boomFromPivot('二节折展泵臂', b1.tip, -0.48, 5.3, 0.48, 0.54, 0.36, 0.42, 0.07, 'paintGreen')
  const b3 = boomFromPivot('三节水平泵臂', b2.tip, 0.38, 4.7, 0.36, 0.4, 0.26, 0.3, 0.06, 'paintWhite')
  const b4 = boomFromPivot('四节末端布料臂', b3.tip, 1.08, 4.1, 0.26, 0.3, 0.18, 0.2, 0.05, 'paintGreen')

  const hoseLen = 3.55
  const hoseBottomY = Math.max(0.25, round4(b4.tip[1] - hoseLen))

  // 前后 4 组展开支腿梁（起点位于车架侧，终点直达支腿油缸顶）
  const outriggerBeams: EquipmentPartSpec[] = [
    strutBetween('前左展开支腿臂', [-0.95, 1.12, 2.05], [-3.45, 1.12, 3.25], 0.17, 0.15, 'hazardStripe', 0.04, 16),
    strutBetween('前右展开支腿臂', [0.95, 1.12, 2.05], [3.45, 1.12, 3.25], 0.17, 0.15, 'hazardStripe', 0.04, 16),
    strutBetween('后左展开支腿臂', [-0.95, 1.12, -2.55], [-3.25, 1.12, -3.55], 0.16, 0.14, 'hazardStripe', 0.04, 16),
    strutBetween('后右展开支腿臂', [0.95, 1.12, -2.55], [3.25, 1.12, -3.55], 0.16, 0.14, 'hazardStripe', 0.04, 16),
  ]

  // 4 支腿竖直液压顶 + 宽体接地垫盘（底面严格贴 Y = 0）
  const outriggerJacks: EquipmentPartSpec[] = [
    {
      name: '前左支腿接地垫盘',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.16, radiusBottom: 0.44, height: 1.24, bevel: 0.05, radialSegments: 22, axis: 'y' },
      pos: [-3.45, 0, 3.25],
      material: 'darkChassis',
    },
    {
      name: '前右支腿接地垫盘',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.16, radiusBottom: 0.44, height: 1.24, bevel: 0.05, radialSegments: 22, axis: 'y' },
      pos: [3.45, 0, 3.25],
      material: 'darkChassis',
    },
    {
      name: '后左支腿接地垫盘',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.16, radiusBottom: 0.42, height: 1.24, bevel: 0.05, radialSegments: 22, axis: 'y' },
      pos: [-3.25, 0, -3.55],
      material: 'darkChassis',
    },
    {
      name: '后右支腿接地垫盘',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.16, radiusBottom: 0.42, height: 1.24, bevel: 0.05, radialSegments: 22, axis: 'y' },
      pos: [3.25, 0, -3.55],
      material: 'darkChassis',
    },
  ]

  const parts: EquipmentPartSpec[] = [
    // 4 桥 8 套轮胎 + 轮毂（Y = 0）
    ...axleWheels('一桥', 1.04, 4.05, 0.54, 0.34, 0.29),
    ...axleWheels('二桥', 1.04, 2.65, 0.54, 0.34, 0.29),
    ...axleWheels('三桥', 1.04, -1.95, 0.54, 0.46, 0.29),
    ...axleWheels('四桥', 1.04, -3.35, 0.54, 0.46, 0.29),

    // 中联极光绿泵车底盘走台与平头流线重卡驾驶室
    {
      name: '极光绿泵车走台车架',
      kind: 'roundedBox',
      params: { width: 2.42, height: 0.54, depth: 9.7, radius: 0.12, segments: 4 },
      pos: [0, 0.9, 0.05],
      material: 'paintGreen',
    },
    {
      name: '重卡流线驾驶室',
      kind: 'cabShell',
      params: {
        width: 2.42,
        height: 2.28,
        depth: 2.24,
        roofDepth: 1.58,
        frontSlope: 0.36,
        radius: 0.2,
        segments: 4,
      },
      pos: [0, 1.02, 4.18],
      material: 'paintWhite',
    },
    {
      name: '重卡散热前格栅',
      kind: 'roundedBox',
      params: { width: 1.76, height: 0.62, depth: 0.16, radius: 0.05, segments: 3 },
      pos: [0, 1.26, 5.26],
      material: 'engineGrille',
    },
    {
      name: '驾驶室全景前挡风玻璃',
      kind: 'roundedBox',
      params: { width: 2.12, height: 0.94, depth: 0.16, radius: 0.05, segments: 3 },
      pos: [0, 2.26, 5.06],
      rot: [-0.23, 0, 0],
      material: 'cabGlass',
    },

    // 尾部耐磨钢大型混凝土受料斗 + 回转塔座
    {
      name: '尾部大型混凝土受料斗',
      kind: 'roundedBox',
      params: { width: 1.82, height: 0.96, depth: 1.28, radius: 0.16, segments: 4 },
      pos: [0, 0.88, -4.92],
      material: 'wornSteel',
    },
    {
      name: '回转臂架塔座',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.76, radiusBottom: 0.94, height: 1.36, bevel: 0.12, radialSegments: 28, axis: 'y' },
      pos: [0, 1.38, 1.55],
      material: 'paintGreen',
    },

    ...outriggerBeams,
    ...outriggerJacks,

    // 4 节 M/拱形臂架 + 变幅镀铬油缸 + 末端垂挂橡胶软管
    b1.part,
    b2.part,
    b3.part,
    b4.part,
    strutBetween('主臂变幅镀铬油缸', [0, 1.92, 0.88], [0, 5.42, 0.48], 0.12, 0.095, 'chromePiston', 0.02, 18),
    {
      name: '末端垂挂橡胶布料软管',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.085, radiusBottom: 0.095, height: hoseLen, bevel: 0.03, radialSegments: 16, axis: 'y' },
      pos: [b4.tip[0], hoseBottomY, b4.tip[2]],
      material: 'tireRubber',
    },
  ]

  return {
    id: 'concretePump',
    label: '混凝土臂架泵车',
    category: 'concrete',
    categoryLabel: '混凝土机械',
    spec: '56m · 16.1×7.8×10.8m',
    description: '56 米级四桥极光绿臂架泵车，四组黄黑支腿全展接地，4 节圆角泵臂呈 M 拱形高空布料姿态。',
    accentColor: '#8ec623',
    parts,
  }
}

// ============================================================================
// 3. 旋挖钻机（rotaryDrill）
// ============================================================================
function buildRotaryDrill(): EquipmentBlueprint {
  // 高耸垂直主桅杆（+Z 朝上通过 rx = -π/2 竖立）
  const mast = boomFromPivot('主垂直钢桅杆', [0, 1.25, 2.42], -Math.PI / 2, 14.8, 0.78, 0.72, 0.54, 0.52, 0.09, 'paintYellow')
  // 平行四边形变幅动臂支架
  const luffArm = boomFromPivot('变幅平行四边形支架', [0, 1.95, 0.82], -0.78, 2.38, 0.92, 0.64, 0.62, 0.5, 0.08, 'paintYellow')

  const parts: EquipmentPartSpec[] = [
    // 加长宽体履带底盘（底面严格贴 Y = 0）
    {
      name: '左加长宽体履带',
      kind: 'crawlerTrack',
      params: { length: 5.4, width: 0.78, height: 1.05, bevel: 0.08, segments: 18 },
      pos: [-1.38, 0, -0.3],
      material: 'crawlerTrack',
    },
    {
      name: '右加长宽体履带',
      kind: 'crawlerTrack',
      params: { length: 5.4, width: 0.78, height: 1.05, bevel: 0.08, segments: 18 },
      pos: [1.38, 0, -0.3],
      material: 'crawlerTrack',
    },
    {
      name: '履带中央H型车架',
      kind: 'roundedBox',
      params: { width: 2.35, height: 0.56, depth: 3.1, radius: 0.1, segments: 4 },
      pos: [0, 0.52, -0.3],
      material: 'darkChassis',
    },
    {
      name: '回转支承转盘',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.98, radiusBottom: 1.02, height: 0.34, bevel: 0.05, radialSegments: 28, axis: 'y' },
      pos: [0, 1.02, -0.3],
      material: 'darkChassis',
    },
    {
      name: '上车回转平台底座',
      kind: 'roundedBox',
      params: { width: 2.86, height: 0.44, depth: 4.5, radius: 0.12, segments: 4 },
      pos: [0, 1.32, -0.55],
      material: 'darkChassis',
    },

    // 流线烤漆黄主机房 + 百叶散热网 + 圆弧大配重 + 全景驾驶室
    {
      name: '流线圆润主机罩',
      kind: 'curvedHood',
      params: { width: 2.72, height: 1.48, depth: 3.45, noseDrop: 0.24, radius: 0.2, segments: 4 },
      pos: [0, 1.72, -1.05],
      rot: [0, Math.PI, 0],
      material: 'paintYellow',
    },
    {
      name: '左侧发动机散热百叶',
      kind: 'roundedBox',
      params: { width: 0.08, height: 0.82, depth: 1.65, radius: 0.03, segments: 3 },
      pos: [-1.35, 2.02, -1.35],
      material: 'engineGrille',
    },
    {
      name: '右侧发动机散热百叶',
      kind: 'roundedBox',
      params: { width: 0.08, height: 0.82, depth: 1.65, radius: 0.03, segments: 3 },
      pos: [1.35, 2.02, -1.35],
      material: 'engineGrille',
    },
    {
      name: '尾部大圆弧铸铁配重',
      kind: 'curvedCounterweight',
      params: { width: 2.82, height: 1.36, depth: 1.25, curveBulge: 0.52, bevel: 0.12, segments: 20 },
      pos: [0, 1.48, -3.15],
      material: 'darkChassis',
    },
    {
      name: '配重尾部警示反光条',
      kind: 'roundedBox',
      params: { width: 2.05, height: 0.22, depth: 0.14, radius: 0.05, segments: 3 },
      pos: [0, 1.74, -3.72],
      material: 'hazardStripe',
    },
    {
      name: '旋挖驾驶室壳体',
      kind: 'cabShell',
      params: {
        width: 1.08,
        height: 1.78,
        depth: 1.95,
        roofDepth: 1.35,
        frontSlope: 0.36,
        radius: 0.14,
        segments: 4,
      },
      pos: [-0.88, 1.72, 0.68],
      material: 'paintYellow',
    },
    {
      name: '驾驶室前风挡玻璃',
      kind: 'roundedBox',
      params: { width: 0.88, height: 1.04, depth: 0.12, radius: 0.04, segments: 3 },
      pos: [-0.88, 2.52, 1.48],
      rot: [-0.26, 0, 0],
      material: 'cabGlass',
    },
    {
      name: '驾驶室侧面全景窗',
      kind: 'roundedBox',
      params: { width: 1.12, height: 0.86, depth: 1.16, radius: 0.05, segments: 3 },
      pos: [-0.88, 2.48, 0.66],
      material: 'cabGlass',
    },

    // 变幅支架 + 双斜撑大行程液压变幅油缸 + 14.8m 垂直主桅杆
    luffArm.part,
    ...hydraulicCylinder('左桅杆变幅油缸', [-0.62, 1.82, 0.18], [-0.46, 6.35, 2.38], 0.13, 0.095),
    ...hydraulicCylinder('右桅杆变幅油缸', [0.62, 1.82, 0.18], [0.46, 6.35, 2.38], 0.13, 0.095),
    mast.part,

    // 动力头滑架、伸缩钻杆、底部螺旋钻斗、猫头滑轮与警示灯
    {
      name: '大扭矩动力头滑架',
      kind: 'roundedBox',
      params: { width: 1.24, height: 1.42, depth: 1.34, radius: 0.16, segments: 4 },
      pos: [0, 4.45, 2.86],
      material: 'paintYellow',
    },
    {
      name: '动力头下减速套筒',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.46, radiusBottom: 0.36, height: 0.72, bevel: 0.06, radialSegments: 24, axis: 'y' },
      pos: [0, 3.82, 3.05],
      material: 'darkChassis',
    },
    {
      name: '摩阻式伸缩镀铬钻杆',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.14, radiusBottom: 0.16, height: 12.7, bevel: 0.03, radialSegments: 20, axis: 'y' },
      pos: [0, 2.25, 3.05],
      material: 'chromePiston',
    },
    {
      name: '底部耐磨钢螺旋钻斗',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.56, radiusBottom: 0.5, height: 2.0, bevel: 0.06, radialSegments: 24, axis: 'y' },
      pos: [0, 0.34, 3.05],
      material: 'wornSteel',
    },
    {
      name: '螺旋钻斗底部先导锥头',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.48, radiusBottom: 0.12, height: 0.38, bevel: 0.03, radialSegments: 20, axis: 'y' },
      pos: [0, 0.0, 3.05],
      material: 'wornSteel',
    },
    {
      name: '顶部猫头滑轮架',
      kind: 'roundedBox',
      params: { width: 0.84, height: 0.64, depth: 1.42, radius: 0.1, segments: 4 },
      pos: [0, 15.9, 2.74],
      material: 'paintRed',
    },
    {
      name: '顶部双主卷扬滑轮',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.38, radiusBottom: 0.38, height: 0.46, bevel: 0.05, radialSegments: 24, axis: 'x' },
      pos: [0, 15.86, 3.05],
      material: 'wheelRim',
    },
    {
      name: '桅杆顶部警示灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.11, radiusBottom: 0.14, height: 0.22, bevel: 0.04, radialSegments: 18, axis: 'y' },
      pos: [0, 16.52, 2.42],
      material: 'beaconAmber',
    },
    {
      name: '主机竖向镀铬排气管',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.08, radiusBottom: 0.095, height: 0.92, bevel: 0.02, radialSegments: 16, axis: 'y' },
      pos: [0.92, 3.02, -2.02],
      material: 'chromePiston',
    },
  ]

  return {
    id: 'rotaryDrill',
    label: '旋挖钻机',
    category: 'piling',
    categoryLabel: '桩工基础',
    spec: 'XR280 · 7.4×3.5×16.7m',
    description: 'XR280 级大型履带旋挖钻机，配备 15m 垂直主桅杆、双斜撑变幅油缸、大扭矩动力头与耐磨钢螺旋钻斗。',
    accentColor: '#edb51c',
    parts,
  }
}

// ============================================================================
// 4. 履带液压打桩机（pileDriver）
// ============================================================================
function buildPileDriver(): EquipmentBlueprint {
  const leftLeader = boomFromPivot('左立柱导向架', [-0.52, 0.95, 2.38], -Math.PI / 2, 14.4, 0.28, 0.34, 0.24, 0.28, 0.05, 'paintRed')
  const rightLeader = boomFromPivot('右立柱导向架', [0.52, 0.95, 2.38], -Math.PI / 2, 14.4, 0.28, 0.34, 0.24, 0.28, 0.05, 'paintRed')

  const parts: EquipmentPartSpec[] = [
    // 宽体履带与上车底盘（Y = 0）
    {
      name: '左宽体履带总成',
      kind: 'crawlerTrack',
      params: { length: 5.2, width: 0.76, height: 1.02, bevel: 0.08, segments: 18 },
      pos: [-1.42, 0, -0.35],
      material: 'crawlerTrack',
    },
    {
      name: '右宽体履带总成',
      kind: 'crawlerTrack',
      params: { length: 5.2, width: 0.76, height: 1.02, bevel: 0.08, segments: 18 },
      pos: [1.42, 0, -0.35],
      material: 'crawlerTrack',
    },
    {
      name: '底盘中央车架',
      kind: 'roundedBox',
      params: { width: 2.42, height: 0.54, depth: 3.0, radius: 0.1, segments: 4 },
      pos: [0, 0.5, -0.35],
      material: 'darkChassis',
    },
    {
      name: '回转支承环',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.96, radiusBottom: 1.0, height: 0.32, bevel: 0.05, radialSegments: 28, axis: 'y' },
      pos: [0, 1.0, -0.35],
      material: 'darkChassis',
    },
    {
      name: '回转主机大平台',
      kind: 'roundedBox',
      params: { width: 2.84, height: 0.42, depth: 4.4, radius: 0.12, segments: 4 },
      pos: [0, 1.3, -0.55],
      material: 'darkChassis',
    },

    // 工程红圆润主机罩 + 配重 + 驾驶室
    {
      name: '工程红流线主机罩',
      kind: 'curvedHood',
      params: { width: 2.68, height: 1.42, depth: 3.25, noseDrop: 0.22, radius: 0.2, segments: 4 },
      pos: [0, 1.68, -1.05],
      rot: [0, Math.PI, 0],
      material: 'paintRed',
    },
    {
      name: '左侧动力舱散热网',
      kind: 'roundedBox',
      params: { width: 0.08, height: 0.78, depth: 1.56, radius: 0.03, segments: 3 },
      pos: [-1.34, 1.98, -1.3],
      material: 'engineGrille',
    },
    {
      name: '右侧动力舱散热网',
      kind: 'roundedBox',
      params: { width: 0.08, height: 0.78, depth: 1.56, radius: 0.03, segments: 3 },
      pos: [1.34, 1.98, -1.3],
      material: 'engineGrille',
    },
    {
      name: '圆弧重型后配重',
      kind: 'curvedCounterweight',
      params: { width: 2.8, height: 1.38, depth: 1.25, curveBulge: 0.5, bevel: 0.12, segments: 20 },
      pos: [0, 1.46, -3.12],
      material: 'darkChassis',
    },
    {
      name: '打桩机全景驾驶室',
      kind: 'cabShell',
      params: {
        width: 1.06,
        height: 1.76,
        depth: 1.9,
        roofDepth: 1.32,
        frontSlope: 0.35,
        radius: 0.14,
        segments: 4,
      },
      pos: [-0.88, 1.68, 0.65],
      material: 'paintRed',
    },
    {
      name: '驾驶室前挡风玻璃',
      kind: 'roundedBox',
      params: { width: 0.86, height: 1.02, depth: 0.12, radius: 0.04, segments: 3 },
      pos: [-0.88, 2.48, 1.43],
      rot: [-0.26, 0, 0],
      material: 'cabGlass',
    },
    {
      name: '驾驶室侧窗玻璃',
      kind: 'roundedBox',
      params: { width: 1.1, height: 0.84, depth: 1.12, radius: 0.05, segments: 3 },
      pos: [-0.88, 2.44, 0.64],
      material: 'cabGlass',
    },

    // 双立柱导向立架 + 横向联系梁 + 前推架 + 斜撑调节油缸 + 顶部滑轮组
    leftLeader.part,
    rightLeader.part,
    {
      name: '立架下部联系横梁',
      kind: 'roundedBox',
      params: { width: 1.36, height: 0.28, depth: 0.38, radius: 0.05, segments: 3 },
      pos: [0, 1.18, 2.38],
      material: 'darkChassis',
    },
    {
      name: '立架中部联系横梁',
      kind: 'roundedBox',
      params: { width: 1.32, height: 0.28, depth: 0.36, radius: 0.05, segments: 3 },
      pos: [0, 7.55, 2.38],
      material: 'darkChassis',
    },
    {
      name: '立架顶部联系横梁',
      kind: 'roundedBox',
      params: { width: 1.3, height: 0.32, depth: 0.42, radius: 0.06, segments: 3 },
      pos: [0, 14.95, 2.38],
      material: 'darkChassis',
    },
    {
      name: '下推水平支撑架',
      kind: 'roundedBox',
      params: { width: 1.42, height: 0.36, depth: 1.75, radius: 0.08, segments: 3 },
      pos: [0, 1.3, 1.62],
      material: 'darkChassis',
    },
    ...hydraulicCylinder('左斜撑调角油缸', [-0.66, 2.25, -0.15], [-0.52, 7.62, 2.38], 0.12, 0.085),
    ...hydraulicCylinder('右斜撑调角油缸', [0.66, 2.25, -0.15], [0.52, 7.62, 2.38], 0.12, 0.085),
    {
      name: '立架顶部滑轮组',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.42, radiusBottom: 0.42, height: 1.24, bevel: 0.06, radialSegments: 24, axis: 'x' },
      pos: [0, 15.12, 2.56],
      material: 'wheelRim',
    },
    {
      name: '立架顶端警示灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.11, radiusBottom: 0.14, height: 0.22, bevel: 0.04, radialSegments: 18, axis: 'y' },
      pos: [0, 15.94, 2.38],
      material: 'beaconAmber',
    },

    // 重型圆柱液压冲击锤 + 安全警示环 + 桩帽 + 待打管桩
    {
      name: '重型液压冲击桩锤',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.44, radiusBottom: 0.46, height: 3.1, bevel: 0.08, radialSegments: 28, axis: 'y' },
      pos: [0, 5.2, 2.62],
      material: 'paintOrange',
    },
    {
      name: '桩锤安全警示标识环',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.5, radiusBottom: 0.5, height: 0.54, bevel: 0.04, radialSegments: 28, axis: 'y' },
      pos: [0, 5.42, 2.62],
      material: 'hazardStripe',
    },
    {
      name: '替打静压桩帽',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.48, radiusBottom: 0.52, height: 0.72, bevel: 0.06, radialSegments: 24, axis: 'y' },
      pos: [0, 4.46, 2.62],
      material: 'wornSteel',
    },
    {
      name: '待打入高强管桩',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.27, radiusBottom: 0.28, height: 4.5, bevel: 0.03, radialSegments: 24, axis: 'y' },
      pos: [0, 0.0, 2.62],
      material: 'wornSteel',
    },
  ]

  return {
    id: 'pileDriver',
    label: '履带液压打桩机',
    category: 'piling',
    categoryLabel: '桩工基础',
    spec: 'D100 · 6.9×3.6×16.2m',
    description: '高耸双立柱导向架履带液压打桩机，配斜撑调节液压缸、重型圆柱液压冲击锤与高强管桩桩帽。',
    accentColor: '#c72621',
    parts,
  }
}

// ============================================================================
// 5. 单钢轮振动压路机（roadRoller）
// ============================================================================
function buildRoadRoller(): EquipmentBlueprint {
  const parts: EquipmentPartSpec[] = [
    // 前部超大直径实心钢质振动碾压轮（底面严格贴 Y = 0）
    {
      name: '前部大直径振动钢轮',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.78, radiusBottom: 0.78, height: 2.14, bevel: 0.08, radialSegments: 36, axis: 'x' },
      pos: [0, 0, 1.98],
      material: 'wheelRim',
    },
    {
      name: '钢轮两端激振马达轴头',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.42, radiusBottom: 0.42, height: 2.34, bevel: 0.06, radialSegments: 24, axis: 'x' },
      pos: [0, 0.36, 1.98],
      material: 'wornSteel',
    },
    {
      name: '左龙门钢轮支架臂',
      kind: 'roundedBox',
      params: { width: 0.18, height: 0.92, depth: 1.88, radius: 0.06, segments: 4 },
      pos: [-1.17, 0.56, 1.62],
      material: 'paintOrange',
    },
    {
      name: '右龙门钢轮支架臂',
      kind: 'roundedBox',
      params: { width: 0.18, height: 0.92, depth: 1.88, radius: 0.06, segments: 4 },
      pos: [1.17, 0.56, 1.62],
      material: 'paintOrange',
    },
    {
      name: '前防撞刮泥横梁',
      kind: 'roundedBox',
      params: { width: 2.48, height: 0.34, depth: 0.42, radius: 0.1, segments: 4 },
      pos: [0, 1.24, 2.74],
      material: 'paintOrange',
    },
    {
      name: '钢轮后刮泥横梁',
      kind: 'roundedBox',
      params: { width: 2.46, height: 0.38, depth: 0.46, radius: 0.1, segments: 4 },
      pos: [0, 1.26, 0.86],
      material: 'paintOrange',
    },
    {
      name: '钢轮顶部弧形防溅罩',
      kind: 'roundedBox',
      params: { width: 2.26, height: 0.18, depth: 1.12, radius: 0.07, segments: 4 },
      pos: [0, 1.58, 1.98],
      material: 'paintOrange',
    },

    // 中央铰接转向关节 + 双转向镀铬油缸
    {
      name: '中央铰接转向关节',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.36, radiusBottom: 0.38, height: 0.78, bevel: 0.06, radialSegments: 24, axis: 'y' },
      pos: [0, 0.78, 0.36],
      material: 'darkChassis',
    },
    strutBetween('左铰接转向镀铬油缸', [-0.58, 1.02, 0.82], [-0.54, 1.02, -0.35], 0.075, 0.065, 'chromePiston', 0.02, 16),
    strutBetween('右铰接转向镀铬油缸', [0.58, 1.02, 0.82], [0.54, 1.02, -0.35], 0.075, 0.065, 'chromePiston', 0.02, 16),

    // 后桥 2 套宽大工程驱动胎（Y = 0）+ 后车架
    ...axleWheels('后驱动桥', 0.86, -1.82, 0.76, 0.58, 0.38),
    {
      name: '后部重型铸铁机架',
      kind: 'roundedBox',
      params: { width: 1.54, height: 0.78, depth: 2.85, radius: 0.12, segments: 4 },
      pos: [0, 0.68, -1.25],
      material: 'darkChassis',
    },

    // 后部流线斜坡动力舱 + 散热格栅 + 高位全景驾驶室 + 排气管 + 警示顶灯
    {
      name: '后部流线动力机舱罩',
      kind: 'curvedHood',
      params: { width: 1.76, height: 1.18, depth: 2.05, noseDrop: 0.34, radius: 0.22, segments: 4 },
      pos: [0, 1.28, -1.96],
      rot: [0, Math.PI, 0],
      material: 'paintOrange',
    },
    {
      name: '尾部发动机散热格栅',
      kind: 'roundedBox',
      params: { width: 1.32, height: 0.58, depth: 0.12, radius: 0.04, segments: 3 },
      pos: [0, 1.46, -2.96],
      material: 'engineGrille',
    },
    {
      name: '左侧发动机百叶网',
      kind: 'roundedBox',
      params: { width: 0.08, height: 0.56, depth: 1.18, radius: 0.03, segments: 3 },
      pos: [-0.88, 1.66, -1.92],
      material: 'engineGrille',
    },
    {
      name: '右侧发动机百叶网',
      kind: 'roundedBox',
      params: { width: 0.08, height: 0.56, depth: 1.18, radius: 0.03, segments: 3 },
      pos: [0.88, 1.66, -1.92],
      material: 'engineGrille',
    },
    {
      name: '高位全景驾驶室',
      kind: 'cabShell',
      params: {
        width: 1.56,
        height: 1.62,
        depth: 1.68,
        roofDepth: 1.18,
        frontSlope: 0.28,
        radius: 0.16,
        segments: 4,
      },
      pos: [0, 1.56, -0.36],
      material: 'paintOrange',
    },
    {
      name: '驾驶室前风挡玻璃',
      kind: 'roundedBox',
      params: { width: 1.34, height: 0.92, depth: 0.12, radius: 0.04, segments: 3 },
      pos: [0, 2.34, 0.34],
      rot: [-0.22, 0, 0],
      material: 'cabGlass',
    },
    {
      name: '驾驶室环景侧窗玻璃',
      kind: 'roundedBox',
      params: { width: 1.6, height: 0.86, depth: 1.08, radius: 0.05, segments: 3 },
      pos: [0, 2.26, -0.44],
      material: 'cabGlass',
    },
    {
      name: '尾部警示反光配重杠',
      kind: 'roundedBox',
      params: { width: 1.88, height: 0.34, depth: 0.36, radius: 0.08, segments: 3 },
      pos: [0, 0.84, -2.74],
      material: 'hazardStripe',
    },
    {
      name: '竖向镀铬排气管',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.06, radiusBottom: 0.07, height: 1.08, bevel: 0.02, radialSegments: 16, axis: 'y' },
      pos: [0.68, 2.15, -1.42],
      material: 'chromePiston',
    },
    {
      name: '驾驶室顶橙色警示灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.1, radiusBottom: 0.13, height: 0.2, bevel: 0.04, radialSegments: 18, axis: 'y' },
      pos: [0, 3.16, -0.32],
      material: 'beaconAmber',
    },
  ]

  return {
    id: 'roadRoller',
    label: '单钢轮振动压路机',
    category: 'road',
    categoryLabel: '路面压实',
    spec: '20t · 6.0×2.5×3.4m',
    description: '20 吨级全液压单钢轮振动压路机，超大直径实心钢轮配铰接转向双油缸、全景高位驾驶室与大花纹宽胎。',
    accentColor: '#eb6314',
    parts,
  }
}

// ============================================================================
// 6. 沥青摊铺机（asphaltPaver）
// ============================================================================
function buildAsphaltPaver(): EquipmentBlueprint {
  const parts: EquipmentPartSpec[] = [
    // 中短履带行走装置（底面严格贴 Y = 0）
    {
      name: '左行走履带总成',
      kind: 'crawlerTrack',
      params: { length: 3.15, width: 0.44, height: 0.72, bevel: 0.05, segments: 16 },
      pos: [-1.02, 0, -0.25],
      material: 'crawlerTrack',
    },
    {
      name: '右行走履带总成',
      kind: 'crawlerTrack',
      params: { length: 3.15, width: 0.44, height: 0.72, bevel: 0.05, segments: 16 },
      pos: [1.02, 0, -0.25],
      material: 'crawlerTrack',
    },
    {
      name: '主车架与刮板输料通道',
      kind: 'roundedBox',
      params: { width: 1.68, height: 0.56, depth: 4.5, radius: 0.1, segments: 4 },
      pos: [0, 0.46, 0.45],
      material: 'darkChassis',
    },

    // 前部圆弧敞口双翼受料斗 + 前推料车顶轮
    {
      name: '受料斗耐磨钢底板',
      kind: 'roundedBox',
      params: { width: 2.34, height: 0.24, depth: 2.05, radius: 0.08, segments: 4 },
      pos: [0, 0.56, 2.08],
      material: 'wornSteel',
    },
    {
      name: '受料斗左敞口弧翼',
      kind: 'roundedBox',
      params: { width: 0.22, height: 0.92, depth: 2.08, radius: 0.08, segments: 4 },
      pos: [-1.22, 0.68, 2.08],
      rot: [0, 0, 0.46],
      material: 'paintOrange',
    },
    {
      name: '受料斗右敞口弧翼',
      kind: 'roundedBox',
      params: { width: 0.22, height: 0.92, depth: 2.08, radius: 0.08, segments: 4 },
      pos: [1.22, 0.68, 2.08],
      rot: [0, 0, -0.46],
      material: 'paintOrange',
    },
    {
      name: '前部料车顶推滚轮轴',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.14, radiusBottom: 0.14, height: 2.16, bevel: 0.04, radialSegments: 20, axis: 'x' },
      pos: [0, 0.46, 3.22],
      material: 'wheelRim',
    },

    // 中置流线亮橙引擎罩 + 散热网 + 竖向排气管
    {
      name: '中置流线发动机罩',
      kind: 'curvedHood',
      params: { width: 1.98, height: 1.12, depth: 2.05, noseDrop: 0.24, radius: 0.2, segments: 4 },
      pos: [0, 0.96, 0.15],
      material: 'paintOrange',
    },
    {
      name: '左侧发动机散热百叶',
      kind: 'roundedBox',
      params: { width: 0.08, height: 0.58, depth: 1.24, radius: 0.03, segments: 3 },
      pos: [-0.99, 1.26, 0.12],
      material: 'engineGrille',
    },
    {
      name: '右侧发动机散热百叶',
      kind: 'roundedBox',
      params: { width: 0.08, height: 0.58, depth: 1.24, radius: 0.03, segments: 3 },
      pos: [0.99, 1.26, 0.12],
      material: 'engineGrille',
    },
    {
      name: '竖向镀铬排气管',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.06, radiusBottom: 0.07, height: 1.26, bevel: 0.02, radialSegments: 16, axis: 'y' },
      pos: [0.58, 1.94, 0.36],
      material: 'chromePiston',
    },

    // 后部双操作台 + 四柱圆管支架遮阳顶棚 + 警示灯
    {
      name: '后部操作走台甲板',
      kind: 'roundedBox',
      params: { width: 2.48, height: 0.26, depth: 1.46, radius: 0.08, segments: 4 },
      pos: [0, 1.12, -1.45],
      material: 'darkChassis',
    },
    {
      name: '左侧控制台总成',
      kind: 'roundedBox',
      params: { width: 0.56, height: 0.86, depth: 0.48, radius: 0.1, segments: 3 },
      pos: [-0.72, 1.36, -1.26],
      material: 'darkChassis',
    },
    {
      name: '右侧控制台总成',
      kind: 'roundedBox',
      params: { width: 0.56, height: 0.86, depth: 0.48, radius: 0.1, segments: 3 },
      pos: [0.72, 1.36, -1.26],
      material: 'darkChassis',
    },
    {
      name: '顶棚前左圆管立柱',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.042, radiusBottom: 0.045, height: 1.78, bevel: 0.01, radialSegments: 14, axis: 'y' },
      pos: [-1.08, 1.34, -0.82],
      material: 'darkChassis',
    },
    {
      name: '顶棚前右圆管立柱',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.042, radiusBottom: 0.045, height: 1.78, bevel: 0.01, radialSegments: 14, axis: 'y' },
      pos: [1.08, 1.34, -0.82],
      material: 'darkChassis',
    },
    {
      name: '顶棚后左圆管立柱',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.042, radiusBottom: 0.045, height: 1.78, bevel: 0.01, radialSegments: 14, axis: 'y' },
      pos: [-1.08, 1.34, -1.96],
      material: 'darkChassis',
    },
    {
      name: '顶棚后右圆管立柱',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.042, radiusBottom: 0.045, height: 1.78, bevel: 0.01, radialSegments: 14, axis: 'y' },
      pos: [1.08, 1.34, -1.96],
      material: 'darkChassis',
    },
    {
      name: '上部圆角遮阳顶棚',
      kind: 'roundedBox',
      params: { width: 2.54, height: 0.18, depth: 1.82, radius: 0.08, segments: 4 },
      pos: [0, 3.06, -1.36],
      material: 'paintWhite',
    },
    {
      name: '顶棚警示爆闪灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.095, radiusBottom: 0.12, height: 0.18, bevel: 0.04, radialSegments: 18, axis: 'y' },
      pos: [0, 3.22, -0.78],
      material: 'beaconAmber',
    },

    // 尾部牵引大臂、螺旋布料轴、加宽加热熨平板与厚度调节杆
    strutBetween('左熨平板牵引大臂', [-1.24, 0.64, -0.22], [-1.28, 0.34, -2.62], 0.1, 0.085, 'paintOrange', 0.025, 14),
    strutBetween('右熨平板牵引大臂', [1.24, 0.64, -0.22], [1.28, 0.34, -2.62], 0.1, 0.085, 'paintOrange', 0.025, 14),
    {
      name: '宽幅螺旋分料布料轴',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.19, radiusBottom: 0.19, height: 4.18, bevel: 0.04, radialSegments: 22, axis: 'x' },
      pos: [0, 0.14, -2.28],
      material: 'wornSteel',
    },
    {
      name: '加宽加热熨平板总成',
      kind: 'roundedBox',
      params: { width: 4.58, height: 0.56, depth: 0.84, radius: 0.09, segments: 4 },
      pos: [0, 0.04, -2.86],
      material: 'wornSteel',
    },
    {
      name: '熨平板上部警示护罩',
      kind: 'roundedBox',
      params: { width: 4.46, height: 0.22, depth: 0.62, radius: 0.06, segments: 3 },
      pos: [0, 0.56, -2.86],
      material: 'hazardStripe',
    },
    {
      name: '左铺层厚度调节螺杆',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.055, radiusBottom: 0.06, height: 0.92, bevel: 0.02, radialSegments: 14, axis: 'y' },
      pos: [-1.68, 0.56, -2.76],
      material: 'chromePiston',
    },
    {
      name: '右铺层厚度调节螺杆',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.055, radiusBottom: 0.06, height: 0.92, bevel: 0.02, radialSegments: 14, axis: 'y' },
      pos: [1.68, 0.56, -2.76],
      material: 'chromePiston',
    },
  ]

  return {
    id: 'asphaltPaver',
    label: '沥青摊铺机',
    category: 'road',
    categoryLabel: '路面压实',
    spec: 'RP953 · 6.6×4.6×3.4m',
    description: '履带式宽幅沥青混凝土摊铺机，前端敞口双翼受料斗，配双操作台遮阳顶棚与 4.6m 加宽加热熨平板。',
    accentColor: '#eb6314',
    parts,
  }
}

// ============================================================================
// 7. 重型自卸车（dumpTruck）
// ============================================================================
function buildDumpTruck(): EquipmentBlueprint {
  const parts: EquipmentPartSpec[] = [
    // 8×4 四桥 8 套工程轮胎 + 轮毂（Y = 0）
    ...axleWheels('一桥', 1.04, 3.25, 0.54, 0.34, 0.29),
    ...axleWheels('二桥', 1.04, 1.85, 0.54, 0.34, 0.29),
    ...axleWheels('三桥', 1.04, -1.75, 0.54, 0.46, 0.29),
    ...axleWheels('四桥', 1.04, -3.1, 0.54, 0.46, 0.29),

    // 重卡主车架、前保险杠与侧油箱
    {
      name: '重卡8x4加强车架',
      kind: 'roundedBox',
      params: { width: 1.56, height: 0.36, depth: 8.3, radius: 0.08, segments: 4 },
      pos: [0, 0.88, 0.0],
      material: 'darkChassis',
    },
    {
      name: '前圆润防撞保险杠',
      kind: 'roundedBox',
      params: { width: 2.5, height: 0.46, depth: 0.44, radius: 0.14, segments: 4 },
      pos: [0, 0.54, 4.34],
      material: 'darkChassis',
    },
    {
      name: '右侧圆柱燃油箱',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.25, radiusBottom: 0.25, height: 1.18, bevel: 0.06, radialSegments: 20, axis: 'z' },
      pos: [0.94, 0.6, 0.05],
      material: 'darkChassis',
    },

    // 流线极光绿重卡车头 + 散热格栅 + 车窗 + 镀铬后视镜架
    {
      name: '重卡流线车头下围',
      kind: 'curvedHood',
      params: { width: 2.46, height: 1.18, depth: 2.25, noseDrop: 0.16, radius: 0.18, segments: 4 },
      pos: [0, 1.02, 3.24],
      material: 'paintGreen',
    },
    {
      name: '重卡高顶驾驶室',
      kind: 'cabShell',
      params: {
        width: 2.38,
        height: 1.34,
        depth: 2.12,
        roofDepth: 1.5,
        frontSlope: 0.36,
        radius: 0.18,
        segments: 4,
      },
      pos: [0, 2.06, 3.12],
      material: 'paintGreen',
    },
    {
      name: '前部大面积散热格栅',
      kind: 'roundedBox',
      params: { width: 1.76, height: 0.62, depth: 0.16, radius: 0.05, segments: 3 },
      pos: [0, 1.3, 4.34],
      material: 'engineGrille',
    },
    {
      name: '驾驶室前风挡玻璃',
      kind: 'roundedBox',
      params: { width: 2.12, height: 0.86, depth: 0.14, radius: 0.05, segments: 3 },
      pos: [0, 2.52, 4.0],
      rot: [-0.26, 0, 0],
      material: 'cabGlass',
    },
    {
      name: '驾驶室两侧车窗玻璃',
      kind: 'roundedBox',
      params: { width: 2.42, height: 0.68, depth: 1.22, radius: 0.06, segments: 3 },
      pos: [0, 2.48, 3.16],
      material: 'cabGlass',
    },
    {
      name: '左镀铬后视镜支架',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.045, radiusBottom: 0.045, height: 0.72, bevel: 0.015, radialSegments: 12, axis: 'y' },
      pos: [-1.22, 2.36, 3.82],
      material: 'chromePiston',
    },
    {
      name: '右镀铬后视镜支架',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.045, radiusBottom: 0.045, height: 0.72, bevel: 0.015, radialSegments: 12, axis: 'y' },
      pos: [1.22, 2.36, 3.82],
      material: 'chromePiston',
    },

    // 大型圆角 U 型翻斗货箱 + 外侧加强筋 + 护顶檐 + 后翘尾门 + 前置多级举升顶 + 尾防撞栏
    {
      name: '大型圆角U型翻斗货箱',
      kind: 'roundedBox',
      params: { width: 2.48, height: 1.62, depth: 5.85, radius: 0.24, segments: 4 },
      pos: [0, 1.26, -1.22],
      material: 'paintGreen',
    },
    {
      name: '货箱耐磨钢内衬上口',
      kind: 'roundedBox',
      params: { width: 2.22, height: 0.24, depth: 5.55, radius: 0.08, segments: 3 },
      pos: [0, 2.72, -1.24],
      material: 'wornSteel',
    },
    {
      name: '货箱前探护顶帽檐',
      kind: 'roundedBox',
      params: { width: 2.42, height: 0.18, depth: 1.05, radius: 0.07, segments: 4 },
      pos: [0, 3.24, 2.04],
      material: 'paintGreen',
    },
    {
      name: '货箱外侧加强筋一',
      kind: 'roundedBox',
      params: { width: 2.6, height: 1.44, depth: 0.18, radius: 0.06, segments: 3 },
      pos: [0, 1.36, 0.82],
      material: 'paintGreen',
    },
    {
      name: '货箱外侧加强筋二',
      kind: 'roundedBox',
      params: { width: 2.6, height: 1.44, depth: 0.18, radius: 0.06, segments: 3 },
      pos: [0, 1.36, -0.5],
      material: 'paintGreen',
    },
    {
      name: '货箱外侧加强筋三',
      kind: 'roundedBox',
      params: { width: 2.6, height: 1.44, depth: 0.18, radius: 0.06, segments: 3 },
      pos: [0, 1.36, -1.82],
      material: 'paintGreen',
    },
    {
      name: '货箱外侧加强筋四',
      kind: 'roundedBox',
      params: { width: 2.6, height: 1.44, depth: 0.18, radius: 0.06, segments: 3 },
      pos: [0, 1.36, -3.12],
      material: 'paintGreen',
    },
    {
      name: '货箱后翘液压尾门',
      kind: 'roundedBox',
      params: { width: 2.46, height: 1.56, depth: 0.22, radius: 0.08, segments: 4 },
      pos: [0, 1.32, -4.16],
      rot: [-0.14, 0, 0],
      material: 'paintGreen',
    },
    {
      name: '前置粗壮多级举升液压顶',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.14, radiusBottom: 0.21, height: 1.98, bevel: 0.04, radialSegments: 22, axis: 'y' },
      pos: [0, 1.16, 1.88],
      material: 'chromePiston',
    },
    {
      name: '尾部警示防撞保险杠',
      kind: 'roundedBox',
      params: { width: 2.38, height: 0.28, depth: 0.24, radius: 0.06, segments: 3 },
      pos: [0, 0.8, -4.12],
      material: 'hazardStripe',
    },
  ]

  return {
    id: 'dumpTruck',
    label: '重型自卸车',
    category: 'transport',
    categoryLabel: '运输与现场',
    spec: '8×4 · 9.0×2.8×3.4m',
    description: '8×4 重型环保渣土翻斗车，流线重卡车头配圆角 U 型加强筋货箱、前置多级举升顶与尾部警示防撞栏。',
    accentColor: '#8ec623',
    parts,
  }
}

// ============================================================================
// 8. 重型低平板半挂拖车（flatbedTrailer）
// ============================================================================
function buildFlatbedTrailer(): EquipmentBlueprint {
  const parts: EquipmentPartSpec[] = [
    // 前部牵引车 2 桥 4 轮（Y = 0）
    ...axleWheels('牵引前桥', 1.04, 5.95, 0.54, 0.34, 0.29),
    ...axleWheels('牵引驱动桥', 1.04, 2.85, 0.54, 0.46, 0.29),

    // 后部低平板半挂 3 桥 6 轮（紧凑重载胎，Y = 0）
    ...axleWheels('挂车一桥', 1.18, -4.25, 0.44, 0.46, 0.24),
    ...axleWheels('挂车二桥', 1.18, -5.45, 0.44, 0.46, 0.24),
    ...axleWheels('挂车三桥', 1.18, -6.65, 0.44, 0.46, 0.24),

    // 工程蓝牵引车头 + 卧铺后舱 + 鞍座 + 双竖向镀铬排气管 + 警示灯
    {
      name: '牵引车重型底盘大梁',
      kind: 'roundedBox',
      params: { width: 1.56, height: 0.34, depth: 5.2, radius: 0.08, segments: 4 },
      pos: [0, 0.86, 4.45],
      material: 'darkChassis',
    },
    {
      name: '牵引车流线车头下围',
      kind: 'curvedHood',
      params: { width: 2.48, height: 1.22, depth: 2.65, noseDrop: 0.22, radius: 0.2, segments: 4 },
      pos: [0, 0.98, 5.88],
      material: 'paintBlue',
    },
    {
      name: '牵引车高顶卧铺驾驶室',
      kind: 'cabShell',
      params: {
        width: 2.42,
        height: 1.48,
        depth: 2.55,
        roofDepth: 1.88,
        frontSlope: 0.38,
        radius: 0.2,
        segments: 4,
      },
      pos: [0, 1.98, 5.45],
      material: 'paintBlue',
    },
    {
      name: '牵引车散热进气格栅',
      kind: 'roundedBox',
      params: { width: 1.78, height: 0.64, depth: 0.16, radius: 0.05, segments: 3 },
      pos: [0, 1.26, 7.18],
      material: 'engineGrille',
    },
    {
      name: '牵引车全景挡风玻璃',
      kind: 'roundedBox',
      params: { width: 2.14, height: 0.88, depth: 0.14, radius: 0.05, segments: 3 },
      pos: [0, 2.5, 6.52],
      rot: [-0.26, 0, 0],
      material: 'cabGlass',
    },
    {
      name: '牵引车卧铺两侧车窗',
      kind: 'roundedBox',
      params: { width: 2.46, height: 0.68, depth: 1.42, radius: 0.06, segments: 3 },
      pos: [0, 2.48, 5.55],
      material: 'cabGlass',
    },
    {
      name: '半挂牵引鞍座转盘',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.52, radiusBottom: 0.56, height: 0.24, bevel: 0.05, radialSegments: 24, axis: 'y' },
      pos: [0, 1.16, 2.95],
      material: 'darkChassis',
    },
    {
      name: '竖向镀铬排气管',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.065, radiusBottom: 0.075, height: 2.02, bevel: 0.02, radialSegments: 16, axis: 'y' },
      pos: [1.12, 1.54, 4.16],
      material: 'chromePiston',
    },
    {
      name: '牵引车顶警示灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.1, radiusBottom: 0.13, height: 0.18, bevel: 0.04, radialSegments: 18, axis: 'y' },
      pos: [0, 3.44, 5.55],
      material: 'beaconAmber',
    },

    // 鹅颈过渡段 + 9m 宽体低矮载货平板 + 侧警示边条 + 尾部双条倾斜圆角爬梯坡道
    {
      name: '半挂鹅颈高位承台',
      kind: 'roundedBox',
      params: { width: 2.58, height: 0.34, depth: 2.38, radius: 0.08, segments: 4 },
      pos: [0, 1.38, 2.52],
      material: 'darkChassis',
    },
    {
      name: '鹅颈斜坡下探过渡梁',
      kind: 'taperedBoom',
      params: {
        length: 1.38,
        rootWidth: 2.56,
        rootHeight: 0.34,
        tipWidth: 2.86,
        tipHeight: 0.34,
        radius: 0.08,
        arch: 0,
      },
      pos: [0, 1.4, 1.42],
      rot: [-0.42, Math.PI, 0],
      material: 'darkChassis',
    },
    {
      name: '9米宽体低平板载货甲板',
      kind: 'roundedBox',
      params: { width: 3.0, height: 0.34, depth: 8.8, radius: 0.08, segments: 4 },
      pos: [0, 0.86, -3.55],
      material: 'darkChassis',
    },
    {
      name: '平板左侧黄黑警示边条',
      kind: 'roundedBox',
      params: { width: 0.1, height: 0.24, depth: 8.6, radius: 0.04, segments: 3 },
      pos: [-1.52, 0.9, -3.55],
      material: 'hazardStripe',
    },
    {
      name: '平板右侧黄黑警示边条',
      kind: 'roundedBox',
      params: { width: 0.1, height: 0.24, depth: 8.6, radius: 0.04, segments: 3 },
      pos: [1.52, 0.9, -3.55],
      material: 'hazardStripe',
    },
    {
      name: '尾部左倾斜圆角爬梯坡道',
      kind: 'taperedBoom',
      params: {
        length: 2.25,
        rootWidth: 0.86,
        rootHeight: 0.16,
        tipWidth: 0.82,
        tipHeight: 0.1,
        radius: 0.04,
        arch: 0,
      },
      pos: [-0.86, 1.0, -7.86],
      rot: [-0.46, Math.PI, 0],
      material: 'wornSteel',
    },
    {
      name: '尾部右倾斜圆角爬梯坡道',
      kind: 'taperedBoom',
      params: {
        length: 2.25,
        rootWidth: 0.86,
        rootHeight: 0.16,
        tipWidth: 0.82,
        tipHeight: 0.1,
        radius: 0.04,
        arch: 0,
      },
      pos: [0.86, 1.0, -7.86],
      rot: [-0.46, Math.PI, 0],
      material: 'wornSteel',
    },
  ]

  return {
    id: 'flatbedTrailer',
    label: '重型低平板半挂拖车',
    category: 'transport',
    categoryLabel: '运输与现场',
    spec: '60t · 17.2×3.1×3.6m',
    description: '60 吨级工程机械低平板半挂运输车，配工程蓝卧铺牵引车、9m 宽体低平板与尾部双条倾斜爬梯坡道。',
    accentColor: '#2970c2',
    parts,
  }
}

// ============================================================================
// 9. 曲臂式高空作业车（aerialLift）
// ============================================================================
function buildAerialLift(): EquipmentBlueprint {
  // 经典 Z 型曲臂运动学：下折臂后仰抬升，上伸缩臂前伸抬升，短飞臂调平接篮
  const lowerRoot: Vec3 = [0, 1.56, 0.45]
  const lowerBoom = boomFromPivot('下折抬升曲臂', lowerRoot, -2.164, 4.6, 0.4, 0.46, 0.32, 0.38, 0.07, 'paintBlue')
  const upperBoom = boomFromPivot('上伸缩主曲臂', lowerBoom.tip, -0.628, 5.2, 0.32, 0.36, 0.22, 0.26, 0.055, 'paintBlue')
  const jibBoom = boomFromPivot('末端调平短飞臂', upperBoom.tip, -0.18, 1.35, 0.2, 0.22, 0.16, 0.18, 0.04, 'darkChassis')

  const bx = 0
  const by = round4(jibBoom.tip[1] - 0.25)
  const bz = round4(jibBoom.tip[2] + 0.5)

  const parts: EquipmentPartSpec[] = [
    // 4 套紧凑越野工程轮胎 + 轮毂（Y = 0）
    ...axleWheels('前桥', 0.96, 1.18, 0.46, 0.36, 0.24),
    ...axleWheels('后桥', 0.96, -1.18, 0.46, 0.36, 0.24),

    // 重型低重心底盘 + 警示防撞条 + 回转机罩 + 圆弧配重
    {
      name: '低重心重载底盘',
      kind: 'roundedBox',
      params: { width: 1.78, height: 0.44, depth: 2.95, radius: 0.12, segments: 4 },
      pos: [0, 0.34, 0],
      material: 'darkChassis',
    },
    {
      name: '底盘前警示防撞条',
      kind: 'roundedBox',
      params: { width: 1.72, height: 0.22, depth: 0.18, radius: 0.06, segments: 3 },
      pos: [0, 0.46, 1.48],
      material: 'hazardStripe',
    },
    {
      name: '底盘后警示防撞条',
      kind: 'roundedBox',
      params: { width: 1.72, height: 0.22, depth: 0.18, radius: 0.06, segments: 3 },
      pos: [0, 0.46, -1.48],
      material: 'hazardStripe',
    },
    {
      name: '中央回转支承座',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.68, radiusBottom: 0.72, height: 0.26, bevel: 0.05, radialSegments: 24, axis: 'y' },
      pos: [0, 0.76, 0],
      material: 'darkChassis',
    },
    {
      name: '工程蓝圆润回转机罩',
      kind: 'curvedHood',
      params: { width: 1.92, height: 1.02, depth: 2.25, noseDrop: 0.28, radius: 0.2, segments: 4 },
      pos: [0, 0.98, -0.15],
      material: 'paintBlue',
    },
    {
      name: '机罩右侧散热百叶',
      kind: 'roundedBox',
      params: { width: 0.08, height: 0.54, depth: 1.15, radius: 0.03, segments: 3 },
      pos: [0.96, 1.24, -0.22],
      material: 'engineGrille',
    },
    {
      name: '尾部圆弧铸铁配重',
      kind: 'curvedCounterweight',
      params: { width: 1.88, height: 0.88, depth: 0.82, curveBulge: 0.38, bevel: 0.1, segments: 18 },
      pos: [0, 1.02, -1.42],
      material: 'darkChassis',
    },
    {
      name: '回转台警示顶灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.09, radiusBottom: 0.11, height: 0.16, bevel: 0.04, radialSegments: 16, axis: 'y' },
      pos: [-0.72, 1.96, -0.65],
      material: 'beaconAmber',
    },

    // 两节 Z 型曲臂 + 铰接关节 + 镀铬液压油缸 + 末端调平机构
    lowerBoom.part,
    upperBoom.part,
    jibBoom.part,
    {
      name: '曲臂中段折叠铰接轴',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.24, radiusBottom: 0.24, height: 0.52, bevel: 0.05, radialSegments: 20, axis: 'x' },
      pos: [lowerBoom.tip[0], round4(lowerBoom.tip[1] - 0.24), lowerBoom.tip[2]],
      material: 'darkChassis',
    },
    strutBetween('下曲臂举升镀铬油缸', [0, 1.48, -0.82], [0, 3.65, -0.94], 0.095, 0.075, 'chromePiston', 0.02, 16),
    strutBetween('上曲臂变幅镀铬油缸', [0, 4.92, -1.86], [0, 6.86, 0.06], 0.085, 0.068, 'chromePiston', 0.02, 16),
    {
      name: '作业篮自动调平转头',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.18, radiusBottom: 0.2, height: 0.34, bevel: 0.04, radialSegments: 18, axis: 'y' },
      pos: [bx, round4(by + 0.04), round4(jibBoom.tip[2] + 0.08)],
      material: 'darkChassis',
    },

    // 高空作业篮（圆角底盘 + 踢脚警示围板 + 四周圆管护栏 + 操作控制台）
    {
      name: '作业篮圆角防滑底盘',
      kind: 'roundedBox',
      params: { width: 1.85, height: 0.18, depth: 0.92, radius: 0.07, segments: 4 },
      pos: [bx, by, bz],
      material: 'darkChassis',
    },
    {
      name: '作业篮踢脚警示围板',
      kind: 'roundedBox',
      params: { width: 1.86, height: 0.16, depth: 0.94, radius: 0.06, segments: 3 },
      pos: [bx, round4(by + 0.14), bz],
      material: 'hazardStripe',
    },
    {
      name: '护栏前左圆管立柱',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.032, radiusBottom: 0.034, height: 1.12, bevel: 0.01, radialSegments: 12, axis: 'y' },
      pos: [round4(bx - 0.86), round4(by + 0.16), round4(bz + 0.4)],
      material: 'paintBlue',
    },
    {
      name: '护栏前右圆管立柱',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.032, radiusBottom: 0.034, height: 1.12, bevel: 0.01, radialSegments: 12, axis: 'y' },
      pos: [round4(bx + 0.86), round4(by + 0.16), round4(bz + 0.4)],
      material: 'paintBlue',
    },
    {
      name: '护栏后左圆管立柱',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.032, radiusBottom: 0.034, height: 1.12, bevel: 0.01, radialSegments: 12, axis: 'y' },
      pos: [round4(bx - 0.86), round4(by + 0.16), round4(bz - 0.4)],
      material: 'paintBlue',
    },
    {
      name: '护栏后右圆管立柱',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.032, radiusBottom: 0.034, height: 1.12, bevel: 0.01, radialSegments: 12, axis: 'y' },
      pos: [round4(bx + 0.86), round4(by + 0.16), round4(bz - 0.4)],
      material: 'paintBlue',
    },
    {
      name: '作业篮前顶扶手圆管',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.034, radiusBottom: 0.034, height: 1.78, bevel: 0.015, radialSegments: 12, axis: 'x' },
      pos: [bx, round4(by + 1.24), round4(bz + 0.4)],
      material: 'paintOrange',
    },
    {
      name: '作业篮后顶扶手圆管',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.034, radiusBottom: 0.034, height: 1.78, bevel: 0.015, radialSegments: 12, axis: 'x' },
      pos: [bx, round4(by + 1.24), round4(bz - 0.4)],
      material: 'paintOrange',
    },
    {
      name: '作业篮左顶扶手圆管',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.034, radiusBottom: 0.034, height: 0.86, bevel: 0.015, radialSegments: 12, axis: 'z' },
      pos: [round4(bx - 0.86), round4(by + 1.24), bz],
      material: 'paintOrange',
    },
    {
      name: '作业篮右顶扶手圆管',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.034, radiusBottom: 0.034, height: 0.86, bevel: 0.015, radialSegments: 12, axis: 'z' },
      pos: [round4(bx + 0.86), round4(by + 1.24), bz],
      material: 'paintOrange',
    },
    {
      name: '作业篮高空操作控制台',
      kind: 'roundedBox',
      params: { width: 0.56, height: 0.34, depth: 0.28, radius: 0.06, segments: 3 },
      pos: [bx, round4(by + 1.04), round4(bz + 0.38)],
      rot: [0.35, 0, 0],
      material: 'darkChassis',
    },
  ]

  return {
    id: 'aerialLift',
    label: '曲臂式高空作业车',
    category: 'transport',
    categoryLabel: '运输与现场',
    spec: '18m · 6.9×2.3×9.8m',
    description: '18 米级四驱曲臂式高空作业车，低重心越野底盘配两节 Z 型折叠曲臂、镀铬油缸与自动调平护栏作业篮。',
    accentColor: '#2970c2',
    parts,
  }
}

// ============================================================================
// 10. 施工集装箱板房（siteContainer）
// ============================================================================
function buildSiteContainer(): EquipmentBlueprint {
  const parts: EquipmentPartSpec[] = [
    // 蓝色圆角钢结构顶底边梁与 4 角立柱（底面严格贴 Y = 0）
    {
      name: '集装箱底部蓝钢边梁',
      kind: 'roundedBox',
      params: { width: 6.04, height: 0.22, depth: 3.04, radius: 0.06, segments: 4 },
      pos: [0, 0, 0],
      material: 'paintBlue',
    },
    {
      name: '集装箱顶部蓝钢檐梁',
      kind: 'roundedBox',
      params: { width: 6.08, height: 0.22, depth: 3.08, radius: 0.06, segments: 4 },
      pos: [0, 2.58, 0],
      material: 'paintBlue',
    },
    {
      name: '隔热白色压型屋面板',
      kind: 'roundedBox',
      params: { width: 5.76, height: 0.08, depth: 2.76, radius: 0.03, segments: 3 },
      pos: [0, 2.74, 0],
      material: 'paintWhite',
    },
    {
      name: '前左蓝钢角立柱',
      kind: 'roundedBox',
      params: { width: 0.22, height: 2.66, depth: 0.22, radius: 0.05, segments: 3 },
      pos: [-2.91, 0.06, 1.41],
      material: 'paintBlue',
    },
    {
      name: '前右蓝钢角立柱',
      kind: 'roundedBox',
      params: { width: 0.22, height: 2.66, depth: 0.22, radius: 0.05, segments: 3 },
      pos: [2.91, 0.06, 1.41],
      material: 'paintBlue',
    },
    {
      name: '后左蓝钢角立柱',
      kind: 'roundedBox',
      params: { width: 0.22, height: 2.66, depth: 0.22, radius: 0.05, segments: 3 },
      pos: [-2.91, 0.06, -1.41],
      material: 'paintBlue',
    },
    {
      name: '后右蓝钢角立柱',
      kind: 'roundedBox',
      params: { width: 0.22, height: 2.66, depth: 0.22, radius: 0.05, segments: 3 },
      pos: [2.91, 0.06, -1.41],
      material: 'paintBlue',
    },

    // 四周波纹彩钢夹芯墙板
    {
      name: '波纹彩钢围护墙体',
      kind: 'roundedBox',
      params: { width: 5.86, height: 2.42, depth: 2.86, radius: 0.05, segments: 3 },
      pos: [0, 0.2, 0],
      material: 'corrugatedPanel',
    },

    // 前立面圆润防盗门 + 雨棚 + 踏步 + 两扇带中梃塑钢窗
    {
      name: '防盗门外门框',
      kind: 'roundedBox',
      params: { width: 1.06, height: 2.12, depth: 0.12, radius: 0.04, segments: 3 },
      pos: [-1.72, 0.22, 1.43],
      material: 'paintBlue',
    },
    {
      name: '圆润钢质防盗门扇',
      kind: 'roundedBox',
      params: { width: 0.94, height: 2.04, depth: 0.08, radius: 0.03, segments: 3 },
      pos: [-1.72, 0.24, 1.46],
      material: 'paintWhite',
    },
    {
      name: '不锈钢门把手',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.024, radiusBottom: 0.024, height: 0.16, bevel: 0.008, radialSegments: 12, axis: 'x' },
      pos: [-1.36, 1.18, 1.52],
      material: 'chromePiston',
    },
    {
      name: '入口防雨挑檐',
      kind: 'roundedBox',
      params: { width: 1.34, height: 0.08, depth: 0.56, radius: 0.03, segments: 3 },
      pos: [-1.72, 2.38, 1.66],
      rot: [0.14, 0, 0],
      material: 'paintBlue',
    },
    {
      name: '入口进门踏步',
      kind: 'roundedBox',
      params: { width: 1.22, height: 0.14, depth: 0.42, radius: 0.04, segments: 3 },
      pos: [-1.72, 0.0, 1.68],
      material: 'darkChassis',
    },
    {
      name: '中窗塑钢窗框',
      kind: 'roundedBox',
      params: { width: 1.24, height: 1.12, depth: 0.12, radius: 0.04, segments: 3 },
      pos: [0.12, 1.02, 1.43],
      material: 'paintWhite',
    },
    {
      name: '中窗隔热玻璃',
      kind: 'roundedBox',
      params: { width: 1.1, height: 0.98, depth: 0.08, radius: 0.02, segments: 3 },
      pos: [0.12, 1.09, 1.46],
      material: 'cabGlass',
    },
    {
      name: '中窗竖向中梃',
      kind: 'roundedBox',
      params: { width: 0.05, height: 1.0, depth: 0.1, radius: 0.015, segments: 2 },
      pos: [0.12, 1.08, 1.47],
      material: 'paintWhite',
    },
    {
      name: '右窗塑钢窗框',
      kind: 'roundedBox',
      params: { width: 1.24, height: 1.12, depth: 0.12, radius: 0.04, segments: 3 },
      pos: [1.82, 1.02, 1.43],
      material: 'paintWhite',
    },
    {
      name: '右窗隔热玻璃',
      kind: 'roundedBox',
      params: { width: 1.1, height: 0.98, depth: 0.08, radius: 0.02, segments: 3 },
      pos: [1.82, 1.09, 1.46],
      material: 'cabGlass',
    },
    {
      name: '右窗竖向中梃',
      kind: 'roundedBox',
      params: { width: 0.05, height: 1.0, depth: 0.1, radius: 0.015, segments: 2 },
      pos: [1.82, 1.08, 1.47],
      material: 'paintWhite',
    },

    // 侧墙挂装空调室外机与风扇网
    {
      name: '空调外机钢支架',
      kind: 'roundedBox',
      params: { width: 0.44, height: 0.08, depth: 0.88, radius: 0.02, segments: 3 },
      pos: [3.16, 1.56, 0.25],
      material: 'darkChassis',
    },
    {
      name: '空调室外机机身',
      kind: 'roundedBox',
      params: { width: 0.36, height: 0.62, depth: 0.84, radius: 0.06, segments: 3 },
      pos: [3.16, 1.62, 0.25],
      material: 'paintWhite',
    },
    {
      name: '空调室外机风扇格栅',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.22, radiusBottom: 0.22, height: 0.08, bevel: 0.02, radialSegments: 20, axis: 'x' },
      pos: [3.34, 1.71, 0.12],
      material: 'engineGrille',
    },

    // 顶部 4 枚吊装角件圆环
    {
      name: '顶前左吊装圆环',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.09, radiusBottom: 0.11, height: 0.14, bevel: 0.04, radialSegments: 16, axis: 'y' },
      pos: [-2.86, 2.76, 1.36],
      material: 'wornSteel',
    },
    {
      name: '顶前右吊装圆环',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.09, radiusBottom: 0.11, height: 0.14, bevel: 0.04, radialSegments: 16, axis: 'y' },
      pos: [2.86, 2.76, 1.36],
      material: 'wornSteel',
    },
    {
      name: '顶后左吊装圆环',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.09, radiusBottom: 0.11, height: 0.14, bevel: 0.04, radialSegments: 16, axis: 'y' },
      pos: [-2.86, 2.76, -1.36],
      material: 'wornSteel',
    },
    {
      name: '顶后右吊装圆环',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.09, radiusBottom: 0.11, height: 0.14, bevel: 0.04, radialSegments: 16, axis: 'y' },
      pos: [2.86, 2.76, -1.36],
      material: 'wornSteel',
    },
  ]

  return {
    id: 'siteContainer',
    label: '施工集装箱板房',
    category: 'transport',
    categoryLabel: '运输与现场',
    spec: '6.0×3.0×2.8m',
    description: '标准项目部打包箱式板房，工程蓝圆角钢框配波纹彩钢夹芯墙板、双塑钢窗、防盗门、侧挂空调与屋顶吊环。',
    accentColor: '#2970c2',
    parts,
  }
}

// ============================================================================
// 11. 施工安全围挡（fence）
// ============================================================================
function buildFence(): EquipmentBlueprint {
  const parts: EquipmentPartSpec[] = [
    // 底部双圆角深灰配重墩 + 踢脚横梁（底面严格贴 Y = 0）
    {
      name: '左圆角深灰配重底座',
      kind: 'roundedBox',
      params: { width: 0.46, height: 0.26, depth: 0.58, radius: 0.07, segments: 4 },
      pos: [-1.42, 0, 0],
      material: 'darkChassis',
    },
    {
      name: '右圆角深灰配重底座',
      kind: 'roundedBox',
      params: { width: 0.46, height: 0.26, depth: 0.58, radius: 0.07, segments: 4 },
      pos: [1.42, 0, 0],
      material: 'darkChassis',
    },
    {
      name: '底部防渗踢脚横梁',
      kind: 'roundedBox',
      params: { width: 2.92, height: 0.18, depth: 0.22, radius: 0.05, segments: 3 },
      pos: [0, 0.04, 0],
      material: 'darkChassis',
    },

    // 两端圆角立柱 + 压顶帽 + 上下横梁 + 中竖加强筋
    {
      name: '左端圆角蓝钢立柱',
      kind: 'roundedBox',
      params: { width: 0.14, height: 2.02, depth: 0.14, radius: 0.04, segments: 3 },
      pos: [-1.42, 0.22, 0],
      material: 'paintBlue',
    },
    {
      name: '右端圆角蓝钢立柱',
      kind: 'roundedBox',
      params: { width: 0.14, height: 2.02, depth: 0.14, radius: 0.04, segments: 3 },
      pos: [1.42, 0.22, 0],
      material: 'paintBlue',
    },
    {
      name: '左立柱圆润压顶帽',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.09, radiusBottom: 0.11, height: 0.08, bevel: 0.03, radialSegments: 16, axis: 'y' },
      pos: [-1.42, 2.22, 0],
      material: 'paintBlue',
    },
    {
      name: '右立柱圆润压顶帽',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.09, radiusBottom: 0.11, height: 0.08, bevel: 0.03, radialSegments: 16, axis: 'y' },
      pos: [1.42, 2.22, 0],
      material: 'paintBlue',
    },
    {
      name: '围挡顶部圆润压顶横梁',
      kind: 'roundedBox',
      params: { width: 2.86, height: 0.1, depth: 0.14, radius: 0.04, segments: 3 },
      pos: [0, 2.12, 0],
      material: 'paintBlue',
    },
    {
      name: '围挡下沿固定横梁',
      kind: 'roundedBox',
      params: { width: 2.86, height: 0.1, depth: 0.14, radius: 0.04, segments: 3 },
      pos: [0, 0.2, 0],
      material: 'paintBlue',
    },
    {
      name: '中央竖向加强筋',
      kind: 'roundedBox',
      params: { width: 0.08, height: 1.94, depth: 0.11, radius: 0.025, segments: 3 },
      pos: [0, 0.22, 0],
      material: 'paintBlue',
    },

    // 蓝白彩钢波纹板面 + 底部与腰部反光警示带
    {
      name: '上部波纹白彩钢板面',
      kind: 'roundedBox',
      params: { width: 2.74, height: 1.18, depth: 0.08, radius: 0.03, segments: 3 },
      pos: [0, 0.94, 0],
      material: 'corrugatedPanel',
    },
    {
      name: '下部蓝钢围挡裙板',
      kind: 'roundedBox',
      params: { width: 2.74, height: 0.56, depth: 0.09, radius: 0.03, segments: 3 },
      pos: [0, 0.24, 0],
      material: 'paintBlue',
    },
    {
      name: '底部黄黑反光警示带',
      kind: 'roundedBox',
      params: { width: 2.72, height: 0.16, depth: 0.11, radius: 0.025, segments: 3 },
      pos: [0, 0.28, 0],
      material: 'hazardStripe',
    },
    {
      name: '腰部黄黑反光警示带',
      kind: 'roundedBox',
      params: { width: 2.72, height: 0.18, depth: 0.11, radius: 0.025, segments: 3 },
      pos: [0, 0.8, 0],
      material: 'hazardStripe',
    },

    // 背部防风斜撑 + 顶部双侧太阳能警示灯
    strutBetween('左后防风斜撑杆', [-1.42, 0.18, -0.24], [-1.42, 0.88, -0.05], 0.032, 0.032, 'darkChassis', 0.01, 12),
    strutBetween('右后防风斜撑杆', [1.42, 0.18, -0.24], [1.42, 0.88, -0.05], 0.032, 0.032, 'darkChassis', 0.01, 12),
    {
      name: '左顶太阳能警示灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.065, radiusBottom: 0.085, height: 0.14, bevel: 0.03, radialSegments: 16, axis: 'y' },
      pos: [-1.42, 2.29, 0],
      material: 'beaconAmber',
    },
    {
      name: '右顶太阳能警示灯',
      kind: 'chamferCylinder',
      params: { radiusTop: 0.065, radiusBottom: 0.085, height: 0.14, bevel: 0.03, radialSegments: 16, axis: 'y' },
      pos: [1.42, 2.29, 0],
      material: 'beaconAmber',
    },
  ]

  return {
    id: 'fence',
    label: '施工安全围挡',
    category: 'transport',
    categoryLabel: '运输与现场',
    spec: '3.0×0.58×2.4m',
    description: '3.0m 标准工程装配式安全围挡，配双圆角配重底座、蓝白波纹彩钢板、双道反光警示带与太阳能爆闪灯。',
    accentColor: '#2970c2',
    parts,
  }
}

export const CONCRETE_ROAD_SITE_BLUEPRINTS: readonly EquipmentBlueprint[] = [
  buildConcreteMixer(),
  buildConcretePump(),
  buildRotaryDrill(),
  buildPileDriver(),
  buildRoadRoller(),
  buildAsphaltPaver(),
  buildDumpTruck(),
  buildFlatbedTrailer(),
  buildAerialLift(),
  buildSiteContainer(),
  buildFence(),
]
