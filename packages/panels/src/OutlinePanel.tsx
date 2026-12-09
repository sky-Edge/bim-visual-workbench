import { memo, useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type ReactElement } from 'react'
import { buildAutoCategorizedTree, type AutoCategoryGroup } from './outline-categorizer'
import type { OutlinePanelProps, OutlineViewMode, SceneNodeView } from './types'

const ICON_COLOR: Record<SceneNodeView['kind'], string> = {
  mesh: '#7fb3ff',
  group: '#8b98a9',
  camera: '#c8a2ff',
  light: '#ffd479',
  annotation: '#7ee0c0',
}

const ROOT_DROP = '__root__'
const ROW_HEIGHT = 26
const OVERSCAN_ROWS = 12
const VIEW_MODE_STORAGE_KEY = 'bimvz/outlineViewMode'

function readInitialViewMode(fallback?: OutlineViewMode): OutlineViewMode {
  if (fallback) return fallback
  try {
    return localStorage.getItem(VIEW_MODE_STORAGE_KEY) === 'category' ? 'category' : 'tree'
  } catch {
    return 'tree'
  }
}

function KindIcon({ kind, isWholeModel }: { kind: SceneNodeView['kind']; isWholeModel?: boolean }): ReactElement {
  const effectiveKind: SceneNodeView['kind'] = isWholeModel ? 'mesh' : kind
  const c = ICON_COLOR[effectiveKind]
  if (effectiveKind === 'group') {
    return (
      <svg className="bv-ico" viewBox="0 0 14 14" width="14" height="14" aria-hidden>
        <path d="M1.5 4.2h4l1.2 1.4h5.8v6.2h-11z" fill="none" stroke={c} strokeWidth="1.1" />
      </svg>
    )
  }
  if (effectiveKind === 'camera') {
    return (
      <svg className="bv-ico" viewBox="0 0 14 14" width="14" height="14" aria-hidden>
        <path d="M1.8 4.4h6.1v5.2H1.8z" fill="none" stroke={c} strokeWidth="1.1" />
        <path d="M8.2 6.2l4-1.6v4.8l-4-1.6z" fill="none" stroke={c} strokeWidth="1.1" />
      </svg>
    )
  }
  if (effectiveKind === 'light') {
    return (
      <svg className="bv-ico" viewBox="0 0 14 14" width="14" height="14" aria-hidden>
        <circle cx="7" cy="7" r="3" fill="none" stroke={c} strokeWidth="1.1" />
        <path d="M7 1v1.6M7 11.4V13M1 7h1.6M11.4 7H13M2.8 2.8l1.1 1.1M10.1 10.1l1.1 1.1M11.2 2.8l-1.1 1.1M3.9 10.1L2.8 11.2" stroke={c} strokeWidth="1" />
      </svg>
    )
  }
  if (effectiveKind === 'annotation') {
    return (
      <svg className="bv-ico" viewBox="0 0 14 14" width="14" height="14" aria-hidden>
        <path d="M2 3h10M7 3v9M4.4 12h5.2" stroke={c} strokeWidth="1.1" fill="none" />
      </svg>
    )
  }
  return (
    <svg className="bv-ico" viewBox="0 0 14 14" width="14" height="14" aria-hidden>
      <path d="M7 1.4l5.2 2.7v5.8L7 12.6 1.8 9.9V4.1z" fill="none" stroke={c} strokeWidth="1.1" />
    </svg>
  )
}

function EyeIcon({ on }: { on: boolean }): ReactElement {
  return on ? (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
      <path d="M1 8s2.6-4.4 7-4.4S15 8 15 8s-2.6 4.4-7 4.4S1 8 1 8z" fill="none" stroke="currentColor" strokeWidth="1.1" />
      <circle cx="8" cy="8" r="2" fill="none" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  ) : (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
      <path d="M1 8s2.6-4.4 7-4.4c1.6 0 3 .5 4.2 1.2M15 8s-2.6 4.4-7 4.4c-1.6 0-3-.5-4.2-1.2" fill="none" stroke="currentColor" strokeWidth="1.1" />
      <path d="M2 14L14 2" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  )
}

