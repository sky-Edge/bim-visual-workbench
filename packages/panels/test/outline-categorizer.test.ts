import { describe, expect, it } from 'vitest'
import {
  buildAutoCategorizedTree,
  classifySceneNode,
  planAutoGroupLooseRootNodes,
} from '../src/outline-categorizer'
import type { SceneNodeView } from '../src/types'

function makeNode(partial: Partial<SceneNodeView> & Pick<SceneNodeView, 'id' | 'name' | 'kind'>): SceneNodeView {
  return {
    parentId: null,
    children: [],
    transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    visible: true,
    locked: false,
    frozen: false,
    renderable: partial.kind === 'mesh' || Boolean(partial.isWholeModel),
    ...partial,
  }
}

describe('场景大纲自动归类', () => {
  it('能按构件类型、整机标记、区域标注、机位灯光精确归入对应专业大类', () => {
    expect(classifySceneNode(makeNode({ id: 'p1', name: '0#墩-1#桩', kind: 'mesh', componentType: 'pile' })).categoryId).toBe(
      'cat:substructure',
    )
    expect(
      classifySceneNode(makeNode({ id: 'g1', name: '第3联小箱梁', kind: 'mesh', componentType: 'boxGirder' })).categoryId,
    ).toBe('cat:superstructure')
    expect(
      classifySceneNode(makeNode({ id: 'r1', name: '北侧施工便道', kind: 'mesh', componentType: 'temporaryRoad' })).categoryId,
    ).toBe('cat:road')
    expect(
      classifySceneNode(
        makeNode({
          id: 'eq1',
          name: '徐工25T汽车吊',
          kind: 'group',
          isWholeModel: true,
          wholeModelLabel: '施工机械',
          tags: ['施工设备'],
        }),
      ).categoryId,
    ).toBe('cat:equipment')
    expect(
      classifySceneNode(makeNode({ id: 'rw1', name: '沪昆铁路接触网支柱', kind: 'mesh', tags: ['铁路'] })).categoryId,
    ).toBe('cat:environment')
    expect(
      classifySceneNode(makeNode({ id: 'z1', name: '跨铁封锁区', kind: 'group', zoneRole: 'parent' })).categoryId,
    ).toBe('cat:annotations')
    expect(
      classifySceneNode(makeNode({ id: 'ti1', name: '净空控制点', kind: 'annotation', isTextIndicator: true })).categoryId,
    ).toBe('cat:annotations')
    expect(classifySceneNode(makeNode({ id: 'c1', name: '主视角机位', kind: 'camera' })).categoryId).toBe(
      'cat:camerasLights',
    )
    expect(classifySceneNode(makeNode({ id: 'l1', name: '主太阳光', kind: 'light' })).categoryId).toBe(
      'cat:camerasLights',
    )
    expect(
      classifySceneNode(makeNode({ id: 'wm1', name: '周边厂房模型', kind: 'group', isWholeModel: true })).categoryId,
    ).toBe('cat:other')
  })

  it('无明确标签/类型时可回退参考父级编组语义进行归类', () => {
    const grp = makeNode({ id: 'grp-env', name: '周边环境与人文景观', kind: 'group', children: ['m-box'], tags: ['周边环境'] })
    const child = makeNode({ id: 'm-box', name: '区块A', kind: 'mesh', parentId: 'grp-env' })
    const tree = buildAutoCategorizedTree([grp, child])
    const envCat = tree.find((c) => c.id === 'cat:environment')
    expect(envCat).toBeDefined()
    expect(envCat!.leafIds).toEqual(['m-box'])
  })

  it('大类内仅单一子类或条目 <= 6 时直出叶子，超过阈值时自动展开二级子分类', () => {
    const nodes: SceneNodeView[] = []
    for (let i = 0; i < 5; i++) {
      nodes.push(makeNode({ id: `pile-${i}`, name: `桩-${i}`, kind: 'mesh', componentType: 'pile' }))
    }
    for (let i = 0; i < 3; i++) {
      nodes.push(makeNode({ id: `cap-${i}`, name: `承台-${i}`, kind: 'mesh', componentType: 'pileCap' }))
    }
    const cam = makeNode({ id: 'cam-1', name: '机位1', kind: 'camera' })
    const lit = makeNode({ id: 'lit-1', name: '主光', kind: 'light', visible: false })
    nodes.push(cam, lit)

    const tree = buildAutoCategorizedTree(nodes)
    const subCat = tree.find((c) => c.id === 'cat:substructure')!
    expect(subCat.totalCount).toBe(8)
    expect(subCat.subcategories.map((s) => s.label)).toEqual(['钻孔灌注桩', '承台 · 系梁'])

    const camCat = tree.find((c) => c.id === 'cat:camerasLights')!
    expect(camCat.totalCount).toBe(2)
    expect(camCat.visibleCount).toBe(1)
    expect(camCat.subcategories).toEqual([])
  })

  it('planAutoGroupLooseRootNodes 仅规划根级散落对象，不打乱已有普通编组和锁定对象', () => {
    const nodes: SceneNodeView[] = [
      makeNode({ id: 'grp-bridge', name: '全桥模型', kind: 'group', children: ['pile-1'] }),
      makeNode({ id: 'pile-1', name: '0#桩', kind: 'mesh', parentId: 'grp-bridge', componentType: 'pile' }),
      makeNode({ id: 'eq-1', name: '挖掘机', kind: 'group', isWholeModel: true, wholeModelLabel: '施工机械' }),
      makeNode({ id: 'cam-1', name: '机位1', kind: 'camera' }),
      makeNode({ id: 'locked-1', name: '锁定灯光', kind: 'light', locked: true }),
    ]
    const moves = planAutoGroupLooseRootNodes(nodes, ['grp-bridge', 'eq-1', 'cam-1', 'locked-1'])
    expect(moves.map((m) => m.objectId)).toEqual(['eq-1', 'cam-1'])
    expect(moves[0]!.categoryId).toBe('cat:equipment')
    expect(moves[1]!.categoryId).toBe('cat:camerasLights')
  })

  it('5000 个节点构建自动归类树耗时保持在极低水平', () => {
    const nodes: SceneNodeView[] = []
    const kinds = ['pile', 'pileCap', 'pierShaft', 'boxGirder', 'parapet', 'temporaryRoad']
    for (let i = 0; i < 5000; i++) {
      nodes.push(
        makeNode({
          id: `n-${i}`,
          name: `构件-${i}`,
          kind: 'mesh',
          componentType: kinds[i % kinds.length],
        }),
      )
    }
    const t0 = performance.now()
    const tree = buildAutoCategorizedTree(nodes)
    const elapsed = performance.now() - t0
    expect(tree.length).toBe(3)
    expect(elapsed).toBeLessThan(100)
  })
})
