import type { SceneNodeView } from './types'

export type OutlineCategoryId =
  | 'cat:substructure'
  | 'cat:superstructure'
  | 'cat:road'
  | 'cat:equipment'
  | 'cat:environment'
  | 'cat:annotations'
  | 'cat:camerasLights'
  | 'cat:other'

export interface CategoryMeta {
  id: OutlineCategoryId
  label: string
  color: string
  order: number
}

export interface SubcategoryMeta {
  id: string
  label: string
  order: number
}

export interface ClassifiedNodeInfo {
  categoryId: OutlineCategoryId
  categoryLabel: string
  categoryColor: string
  subcategoryId: string
  subcategoryLabel: string
}

export interface AutoSubcategoryGroup {
  id: string
  categoryId: OutlineCategoryId
  label: string
  color: string
  nodeIds: string[]
  visibleCount: number
}

export interface AutoCategoryGroup {
  id: OutlineCategoryId
  label: string
  color: string
  totalCount: number
  visibleCount: number
  leafIds: string[]
  /** 仅当存在 >= 2 个子分类且节点数 > 6 时才展开二级子分类，否则直出 leafIds 避免多余套娃 */
  subcategories: AutoSubcategoryGroup[]
}

export interface AutoGroupMove {
  objectId: string
  categoryId: OutlineCategoryId
  categoryLabel: string
  categoryColor: string
}

export const AUTO_CATEGORY_META: Record<OutlineCategoryId, CategoryMeta> = {
  'cat:substructure': { id: 'cat:substructure', label: '桥梁下部结构', color: '#60a5fa', order: 1 },
  'cat:superstructure': { id: 'cat:superstructure', label: '桥梁上部结构', color: '#38bdf8', order: 2 },
  'cat:road': { id: 'cat:road', label: '路基边坡与交通便道', color: '#f59e0b', order: 3 },
  'cat:equipment': { id: 'cat:equipment', label: '施工机械与临建现场', color: '#fb923c', order: 4 },
  'cat:environment': { id: 'cat:environment', label: '周边环境与既有线', color: '#34d399', order: 5 },
  'cat:annotations': { id: 'cat:annotations', label: '高亮区域与文字标注', color: '#2dd4bf', order: 6 },
  'cat:camerasLights': { id: 'cat:camerasLights', label: '摄影机位与灯光', color: '#c8a2ff', order: 7 },
  'cat:other': { id: 'cat:other', label: '导入模型与其它构件', color: '#94a3b8', order: 8 },
}

const SUB_META: Record<string, SubcategoryMeta> = {
  'sub:pile': { id: 'sub:pile', label: '钻孔灌注桩', order: 1 },
  'sub:pileCap': { id: 'sub:pileCap', label: '承台 · 系梁', order: 2 },
  'sub:pierShaft': { id: 'sub:pierShaft', label: '墩身 · 墩柱', order: 3 },
  'sub:pierCap': { id: 'sub:pierCap', label: '盖梁 · 墩帽', order: 4 },
  'sub:bearingAbut': { id: 'sub:bearingAbut', label: '支座 · 桥台 · 基础', order: 5 },

  'sub:girder': { id: 'sub:girder', label: '主梁 · 箱梁 · 钢梁', order: 1 },
  'sub:deck': { id: 'sub:deck', label: '桥面板 · 桥面铺装', order: 2 },
  'sub:parapet': { id: 'sub:parapet', label: '防撞护栏 · 伸缩缝', order: 3 },

  'sub:tempRoad': { id: 'sub:tempRoad', label: '临时施工便道', order: 1 },
  'sub:earthwork': { id: 'sub:earthwork', label: '路基 · 边坡 · 挡墙涵洞', order: 2 },

  'sub:machinery': { id: 'sub:machinery', label: '施工机械整机', order: 1 },
  'sub:tempFacility': { id: 'sub:tempFacility', label: '围挡 · 临建用房', order: 2 },

  'sub:railway': { id: 'sub:railway', label: '既有铁路 · 接触网', order: 1 },
  'sub:waterEnv': { id: 'sub:waterEnv', label: '水体 · 航道 · 河道', order: 2 },
  'sub:humanEnv': { id: 'sub:humanEnv', label: '建筑 · 绿化 · 周边景观', order: 3 },

  'sub:zone': { id: 'sub:zone', label: '荧光高亮区域', order: 1 },
  'sub:indicator': { id: 'sub:indicator', label: '三维文字指示', order: 2 },
  'sub:dim': { id: 'sub:dim', label: '尺寸与文字标注', order: 3 },

  'sub:camera': { id: 'sub:camera', label: '摄影机位', order: 1 },
  'sub:light': { id: 'sub:light', label: '场景灯光', order: 2 },

  'sub:wholeModel': { id: 'sub:wholeModel', label: '整体导入模型', order: 1 },
  'sub:building': { id: 'sub:building', label: '通用柱墙梁构件', order: 2 },
  'sub:primitive': { id: 'sub:primitive', label: '基础几何与其它', order: 3 },
}

