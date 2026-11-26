import type { ReactElement, ReactNode } from 'react'
import { colorToHex, hexToColor } from './color'
import type { AtmospherePanelProps, Vec3 } from './types'

function Section({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <div className="bv-sec">
      <div className="bv-sec-title">{title}</div>
      <div className="bv-sec-body">{children}</div>
    </div>
  )
}

function ColorRow({ label, value, onCommit }: { label: string; value: Vec3; onCommit: (next: Vec3) => void }): ReactElement {
  return (
    <div className="bv-kv">
      <span className="bv-k">{label}</span>
      <span className="bv-v bv-color">
        <input type="color" className="bv-color-input" value={colorToHex(value)} onChange={(e) => onCommit(hexToColor(e.target.value))} />
        <span className="bv-color-hex">{colorToHex(value).toUpperCase()}</span>
      </span>
    </div>
  )
}

function NumRow({
  label,
  value,
  min,
  max,
  step = 0.1,
  unit,
  onCommit,
}: {
  label: string
  value: number
  min?: number
  max?: number
  step?: number
  unit?: string
  onCommit: (next: number) => void
}): ReactElement {
  return (
    <div className="bv-kv">
      <span className="bv-k">{label}</span>
      <span className="bv-v bv-numwrap">
        <input
          key={value}
          className="bv-num"
          type="number"
          min={min}
          max={max}
          step={step}
          defaultValue={value}
          onBlur={(e) => {
            const n = Number.parseFloat(e.target.value)
            if (!Number.isFinite(n)) return
            const clamped = Math.max(min ?? -Infinity, Math.min(max ?? Infinity, n))
            if (clamped !== value) onCommit(clamped)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          }}
        />
        {unit && <span className="bv-unit">{unit}</span>}
      </span>
    </div>
  )
}

export function AtmospherePanel({ atmosphere, presets, onApplyPreset, onPatch }: AtmospherePanelProps): ReactElement {
  const fog = atmosphere.fog
  const currentLabel = atmosphere.id === 'custom' ? '自定义' : presets.find((p) => p.id === atmosphere.id)?.label ?? atmosphere.id
  return (
    <div className="bv-atmo">
      <div className="bv-atmo-presets">
        {presets.map((p) => (
          <button
            key={p.id}
            className={`bv-atmo-preset${atmosphere.id === p.id ? ' is-active' : ''}${p.technical ? ' is-technical' : ''}`}
            onClick={() => onApplyPreset(p.id)}
            title={p.technical ? `${p.label}：技术表达模式，不套调色` : p.label}
          >
            {p.label}
          </button>
        ))}
      </div>

      <Section title="天空与地面">
        <ColorRow label="天空顶部" value={atmosphere.skyTop} onCommit={(skyTop) => onPatch({ skyTop })} />
        <ColorRow label="地平线" value={atmosphere.skyHorizon} onCommit={(skyHorizon) => onPatch({ skyHorizon })} />
        <ColorRow label="地面" value={atmosphere.skyGround} onCommit={(skyGround) => onPatch({ skyGround })} />
        <ColorRow label="太阳颜色" value={atmosphere.sunColor} onCommit={(sunColor) => onPatch({ sunColor })} />
      </Section>

      <Section title="光照与曝光">
        <NumRow
          label="太阳强度"
          value={atmosphere.sunIntensity}
          min={0}
          max={20}
          step={0.1}
          onCommit={(sunIntensity) => onPatch({ sunIntensity })}
        />
        <NumRow
          label="环境光"
          value={atmosphere.ambientIntensity}
          min={0}
          max={10}
          step={0.05}
          onCommit={(ambientIntensity) => onPatch({ ambientIntensity })}
        />
        <NumRow label="曝光" value={atmosphere.exposure} min={0.1} max={5} step={0.05} onCommit={(exposure) => onPatch({ exposure })} />
      </Section>

      <Section title="雾">
        <div className="bv-kv">
          <span className="bv-k">雾</span>
          <button
            className={`bv-toggle${fog ? ' is-on' : ''}`}
            onClick={() =>
              onPatch({
                fog: fog
                  ? null
                  : {
                      color: [...atmosphere.skyHorizon] as Vec3,
                      near: 80,
                      far: 400,
                    },
              })
            }
          >
            {fog ? '开' : '关'}
          </button>
        </div>
        {fog && (
          <>
            <ColorRow label="雾颜色" value={fog.color} onCommit={(color) => onPatch({ fog: { ...fog, color } })} />
            <NumRow label="起点" value={fog.near} min={0} step={5} unit="m" onCommit={(near) => onPatch({ fog: { ...fog, near } })} />
            <NumRow label="终点" value={fog.far} min={1} step={10} unit="m" onCommit={(far) => onPatch({ fog: { ...fog, far } })} />
          </>
        )}
      </Section>

      <div className="bv-note">
        氛围改的是 AtmosphereState，视口与离屏出图共用同一份；技术模式（白模/线框/蓝图）不套调色。当前预设：{currentLabel}。
      </div>
    </div>
  )
}