type FlatRow =
  | {
      type: 'category'
      key: string
      id: string
      label: string
      color: string
      totalCount: number
      visibleCount: number
      leafIds: string[]
      depth: 0 | 1
      hasChildren: boolean
      open: boolean
    }
  | {
      type: 'node'
      key: string
      node: SceneNodeView
      depth: number
      hasChildren: boolean
      open: boolean
    }

interface CategoryRowProps {
  row: Extract<FlatRow, { type: 'category' }>
  topPx: number
  onToggleGroup: (id: string) => void
  onToggleGroupVisible: (leafIds: string[], nextVisible: boolean) => void
}

const CategoryRow = memo(function CategoryRow({
  row,
  topPx,
  onToggleGroup,
  onToggleGroupVisible,
}: CategoryRowProps): ReactElement {
  const allHidden = row.visibleCount === 0
  const partialVisible = row.visibleCount > 0 && row.visibleCount < row.totalCount
  return (
    <div
      className={`bv-row bv-cat-row${row.depth === 1 ? ' is-sub' : ''}${allHidden ? ' is-hidden' : ''}`}
      style={{ top: topPx, paddingLeft: 6 + row.depth * 14 }}
      onClick={() => onToggleGroup(row.id)}
      title={`${row.label}（${row.visibleCount}/${row.totalCount} 可见）`}
    >
      <span className={`bv-chev${row.hasChildren ? '' : ' is-empty'}`}>
        {row.hasChildren ? (row.open ? '▾' : '▸') : ''}
      </span>
      <span className="bv-cat-dot" style={{ backgroundColor: row.color }} aria-hidden />
      <span className="bv-name">{row.label}</span>
      <span className="bv-cat-count">{row.totalCount}</span>
      <button
        className={`bv-eye${partialVisible ? ' is-partial' : ''}`}
        title={allHidden ? '全部显示该分类' : '全部隐藏该分类'}
        onClick={(e) => {
          e.stopPropagation()
          onToggleGroupVisible(row.leafIds, allHidden)
        }}
      >
        <EyeIcon on={!allHidden} />
      </button>
    </div>
  )
})

interface NodeRowProps {
  row: Extract<FlatRow, { type: 'node' }>
  topPx: number
  selected: boolean
  isDrop: boolean
  canDrag: boolean
  onRowClick: (e: MouseEvent<HTMLDivElement>, id: string) => void
  onRowDoubleClick: (id: string) => void
  onToggleOpen: (id: string) => void
  onToggleVisible: (id: string) => void
  onDragStart?: (e: DragEvent<HTMLDivElement>, id: string) => void
  onDragOver?: (e: DragEvent<HTMLDivElement>, node: SceneNodeView) => void
  onDrop?: (e: DragEvent<HTMLDivElement>, node: SceneNodeView) => void
  onDragEnd?: () => void
}

