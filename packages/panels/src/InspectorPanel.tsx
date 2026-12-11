import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { colorToHex, hexToColor } from './color'
import type {
  AnnotationPatchView,
  AnnotationViewData,
  BatchTransformDeltaInput,
  CameraPatchView,
  CameraViewData,
  HighlightZonePatchView,
  HighlightZonePatternView,
  HighlightZoneViewData,
  InspectorPanelProps,
  LightKindView,
  LightPatchView,
  LightViewData,
  SceneNodeView,
  StructuralPatchView,
  StructuralViewData,
  TextIndicatorPatchView,
  TextIndicatorViewData,
  Vec3,
} from './types'

const KIND_LABEL: Record<SceneNodeView['kind'], string> = {
  mesh: '网格体',
  group: '空物体',
  camera: '机位',
  light: '灯光',
  annotation: '标注',
}

const COMPONENT_LABEL: Record<string, string> = {
  box: '立方体',
  cylinder: '圆柱',
  cone: '圆锥',
  sphere: '球',
  capsule: '胶囊',
  torus: '圆环',
  plane: '平面',
  disc: '圆盘',
  wedge: '楔形',
  pyramid: '棱锥',
  prism: '棱柱',
  tube: '管件',
  pile: '钻孔灌注桩',
  pileCap: '承台',
  pierShaft: '墩身',
  pierCap: '墩帽',
  abutment: '桥台',
  footing: '基础',
  bearing: '支座',
  boxGirder: '预制箱梁',
  tGirder: 'T 梁',
  slab: '桥面板',
  deckPavement: '桥面铺装',
  expansionJoint: '伸缩缝',
  parapet: '防撞护栏',
  retainingWall: '挡土墙',
  slope: '边坡',
  drainage: '排水沟',
  culvert: '涵洞',
  siteFence: '围挡',
  siteOffice: '工地用房',
  temporaryRoad: '临时便道',
  gantryCrane: '龙门吊',
  launchingGantry: '架桥机',
  column: '柱',
  wall: '墙',
  beam: '梁',
  roundedBox: '圆角箱体',
  chamferCylinder: '倒角圆柱',
  tireWheel: '工程轮胎',
  crawlerTrack: '跑道履带',
  cabShell: '流线驾驶室',
  curvedCounterweight: '圆弧配重',
  mixerDrum: '搅拌滚筒',
  excavatorBucket: '弧形铲斗',
  taperedBoom: '变截面吊臂',
  curvedHood: '流线机罩',
}

function fmt(n: number): string {
  if (Number.isInteger(n)) return String(n)
  return n.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')
}

/** 四元数转欧拉角（度，YXZ 顺序），返回 [绕X°, 绕Y°(水平), 绕Z°] */
function eulerDeg(q: [number, number, number, number]): [number, number, number] {
  const [x, y, z, w] = q
  const m13 = 2 * (x * z + y * w)
  const m23 = 2 * (y * z - x * w)
  const m33 = 1 - 2 * (x * x + y * y)
  const m21 = 2 * (x * y + z * w)
  const m22 = 1 - 2 * (x * x + z * z)
  const pitch = Math.asin(Math.max(-1, Math.min(1, -m23)))
  const yaw = Math.atan2(m13, m33)
  const roll = Math.atan2(m21, m22)
  const d = 180 / Math.PI
  return [pitch * d, yaw * d, roll * d]
}

function Row({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <div className="bv-kv">
      <span className="bv-k">{label}</span>
      <span className="bv-v">{value}</span>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <section className="bv-sec">
      <div className="bv-sec-title">{title}</div>
      <div className="bv-sec-body">{children}</div>
    </section>
  )
}

/** 文本行：回车或失焦提交，Esc 还原 */
function TextRow({
  label,
  value,
  onCommit,
}: {
  label: string
  value: string
  onCommit: (next: string) => void
}): ReactElement {
  const [draft, setDraft] = useState(value)
  // 选中对象切换时把草稿同步成新节点，避免输入框留着上一个对象的名字
  useEffect(() => setDraft(value), [value])
  const commit = (): void => {
    if (draft.trim() && draft !== value) onCommit(draft)
    else setDraft(value)
  }
  return (
    <div className="bv-kv">
      <span className="bv-k">{label}</span>
      <span className="bv-v">
        <input
          className="bv-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            if (e.key === 'Escape') {
              setDraft(value)
              ;(e.target as HTMLInputElement).blur()
            }
          }}
        />
      </span>
    </div>
  )
}

/** 三分量数值行：回车或失焦提交 */
function VecRow({
  label,
  values,
  onCommit,
}: {
  label: string
  values: [number, number, number]
  onCommit: (axis: 0 | 1 | 2, v: number) => void
}): ReactElement {
  return (
    <div className="bv-kv">
      <span className="bv-k">{label}</span>
      <span className="bv-v bv-vnums">
        {values.map((v, i) => (
          <input
            key={`${i}:${fmt(v)}`}
            className="bv-num"
            type="number"
            step="0.1"
            defaultValue={fmt(v)}
            onBlur={(e) => {
              const n = Number.parseFloat(e.target.value)
              if (Number.isFinite(n) && n !== v) onCommit(i as 0 | 1 | 2, n)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            }}
          />
        ))}
      </span>
    </div>
  )
}

/** 单值数值行：回车或失焦提交 */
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
          key={fmt(value)}
          className="bv-num"
          type="number"
          min={min}
          max={max}
          step={step}
          defaultValue={fmt(value)}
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

/** 颜色行：取色器即时提交，十六进制只读显示 */
function ColorRow({
  label,
  value,
  onCommit,
}: {
  label: string
  value: Vec3
  onCommit: (next: Vec3) => void
}): ReactElement {
  return (
    <div className="bv-kv">
      <span className="bv-k">{label}</span>
      <span className="bv-v bv-color">
        <input
          type="color"
          className="bv-color-input"
          value={colorToHex(value)}
          onChange={(e) => onCommit(hexToColor(e.target.value))}
        />
        <span className="bv-color-hex">{colorToHex(value).toUpperCase()}</span>
      </span>
    </div>
  )
}

function withAxis(v: Vec3, axis: 0 | 1 | 2, next: number): Vec3 {
  const out: Vec3 = [...v]
  out[axis] = next
  return out
}

const LIGHT_KIND_LABEL: Record<LightKindView, string> = {
  directional: '平行光',
  ambient: '环境光',
  hemisphere: '半球光',
  point: '点光',
}

const HIGHLIGHT_ZONE_COLORS = [
  { hex: '#00f5d4', name: '青绿' },
  { hex: '#00d2ff', name: '霓虹蓝' },
  { hex: '#ffe600', name: '荧光黄' },
  { hex: '#ff6b00', name: '警示橙' },
  { hex: '#ff2e93', name: '霓虹粉' },
  { hex: '#39ff14', name: '荧光绿' },
] as const

const TEXT_INDICATOR_COLORS = [
  { hex: '#ffd166', name: '工程金' },
  { hex: '#00f5d4', name: '荧光青' },
  { hex: '#00d2ff', name: '霓虹蓝' },
  { hex: '#ff6b00', name: '警示橙' },
  { hex: '#ff2e93', name: '霓虹粉' },
  { hex: '#39ff14', name: '荧光绿' },
] as const