const RE_PILE = /桩基|灌注桩|钻孔桩|钢板桩|管桩|\bpile\b/i
const RE_PILE_CAP = /承台|系梁|桩帽/i
const RE_PIER_SHAFT = /墩身|墩柱|桥墩|立柱/i
const RE_PIER_CAP = /盖梁|墩帽|横梁帽/i
const RE_BEARING_ABUT = /支座|垫石|桥台|耳墙|背墙|搭板|扩大基础|基础/i
const RE_SUB_GENERAL = /下部结构|下部/i

const RE_GIRDER = /箱梁|叠合梁|钢混|钢梁|主梁|T梁|湿接缝|横隔板|纵梁|节段梁|拱肋/i
const RE_DECK = /桥面板|桥面铺装|桥面系|铺装|桥面|沥青面层/i
const RE_PARAPET = /防撞护栏|护栏|栏杆|伸缩缝|泄水|防落网|防抛网/i
const RE_SUP_GENERAL = /上部结构|上部|主桥|引桥|匝道|联/i

const RE_TEMP_ROAD = /临时便道|施工便道|便道|施工道路/i
const RE_EARTHWORK = /路基|路面|道路|行车道|人行道|边坡|挡土墙|挡墙|排水沟|涵洞|路堤|护坡/i

const RE_MACHINERY = /施工设备|施工机械|机械|挖掘机|挖机|装载机|推土机|平地机|吊车|汽车吊|履带吊|塔吊|起重机|龙门吊|架桥机|泵车|搅拌车|旋挖钻|打桩机|压路机|摊铺机|自卸车|平板车|高空车/i
const RE_TEMP_FACILITY = /围挡|临建|工地用房|项目部|集装箱|拌合站|钢筋棚|大门|彩旗/i

const RE_RAILWAY = /铁路|沪昆|钢轨|轨枕|道砟|道床|接触网|承力索|吊弦|腕臂|绝缘子|电缆槽|接触网支柱|声屏障/i
const RE_WATER = /水体|航道|河道|水面|湖泊|河流|驳岸|\bwater\b|\briver\b/i
const RE_HUMAN_ENV = /周边环境|人文环境|既有建筑|民房|厂房|建筑物|绿化|树木|植被|草坪|路灯|标识牌/i

const RE_ZONE = /高亮区域|区域/i

function makeResult(categoryId: OutlineCategoryId, subcategoryId: string): ClassifiedNodeInfo {
  const cat = AUTO_CATEGORY_META[categoryId]
  const sub = SUB_META[subcategoryId] ?? { id: subcategoryId, label: cat.label, order: 99 }
  return {
    categoryId,
    categoryLabel: cat.label,
    categoryColor: cat.color,
    subcategoryId: sub.id,
    subcategoryLabel: sub.label,
  }
}

