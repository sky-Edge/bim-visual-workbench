/**
 * 参数化构件的类别清单。
 *
 * 十二种基础体是"几何原语"，二十五种工程构件是"行业语义"。
 * 两者都只是标签 + 参数字典，具体怎么生成几何是 C3 的事，
 * 这里只保证类型层面认得出来。
 */

/** 十二种基础体 */
export type PrimitiveKind =
  | 'box'
  | 'cylinder'
  | 'cone'
  | 'sphere'
  | 'capsule'
  | 'torus'
  | 'plane'
  | 'disc'
  | 'wedge'
  | 'pyramid'
  | 'prism'
  | 'tube'

/**
 * 二十五种工程构件。
 * 分组：下部结构 7 / 上部结构 5 / 附属 5 / 临建与机械 5 / 通用 3。
 */
export type EngineeringKind =
  // 下部结构
  | 'pile' // 桩
  | 'pileCap' // 承台
  | 'pierShaft' // 墩身
  | 'pierCap' // 盖梁
  | 'abutment' // 桥台
  | 'footing' // 扩大基础
  | 'bearing' // 支座
  // 上部结构
  | 'boxGirder' // 箱梁
  | 'tGirder' // T 梁
  | 'slab' // 桥面板
  | 'deckPavement' // 桥面铺装
  | 'expansionJoint' // 伸缩缝
  // 附属
  | 'parapet' // 防撞护栏
  | 'retainingWall' // 挡墙
  | 'slope' // 边坡
  | 'drainage' // 排水沟
  | 'culvert' // 涵洞
  // 临建与机械
  | 'siteFence' // 围挡
  | 'siteOffice' // 板房
  | 'temporaryRoad' // 施工便道
  | 'gantryCrane' // 龙门吊
  | 'launchingGantry' // 架桥机
  // 通用
  | 'column' // 方柱 / 圆柱
  | 'wall' // 墙
  | 'beam' // 梁

/**
 * 十种圆润写实施工机械部件原语。
 * 与基础体 / 工程构件一样，均为纯标量参数驱动，轻量化落盘。
 */
export type EquipmentPartKind =
  | 'roundedBox'
  | 'chamferCylinder'
  | 'tireWheel'
  | 'crawlerTrack'
  | 'cabShell'
  | 'curvedCounterweight'
  | 'mixerDrum'
  | 'excavatorBucket'
  | 'taperedBoom'
  | 'curvedHood'

export type ComponentKind = PrimitiveKind | EngineeringKind | EquipmentPartKind

const PRIMITIVE_KINDS: ReadonlySet<string> = new Set<PrimitiveKind>([
  'box',
  'cylinder',
  'cone',
  'sphere',
  'capsule',
  'torus',
  'plane',
  'disc',
  'wedge',
  'pyramid',
  'prism',
  'tube',
])

const ENGINEERING_KINDS: ReadonlySet<string> = new Set<EngineeringKind>([
  'pile',
  'pileCap',
  'pierShaft',
  'pierCap',
  'abutment',
  'footing',
  'bearing',
  'boxGirder',
  'tGirder',
  'slab',
  'deckPavement',
  'expansionJoint',
  'parapet',
  'retainingWall',
  'slope',
  'drainage',
  'culvert',
  'siteFence',
  'siteOffice',
  'temporaryRoad',
  'gantryCrane',
  'launchingGantry',
  'column',
  'wall',
  'beam',
])

const EQUIPMENT_PART_KINDS: ReadonlySet<string> = new Set<EquipmentPartKind>([
  'roundedBox',
  'chamferCylinder',
  'tireWheel',
  'crawlerTrack',
  'cabShell',
  'curvedCounterweight',
  'mixerDrum',
  'excavatorBucket',
  'taperedBoom',
  'curvedHood',
])

export const EQUIPMENT_PART_KIND_LIST: readonly EquipmentPartKind[] = [
  'roundedBox',
  'chamferCylinder',
  'tireWheel',
  'crawlerTrack',
  'cabShell',
  'curvedCounterweight',
  'mixerDrum',
  'excavatorBucket',
  'taperedBoom',
  'curvedHood',
] as const

export function isPrimitiveKind(k: string): k is PrimitiveKind {
  return PRIMITIVE_KINDS.has(k)
}

export function isEngineeringKind(k: string): k is EngineeringKind {
  return ENGINEERING_KINDS.has(k)
}

export function isEquipmentPartKind(k: string): k is EquipmentPartKind {
  return EQUIPMENT_PART_KINDS.has(k)
}

export function isComponentKind(k: string): k is ComponentKind {
  return PRIMITIVE_KINDS.has(k) || ENGINEERING_KINDS.has(k) || EQUIPMENT_PART_KINDS.has(k)
}

/** 构件参数：全部是 JSON 可序列化的标量，不含嵌套对象 */
export type ComponentParamValue = number | string | boolean

/**
 * 构件引用：对象身上的"这是什么、按什么参数生成"。
 * 参数改了就重新生成几何（没有编辑历史，没有堆栈），这是原则 1「场景即真相」的直接后果。
 */
export interface ComponentRef {
  kind: ComponentKind
  params: Record<string, ComponentParamValue>
}
