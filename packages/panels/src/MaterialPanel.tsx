import { useEffect, useState, type ReactElement, type ReactNode } from 'react'
import { colorToHex, hexToColor } from './color'
import type { MaterialPanelProps, MaterialPatchView, MaterialView } from './types'

const PRESET_LABEL: Record<string, string> = {
  concrete: '混凝土',
  steel: '钢',
  asphalt: '沥青',
  soil: '土',
  timber: '木',
  glass: '玻璃',
  paint: '涂料',
  custom: '自定义',
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

function fmt(n: number): string {
  return Math.abs(n - Math.round(n)) < 1e-3 ? String(Math.round(n)) : n.toFixed(2)
}

function Section({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <div className="bv-sec">
      <div className="bv-sec-title">{title}</div>
      <div className="bv-sec-body">{children}</div>
    </div>
  )
}

export function MaterialPanel({
  materials,
  selectedMaterialId,
  selectedObjectName,
  onSelectMaterial,
  onPatchMaterial,
  onAssignToSelected,
  onCreateMaterial,
  onDeleteMaterial,
  canDeleteMaterial,
}: MaterialPanelProps): ReactElement {
  const selected = materials.find((m) => m.id === selectedMaterialId) ?? materials[0] ?? null
  const [draft, setDraft] = useState<MaterialView | null>(selected)

  // 材质列表随 revision 重建，选中项变化（含撤销/重做）时同步草稿
  useEffect(() => {
    setDraft(selected ? { ...selected, baseColor: [...selected.baseColor] } : null)
  }, [selected])

  if (!selected || !draft) {
    return (
      <div className="bv-material">
        <div className="bv-empty">
          <div className="bv-empty-title">场景里没有材质</div>
          <div className="bv-empty-sub">点下面的「新建材质」建一个</div>
        </div>
        <div className="bv-mat-foot">
          <button className="bv-action" onClick={onCreateMaterial}>
            新建材质
          </button>
        </div>
      </div>
    )
  }

  const commit = (patch: MaterialPatchView): void => {
    onPatchMaterial(selected.id, patch)
  }

  const commitNumber =
    (field: 'roughness' | 'metalness' | 'opacity' | 'textureScale') =>
    (e: React.PointerEvent<HTMLInputElement> | React.KeyboardEvent<HTMLInputElement> | React.FocusEvent<HTMLInputElement>): void => {
      const value = Number((e.target as HTMLInputElement).value)
      if (Number.isFinite(value)) commit({ [field]: field === 'textureScale' ? Math.max(0.05, value) : clamp01(value) })
    }

  return (
    <div className="bv-material">
      <div className="bv-mat-list">
        {materials.map((m) => (
          <button
            key={m.id}
            className={`bv-mat-item${m.id === selected.id ? ' is-active' : ''}`}
            onClick={() => onSelectMaterial(m.id)}
            title={`${m.name}｜${PRESET_LABEL[m.preset] ?? m.preset}｜${m.usedBy} 个对象在用`}
          >
            <span className="bv-mat-sw" style={{ background: colorToHex(m.baseColor) }} />
            <span className="bv-mat-name">{m.name}</span>
            <span className="bv-mat-preset">{PRESET_LABEL[m.preset] ?? m.preset}</span>
            <span className={`bv-mat-used${m.usedBy ? '' : ' is-zero'}`}>{m.usedBy ? `${m.usedBy}` : '未用'}</span>
          </button>
        ))}
      </div>

      <Section title="材质参数">
        <div className="bv-kv">
          <span className="bv-k">名称</span>
          <input
            className="bv-input"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            onBlur={() => {
              const name = draft.name.trim()
              if (!name) {
                setDraft({ ...selected, baseColor: [...selected.baseColor] })
                return
              }
              if (name !== selected.name) commit({ name })
            }}
          />
        </div>

        <div className="bv-kv">
          <span className="bv-k">基础色</span>
          <span className="bv-color">
            <input
              type="color"
              className="bv-color-input"
              value={colorToHex(draft.baseColor)}
              onChange={(e) => {
                const baseColor = hexToColor(e.target.value)
                setDraft({ ...draft, baseColor })
                commit({ baseColor })
              }}
            />
            <span className="bv-color-hex">{colorToHex(draft.baseColor).toUpperCase()}</span>
          </span>
        </div>

        <div className="bv-slider-row">
          <div className="bv-slider-head">
            <span className="bv-k">粗糙度</span>
            <span className="bv-slider-val">{fmt(draft.roughness)}</span>
          </div>
          <input
            type="range"
            className="bv-range"
            min={0}
            max={1}
            step={0.01}
            value={draft.roughness}
            onChange={(e) => setDraft({ ...draft, roughness: Number(e.target.value) })}
            onPointerUp={commitNumber('roughness')}
            onKeyUp={commitNumber('roughness')}
          />
        </div>

        <div className="bv-slider-row">
          <div className="bv-slider-head">
            <span className="bv-k">金属度</span>
            <span className="bv-slider-val">{fmt(draft.metalness)}</span>
          </div>
          <input
            type="range"
            className="bv-range"
            min={0}
            max={1}
            step={0.01}
            value={draft.metalness}
            onChange={(e) => setDraft({ ...draft, metalness: Number(e.target.value) })}
            onPointerUp={commitNumber('metalness')}
            onKeyUp={commitNumber('metalness')}
          />
        </div>

        <div className="bv-slider-row">
          <div className="bv-slider-head">
            <span className="bv-k">不透明度</span>
            <span className="bv-slider-val">{fmt(draft.opacity)}</span>
          </div>
          <input
            type="range"
            className="bv-range"
            min={0.05}
            max={1}
            step={0.01}
            value={draft.opacity}
            onChange={(e) => setDraft({ ...draft, opacity: Number(e.target.value) })}
            onPointerUp={commitNumber('opacity')}
            onKeyUp={commitNumber('opacity')}
          />
        </div>

        <div className="bv-kv">
          <span className="bv-k">双面</span>
          <button
            className={`bv-toggle${draft.doubleSided ? ' is-on' : ''}`}
            onClick={() => {
              const doubleSided = !draft.doubleSided
              setDraft({ ...draft, doubleSided })
              commit({ doubleSided })
            }}
          >
            {draft.doubleSided ? '开' : '关'}
          </button>
        </div>

        <div className="bv-kv">
          <span className="bv-k">贴图密度</span>
          <input
            className="bv-input"
            type="number"
            min={0.05}
            step={0.5}
            value={draft.textureScale}
            onChange={(e) => setDraft({ ...draft, textureScale: Number(e.target.value) })}
            onBlur={commitNumber('textureScale')}
          />
        </div>
      </Section>

      <div className="bv-mat-foot">
        <button
          className="bv-action is-primary"
          disabled={!selectedObjectName}
          onClick={onAssignToSelected}
          title={selectedObjectName ? `把「${selected.name}」指定给「${selectedObjectName}」` : '先在大纲或视口里选一个对象'}
        >
          {selectedObjectName ? `指定给「${selectedObjectName}」` : '指定给选中对象'}
        </button>
        <div className="bv-mat-foot-row">
          <button className="bv-action" onClick={onCreateMaterial}>
            新建材质
          </button>
          <button
            className="bv-action is-danger"
            disabled={!canDeleteMaterial}
            onClick={() => onDeleteMaterial(selected.id)}
            title={canDeleteMaterial ? '删除当前材质（可撤销）' : '场景默认材质不能删除'}
          >
            删除材质
          </button>
        </div>
      </div>

      <div className="bv-note">
        改色/粗糙度/金属度/透明度/贴图密度与指定材质都走 sceneApi 命令栈，Ctrl+Z 撤销。当前 {materials.length} 个材质。
      </div>
    </div>
  )
}