const NodeRow = memo(function NodeRow({
  row,
  topPx,
  selected,
  isDrop,
  canDrag,
  onRowClick,
  onRowDoubleClick,
  onToggleOpen,
  onToggleVisible,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: NodeRowProps): ReactElement {
  const { node, depth, hasChildren, open } = row
  return (
    <div
      className={`bv-row${selected ? ' is-selected' : ''}${node.visible ? '' : ' is-hidden'}${isDrop ? ' is-drop' : ''}`}
      style={{ top: topPx, paddingLeft: 6 + depth * 14 }}
      draggable={canDrag}
      onClick={(e) => onRowClick(e, node.id)}
      onDoubleClick={() => onRowDoubleClick(node.id)}
      onDragStart={canDrag && onDragStart ? (e) => onDragStart(e, node.id) : undefined}
      onDragOver={canDrag && onDragOver ? (e) => onDragOver(e, node) : undefined}
      onDrop={canDrag && onDrop ? (e) => onDrop(e, node) : undefined}
      onDragEnd={canDrag ? onDragEnd : undefined}
      title={`${node.name}　${node.id}${canDrag ? '　可拖动改父子' : ''}`}
    >
      <span
        className={`bv-chev${hasChildren ? '' : ' is-empty'}`}
        onClick={(e) => {
          e.stopPropagation()
          if (hasChildren) onToggleOpen(node.id)
        }}
      >
        {hasChildren ? (open ? '▾' : '▸') : ''}
      </span>
      <KindIcon kind={node.kind} isWholeModel={node.isWholeModel} />
      <span className="bv-name">{node.name}</span>
      {(node.zoneRole || node.isTextIndicator) && (
        <span
          className={`bv-role-badge${node.zoneRole === 'parent' ? ' is-parent' : node.zoneRole === 'child' ? ' is-child' : ''}`}
          style={node.zoneColor ? { borderColor: node.zoneColor, color: node.zoneColor } : undefined}
          title={
            node.isTextIndicator
              ? '三维文字指示'
              : node.zoneRole === 'parent'
                ? '母级高亮区域'
                : node.zoneRole === 'child'
                  ? '子级高亮区域'
                  : '独立高亮区域'
          }
        >
          {node.isTextIndicator ? '指示' : node.zoneRole === 'parent' ? '母区' : node.zoneRole === 'child' ? '子区' : '区域'}
        </span>
      )}
      <span className="bv-dots">
        <i className={`bv-dot d-vis${node.visible ? ' on' : ''}`} title="显示" />
        <i className={`bv-dot d-frz${node.frozen ? ' on' : ''}`} title="冻结" />
        <i className={`bv-dot d-lck${node.locked ? ' on' : ''}`} title="锁定" />
        <i className={`bv-dot d-rnd${node.renderable ? ' on' : ''}`} title="可渲染" />
      </span>
      <button
        className="bv-eye"
        title={node.visible ? '隐藏' : '显示'}
        onClick={(e) => {
          e.stopPropagation()
          onToggleVisible(node.id)
        }}
      >
        <EyeIcon on={node.visible} />
      </button>
    </div>
  )
})

function matchesQuery(node: SceneNodeView, q: string): boolean {
  if (node.name.toLowerCase().includes(q)) return true
  if (node.componentType && node.componentType.toLowerCase().includes(q)) return true
  if (node.wholeModelLabel && node.wholeModelLabel.toLowerCase().includes(q)) return true
  if (node.tags) {
    for (let i = 0; i < node.tags.length; i++) {
      if (node.tags[i]!.toLowerCase().includes(q)) return true
    }
  }
  return false
}

export function OutlinePanel({
  nodes,
  rootIds,
  selectedId,
  selectedIds,
  onSelect,
  onSelectWithOp,
  onToggleVisible,
  onBatchToggleVisible,
  onActivate,
  onReparent,
  onAutoGroupScene,
  defaultViewMode,
}: OutlinePanelProps): ReactElement {
  const map = useMemo(() => {
    const m = new Map<string, SceneNodeView>()
    for (let i = 0; i < nodes.length; i++) m.set(nodes[i]!.id, nodes[i]!)
    return m
  }, [nodes])

  const selectedSet = useMemo(
    () => new Set(selectedIds && selectedIds.length > 0 ? selectedIds : selectedId ? [selectedId] : []),
    [selectedIds, selectedId],
  )

  const [viewMode, setViewMode] = useState<OutlineViewMode>(() => readInitialViewMode(defaultViewMode))
  const [searchText, setSearchText] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['g-site', 'g-yard', 'g-pier0', 'g-pile0']))
  const [catExpanded, setCatExpanded] = useState<Set<string>>(
    () => new Set(['cat:substructure', 'cat:superstructure', 'cat:equipment', 'cat:camerasLights']),
  )
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [scrollRowStart, setScrollRowStart] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(600)

  const switchViewMode = useCallback((mode: OutlineViewMode) => {
    setViewMode(mode)
    try {
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode)
    } catch {
      /* ignore */
    }
  }, [])

  // 构建自动归类树（仅在需要时按节点列表增量计算）
  const categoryTree: AutoCategoryGroup[] = useMemo(() => {
    if (viewMode !== 'category') return []
    return buildAutoCategorizedTree(nodes)
  }, [viewMode, nodes])

  // 建立节点 ID -> 所属分类/子分类路径索引，供视口选中时自动展开
  const nodeCategoryPath = useMemo(() => {
    const lookup = new Map<string, { catId: string; subId?: string }>()
    for (let i = 0; i < categoryTree.length; i++) {
      const cat = categoryTree[i]!
      if (cat.subcategories.length > 0) {
        for (let j = 0; j < cat.subcategories.length; j++) {
          const sub = cat.subcategories[j]!
          for (let k = 0; k < sub.nodeIds.length; k++) {
            lookup.set(sub.nodeIds[k]!, { catId: cat.id, subId: sub.id })
          }
        }
      } else {
        for (let k = 0; k < cat.leafIds.length; k++) {
          lookup.set(cat.leafIds[k]!, { catId: cat.id })
        }
      }
    }
    return lookup
  }, [categoryTree])

  // 从视口选中时，自动展开它的祖先或所属自动分类，保证大纲里看得见
  useEffect(() => {
    if (!selectedId) return
    if (viewMode === 'category') {
      const path = nodeCategoryPath.get(selectedId)
      if (!path) return
      setCatExpanded((prev) => {
        const needCat = !prev.has(path.catId)
        const needSub = Boolean(path.subId && !prev.has(path.subId))
        if (!needCat && !needSub) return prev
        const next = new Set(prev)
        next.add(path.catId)
        if (path.subId) next.add(path.subId)
        return next
      })
      return
    }
    const ancestors: string[] = []
    let cur = map.get(selectedId)
    while (cur && cur.parentId) {
      ancestors.push(cur.parentId)
      cur = map.get(cur.parentId)
    }
    if (ancestors.length === 0) return
    setExpanded((prev) => {
      let changed = false
      for (const id of ancestors) {
        if (!prev.has(id)) {
          changed = true
          break
        }
      }
      if (!changed) return prev
      const next = new Set(prev)
      for (const id of ancestors) next.add(id)
      return next
    })
  }, [selectedId, map, viewMode, nodeCategoryPath])

  const query = searchText.trim().toLowerCase()

  // 搜索过滤：结构模式下保留命中节点及其祖先；分类模式下按匹配节点过滤分组
  const treeMatchSet = useMemo(() => {
    if (!query || viewMode !== 'tree') return null
    const keep = new Set<string>()
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]!
      if (!matchesQuery(n, query)) continue
      let cur: SceneNodeView | undefined = n
      let guard = 0
      while (cur && guard++ < 64) {
        if (keep.has(cur.id)) break
        keep.add(cur.id)
        cur = cur.parentId ? map.get(cur.parentId) : undefined
      }
    }
    return keep
  }, [query, viewMode, nodes, map])

  // 扁平化当前可见树，同步产出虚拟行列表与 O(1) Shift 连选索引表
  const { flatRows, visibleOrder, nodeIndexMap, expandableIds } = useMemo(() => {
    const rows: FlatRow[] = []
    const order: string[] = []
    const indexMap = new Map<string, number>()
    const expandables: string[] = []

    if (viewMode === 'category') {
      for (let i = 0; i < categoryTree.length; i++) {
        const cat = categoryTree[i]!
        const catQueryMatch = query ? cat.label.toLowerCase().includes(query) : false
        const matchingIds = new Set<string>()
        if (query && !catQueryMatch) {
          for (let k = 0; k < cat.leafIds.length; k++) {
            const nid = cat.leafIds[k]!
            const n = map.get(nid)
            if (n && matchesQuery(n, query)) matchingIds.add(nid)
          }
          if (matchingIds.size === 0) continue
        }

        expandables.push(cat.id)
        const catOpen = Boolean(query) || catExpanded.has(cat.id)
        const catLeafIds =
          query && !catQueryMatch ? cat.leafIds.filter((id) => matchingIds.has(id)) : cat.leafIds
        let catVisibleCount = 0
        for (let k = 0; k < catLeafIds.length; k++) {
          if (map.get(catLeafIds[k]!)?.visible) catVisibleCount++
        }

        rows.push({
          type: 'category',
          key: cat.id,
          id: cat.id,
          label: cat.label,
          color: cat.color,
          totalCount: catLeafIds.length,
          visibleCount: catVisibleCount,
          leafIds: catLeafIds,
          depth: 0,
          hasChildren: catLeafIds.length > 0,
          open: catOpen,
        })

        if (!catOpen) continue

        if (cat.subcategories.length > 0) {
          for (let j = 0; j < cat.subcategories.length; j++) {
            const sub = cat.subcategories[j]!
            const subQueryMatch = query ? catQueryMatch || sub.label.toLowerCase().includes(query) : false
            const subNodeIds =
              query && !subQueryMatch ? sub.nodeIds.filter((id) => matchingIds.has(id)) : sub.nodeIds
            if (subNodeIds.length === 0) continue
            let subVisCount = 0
            for (let k = 0; k < subNodeIds.length; k++) {
              if (map.get(subNodeIds[k]!)?.visible) subVisCount++
            }
            expandables.push(sub.id)
            const subOpen = Boolean(query) || catExpanded.has(sub.id)
            rows.push({
              type: 'category',
              key: sub.id,
              id: sub.id,
              label: sub.label,
              color: sub.color,
              totalCount: subNodeIds.length,
              visibleCount: subVisCount,
              leafIds: subNodeIds,
              depth: 1,
              hasChildren: true,
              open: subOpen,
            })
            if (!subOpen) continue
            for (let k = 0; k < subNodeIds.length; k++) {
              const node = map.get(subNodeIds[k]!)
              if (!node) continue
              indexMap.set(node.id, order.length)
              order.push(node.id)
              rows.push({
                type: 'node',
                key: node.id,
                node,
                depth: 2,
                hasChildren: false,
                open: false,
              })
            }
          }
        } else {
          for (let k = 0; k < catLeafIds.length; k++) {
            const node = map.get(catLeafIds[k]!)
            if (!node) continue
            indexMap.set(node.id, order.length)
            order.push(node.id)
            rows.push({
              type: 'node',
              key: node.id,
              node,
              depth: 1,
              hasChildren: false,
              open: false,
            })
          }
        }
      }
      return { flatRows: rows, visibleOrder: order, nodeIndexMap: indexMap, expandableIds: expandables }
    }

    const walk = (id: string, depth: number): void => {
      if (treeMatchSet && !treeMatchSet.has(id)) return
      const node = map.get(id)
      if (!node) return
      const hasChildren = node.children.length > 0
      if (hasChildren) expandables.push(id)
      const open = Boolean(query) || expanded.has(id)
      indexMap.set(id, order.length)
      order.push(id)
      rows.push({
        type: 'node',
        key: id,
        node,
        depth,
        hasChildren,
        open,
      })
      if (hasChildren && open) {
        for (let i = 0; i < node.children.length; i++) {
          walk(node.children[i]!, depth + 1)
        }
      }
    }

    for (let i = 0; i < rootIds.length; i++) {
      walk(rootIds[i]!, 0)
    }

    return { flatRows: rows, visibleOrder: order, nodeIndexMap: indexMap, expandableIds: expandables }
  }, [viewMode, categoryTree, query, map, catExpanded, treeMatchSet, expanded, rootIds])

  // 当选中的行在可视区域之外时自动滚动定位
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !selectedId) return
    let rowIdx = -1
    for (let i = 0; i < flatRows.length; i++) {
      const r = flatRows[i]!
      if (r.type === 'node' && r.node.id === selectedId) {
        rowIdx = i
        break
      }
    }
    if (rowIdx < 0) return
    const rowTop = rowIdx * ROW_HEIGHT
    const rowBottom = rowTop + ROW_HEIGHT
    const viewTop = el.scrollTop
    const viewBottom = viewTop + el.clientHeight
    if (el.clientHeight > 0) {
      if (rowTop < viewTop) el.scrollTop = rowTop
      else if (rowBottom > viewBottom) el.scrollTop = Math.max(0, rowBottom - el.clientHeight)
    }
  }, [selectedId, flatRows])

  // 监听大纲滚动容器尺寸变化以驱动虚拟视窗计算
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const syncHeight = (): void => {
      const h = el.clientHeight
      if (h > 0) setViewportHeight(h)
    }
    syncHeight()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(syncHeight)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const handleScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const nextStart = Math.max(0, Math.floor(el.scrollTop / ROW_HEIGHT) - OVERSCAN_ROWS)
    setScrollRowStart((prev) => (prev === nextStart ? prev : nextStart))
  }, [])

  const toggleTreeExpanded = useCallback((id: string): void => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const toggleCatExpanded = useCallback((id: string): void => {
    setCatExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const handleToggleAllExpand = useCallback(() => {
    const targetSet = viewMode === 'category' ? catExpanded : expanded
    const allOpen = expandableIds.length > 0 && expandableIds.every((id) => targetSet.has(id))
    const next = allOpen ? new Set<string>() : new Set(expandableIds)
    if (viewMode === 'category') setCatExpanded(next)
    else setExpanded(next)
  }, [viewMode, catExpanded, expanded, expandableIds])

  const handleToggleCategoryVisible = useCallback(
    (leafIds: string[], nextVisible: boolean): void => {
      if (onBatchToggleVisible) {
        onBatchToggleVisible(leafIds, nextVisible)
        return
      }
      for (let i = 0; i < leafIds.length; i++) {
        const id = leafIds[i]!
        const n = map.get(id)
        if (n && n.visible !== nextVisible) onToggleVisible(id)
      }
    },
    [onBatchToggleVisible, onToggleVisible, map],
  )

  const resetDrag = useCallback((): void => {
    setDragId(null)
    setDropTarget(null)
  }, [])

  /** 拖到普通组节点＝成为子级；拖到高亮区域（当拖动对象也是区域或文字指示时）＝成为其子级；拖到网格/整体模型/机位＝与它同级；空白＝根级 */
  const dropParentOf = useCallback(
    (node: SceneNodeView): string => {
      const dragging = dragId ? map.get(dragId) : undefined
      const isZoneOrIndicatorDrag = Boolean(dragging?.zoneRole || dragging?.isTextIndicator)
      if (isZoneOrIndicatorDrag && node.zoneRole) return node.id
      return node.kind === 'group' && !node.isWholeModel ? node.id : (node.parentId ?? ROOT_DROP)
    },
    [dragId, map],
  )

  const handleRowClick = useCallback(
    (e: MouseEvent<HTMLDivElement>, id: string): void => {
      if (onSelectWithOp) {
        if (e.ctrlKey || e.metaKey) {
          onSelectWithOp([id], 'toggle')
          return
        }
        if (e.shiftKey && selectedId) {
          const a = nodeIndexMap.get(selectedId)
          const b = nodeIndexMap.get(id)
          if (a !== undefined && b !== undefined) {
            const start = Math.min(a, b)
            const end = Math.max(a, b)
            onSelectWithOp(visibleOrder.slice(start, end + 1), 'add')
            return
          }
        }
      }
      onSelect(id)
    },
    [onSelect, onSelectWithOp, selectedId, nodeIndexMap, visibleOrder],
  )

  const handleRowDoubleClick = useCallback(
    (id: string): void => {
      onActivate?.(id)
    },
    [onActivate],
  )

  const handleDragStart = useCallback(
    (e: DragEvent<HTMLDivElement>, id: string): void => {
      if (!onReparent) return
      e.stopPropagation()
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('text/plain', id)
      setDragId(id)
      setDropTarget(null)
    },
    [onReparent],
  )

  const handleDragOver = useCallback(
    (e: DragEvent<HTMLDivElement>, node: SceneNodeView): void => {
      if (!onReparent || !dragId) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      setDropTarget(dropParentOf(node))
    },
    [onReparent, dragId, dropParentOf],
  )

  const handleDrop = useCallback(
    (e: DragEvent<HTMLDivElement>, node: SceneNodeView): void => {
      if (!onReparent || !dragId) return
      e.preventDefault()
      e.stopPropagation()
      const parentId = dropParentOf(node)
      if (parentId !== dragId) onReparent(dragId, parentId === ROOT_DROP ? null : parentId)
      resetDrag()
    },
    [onReparent, dragId, dropParentOf, resetDrag],
  )

  const visibleRowCount = Math.ceil(Math.max(viewportHeight, 300) / ROW_HEIGHT) + OVERSCAN_ROWS * 2
  const startIdx = Math.min(scrollRowStart, Math.max(0, flatRows.length - 1))
  const endIdx = Math.min(flatRows.length, startIdx + visibleRowCount)
  const totalHeight = flatRows.length * ROW_HEIGHT
  const canDrag = Boolean(onReparent) && viewMode === 'tree'

  const activeExpandSet = viewMode === 'category' ? catExpanded : expanded
  const allExpanded = expandableIds.length > 0 && expandableIds.every((id) => activeExpandSet.has(id))

  return (
    <div className={`bv-outline${dragId ? ' is-dragging' : ''}`}>
      <div className="bv-outline-toolbar">
        <div className="bv-outline-search">
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="搜索构件 / 标签..."
            aria-label="搜索场景大纲"
          />
          {searchText && (
            <button
              type="button"
              className="bv-outline-clear"
              title="清除搜索"
              onClick={() => setSearchText('')}
            >
              ×
            </button>
          )}
        </div>
        <div className="bv-outline-actions">
          <div className="bv-outline-seg" role="tablist" aria-label="大纲视图模式">
            <button
              type="button"
              className={`bv-outline-seg-btn${viewMode === 'tree' ? ' is-active' : ''}`}
              onClick={() => switchViewMode('tree')}
              title="按场景原始层级显示"
            >
              结构
            </button>
            <button
              type="button"
              className={`bv-outline-seg-btn${viewMode === 'category' ? ' is-active' : ''}`}
              onClick={() => switchViewMode('category')}
              title="按工程专业语义自动归类总览（不改动模型结构）"
            >
              自动归类
            </button>
          </div>
          <button
            type="button"
            className="bv-outline-tool-btn"
            onClick={handleToggleAllExpand}
            title={allExpanded ? '全部折叠' : '全部展开'}
          >
            {allExpanded ? '折叠' : '展开'}
          </button>
          {onAutoGroupScene && (
            <button
              type="button"
              className="bv-outline-tool-btn is-accent"
              onClick={onAutoGroupScene}
              title="将根目录散落对象按自动归类整理进场景编组（支持 Ctrl+Z 撤销）"
            >
              一键归组
            </button>
          )}
        </div>
      </div>

      <div
        ref={scrollRef}
        className="bv-outline-scroll"
        onScroll={handleScroll}
        onDragOver={(e) => {
          if (!canDrag || !dragId || e.target !== e.currentTarget) return
          e.preventDefault()
          setDropTarget(ROOT_DROP)
        }}
        onDrop={(e) => {
          if (!canDrag || !dragId || e.target !== e.currentTarget) return
          e.preventDefault()
          onReparent?.(dragId, null)
          resetDrag()
        }}
      >
        {flatRows.length === 0 ? (
          <div className="bv-outline-empty">
            {query ? `未找到匹配「${searchText.trim()}」的对象` : '场景暂无对象'}
          </div>
        ) : (
          <div className="bv-outline-spacer" style={{ height: totalHeight }}>
            {flatRows.slice(startIdx, endIdx).map((row, offset) => {
              const topPx = (startIdx + offset) * ROW_HEIGHT
              if (row.type === 'category') {
                return (
                  <CategoryRow
                    key={row.key}
                    row={row}
                    topPx={topPx}
                    onToggleGroup={toggleCatExpanded}
                    onToggleGroupVisible={handleToggleCategoryVisible}
                  />
                )
              }
              const isDrop =
                dropTarget === row.node.id ||
                (dropTarget === ROOT_DROP && row.node.parentId === null && dragId !== null)
              return (
                <NodeRow
                  key={row.key}
                  row={row}
                  topPx={topPx}
                  selected={selectedSet.has(row.node.id)}
                  isDrop={isDrop}
                  canDrag={canDrag}
                  onRowClick={handleRowClick}
                  onRowDoubleClick={handleRowDoubleClick}
                  onToggleOpen={toggleTreeExpanded}
                  onToggleVisible={onToggleVisible}
                  onDragStart={handleDragStart}
                  onDragOver={handleDragOver}
                  onDrop={handleDrop}
                  onDragEnd={resetDrag}
                />
              )
            })}
          </div>
        )}
        {dragId && <div className="bv-drop-hint">拖到组＝成为子级 · 拖到对象＝同级 · 拖到空白＝根级</div>}
      </div>
    </div>
  )
}