/** 根据节点类型、参数化构件键、标签、名称与祖先语义进行智能归类 */
export function classifySceneNode(node: SceneNodeView, ancestorText = ''): ClassifiedNodeInfo {
  if (node.kind === 'camera') return makeResult('cat:camerasLights', 'sub:camera')
  if (node.kind === 'light') return makeResult('cat:camerasLights', 'sub:light')

  if (node.zoneRole) return makeResult('cat:annotations', 'sub:zone')
  if (node.isTextIndicator) return makeResult('cat:annotations', 'sub:indicator')
  if (node.kind === 'annotation') return makeResult('cat:annotations', 'sub:dim')

  if (node.isWholeModel) {
    if (
      node.wholeModelLabel === '施工机械' ||
      node.tags?.some((t) => t === '施工设备' || RE_MACHINERY.test(t)) ||
      RE_MACHINERY.test(node.name)
    ) {
      return makeResult('cat:equipment', 'sub:machinery')
    }
    return makeResult('cat:other', 'sub:wholeModel')
  }

  switch (node.componentType) {
    case 'pile':
      return makeResult('cat:substructure', 'sub:pile')
    case 'pileCap':
      return makeResult('cat:substructure', 'sub:pileCap')
    case 'pierShaft':
      return makeResult('cat:substructure', 'sub:pierShaft')
    case 'pierCap':
      return makeResult('cat:substructure', 'sub:pierCap')
    case 'abutment':
    case 'footing':
    case 'bearing':
      return makeResult('cat:substructure', 'sub:bearingAbut')

    case 'boxGirder':
    case 'tGirder':
      return makeResult('cat:superstructure', 'sub:girder')
    case 'slab':
    case 'deckPavement':
      return makeResult('cat:superstructure', 'sub:deck')
    case 'parapet':
    case 'expansionJoint':
      return makeResult('cat:superstructure', 'sub:parapet')

    case 'temporaryRoad':
      return makeResult('cat:road', 'sub:tempRoad')
    case 'retainingWall':
    case 'slope':
    case 'drainage':
    case 'culvert':
      return makeResult('cat:road', 'sub:earthwork')

    case 'gantryCrane':
    case 'launchingGantry':
      return makeResult('cat:equipment', 'sub:machinery')
    case 'siteFence':
    case 'siteOffice':
      return makeResult('cat:equipment', 'sub:tempFacility')
  }

  const selfText = node.tags && node.tags.length > 0 ? `${node.name} ${node.tags.join(' ')}` : node.name

  // 既有铁路、水体航道与周边环境优先匹配（避免既有铁路"护坡/桥墩"误归到新建主桥）
  if (RE_RAILWAY.test(selfText)) return makeResult('cat:environment', 'sub:railway')
  if (RE_WATER.test(selfText)) return makeResult('cat:environment', 'sub:waterEnv')

  if (RE_MACHINERY.test(selfText)) return makeResult('cat:equipment', 'sub:machinery')
  if (RE_TEMP_FACILITY.test(selfText)) return makeResult('cat:equipment', 'sub:tempFacility')

  if (RE_PILE.test(selfText)) return makeResult('cat:substructure', 'sub:pile')
  if (RE_PILE_CAP.test(selfText)) return makeResult('cat:substructure', 'sub:pileCap')
  if (RE_PIER_SHAFT.test(selfText)) return makeResult('cat:substructure', 'sub:pierShaft')
  if (RE_PIER_CAP.test(selfText)) return makeResult('cat:substructure', 'sub:pierCap')
  if (RE_BEARING_ABUT.test(selfText)) return makeResult('cat:substructure', 'sub:bearingAbut')

  if (RE_GIRDER.test(selfText)) return makeResult('cat:superstructure', 'sub:girder')
  if (RE_DECK.test(selfText)) return makeResult('cat:superstructure', 'sub:deck')
  if (RE_PARAPET.test(selfText)) return makeResult('cat:superstructure', 'sub:parapet')

  if (RE_TEMP_ROAD.test(selfText)) return makeResult('cat:road', 'sub:tempRoad')
  if (RE_EARTHWORK.test(selfText)) return makeResult('cat:road', 'sub:earthwork')
  if (RE_HUMAN_ENV.test(selfText)) return makeResult('cat:environment', 'sub:humanEnv')

  // 结合祖先编组语义兜底
  if (ancestorText) {
    if (RE_RAILWAY.test(ancestorText)) return makeResult('cat:environment', 'sub:railway')
    if (RE_WATER.test(ancestorText)) return makeResult('cat:environment', 'sub:waterEnv')
    if (RE_HUMAN_ENV.test(ancestorText)) return makeResult('cat:environment', 'sub:humanEnv')
    if (RE_MACHINERY.test(ancestorText)) return makeResult('cat:equipment', 'sub:machinery')
    if (RE_TEMP_FACILITY.test(ancestorText)) return makeResult('cat:equipment', 'sub:tempFacility')
    if (RE_TEMP_ROAD.test(ancestorText)) return makeResult('cat:road', 'sub:tempRoad')
    if (RE_EARTHWORK.test(ancestorText)) return makeResult('cat:road', 'sub:earthwork')
    if (RE_SUB_GENERAL.test(ancestorText)) return makeResult('cat:substructure', 'sub:pierShaft')
    if (RE_SUP_GENERAL.test(ancestorText)) return makeResult('cat:superstructure', 'sub:girder')
    if (RE_ZONE.test(ancestorText)) return makeResult('cat:annotations', 'sub:zone')
  }

  if (node.componentType === 'column' || node.componentType === 'wall' || node.componentType === 'beam') {
    return makeResult('cat:other', 'sub:building')
  }

  return makeResult('cat:other', 'sub:primitive')
}

function buildAncestorTextCache(nodes: readonly SceneNodeView[]): Map<string, string> {
  const byId = new Map<string, SceneNodeView>()
  for (let i = 0; i < nodes.length; i++) {
    byId.set(nodes[i]!.id, nodes[i]!)
  }
  const cache = new Map<string, string>()
  const resolve = (id: string, depth = 0): string => {
    if (depth > 32) return ''
    const hit = cache.get(id)
    if (hit !== undefined) return hit
    const node = byId.get(id)
    if (!node) return ''
    const selfPart = node.tags && node.tags.length > 0 ? `${node.name} ${node.tags.join(' ')}` : node.name
    const parentPart = node.parentId ? resolve(node.parentId, depth + 1) : ''
    const combined = parentPart ? `${selfPart} ${parentPart}` : selfPart
    cache.set(id, combined)
    return combined
  }
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!
    if (n.parentId) resolve(n.parentId, 0)
  }
  return cache
}