const ZONE_PATTERN_OPTIONS: Array<{ id: HighlightZonePatternView; label: string }> = [
  { id: 'auto', label: '自动（母区网格 / 子区斜纹）' },
  { id: 'grid', label: '正交工程网格' },
  { id: 'hatch', label: '45° 荧光斜纹' },
  { id: 'crosshatch', label: '-45° 交叉斜纹' },
  { id: 'dots', label: '科技点阵' },
]

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function normalizeHex(color: string): string {
  const s = color.trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(s)) return s
  if (/^#[0-9a-f]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`
  }
  return '#00f5d4'
}

function formatAreaSqm(areaSqm: number): string {
  return Number.isFinite(areaSqm) ? Math.max(0, areaSqm).toFixed(1) : '0.0'
}

/** 相机记录编辑：所有修改走 updateCamera，不碰对象 transform */
function CameraSection({
  camera,
  presets,
  onPatch,
  onApplyPreset,
  onMatchCurrentView,
  onEnterCamera,
}: {
  camera: CameraViewData
  presets?: { id: string; label: string }[]
  onPatch?: (patch: CameraPatchView) => void
  onApplyPreset?: (id: string) => void
  onMatchCurrentView?: () => void
  onEnterCamera?: () => void
}): ReactElement {
  const editable = !!onPatch
  return (
    <Section title="相机参数">
      {(onMatchCurrentView || onEnterCamera) && (
        <div className="bv-actions" style={{ marginBottom: 8 }}>
          {onMatchCurrentView && (
            <button
              className="bv-btn"
              onClick={onMatchCurrentView}
              title="把当前三维视口看到的自由视角直接同步为本机位的位置与朝向，无需手猜坐标"
            >
              设为当前视角
            </button>
          )}
          {onEnterCamera && (
            <button className="bv-btn" onClick={onEnterCamera} title="立即切入本机位镜头检查取景构图">
              进入此机位
            </button>
          )}
        </div>
      )}
      <div className="bv-kv">
        <span className="bv-k">投影</span>
        <span className="bv-v bv-toggles">
          {(
            [
              ['perspective', '透视'],
              ['orthographic', '正交'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              className={`bv-toggle${camera.projection === value ? ' is-on' : ''}`}
              disabled={!editable}
              onClick={() => onPatch?.({ projection: value })}
            >
              {label}
            </button>
          ))}
        </span>
      </div>
      {editable && onPatch ? (
        <>
          <VecRow label="眼睛位置" values={camera.position} onCommit={(axis, v) => onPatch({ position: withAxis(camera.position, axis, v) })} />
          <VecRow label="看向的点" values={camera.target} onCommit={(axis, v) => onPatch({ target: withAxis(camera.target, axis, v) })} />
          {camera.projection === 'perspective' ? (
            <NumRow label="视场角" value={camera.fov} min={5} max={120} step={1} unit="°" onCommit={(v) => onPatch({ fov: v })} />
          ) : (
            <NumRow
              label="正交高度"
              value={camera.orthoHeight}
              min={1}
              step={1}
              unit="m"
              onCommit={(v) => onPatch({ orthoHeight: v })}
            />
          )}
          <NumRow label="近裁剪" value={camera.near} min={0.01} step={0.1} onCommit={(v) => onPatch({ near: v })} />
          <NumRow label="远裁剪" value={camera.far} min={10} step={10} onCommit={(v) => onPatch({ far: v })} />
        </>
      ) : (
        <>
          <Row label="眼睛位置" value={`${fmt(camera.position[0])}　${fmt(camera.position[1])}　${fmt(camera.position[2])}`} />
          <Row label="看向的点" value={`${fmt(camera.target[0])}　${fmt(camera.target[1])}　${fmt(camera.target[2])}`} />
          {camera.projection === 'perspective' ? (
            <Row label="视场角" value={`${fmt(camera.fov)}°`} />
          ) : (
            <Row label="正交高度" value={`${fmt(camera.orthoHeight)} m`} />
          )}
        </>
      )}
      {presets && presets.length > 0 && onApplyPreset && (
        <div className="bv-preset-block">
          <div className="bv-preset-title">机位预设</div>
          <div className="bv-preset-grid">
            {presets.map((p) => (
              <button key={p.id} className="bv-preset" onClick={() => onApplyPreset(p.id)} title={`应用${p.label}，会按当前场景包围盒自动取景`}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="bv-hint">视口中可直接点击摄像机图标，或切「移动 (W)」拖动手柄调整机位位置。</div>
    </Section>
  )
}

/** 灯光记录编辑：position/target/color/intensity 等全部走 updateLight */
function LightSection({
  light,
  onPatch,
}: {
  light: LightViewData
  onPatch?: (patch: LightPatchView) => void
}): ReactElement {
  const editable = !!onPatch
  return (
    <Section title="灯光参数">
      <div className="bv-kind-row">
        <span className="bv-k">类型</span>
        <div className="bv-kind-grid">
          {(Object.keys(LIGHT_KIND_LABEL) as LightKindView[]).map((kind) => (
            <button
              key={kind}
              className={`bv-kind${light.kind === kind ? ' is-active' : ''}`}
              disabled={!editable}
              onClick={() => onPatch?.({ kind })}
            >
              {LIGHT_KIND_LABEL[kind]}
            </button>
          ))}
        </div>
      </div>
      {editable && onPatch ? (
        <>
          <ColorRow label="颜色" value={light.color} onCommit={(color) => onPatch({ color })} />
          <NumRow label="强度" value={light.intensity} min={0} max={20} step={0.1} onCommit={(v) => onPatch({ intensity: v })} />
          {light.kind !== 'ambient' && (
            <>
              <VecRow label="位置" values={light.position} onCommit={(axis, v) => onPatch({ position: withAxis(light.position, axis, v) })} />
              <VecRow label="目标点" values={light.target} onCommit={(axis, v) => onPatch({ target: withAxis(light.target, axis, v) })} />
            </>
          )}
          {light.kind === 'point' && (
            <NumRow label="衰减半径" value={light.range ?? 20} min={0.1} step={1} unit="m" onCommit={(v) => onPatch({ range: v })} />
          )}
          {light.kind === 'hemisphere' && (
            <ColorRow label="地面色" value={light.groundColor ?? [0.3, 0.3, 0.3]} onCommit={(groundColor) => onPatch({ groundColor })} />
          )}
          {light.kind === 'directional' && (
            <div className="bv-kv">
              <span className="bv-k">阴影</span>
              <button className={`bv-toggle${light.castShadow ? ' is-on' : ''}`} onClick={() => onPatch({ castShadow: !light.castShadow })}>
                {light.castShadow ? '开' : '关'}
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <Row label="颜色" value={colorToHex(light.color).toUpperCase()} />
          <Row label="强度" value={fmt(light.intensity)} />
        </>
      )}
      <div className="bv-hint">灯光对象自己的 transform 不参与照明；这里改的是 Light 记录。</div>
    </Section>
  )
}

/** 工程标高（及适用构件的坡度）编辑：桩基/承台/垫层/墩柱不展示无意义的横纵坡 */
function StructuralSection({
  data,
  onPatch,
  onSyncPier,
}: {
  data: StructuralViewData
  onPatch?: (patch: StructuralPatchView) => void
  onSyncPier?: () => void
}): ReactElement {
  const showSlope = data.showSlope === true
  const baseLabel = data.baseLabel ?? '底标高'
  const topLabel = data.topLabel ?? '顶标高'
  return (
    <Section title={showSlope ? '工程标高与坡度' : '工程标高与尺寸'}>
      {data.pierLabel && (
        <Row label="所属墩位" value={data.layerName ? `${data.pierLabel} · ${data.layerName}` : data.pierLabel} />
      )}
      {onPatch ? (
        <>
          <NumRow label={baseLabel} value={data.baseY} step={0.1} unit="m" onCommit={(baseY) => onPatch({ baseY })} />
          <NumRow label={topLabel} value={data.topY} step={0.1} unit="m" onCommit={(topY) => onPatch({ topY })} />
          <NumRow
            label={data.heightLabel}
            value={data.height}
            min={0.05}
            step={0.1}
            unit="m"
            onCommit={(height) => onPatch({ height })}
          />
          {showSlope && (
            <>
              <NumRow
                label="横坡"
                value={data.crossSlopePct}
                min={-30}
                max={30}
                step={0.5}
                unit="%"
                onCommit={(crossSlopePct) => onPatch({ crossSlopePct })}
              />
              <NumRow
                label="纵坡"
                value={data.longSlopePct}
                min={-30}
                max={30}
                step={0.5}
                unit="%"
                onCommit={(longSlopePct) => onPatch({ longSlopePct })}
              />
            </>
          )}
        </>
      ) : (
        <>
          <Row label={baseLabel} value={`${fmt(data.baseY)} m`} />
          <Row label={topLabel} value={`${fmt(data.topY)} m`} />
          <Row label={data.heightLabel} value={`${fmt(data.height)} m`} />
          {showSlope && <Row label="横坡 / 纵坡" value={`${fmt(data.crossSlopePct)}% / ${fmt(data.longSlopePct)}%`} />}
        </>
      )}
      {data.absoluteBaseY !== undefined && <Row label="设计海拔(底)" value={`${fmt(data.absoluteBaseY)} m`} />}
      {onSyncPier && data.samePierCount && data.samePierCount > 1 && (
        <div className="bv-actions" style={{ marginTop: 6 }}>
          <button
            className="bv-action"
            onClick={onSyncPier}
            title={`将当前参数同步给「${data.pierLabel ?? '本墩'}」全部 ${data.samePierCount} 个同类构件`}
          >
            同步本墩同类（{data.samePierCount}）
          </button>
        </div>
      )}
      <div className="bv-hint">
        {showSlope
          ? '改底标高整体升降，改顶标高自动联算高度；横纵坡按工程百分比实时倾斜。'
          : '改底标高整体升降，改顶标高自动联算高度/桩长；全部支持 Ctrl+Z 撤销。'}
      </div>
    </Section>
  )
}

/** 荧光高亮区域参数编辑：文字牌、子母级归属、底面纹理、荧光色、光幕高度/标高/强度/不透明度与只读几何统计 */
function HighlightZoneSection({
  data,
  onPatch,
  onAddChildZone,
  onSelectZone,
}: {
  data: HighlightZoneViewData
  onPatch?: (patch: HighlightZonePatchView) => void
  onAddChildZone?: (parentZoneId: string, shape: 'rect' | 'polygon') => void
  onSelectZone?: (zoneId: string) => void
}): ReactElement {
  const editable = !!onPatch
  const normalizedColor = normalizeHex(data.color)

  const [draftLabel, setDraftLabel] = useState(data.label)
  const [draftHeight, setDraftHeight] = useState(data.height)
  const [heightText, setHeightText] = useState(fmt(data.height))
  const [draftGlow, setDraftGlow] = useState(data.glowIntensity)
  const [draftOpacity, setDraftOpacity] = useState(data.opacity)

  const heightSliderDirtyRef = useRef(false)
  const glowSliderDirtyRef = useRef(false)
  const opacitySliderDirtyRef = useRef(false)

  useEffect(() => {
    setDraftLabel(data.label)
  }, [data.id, data.label])

  useEffect(() => {
    setDraftHeight(data.height)
    setHeightText(fmt(data.height))
    heightSliderDirtyRef.current = false
  }, [data.id, data.height])

  useEffect(() => {
    setDraftGlow(data.glowIntensity)
    glowSliderDirtyRef.current = false
  }, [data.id, data.glowIntensity])

  useEffect(() => {
    setDraftOpacity(data.opacity)
    opacitySliderDirtyRef.current = false
  }, [data.id, data.opacity])

  const commitLabel = (): void => {
    if (!onPatch) return
    const next = draftLabel.trim()
    setDraftLabel(next)
    if (next !== data.label) onPatch({ label: next })
  }

  const commitHeightNumber = (): void => {
    if (!onPatch) return
    const parsed = Number.parseFloat(heightText)
    if (!Number.isFinite(parsed)) {
      setDraftHeight(data.height)
      setHeightText(fmt(data.height))
      return
    }
    const clamped = Math.max(0.5, parsed)
    setDraftHeight(clamped)
    setHeightText(fmt(clamped))
    if (clamped !== data.height) onPatch({ height: clamped })
  }

  const commitHeightSlider = (): void => {
    if (!onPatch || !heightSliderDirtyRef.current) return
    heightSliderDirtyRef.current = false
    const clamped = Math.max(0.5, draftHeight)
    if (clamped !== data.height) onPatch({ height: clamped })
  }

  const commitGlowSlider = (): void => {
    if (!onPatch || !glowSliderDirtyRef.current) return
    glowSliderDirtyRef.current = false
    const clamped = clamp(draftGlow, 0.5, 3)
    if (clamped !== data.glowIntensity) onPatch({ glowIntensity: clamped })
  }

  const commitOpacitySlider = (): void => {
    if (!onPatch || !opacitySliderDirtyRef.current) return
    opacitySliderDirtyRef.current = false
    const clamped = clamp(draftOpacity, 0.15, 1)
    if (clamped !== data.opacity) onPatch({ opacity: clamped })
  }

  return (
    <Section title="荧光高亮区域">
      {onPatch ? (
        <div className="bv-kv">
          <span className="bv-k">文字标识</span>
          <span className="bv-v">
            <input
              className="bv-input"
              value={draftLabel}
              placeholder="输入区域标识..."
              onChange={(e) => setDraftLabel(e.target.value)}
              onBlur={commitLabel}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                if (e.key === 'Escape') {
                  setDraftLabel(data.label)
                  ;(e.target as HTMLInputElement).blur()
                }
              }}
            />
          </span>
        </div>
      ) : (
        <Row label="文字标识" value={data.label || '（无）'} />
      )}

      <div className="bv-kv">
        <span className="bv-k">显示文字牌</span>
        <span className="bv-v bv-toggles">
          <button
            type="button"
            className={`bv-toggle${data.showLabel ? ' is-on' : ''}`}
            disabled={!editable}
            onClick={() => onPatch?.({ showLabel: !data.showLabel })}
          >
            {data.showLabel ? '显示' : '隐藏'}
          </button>
        </span>
      </div>

      <div className="bv-hz-color-block">
        <div className="bv-slider-head">
          <span className="bv-k">荧光颜色</span>
          <span className="bv-color">
            <input
              type="color"
              className="bv-color-input"
              value={normalizedColor}
              disabled={!editable}
              onChange={(e) => onPatch?.({ color: normalizeHex(e.target.value) })}
              title="自定义荧光颜色"
            />
            <span className="bv-color-hex">{normalizedColor.toUpperCase()}</span>
          </span>
        </div>
        <div className="bv-hz-swatches" role="group" aria-label="预设荧光色">
          {HIGHLIGHT_ZONE_COLORS.map((preset) => {
            const active = normalizedColor === preset.hex
            return (
              <button
                key={preset.hex}
                type="button"
                className={`bv-hz-swatch${active ? ' is-active' : ''}`}
                style={{ background: preset.hex, color: preset.hex }}
                disabled={!editable}
                title={`${preset.name} (${preset.hex.toUpperCase()})`}
                aria-label={`${preset.name} ${preset.hex}`}
                aria-pressed={active}
                onClick={() => onPatch?.({ color: preset.hex })}
              />
            )
          })}
        </div>
      </div>

      {onPatch ? (
        <div className="bv-slider-row">
          <div className="bv-slider-head">
            <span className="bv-k">光幕高度</span>
            <span className="bv-numwrap">
              <input
                className="bv-num"
                type="number"
                min={0.5}
                step={0.5}
                value={heightText}
                onChange={(e) => {
                  setHeightText(e.target.value)
                  const parsed = Number.parseFloat(e.target.value)
                  if (Number.isFinite(parsed) && parsed >= 0.5) setDraftHeight(parsed)
                }}
                onBlur={commitHeightNumber}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                  if (e.key === 'Escape') {
                    setDraftHeight(data.height)
                    setHeightText(fmt(data.height))
                    ;(e.target as HTMLInputElement).blur()
                  }
                }}
              />
              <span className="bv-unit">m</span>
            </span>
          </div>
          <input
            type="range"
            className="bv-range"
            min={1}
            max={80}
            step={0.5}
            value={clamp(draftHeight, 1, 80)}
            onChange={(e) => {
              const next = Number(e.target.value)
              heightSliderDirtyRef.current = true
              setDraftHeight(next)
              setHeightText(fmt(next))
            }}
            onPointerUp={commitHeightSlider}
            onKeyUp={commitHeightSlider}
            onBlur={commitHeightSlider}
          />
        </div>
      ) : (
        <Row label="光幕高度" value={`${fmt(data.height)} m`} />
      )}

      <div className="bv-hz-field-group">
        {onPatch ? (
          <NumRow label="底面标高" value={data.baseY} step={0.5} unit="m" onCommit={(baseY) => onPatch({ baseY })} />
        ) : (
          <Row label="底面标高" value={`${fmt(data.baseY)} m`} />
        )}
        <div className="bv-hz-field-hint">默认贴齐地面/沙盘标高</div>
      </div>

      {onPatch ? (
        <div className="bv-slider-row">
          <div className="bv-slider-head">
            <span className="bv-k">荧光强度</span>
            <span className="bv-slider-val">{draftGlow.toFixed(2)}</span>
          </div>
          <input
            type="range"
            className="bv-range"
            min={0.5}
            max={3}
            step={0.05}
            value={clamp(draftGlow, 0.5, 3)}
            onChange={(e) => {
              glowSliderDirtyRef.current = true
              setDraftGlow(Number(e.target.value))
            }}
            onPointerUp={commitGlowSlider}
            onKeyUp={commitGlowSlider}
            onBlur={commitGlowSlider}
          />
        </div>
      ) : (
        <Row label="荧光强度" value={data.glowIntensity.toFixed(2)} />
      )}

      {onPatch ? (
        <div className="bv-slider-row">
          <div className="bv-slider-head">
            <span className="bv-k">光幕不透明度</span>
            <span className="bv-slider-val">{`${Math.round(draftOpacity * 100)}%`}</span>
          </div>
          <input
            type="range"
            className="bv-range"
            min={0.15}
            max={1}
            step={0.02}
            value={clamp(draftOpacity, 0.15, 1)}
            onChange={(e) => {
              opacitySliderDirtyRef.current = true
              setDraftOpacity(Number(e.target.value))
            }}
            onPointerUp={commitOpacitySlider}
            onKeyUp={commitOpacitySlider}
            onBlur={commitOpacitySlider}
          />
        </div>
      ) : (
        <Row label="光幕不透明度" value={`${Math.round(data.opacity * 100)}%`} />
      )}

      <div className="bv-hz-geo">
        <div className="bv-preset-title">子母层级与防重叠区分</div>
        <Row
          label="层级角色"
          value={
            data.hierarchyRole === 'parent'
              ? `母级区域（含 ${data.childZones.length} 个子区）`
              : data.hierarchyRole === 'child'
                ? '子级区域'
                : '独立区域'
          }
        />
        {onPatch ? (
          <div className="bv-kv">
            <span className="bv-k">所属母区</span>
            <span className="bv-v">
              <select
                className="bv-select"
                value={data.parentZoneId ?? ''}
                onChange={(e) => onPatch({ parentZoneId: e.target.value || null })}
              >
                <option value="">无（母级 / 独立区域）</option>
                {data.availableParents.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </span>
          </div>
        ) : (
          data.parentZoneLabel && <Row label="所属母区" value={data.parentZoneLabel} />
        )}
        {data.parentZoneId && onSelectZone && (
          <div className="bv-actions" style={{ marginBottom: 6 }}>
            <button
              type="button"
              className="bv-action"
              onClick={() => onSelectZone(data.parentZoneId!)}
              title="选中所属母级区域"
            >
              定位母区：{data.parentZoneLabel ?? '上级区域'}
            </button>
          </div>
        )}
        {onPatch && (
          <div className="bv-kv">
            <span className="bv-k">底面纹理</span>
            <span className="bv-v">
              <select
                className="bv-select"
                value={data.pattern}
                onChange={(e) => onPatch({ pattern: e.target.value as HighlightZonePatternView })}
              >
                {ZONE_PATTERN_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </span>
          </div>
        )}
        {data.childZones.length > 0 && (
          <div className="bv-hz-children">
            <span className="bv-k">下属子区 ({data.childZones.length})</span>
            <div className="bv-hz-child-list">
              {data.childZones.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  className="bv-hz-child-chip"
                  onClick={() => onSelectZone?.(ch.id)}
                  title={`点击选中子区「${ch.label}」`}
                >
                  <i className="bv-hz-child-dot" style={{ background: ch.color }} />
                  <span>{ch.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {onAddChildZone && (
          <div className="bv-actions" style={{ marginTop: 6, marginBottom: 6 }}>
            <button
              type="button"
              className="bv-action"
              onClick={() => onAddChildZone(data.id, 'rect')}
              title="在此区域内部绘制一个矩形子区，自动归属其下并错层区分"
            >
              + 矩形子区
            </button>
            <button
              type="button"
              className="bv-action"
              onClick={() => onAddChildZone(data.id, 'polygon')}
              title="在此区域内部绘制一个多边形子区，自动归属其下并错层区分"
            >
              + 多边形子区
            </button>
          </div>
        )}
      </div>

      <div className="bv-hz-geo">
        <div className="bv-preset-title">几何信息</div>
        <Row label="区域类型" value={data.shape === 'rect' ? '矩形' : '多边形'} />
        <Row label="顶点数" value={`${data.vertexCount}`} />
        <Row label="占地面积" value={`${formatAreaSqm(data.areaSqm)} m²`} />
      </div>
    </Section>
  )
}

/** 三维文字指示参数编辑：指示文字、引线/纯文字风格、色彩、引线高度、字号与所属区域 */
function TextIndicatorSection({
  data,
  onPatch,
}: {
  data: TextIndicatorViewData
  onPatch?: (patch: TextIndicatorPatchView) => void
}): ReactElement {
  const editable = !!onPatch
  const normalizedColor = normalizeHex(data.color || '#ffd166')
  const [draftText, setDraftText] = useState(data.text)
  const [draftLift, setDraftLift] = useState(data.lift)
  const [draftSize, setDraftSize] = useState(data.size)

  useEffect(() => {
    setDraftText(data.text)
  }, [data.id, data.text])

  useEffect(() => {
    setDraftLift(data.lift)
  }, [data.id, data.lift])

  useEffect(() => {
    setDraftSize(data.size)
  }, [data.id, data.size])

  const commitText = (): void => {
    if (!onPatch) return
    const next = draftText.trim()
    setDraftText(next)
    if (next && next !== data.text) onPatch({ text: next })
  }

  return (
    <Section title="三维文字指示">
      {onPatch ? (
        <div className="bv-kv">
          <span className="bv-k">指示文字</span>
          <span className="bv-v">
            <input
              className="bv-input"
              value={draftText}
              placeholder="输入文字指示内容..."
              onChange={(e) => setDraftText(e.target.value)}
              onBlur={commitText}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                if (e.key === 'Escape') {
                  setDraftText(data.text)
                  ;(e.target as HTMLInputElement).blur()
                }
              }}
            />
          </span>
        </div>
      ) : (
        <Row label="指示文字" value={data.text} />
      )}

      <div className="bv-kv">
        <span className="bv-k">显示样式</span>
        <span className="bv-v bv-toggles">
          <button
            type="button"
            className={`bv-toggle${data.style === 'leader' ? ' is-on' : ''}`}
            disabled={!editable}
            onClick={() => onPatch?.({ style: 'leader' })}
          >
            引线指示
          </button>
          <button
            type="button"
            className={`bv-toggle${data.style === 'text' ? ' is-on' : ''}`}
            disabled={!editable}
            onClick={() => onPatch?.({ style: 'text' })}
          >
            悬浮文字
          </button>
        </span>
      </div>

      <div className="bv-hz-color-block">
        <div className="bv-slider-head">
          <span className="bv-k">指示色彩</span>
          <span className="bv-color">
            <input
              type="color"
              className="bv-color-input"
              value={normalizedColor}
              disabled={!editable}
              onChange={(e) => onPatch?.({ color: normalizeHex(e.target.value) })}
            />
            <span className="bv-color-hex">{normalizedColor.toUpperCase()}</span>
          </span>
        </div>
        <div className="bv-hz-swatches" role="group" aria-label="预设指示色">
          {TEXT_INDICATOR_COLORS.map((preset) => {
            const active = normalizedColor === preset.hex
            return (
              <button
                key={preset.hex}
                type="button"
                className={`bv-hz-swatch${active ? ' is-active' : ''}`}
                style={{ background: preset.hex, color: preset.hex }}
                disabled={!editable}
                title={`${preset.name} (${preset.hex.toUpperCase()})`}
                onClick={() => onPatch?.({ color: preset.hex })}
              />
            )
          })}
        </div>
      </div>

      {onPatch ? (
        <div className="bv-slider-row">
          <div className="bv-slider-head">
            <span className="bv-k">引线抬高</span>
            <span className="bv-slider-val">{draftLift.toFixed(1)} m</span>
          </div>
          <input
            type="range"
            className="bv-range"
            min={0.5}
            max={40}
            step={0.5}
            value={clamp(draftLift, 0.5, 40)}
            onChange={(e) => setDraftLift(Number(e.target.value))}
            onPointerUp={() => onPatch({ lift: draftLift })}
            onKeyUp={() => onPatch({ lift: draftLift })}
            onBlur={() => onPatch({ lift: draftLift })}
          />
        </div>
      ) : (
        <Row label="引线抬高" value={`${fmt(data.lift)} m`} />
      )}

      {onPatch ? (
        <div className="bv-slider-row">
          <div className="bv-slider-head">
            <span className="bv-k">标牌字号</span>
            <span className="bv-slider-val">
              {Math.round((draftSize / 0.48) * 100)}% · {draftSize.toFixed(2)}
            </span>
          </div>
          <input
            type="range"
            className="bv-range"
            min={0.2}
            max={3.0}
            step={0.05}
            value={clamp(draftSize, 0.2, 3.0)}
            onChange={(e) => {
              const v = Number(e.target.value)
              setDraftSize(v)
              onPatch({ size: v })
            }}
          />
          <div className="bv-toggles" style={{ marginTop: 4 }}>
            {(
              [
                ['小', 0.32],
                ['标准', 0.48],
                ['大', 0.78],
                ['特大', 1.25],
              ] as const
            ).map(([label, val]) => (
              <button
                key={label}
                type="button"
                className={`bv-toggle${Math.abs(draftSize - val) < 0.03 ? ' is-on' : ''}`}
                onClick={() => {
                  setDraftSize(val)
                  onPatch({ size: val })
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <Row label="标牌字号" value={`${Math.round((data.size / 0.48) * 100)}% (${fmt(data.size)})`} />
      )}

      {onPatch && data.availableZones.length > 0 && (
        <div className="bv-kv">
          <span className="bv-k">所属区域</span>
          <span className="bv-v">
            <select
              className="bv-select"
              value={data.parentZoneId ?? ''}
              onChange={(e) => onPatch({ parentZoneId: e.target.value || null })}
            >
              <option value="">独立文字指示</option>
              {data.availableZones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.label}
                </option>
              ))}
            </select>
          </span>
        </div>
      )}

      <Row label="锚点坐标" value={`${fmt(data.anchor[0])}  ${fmt(data.anchor[1])}  ${fmt(data.anchor[2])}`} />
    </Section>
  )
}

/** 普通标注（尺寸 / 引线 / 文字 / 剖切）参数编辑：文字内容、色彩与自适应字号 */
function AnnotationSection({
  data,
  onPatch,
}: {
  data: AnnotationViewData
  onPatch?: (patch: AnnotationPatchView) => void
}): ReactElement {
  const editable = !!onPatch
  const normalizedColor = normalizeHex(data.color || '#ffd166')
  const [draftText, setDraftText] = useState(data.text)
  const [draftSize, setDraftSize] = useState(data.size)

  useEffect(() => {
    setDraftText(data.text)
  }, [data.id, data.text])

  useEffect(() => {
    setDraftSize(data.size)
  }, [data.id, data.size])

  const commitText = (): void => {
    if (!onPatch) return
    const next = draftText.trim()
    setDraftText(next)
    if (next && next !== data.text) onPatch({ text: next })
  }

  return (
    <Section title="标注样式与字号">
      {onPatch ? (
        <div className="bv-kv">
          <span className="bv-k">标注文字</span>
          <span className="bv-v">
            <input
              className="bv-input"
              value={draftText}
              placeholder="输入标注文字..."
              onChange={(e) => setDraftText(e.target.value)}
              onBlur={commitText}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                if (e.key === 'Escape') {
                  setDraftText(data.text)
                  ;(e.target as HTMLInputElement).blur()
                }
              }}
            />
          </span>
        </div>
      ) : (
        <Row label="标注文字" value={data.text} />
      )}

      <div className="bv-hz-color-block">
        <div className="bv-slider-head">
          <span className="bv-k">标注色彩</span>
          <span className="bv-color">
            <input
              type="color"
              className="bv-color-input"
              value={normalizedColor}
              disabled={!editable}
              onChange={(e) => onPatch?.({ color: normalizeHex(e.target.value) })}
            />
            <span className="bv-color-hex">{normalizedColor.toUpperCase()}</span>
          </span>
        </div>
        <div className="bv-hz-swatches" role="group" aria-label="预设标注色">
          {TEXT_INDICATOR_COLORS.map((preset) => {
            const active = normalizedColor === preset.hex
            return (
              <button
                key={preset.hex}
                type="button"
                className={`bv-hz-swatch${active ? ' is-active' : ''}`}
                style={{ background: preset.hex, color: preset.hex }}
                disabled={!editable}
                title={`${preset.name} (${preset.hex.toUpperCase()})`}
                onClick={() => onPatch?.({ color: preset.hex })}
              />
            )
          })}
        </div>
      </div>

      {onPatch ? (
        <div className="bv-slider-row">
          <div className="bv-slider-head">
            <span className="bv-k">文字大小</span>
            <span className="bv-slider-val">
              {Math.round((draftSize / 0.48) * 100)}% · {draftSize.toFixed(2)}
            </span>
          </div>
          <input
            type="range"
            className="bv-range"
            min={0.2}
            max={3.0}
            step={0.05}
            value={clamp(draftSize, 0.2, 3.0)}
            onChange={(e) => {
              const v = Number(e.target.value)
              setDraftSize(v)
              onPatch({ size: v })
            }}
          />
          <div className="bv-toggles" style={{ marginTop: 4 }}>
            {(
              [
                ['小', 0.32],
                ['标准', 0.48],
                ['大', 0.78],
                ['特大', 1.25],
              ] as const
            ).map(([label, val]) => (
              <button
                key={label}
                type="button"
                className={`bv-toggle${Math.abs(draftSize - val) < 0.03 ? ' is-on' : ''}`}
                onClick={() => {
                  setDraftSize(val)
                  onPatch({ size: val })
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <Row label="文字大小" value={`${Math.round((data.size / 0.48) * 100)}% (${fmt(data.size)})`} />
      )}
    </Section>
  )
}

/** 多选批量属性面板：避免误导只显示第一个对象，直接支持批量移动 / 旋转 / 缩放 / 显隐 / 复制 / 删除 */
function MultiSelectionInspector({
  selectedNodes,
  onBatchTransform,
  onBatchVisible,
  onBatchLocked,
  onOpenElevation,
  onDuplicate,
  onDelete,
}: {
  selectedNodes: SceneNodeView[]
  onBatchTransform?: (delta: BatchTransformDeltaInput) => void
  onBatchVisible?: (visible: boolean) => void
  onBatchLocked?: (locked: boolean) => void
  onOpenElevation?: () => void
  onDuplicate?: () => void
  onDelete?: () => void
}): ReactElement {
  const [moveDraft, setMoveDraft] = useState<[string, string, string]>(['0', '0', '0'])
  const [rotDraft, setRotDraft] = useState<[string, string, string]>(['0', '0', '0'])
  const [scaleDraft, setScaleDraft] = useState<[string, string, string]>(['1', '1', '1'])
  const [aroundGroupCenter, setAroundGroupCenter] = useState(true)

  const count = selectedNodes.length
  const visibleCount = selectedNodes.filter((n) => n.visible).length
  const lockedCount = selectedNodes.filter((n) => n.locked).length
  const kindCounts = new Map<string, number>()
  for (const n of selectedNodes) {
    const label = n.isWholeModel ? (n.wholeModelLabel ?? '整体模型') : KIND_LABEL[n.kind]
    kindCounts.set(label, (kindCounts.get(label) ?? 0) + 1)
  }
  const summaryText = Array.from(kindCounts.entries())
    .map(([label, c]) => `${label} ${c}`)
    .join(' · ')

  const parseVec = (arr: [string, string, string], fallback: number): Vec3 => [
    Number.isFinite(Number.parseFloat(arr[0])) ? Number.parseFloat(arr[0]) : fallback,
    Number.isFinite(Number.parseFloat(arr[1])) ? Number.parseFloat(arr[1]) : fallback,
    Number.isFinite(Number.parseFloat(arr[2])) ? Number.parseFloat(arr[2]) : fallback,
  ]

  const applyMove = (): void => {
    if (!onBatchTransform) return
    const v = parseVec(moveDraft, 0)
    if (Math.abs(v[0]) < 1e-6 && Math.abs(v[1]) < 1e-6 && Math.abs(v[2]) < 1e-6) return
    onBatchTransform({ translation: v, aroundGroupCenter })
    setMoveDraft(['0', '0', '0'])
  }

  const applyRotate = (overrideDeg?: Vec3): void => {
    if (!onBatchTransform) return
    const v = overrideDeg ?? parseVec(rotDraft, 0)
    if (Math.abs(v[0]) < 1e-6 && Math.abs(v[1]) < 1e-6 && Math.abs(v[2]) < 1e-6) return
    onBatchTransform({ rotationEulerDeg: v, aroundGroupCenter })
    if (!overrideDeg) setRotDraft(['0', '0', '0'])
  }

  const applyScale = (): void => {
    if (!onBatchTransform) return
    const v = parseVec(scaleDraft, 1)
    if (v[0] <= 0 || v[1] <= 0 || v[2] <= 0) return
    if (Math.abs(v[0] - 1) < 1e-6 && Math.abs(v[1] - 1) < 1e-6 && Math.abs(v[2] - 1) < 1e-6) return
    onBatchTransform({ scale: v, aroundGroupCenter })
    setScaleDraft(['1', '1', '1'])
  }

  const updateTuple = (
    setter: React.Dispatch<React.SetStateAction<[string, string, string]>>,
    idx: 0 | 1 | 2,
    val: string
  ): void => {
    setter((prev) => {
      const next: [string, string, string] = [prev[0], prev[1], prev[2]]
      next[idx] = val
      return next
    })
  }

  return (
    <div className="bv-inspector">
      <div className="bv-head">
        <span className="bv-head-kind">多选</span>
        <span className="bv-head-name">已选 {count} 个对象</span>
      </div>

      <Section title="选区概况">
        <Row label="组成" value={summaryText} />
        <Row label="显隐" value={`显示 ${visibleCount} / 隐藏 ${count - visibleCount}`} />
        <Row label="锁定" value={lockedCount > 0 ? `已锁定 ${lockedCount} 个` : '全部可编辑'} />
        {(onBatchVisible || onBatchLocked) && (
          <div className="bv-kv">
            <span className="bv-k">批量状态</span>
            <span className="bv-v bv-toggles">
              {onBatchVisible && (
                <>
                  <button className="bv-toggle" onClick={() => onBatchVisible(true)} title="显示全部已选对象">
                    全显
                  </button>
                  <button className="bv-toggle" onClick={() => onBatchVisible(false)} title="隐藏全部已选对象（H）">
                    全隐
                  </button>
                </>
              )}
              {onBatchLocked && (
                <>
                  <button
                    className={`bv-toggle${lockedCount === count ? ' is-on' : ''}`}
                    onClick={() => onBatchLocked(lockedCount < count)}
                    title={lockedCount < count ? '锁定全部已选对象' : '解锁全部已选对象'}
                  >
                    {lockedCount < count ? '全锁' : '全解'}
                  </button>
                </>
              )}
            </span>
          </div>
        )}
      </Section>

      {(onDuplicate || onDelete || onOpenElevation) && (
        <Section title="批量操作">
          <div className="bv-actions">
            {onDuplicate && (
              <button className="bv-action" onClick={onDuplicate} title={`批量复制全部 ${count} 个对象（Ctrl+D）`}>
                批量复制 ({count})
              </button>
            )}
            {onDelete && (
              <button
                className="bv-action is-danger"
                onClick={onDelete}
                title={`批量删除全部 ${count} 个对象（Delete，Ctrl+Z 可一步撤销）`}
              >
                批量删除 ({count})
              </button>
            )}
          </div>
          {onOpenElevation && (
            <div className="bv-actions" style={{ marginTop: 6 }}>
              <button className="bv-action" onClick={onOpenElevation} title="对全部已选对象批量抬升、对齐或渐变标高">
                批量调整标高…
              </button>
            </div>
          )}
        </Section>
      )}

      {onBatchTransform && (
        <Section title="批量变换（增量）">
          <div className="bv-kv">
            <span className="bv-k">旋转/缩放枢轴</span>
            <span className="bv-v bv-toggles">
              <button
                className={`bv-toggle${aroundGroupCenter ? ' is-on' : ''}`}
                onClick={() => setAroundGroupCenter(true)}
                title="以全部已选构件的联合包围盒中心为枢轴整体旋转/缩放"
              >
                整体中心
              </button>
              <button
                className={`bv-toggle${!aroundGroupCenter ? ' is-on' : ''}`}
                onClick={() => setAroundGroupCenter(false)}
                title="每个构件各自绕自身中心原地旋转/缩放"
              >
                各自中心
              </button>
            </span>
          </div>

          <div className="bv-kv">
            <span className="bv-k">相对移动 Δ</span>
            <span className="bv-v bv-vnums">
              {([0, 1, 2] as const).map((i) => (
                <input
                  key={i}
                  className="bv-num"
                  type="number"
                  step="0.5"
                  placeholder={['ΔX', 'ΔY', 'ΔZ'][i]}
                  value={moveDraft[i]}
                  onChange={(e) => updateTuple(setMoveDraft, i, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') applyMove()
                  }}
                />
              ))}
            </span>
          </div>
          <div className="bv-actions" style={{ marginBottom: 8 }}>
            <button className="bv-action" onClick={applyMove} title="对全部已选构件同步施加位移增量 (m)">
              应用移动 (m)
            </button>
          </div>

          <div className="bv-kv">
            <span className="bv-k">旋转增量 °</span>
            <span className="bv-v bv-vnums">
              {([0, 1, 2] as const).map((i) => (
                <input
                  key={i}
                  className="bv-num"
                  type="number"
                  step="15"
                  placeholder={['X°', 'Y°', 'Z°'][i]}
                  value={rotDraft[i]}
                  onChange={(e) => updateTuple(setRotDraft, i, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') applyRotate()
                  }}
                />
              ))}
            </span>
          </div>
          <div className="bv-preset-grid" style={{ marginBottom: 6 }}>
            {([-90, -45, 45, 90] as const).map((deg) => (
              <button
                key={deg}
                className="bv-preset"
                onClick={() => applyRotate([0, deg, 0])}
                title={`绕 Y 轴水平${aroundGroupCenter ? '整体' : '各自'}旋转 ${deg > 0 ? `+${deg}` : deg}°`}
              >
                Y {deg > 0 ? `+${deg}` : deg}°
              </button>
            ))}
          </div>
          <div className="bv-actions" style={{ marginBottom: 8 }}>
            <button className="bv-action" onClick={() => applyRotate()} title="按输入的 X/Y/Z 角度对全部已选构件执行旋转">
              应用旋转 (°)
            </button>
          </div>

          <div className="bv-kv">
            <span className="bv-k">缩放倍率</span>
            <span className="bv-v bv-vnums">
              {([0, 1, 2] as const).map((i) => (
                <input
                  key={i}
                  className="bv-num"
                  type="number"
                  step="0.1"
                  min="0.01"
                  placeholder={['SX', 'SY', 'SZ'][i]}
                  value={scaleDraft[i]}
                  onChange={(e) => updateTuple(setScaleDraft, i, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') applyScale()
                  }}
                />
              ))}
            </span>
          </div>
          <div className="bv-actions">
            <button className="bv-action" onClick={applyScale} title="按倍率对全部已选构件执行缩放">
              应用缩放 (×)
            </button>
          </div>
        </Section>
      )}

      <Section title={`已选对象 (${count})`}>
        {selectedNodes.slice(0, 8).map((item, idx) => (
          <Row
            key={item.id}
            label={`#${idx + 1}`}
            value={`${item.name}${item.locked ? '（锁）' : ''}${!item.visible ? '（隐）' : ''}`}
          />
        ))}
        {count > 8 && <Row label="更多" value={`其余 ${count - 8} 个对象…`} />}
      </Section>

      <div className="bv-note">
        在 3D 视口切换移动 (W) / 旋转 (E) / 缩放 (R) 可直接拖动手柄整体变换；右侧「材质」页可一键批量赋材质；所有批量操作支持 Ctrl+Z 一步撤销。
      </div>
    </div>
  )
}

export function InspectorPanel({
  node,
  selectedNodes,
  onRename,
  onPatchTransform,
  onPatchRotation,
  onBatchTransform,
  onBatchVisible,
  onBatchLocked,
  onOpenElevation,
  onToggle,
  onDuplicate,
  onDelete,
  camera,
  light,
  cameraPresets,
  onPatchCamera,
  onApplyCameraPreset,
  onMatchCurrentView,
  onEnterCamera,
  onPatchLight,
  structural,
  onPatchStructural,
  onSyncStructuralToPier,
  highlightZone,
  onPatchHighlightZone,
  onAddChildZone,
  onSelectZone,
  textIndicator,
  onPatchTextIndicator,
  annotation,
  onPatchAnnotation,
}: InspectorPanelProps): ReactElement {
  if (selectedNodes && selectedNodes.length >= 2) {
    return (
      <MultiSelectionInspector
        selectedNodes={selectedNodes}
        onBatchTransform={onBatchTransform}
        onBatchVisible={onBatchVisible}
        onBatchLocked={onBatchLocked}
        onOpenElevation={onOpenElevation}
        onDuplicate={onDuplicate}
        onDelete={onDelete}
      />
    )
  }

  if (!node) {
    return (
      <div className="bv-inspector">
        <div className="bv-empty">
          <div className="bv-empty-title">未选择对象</div>
          <div className="bv-empty-sub">在视口里点一下，或在左侧大纲里选一个</div>
        </div>
      </div>
    )
  }

  const euler = eulerDeg(node.transform.rotation)
  const vec = (v: [number, number, number]): string => `${fmt(v[0])}　${fmt(v[1])}　${fmt(v[2])}`
  const typeName = highlightZone
    ? highlightZone.hierarchyRole === 'parent'
      ? '母级高亮区域'
      : highlightZone.hierarchyRole === 'child'
        ? '子级高亮区域'
        : '荧光高亮区域'
    : textIndicator
      ? '三维文字指示'
      : node.isWholeModel
        ? (node.wholeModelLabel ?? '整体模型')
        : node.componentType
          ? COMPONENT_LABEL[node.componentType] ?? KIND_LABEL[node.kind]
          : KIND_LABEL[node.kind]

  return (
    <div className="bv-inspector">
      <div className="bv-head">
        <span className="bv-head-kind">{typeName}</span>
        <span className="bv-head-name">{node.name}</span>
      </div>

      <Section title="对象">
        {onRename ? <TextRow label="名称" value={node.name} onCommit={onRename} /> : <Row label="名称" value={node.name} />}
        <Row label="类型" value={typeName} />
        <Row label="标识" value={node.id} />
        {onToggle ? (
          <div className="bv-kv">
            <span className="bv-k">状态</span>
            <span className="bv-v bv-toggles">
              <button className={`bv-toggle${node.visible ? ' is-on' : ''}`} onClick={() => onToggle('visible')}>
                {node.visible ? '显示' : '隐藏'}
              </button>
              <button className={`bv-toggle${node.locked ? ' is-on' : ''}`} onClick={() => onToggle('locked')}>
                {node.locked ? '锁定' : '解锁'}
              </button>
              <span className="bv-plain">{node.renderable ? '可渲染' : '不渲染'}</span>
            </span>
          </div>
        ) : (
          <Row
            label="状态"
            value={[
              node.visible ? '显示' : '隐藏',
              node.frozen ? '冻结' : '',
              node.locked ? '锁定' : '',
              node.renderable ? '可渲染' : '不渲染',
            ]
              .filter(Boolean)
              .join('　')}
          />
        )}
      </Section>

      {(onDuplicate || onDelete) && (
        <Section title="对象操作">
          <div className="bv-actions">
            {onDuplicate && (
              <button className="bv-action" onClick={onDuplicate} title="复制当前对象（Ctrl+D）">
                复制对象
              </button>
            )}
            {onDelete && (
              <button className="bv-action is-danger" onClick={onDelete} title="删除当前对象（Delete，可撤销）">
                删除对象
              </button>
            )}
          </div>
        </Section>
      )}

      {camera && (
        <CameraSection
          camera={camera}
          presets={cameraPresets}
          onPatch={onPatchCamera}
          onApplyPreset={onApplyCameraPreset}
          onMatchCurrentView={onMatchCurrentView}
          onEnterCamera={onEnterCamera}
        />
      )}
      {light && <LightSection light={light} onPatch={onPatchLight} />}
      {structural && (
        <StructuralSection data={structural} onPatch={onPatchStructural} onSyncPier={onSyncStructuralToPier} />
      )}
      {highlightZone && (
        <HighlightZoneSection
          data={highlightZone}
          onPatch={onPatchHighlightZone}
          onAddChildZone={onAddChildZone}
          onSelectZone={onSelectZone}
        />
      )}
      {textIndicator && <TextIndicatorSection data={textIndicator} onPatch={onPatchTextIndicator} />}
      {!textIndicator && annotation && <AnnotationSection data={annotation} onPatch={onPatchAnnotation} />}

      {node.kind !== 'camera' && node.kind !== 'light' && !highlightZone && !textIndicator && !annotation ? (
        <Section title="变换">
          {onPatchTransform ? (
            <>
              <VecRow label="位置 X Y Z" values={node.transform.position} onCommit={(axis, v) => onPatchTransform('position', axis, v)} />
              <VecRow label="缩放 X Y Z" values={node.transform.scale} onCommit={(axis, v) => onPatchTransform('scale', axis, v)} />
            </>
          ) : (
            <>
              <Row label="位置 X Y Z" value={vec(node.transform.position)} />
              <Row label="缩放 X Y Z" value={vec(node.transform.scale)} />
            </>
          )}
          {onPatchRotation ? (
            <VecRow label="旋转 X Y Z" values={euler} onCommit={(axis, v) => onPatchRotation(axis, v)} />
          ) : (
            <Row label="旋转 X Y Z" value={`${fmt(euler[0])}°　${fmt(euler[1])}°　${fmt(euler[2])}°`} />
          )}
        </Section>
      ) : (
        <div className="bv-hint bv-hint-standalone">
          {highlightZone
            ? '荧光高亮区域由地面轮廓点集、底面标高与光幕高度决定，支持在面板或大纲树调整子母级归属。'
            : textIndicator
              ? '三维文字指示锚定于拾取的三维表面，切换移动工具 (W) 可直接在视口拖拽锚点位置。'
              : annotation
                ? '标注文字会随视角远近自动缩放保持清晰，也可在此随时修改文字内容、色彩与字号。'
                : node.kind === 'camera'
                  ? '机位取景由 Camera 记录决定，对象 transform 只是大纲占位，不参与渲染。'
                  : '灯光照明由 Light 记录决定，对象 transform 只是大纲占位，不参与渲染。'}
        </div>
      )}

      {node.materialName && (
        <Section title="材质">
          <Row label="当前材质" value={node.materialName} />
        </Section>
      )}

      {node.params && node.params.length > 0 && (
        <Section title="专用参数">
          {node.params.map((p) => (
            <Row
              key={p.label}
              label={p.label}
              value={typeof p.value === 'number' ? `${fmt(p.value)}${p.unit ? ` ${p.unit}` : ''}` : String(p.value)}
            />
          ))}
        </Section>
      )}

      {node.tags && node.tags.length > 0 && (
        <Section title="标签">
          <div className="bv-tags">
            {node.tags.map((t) => (
              <span className="bv-tag" key={t}>
                {t}
              </span>
            ))}
          </div>
        </Section>
      )}

      <div className="bv-note">
        {camera
          ? '相机参数改的是 Camera 记录，出图与预览共用；全部走命令栈，Ctrl+Z 撤销。'
          : light
            ? '灯光参数改的是 Light 记录，预览与出图共用；全部走命令栈，Ctrl+Z 撤销。'
            : highlightZone
              ? '荧光高亮区域参数随场景保存，预览与出图共用；全部走命令栈，Ctrl+Z 撤销。'
              : onRename
                ? '名称、位置、缩放、显隐走 sceneApi 命令栈，Ctrl+Z 撤销；材质到右侧「材质」页编辑。'
                : '参数只读。'}
      </div>
    </div>
  )
}
