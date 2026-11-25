# @bimvz/scene-core

场景内核（C0）与对象 API（C2）的内存实现。不依赖 DOM、Three.js、任何界面库，可在 Node 里跑单测。

## 用法

```ts
import { createSceneApi } from '@bimvz/scene-core'

const api = createSceneApi()                       // 空场景
const mat = api.createMaterial({ name: '混凝土', preset: 'concrete' })
const g = api.createObject({ name: '0#墩', kind: 'group' })

api.transaction('摆桩', () => {
  for (let i = 0; i < 4; i++)
    api.createObject({ name: `桩${i}`, kind: 'mesh', parentId: g, materialId: mat,
      component: { kind: 'pile', params: { diameter: 1.5, length: 12 } } })
})

const text = api.serialize()                       // 拿到 .esscene 文本
api.undo()                                         // 整批回退
```

## 纪律

- 所有写操作都封装成 `Command`，do/undo 严格互逆且可重入；外部只能通过 `sceneApi` 触发。
- 历史深度 200；`transaction` 把多条命令合成一次撤销。
- 装载先校验后替换：校验失败时当前文档一个字节都不动。
- 事件同步派发，顺序为 `history:changed` → 具体对象事件。

## 持久化

`.esscene` 是 UTF-8 JSON，按 `formatVersion` 做迁移。

- **原子写**：先写 `<target>.tmp-<随机>` → 读回校验 → `rename` 覆盖。断电在任何一步，原文件都是完整的旧版本，不会留下打不开的半截文件；失败时清理临时文件。
- **自动保存**：`startAutoSave({ intervalMs, path })` 每两分钟把脏文档写到 `<path>.autosave`；写失败静默重试，不打断用户。
- **崩溃恢复**：重启后先调 `recoverFromDisk(path)`，它读 `.autosave` 并校验；返回 `false` 表示没有可恢复的快照。内存快照仍可用 `recoverFromSnapshot()`。
- **文件适配器**：`FileIo` 接口，默认懒加载 Node fs。渲染进程要换成基于 IPC 或 IndexedDB 的实现，通过 `createSceneApi(doc, { io })` 注入。

## 几何

`getGeometry(id)` 按对象的 `component` 参数即时生成 `GeometryData`，内部走 `@bimvz/component-lib`，**按对象 + 参数键缓存**，重复取返回同一份。

参数不合法或类别未注册时返回 `null`，不抛错 —— 单个构件有问题不该拖垮整场渲染。

## 渲染输入

`buildFrameState(opts)` 把整个场景压成渲染端要的一份数据：可见对象列表（已算好世界矩阵、几何键、材质键）、相机矩阵、灯光、氛围、分辨率。

```ts
const frame = api.buildFrameState({
  cameraObjectId,        // 不传就取第一个相机对象
  width: 1920, height: 1080,
  quality: 'final',
})

for (const item of frame.items) {
  const geo = api.getGeometry(item.objectId)   // GeometryData
  const mat = item.materialKey ? api.getMaterial(item.materialKey) : null
  // item.matrix 直接喂 THREE.Matrix4.fromArray()
}
```

可见性规则：对象自身可见 **且** 所有祖先可见 **且** 所属图层可见，三者都满足才进列表。
相机矩阵由 `near/far/fov/orthoHeight/projection` 现算，正对天顶时自动换参考轴，不会出现零向量叉积。

## 给 B 线的接入示例

```ts
const api = createSceneApi(doc)

for (const obj of api.listObjects({ kind: 'mesh' })) {
  const geo = api.getGeometry(obj.id)          // GeometryData | null
  if (!geo) continue
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(geo.positions, 3))
  g.setAttribute('normal',   new THREE.BufferAttribute(geo.normals, 3))
  g.setAttribute('uv',       new THREE.BufferAttribute(geo.uvs, 2))
  g.setIndex(new THREE.BufferAttribute(geo.indices, 1))
  // 世界矩阵：api.getWorldMatrix(obj.id) → THREE.Matrix4.fromArray(...)
}
```

几何原点在**底面中心、向 +Y 生长**，所以 `obj.transform.position` 的 y 就是构件底面标高。

## 布置工具

一次摆一排，不是一根一根点。计算与执行分开：

```ts
import { planGrid, planPath, planScatter, placeInstances, mirrorObjects } from '@bimvz/scene-core'

const plan = planGrid({ countX: 2, countZ: 2, spacingX: 6, spacingZ: 6, origin: [0, -10, 0] })
placeInstances(api, plan, {
  name: '0#墩桩',
  kind: 'mesh',
  component: { kind: 'pile', params: { diameter: 1.5, length: 12 } },
})
```

| 工具 | 用途 | 关键参数 |
|---|---|---|
| `planGrid` | 矩形阵列排桩、排墩 | countX/countZ/spacingX/spacingZ，`centered` 让阵列以原点对称 |
| `planLinear` | 沿一个轴等距 | count/spacing/along，`faceAlong` 让朝向跟着转 90° |
| `planPath` | 沿折线按**弧长**等距 | points/spacing/offset，`follow` 默认跟切线 |
| `planScatter` | 随机撒布，同种子可复现 | min/max/count/seed，可设 `minDistance` |
| `mirrorObjects` | 关于竖直平面对称复制 | axis/plane，位置和朝向一起翻 |

`planXxx` 是纯函数，不碰场景；`placeInstances` 整批包一个事务，**撤销一次全退**。

## 已知限制

- 自动保存不做版本轮转，只保留最近一份 `.autosave`。
- 几何缓存按对象 ID 存，批量改参数不会主动清（下次 `getGeometry` 时按参数键比对，自动失效）。
- 全场三角形统计走缓存，第一次调 `getStats()` 会生成全部几何，大场景下有一次性的几百毫秒开销。
