import { useMemo, useState, type ReactElement } from 'react'
import { COMPONENT_CATALOG, type ComponentCatalogItem } from '../scene'
import {
  EQUIPMENT_BLUEPRINTS,
  insertEquipmentPrefab,
  type EquipmentBlueprint,
} from '../equipment-prefabs'

export default function ComponentPicker({
  onClose,
  onPick,
  onPickEquipment,
}: {
  onClose: () => void
  onPick: (item: ComponentCatalogItem) => void
  onPickEquipment?: (bp: EquipmentBlueprint) => void
}): ReactElement {
  const [query, setQuery] = useState('')

  const filteredEquipment = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return EQUIPMENT_BLUEPRINTS
    return EQUIPMENT_BLUEPRINTS.filter(
      (bp) =>
        bp.label.toLowerCase().includes(q) ||
        bp.id.toLowerCase().includes(q) ||
        bp.spec.toLowerCase().includes(q) ||
        bp.categoryLabel.toLowerCase().includes(q) ||
        bp.description.toLowerCase().includes(q) ||
        '施工机械与现场'.includes(q)
    )
  }, [query])

  const filteredComponents = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return COMPONENT_CATALOG
    return COMPONENT_CATALOG.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.kind.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q)
    )
  }, [query])

  const groups = useMemo(() => {
    const out: { group: string; items: ComponentCatalogItem[] }[] = []
    for (const item of filteredComponents) {
      const last = out[out.length - 1]
      if (last && last.group === item.group) last.items.push(item)
      else out.push({ group: item.group, items: [item] })
    }
    return out
  }, [filteredComponents])

  const handlePickEquipment = (bp: EquipmentBlueprint): void => {
    if (onPickEquipment) {
      onPickEquipment(bp)
      return
    }
    insertEquipmentPrefab(bp.id)
    onClose()
  }

  const totalMatches = filteredEquipment.length + filteredComponents.length

  return (
    <div className="cmp-backdrop" onPointerDown={onClose}>
      <div className="cmp-dialog" role="dialog" aria-label="参数化构件与施工机械" onPointerDown={(e) => e.stopPropagation()}>
        <div className="cmp-head">
          <div>
            <b>全量构件与施工机械库</b>
            <span>点选一键放置：施工机械自带圆润写实造型与 PBR 贴图，构件按默认参数创建</span>
          </div>
          <button className="cmp-close" onClick={onClose} title="关闭">
            ×
          </button>
        </div>

        <div className="cmp-search">
          <input
            autoFocus
            value={query}
            placeholder="搜索施工机械（如挖掘机/塔吊/22t）或参数化构件名、分组…"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose()
            }}
          />
          <span>{totalMatches} 项</span>
        </div>

        <div className="cmp-scroll">
          {filteredEquipment.length > 0 && (
            <section className="cmp-group cmp-group-equip">
              <div className="cmp-group-title">
                施工机械与现场（圆润写实 · {EQUIPMENT_BLUEPRINTS.length} 类）
              </div>
              <div className="cmp-grid">
                {filteredEquipment.map((bp) => (
                  <button
                    key={bp.id}
                    className="cmp-item cmp-item-equip"
                    onClick={() => handlePickEquipment(bp)}
                    title={`${bp.label}（${bp.categoryLabel} · ${bp.spec}）\n${bp.description}`}
                  >
                    <span className="cmp-item-head">
                      <i
                        className="cmp-equip-dot"
                        style={{ backgroundColor: bp.accentColor }}
                        aria-hidden="true"
                      />
                      <span className="cmp-item-name">{bp.label}</span>
                      <span className="cmp-equip-cat">{bp.categoryLabel}</span>
                    </span>
                    <span className="cmp-item-params">{bp.spec}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {groups.map((entry) => (
            <section key={entry.group} className="cmp-group">
              <div className="cmp-group-title">{entry.group}</div>
              <div className="cmp-grid">
                {entry.items.map((item) => (
                  <button
                    key={item.kind}
                    className="cmp-item"
                    onClick={() => onPick(item)}
                    title={`${item.label}：${Object.entries(item.params)
                      .map(([k, v]) => `${k}=${v}`)
                      .join(' · ')}`}
                  >
                    <span className="cmp-item-name">{item.label}</span>
                    <span className="cmp-item-params">
                      {Object.entries(item.params)
                        .slice(0, 3)
                        .map(([k, v]) => `${k} ${v}`)
                        .join(' · ')}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
          {totalMatches === 0 && <div className="cmp-empty">没有匹配的机械或构件，换个关键词试试。</div>}
        </div>

        <div className="cmp-foot">
          共 {EQUIPMENT_BLUEPRINTS.length} 类施工机械 + {COMPONENT_CATALOG.length} 类参数化构件；参数可在右侧「属性」继续调整，全部走命令栈支持 Ctrl+Z 撤销。
        </div>
      </div>
    </div>
  )
}
