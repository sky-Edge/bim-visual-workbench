import { useEffect, useState, type ReactElement, type ReactNode } from 'react'
import { colorToHex, hexToColor } from './color'
import type {
  CameraPatchView,
  CameraViewData,
  InspectorPanelProps,
  LightKindView,
  LightPatchView,
  LightViewData,
  SceneNodeView,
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
}

function fmt(n: number): string {
  if (Number.isInteger(n)) return String(n)
  return n.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')
}

/** 四元数转欧拉角（度），YXZ 顺序，只用于显示 */
function eulerDeg(q: [number, number, number, number]): [number, number, number] {
  const [x, y, z, w] = q
  const sinPitch = 2 * (w * x + y * z)
  const pitch = Math.asin(Math.max(-1, Math.min(1, sinPitch)))
  const sinYaw = 2 * (w * y - z * x)
  const cosYaw = 1 - 2 * (x * x + y * y)
  const yaw = Math.atan2(sinYaw, cosYaw)
  const sinRoll = 2 * (w * z + x * y)
  const cosRoll = 1 - 2 * (x * x + z * z)
  const roll = Math.atan2(sinRoll, cosRoll)
  const d = 180 / Math.PI
  return [yaw * d, pitch * d, roll * d]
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

/** 相机记录编辑：所有修改走 updateCamera，不碰对象 transform */
function CameraSection({
  camera,
  presets,
  onPatch,
  onApplyPreset,
}: {
  camera: CameraViewData
  presets?: { id: string; label: string }[]
  onPatch?: (patch: CameraPatchView) => void
  onApplyPreset?: (id: string) => void
}): ReactElement {
  const editable = !!onPatch
  return (
    <Section title="相机参数">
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
      <div className="bv-hint">相机对象自己的 transform 不参与取景；这里改的是 Camera 记录。</div>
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

export function InspectorPanel({
  node,
  onRename,
  onPatchTransform,
  onToggle,
  onDuplicate,
  onDelete,
  camera,
  light,
  cameraPresets,
  onPatchCamera,
  onApplyCameraPreset,
  onPatchLight,
}: InspectorPanelProps): ReactElement {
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
  const typeName = node.componentType ? COMPONENT_LABEL[node.componentType] ?? KIND_LABEL[node.kind] : KIND_LABEL[node.kind]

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

      {camera && <CameraSection camera={camera} presets={cameraPresets} onPatch={onPatchCamera} onApplyPreset={onApplyCameraPreset} />}
      {light && <LightSection light={light} onPatch={onPatchLight} />}

      {node.kind !== 'camera' && node.kind !== 'light' ? (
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
          <Row label="旋转 X Y Z" value={`${fmt(euler[0])}°　${fmt(euler[1])}°　${fmt(euler[2])}°`} />
        </Section>
      ) : (
        <div className="bv-hint bv-hint-standalone">
          {node.kind === 'camera'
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
            : onRename
              ? '名称、位置、缩放、显隐走 sceneApi 命令栈，Ctrl+Z 撤销；材质到右侧「材质」页编辑。'
              : '参数只读。'}
      </div>
    </div>
  )
}
