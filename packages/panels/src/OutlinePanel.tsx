import { useEffect, useMemo, useState, type ReactElement } from 'react'
import type { OutlinePanelProps, SceneNodeView } from './types'

const ICON_COLOR: Record<SceneNodeView['kind'], string> = {
  mesh: '#7fb3ff',
  group: '#8b98a9',
  camera: '#c8a2ff',
  light: '#ffd479',
  annotation: '#7ee0c0',
}

const ROOT_DROP = '__root__'

function KindIcon({ kind }: { kind: SceneNodeView['kind'] }): ReactElement {
  const c = ICON_COLOR[kind]
  if (kind === 'group') {
    return (
      <svg className="bv-ico" viewBox="0 0 14 14" width="14" height="14" aria-hidden>
        <path d="M1.5 4.2h4l1.2 1.4h5.8v6.2h-11z" fill="none" stroke={c} strokeWidth="1.1" />
      </svg>
    )
  }
  if (kind === 'camera') {
    return (
      <svg className="bv-ico" viewBox="0 0 14 14" width="14" height="14" aria-hidden>
        <path d="M1.8 4.4h6.1v5.2H1.8z" fill="none" stroke={c} strokeWidth="1.1" />
        <path d="M8.2 6.2l4-1.6v4.8l-4-1.6z" fill="none" stroke={c} strokeWidth="1.1" />
      </svg>
    )
  }
  if (kind === 'light') {
    return (
      <svg className="bv-ico" viewBox="0 0 14 14" width="14" height="14" aria-hidden>
        <circle cx="7" cy="7" r="3" fill="none" stroke={c} strokeWidth="1.1" />
        <path d="M7 1v1.6M7 11.4V13M1 7h1.6M11.4 7H13M2.8 2.8l1.1 1.1M10.1 10.1l1.1 1.1M11.2 2.8l-1.1 1.1M3.9 10.1L2.8 11.2" stroke={c} strokeWidth="1" />
      </svg>
    )
  }
  if (kind === 'annotation') {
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

export function OutlinePanel({
  nodes,
  rootIds,
  selectedId,
  onSelect,
  onToggleVisible,
  onActivate,
  onReparent,
}: OutlinePanelProps): ReactElement {
  const map = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(['g-site', 'g-yard', 'g-pier0', 'g-pile0'])
  )
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)

  // 从视口选中时，自动展开它的祖先，保证大纲里看得见
  useEffect(() => {
    if (!selectedId) return
    const ancestors: string[] = []
    let cur = map.get(selectedId)
    while (cur && cur.parentId) {
      ancestors.push(cur.parentId)
      cur = map.get(cur.parentId)
    }
    if (ancestors.length === 0) return
    setExpanded((prev) => {
      const next = new Set(prev)
      let changed = false
      for (const id of ancestors) {
        if (!next.has(id)) {
          next.add(id)
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [selectedId, map])

  const toggle = (id: string): void => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const resetDrag = (): void => {
    setDragId(null)
    setDropTarget(null)
  }

  /** 拖到组节点＝成为子级；拖到网格/机位＝与它同级；空白＝根级 */
  const dropParentOf = (node: SceneNodeView): string =>
    node.kind === 'group' ? node.id : (node.parentId ?? ROOT_DROP)

  const rows: ReactElement[] = []

  const walk = (id: string, depth: number): void => {
    const node = map.get(id)
    if (!node) return
    const hasChildren = node.children.length > 0
    const open = expanded.has(id)
    const selected = selectedId === id

    rows.push(
      <div
        key={id}
        className={`bv-row${selected ? ' is-selected' : ''}${node.visible ? '' : ' is-hidden'}${dropTarget === id || (dropTarget === ROOT_DROP && node.parentId === null && dragId !== null) ? ' is-drop' : ''}`}
        style={{ paddingLeft: 6 + depth * 14 }}
        draggable={!!onReparent}
        onClick={() => onSelect(id)}
        onDoubleClick={() => onActivate?.(id)}
        onDragStart={(e) => {
          if (!onReparent) return
          e.stopPropagation()
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', id)
          setDragId(id)
          setDropTarget(null)
        }}
        onDragOver={(e) => {
          if (!onReparent || !dragId) return
          e.preventDefault()
          e.stopPropagation()
          e.dataTransfer.dropEffect = 'move'
          setDropTarget(dropParentOf(node))
        }}
        onDrop={(e) => {
          if (!onReparent || !dragId) return
          e.preventDefault()
          e.stopPropagation()
          const parentId = dropParentOf(node)
          if (parentId !== dragId) onReparent(dragId, parentId === ROOT_DROP ? null : parentId)
          resetDrag()
        }}
        onDragEnd={resetDrag}
        title={`${node.name}　${node.id}${onReparent ? '　可拖动改父子' : ''}`}
      >
        <span
          className={`bv-chev${hasChildren ? '' : ' is-empty'}`}
          onClick={(e) => {
            e.stopPropagation()
            if (hasChildren) toggle(id)
          }}
        >
          {hasChildren ? (open ? '▾' : '▸') : ''}
        </span>
        <KindIcon kind={node.kind} />
        <span className="bv-name">{node.name}</span>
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
            onToggleVisible(id)
          }}
        >
          <EyeIcon on={node.visible} />
        </button>
      </div>
    )

    if (hasChildren && open) {
      for (const child of node.children) walk(child, depth + 1)
    }
  }

  for (const id of rootIds) walk(id, 0)

  return (
    <div
      className={`bv-outline${dragId ? ' is-dragging' : ''}`}
      onDragOver={(e) => {
        if (!onReparent || !dragId || e.target !== e.currentTarget) return
        e.preventDefault()
        setDropTarget(ROOT_DROP)
      }}
      onDrop={(e) => {
        if (!onReparent || !dragId || e.target !== e.currentTarget) return
        e.preventDefault()
        onReparent(dragId, null)
        resetDrag()
      }}
    >
      {rows}
      {dragId && <div className="bv-drop-hint">拖到组＝成为子级 · 拖到对象＝同级 · 拖到空白＝根级</div>}
    </div>
  )
}