/** 将场景扁平节点列表聚合成「语义大类 →（可选子类）→ 叶子对象」的自动归类视图树 */
export function buildAutoCategorizedTree(nodes: readonly SceneNodeView[]): AutoCategoryGroup[] {
  const ancestorCache = buildAncestorTextCache(nodes)

  interface CatBucket {
    meta: CategoryMeta
    leafIds: string[]
    visibleCount: number
    subs: Map<string, { meta: SubcategoryMeta; nodeIds: string[]; visibleCount: number }>
  }

  const buckets = new Map<OutlineCategoryId, CatBucket>()

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!
    // 跳过纯容器编组（保留整机整体模型、高亮区域组、以及所有实体叶子）
    const isLogicalEntity =
      node.kind !== 'group' || Boolean(node.isWholeModel) || Boolean(node.zoneRole) || Boolean(node.isTextIndicator)
    if (!isLogicalEntity) continue

    const ancestorText = node.parentId ? ancestorCache.get(node.parentId) ?? '' : ''
    const info = classifySceneNode(node, ancestorText)

    let bucket = buckets.get(info.categoryId)
    if (!bucket) {
      bucket = {
        meta: AUTO_CATEGORY_META[info.categoryId],
        leafIds: [],
        visibleCount: 0,
        subs: new Map(),
      }
      buckets.set(info.categoryId, bucket)
    }

    bucket.leafIds.push(node.id)
    if (node.visible) bucket.visibleCount++

    let subBucket = bucket.subs.get(info.subcategoryId)
    if (!subBucket) {
      subBucket = {
        meta: SUB_META[info.subcategoryId] ?? { id: info.subcategoryId, label: info.subcategoryLabel, order: 99 },
        nodeIds: [],
        visibleCount: 0,
      }
      bucket.subs.set(info.subcategoryId, subBucket)
    }
    subBucket.nodeIds.push(node.id)
    if (node.visible) subBucket.visibleCount++
  }

  const result: AutoCategoryGroup[] = []
  const sortedBuckets = Array.from(buckets.values()).sort((a, b) => a.meta.order - b.meta.order)

  for (const b of sortedBuckets) {
    const subList = Array.from(b.subs.values())
      .sort((a, b2) => a.meta.order - b2.meta.order)
      .map(
        (s): AutoSubcategoryGroup => ({
          id: `${b.meta.id}/${s.meta.id}`,
          categoryId: b.meta.id,
          label: s.meta.label,
          color: b.meta.color,
          nodeIds: s.nodeIds,
          visibleCount: s.visibleCount,
        }),
      )

    // 当一个大类下存在 2 个及以上子分类且总条目超过 6 个时启用二级子分类，否则直出对象避免过度套娃
    const useSubcategories = subList.length >= 2 && b.leafIds.length > 6
    result.push({
      id: b.meta.id,
      label: b.meta.label,
      color: b.meta.color,
      totalCount: b.leafIds.length,
      visibleCount: b.visibleCount,
      leafIds: b.leafIds,
      subcategories: useSubcategories ? subList : [],
    })
  }

  return result
}

/**
 * 规划文档级「一键归组」：
 * 仅整理根目录（parentId === null）散落的非编组对象（以及施工机械整体模型），
 * 不破坏用户已建好的桥梁/工程编组结构。
 */
export function planAutoGroupLooseRootNodes(
  nodes: readonly SceneNodeView[],
  rootIds: readonly string[],
): AutoGroupMove[] {
  const byId = new Map<string, SceneNodeView>()
  for (let i = 0; i < nodes.length; i++) {
    byId.set(nodes[i]!.id, nodes[i]!)
  }

  const moves: AutoGroupMove[] = []
  for (let i = 0; i < rootIds.length; i++) {
    const id = rootIds[i]!
    const node = byId.get(id)
    if (!node || node.locked) continue
    // 普通编组容器保持在根级不动；整机整体模型、高亮区域、文字指示、机位、灯光、零散网格可自动归组
    if (node.kind === 'group' && !node.isWholeModel && !node.zoneRole && !node.isTextIndicator) continue
    const info = classifySceneNode(node)
    moves.push({
      objectId: node.id,
      categoryId: info.categoryId,
      categoryLabel: info.categoryLabel,
      categoryColor: info.categoryColor,
    })
  }
  return moves
}
