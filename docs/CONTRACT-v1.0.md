# CONTRACT v1.0 — 引擎 ↔ 界面 契约冻结

**冻结日期：2026-11-25**
**冻结范围：`packages/core-types/src/**` 全部导出**
**维护：A 线（引擎线）**

---

## 变更规则

| 类型 | 允许 | 流程 |
|---|---|---|
| **只增**（新字段可选、新方法、新类型、放宽联合类型） | ✅ 直接提 | 提 commit，B 线次日同步 |
| **破坏性变更**（删字段、改类型、改语义、必填化） | ❌ 先发 ICR | 写 `docs/ICR-<编号>.md`，两条线确认后 A 线落地，升 v1.1 |

冻结后 `core-types` 只做加法。任何"顺手改一下"都算破坏性变更。

---

## 一、基础类型

| 类型 | 定义 | 约定 |
|---|---|---|
| `Vec3` | `[number, number, number]` | 单位米，Y 轴向上 |
| `Quat` | `[number, number, number, number]` | `[x,y,z,w]`，与 Three.js 一致 |
| `Mat4` | 16 个 number 的元组 | **列主序**，可直接 `Matrix4.fromArray()` |
| `ColorRGB` | `[number, number, number]` | **线性空间**，0~1，不是 sRGB |
| `Bounds3` | `{ min: Vec3; max: Vec3 }` | 轴对齐包围盒 |

ID 全是品牌类型（运行时是 string，编译期互不兼容）：`ObjectId` / `MaterialId` / `CameraId` / `LightId` / `AnimationId` / `LayerId` / `PluginId`。

---

## 二、几何

**`GeometryData`** — 引擎产出的唯一几何格式，不含任何 Three.js 类型。

| 字段 | 类型 | 说明 |
|---|---|---|
| `positions` | `Float32Array` | 每 3 个数一个顶点 |
| `indices` | `Uint32Array` | 每 3 个一个面 |
| `normals` | `Float32Array` | 与 positions 等长 |
| `uvs` | `Float32Array` | 每顶点 2 个 |
| `bounds` | `Bounds3` | 生成时算好 |

**硬约定：原点在底面中心，向 +Y 生长。** 所以 `transform.position.y` 就是构件底面标高。

---

## 三、构件

**`ComponentRef`** — `{ kind: ComponentKind; params: Record<string, number|string|boolean> }`

**`ComponentKind` = 12 种基础体 + 25 种工程构件**

| 组 | 清单 |
|---|---|
| 基础体 12 | box, cylinder, cone, sphere, capsule, torus, plane, disc, wedge, pyramid, prism, tube |
| 下部 7 | pile, pileCap, pierShaft, pierCap, abutment, footing, bearing |
| 上部 5 | boxGirder, tGirder, slab, deckPavement, expansionJoint |
| 附属 5 | parapet, retainingWall, slope, drainage, culvert |
| 临建机械 5 | siteFence, siteOffice, temporaryRoad, gantryCrane, launchingGantry |
| 通用 3 | column, wall, beam |

---

## 四、对象

**`SceneObject`**

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | `ObjectId` | ✅ | |
| `name` | `string` | ✅ | |
| `kind` | `mesh` \| `camera` \| `light` \| `group` \| `annotation` | ✅ | 只有一种东西，靠 kind 区分 |
| `parentId` | `ObjectId \| null` | ✅ | null = 根 |
| `children` | `ObjectId[]` | ✅ | 顺序即层级顺序 |
| `transform` | `Transform` | ✅ | position / rotation / scale |
| `visible` | `boolean` | ✅ | |
| `locked` | `boolean` | ✅ | 锁定不可选不可编辑 |
| `component` | `ComponentRef` | — | 参数化构件来源 |
| `importedGeometryKey` | `string` | — | 导入几何在仓库里的键 |
| `materialId` | `MaterialId` | — | 为空用场景默认材质 |
| `cameraId` | `CameraId` | — | kind==='camera' 时有效 |
| `lightId` | `LightId` | — | kind==='light' 时有效 |
| `annotation` | `AnnotationPayload` | — | kind==='annotation' 时有效 |
| `layerId` | `LayerId` | — | |
| `tags` | `string[]` | ✅ | |
| `userData` | `Record<string, unknown>` | — | 引擎不解释 |

**`SceneLayer`** — `{ id, name, visible, locked, order }`

**`ObjectFilter`** — `{ kind?, layerId?, tags?, visibleOnly?, nameContains? }`，各条件之间是「与」。

**`ObjectPatch`** — 可批量更新的字段：name / parentId / transform / visible / locked / component / materialId / layerId / tags / userData。**id、kind、children 不允许直接改。**

---

## 五、材质

**`Material`** — `{ id, name, preset, baseColor, roughness, metalness, opacity, doubleSided, textureScale, emissive?, emissiveIntensity? }`

`preset` ∈ concrete | steel | asphalt | soil | timber | glass | paint | custom

`baseColor` 是**线性空间**，B 线转 Three 时要 `setRGB(r,g,b, SRGBColorSpace)` 或直接给 `color` 线性值。

---

## 六、相机 / 灯光 / 氛围

**`Camera`** — `{ id, name, projection, position, target, fov, orthoHeight, near, far }`

### 相机取景的权威来源（v1.0 写死）

**唯一真相是 `doc.cameras[id]`，不是对象的 `transform`。**

| 数据 | 谁说了算 | 说明 |
|---|---|---|
| 眼睛位置 | `Camera.position`，或被 `camera.position` 关键帧覆盖 | **`SceneObject.transform.position` 一律不参与取景** |
| 看向的点 | `Camera.target`，或被 `camera.target` 关键帧覆盖 | |
| 视场角 | `Camera.fov`，或被 `camera.fov` 关键帧覆盖 | |
| 投影方式 / 近远裁剪 | `Camera.projection / near / far` | 暂不支持动画 |

相机对象存在的意义只有一个：**能被大纲列出、被选中、被当作关键帧宿主**。拖动它的 transform 不会改变视野。

> 为什么不做「transform 与记录同步」：那会出现两个真相源，属性面板改一个、拖拽改另一个，
> 必然有一天两边不一致，而且撤销栈里会出现互相覆盖的两条命令。宁可少一个入口，也不留这个坑。

B 线的属性面板改机位时，请调 `updateCamera(id, { position, target })`，不要改对象 transform。

**`Light`** — `{ id, name, kind, color, intensity, position, target, range?, groundColor?, castShadow }`，kind ∈ directional | ambient | hemisphere | point

**灯光按对象收**：`buildFrameState().lights` 只包含「可见 + 祖先可见 + 图层可见」的灯光对象。老文档没有灯光对象时退回全量 `doc.lights`。

**`AtmosphereState`** — `{ id, skyTop, skyHorizon, skyGround, sunDir, sunColor, sunIntensity, ambientIntensity, fog, exposure, technical, renderMode? }`

`renderMode` ∈ `pbr | white | wireframe | blueprint`，**判断技术模式请用它，不要用 `id`**。`technical` 是旧字段，仅为兼容保留（`false` → `pbr`，`true` → `white`）。

---

## 七、动画

**`Keyframe`** — `{ id, time, targetId, path, value, easing, bezier? }`

`value` 类型：`number | [number,number,number] | [number,number,number,number] | boolean`

`path` ∈ transform.position | transform.rotation | transform.scale | visible | material.opacity | **camera.position** | **camera.target** | camera.fov | light.intensity

**相机的 eye / target 走 `camera.position` / `camera.target`，不走 `transform.*`。** 给相机对象打 `transform.position` 不会影响取景（见第六节）。

`easing` ∈ linear | easeIn | easeOut | easeInOut | step | bezier

**`Animation`** — `{ id, name, duration, loop, keyframes, markers? }`

`markers` 是时间轴标记（事件的文字锚点），**不参与采样**：`{ id, time, label, color? }`。通过 `setMarker` / `removeMarker` 增删，走命令栈。

> **动画归属（v1.0 写死）：采样在引擎。** 时间轴界面只给 `time`，插值、缓动、四元数球面插值全在 `buildFrameState` 内部完成。离线渲染与预览走同一套采样。

---

## 八、文档

**`SceneDocument`**

| 字段 | 类型 | 说明 |
|---|---|---|
| `formatVersion` | `string` | 当前 `'1.0'` |
| `meta` | `SceneMeta` | id / name / projectName / createdAt / updatedAt / author |
| `settings` | `SceneSettings` | unit / gridSize / gridDivisions / backgroundColor / upAxis / defaultMaterialId / atmosphere? |
| `objects` | `Record<string, SceneObject>` | |
| `rootIds` | `ObjectId[]` | 根对象顺序 |
| `materials` | `Record<string, Material>` | |
| `cameras` | `Record<string, Camera>` | |
| `lights` | `Record<string, Light>` | |
| `animations` | `Record<string, Animation>` | |
| `layers` | `Record<string, SceneLayer>` | |

`getDocument()` **返回深拷贝**，不是活引用。

---

## 九、SceneApi 方法表

| 分组 | 方法 |
|---|---|
| **文档** | `getDocument()` `getStats()` `isDirty()` |
| **渲染输入** | `buildFrameState(opts)` |
| **对象读** | `getObject` `listObjects` `getChildren` `getPath` `getWorldMatrix` `getGeometry` |
| **对象写** | `createObject` `updateObject` `deleteObject` `reparent` `duplicateObject` `setComponent` |
| **批量** | `updateObjects` `deleteObjects` |
| **材质** | `createMaterial` `getMaterial` `listMaterials` `updateMaterial` `deleteMaterial` `assignMaterial` |
| **相机** | `createCamera` `getCamera` `updateCamera` `deleteCamera` |
| **灯光** | `createLight` `getLight` `updateLight` `deleteLight` |
| **氛围** | `getAtmosphere` `setAtmosphere` |
| **图层** | `createLayer` `listLayers` `updateLayer` `deleteLayer` |
| **动画** | `createAnimation` `getAnimation` `listAnimations` `setKeyframe` `removeKeyframe` `updateAnimationDuration` `setMarker` `removeMarker` |
| **历史** | `undo` `redo` `canUndo` `canRedo` `getHistoryState` `transaction` `clearHistory` |
| **持久化** | `serialize` `deserialize` `saveTo` `loadFrom` |
| **自动保存** | `startAutoSave` `recoverFromSnapshot` `recoverFromDisk` `snapshotNow` |
| **事件** | `on` `off` |

**契约约束**：

- `createCamera` / `createLight` 会同时建出对应的 `SceneObject`；`deleteObject` 删相机/灯光对象时级联删记录；`duplicateObject` 复制相机/灯光对象时**连记录一起复制**（新记录名加「副本」）。三条都在撤销栈里。
- **记录名是权威**：`updateCamera({ name })` / `updateLight({ name })` 会同步到挂它的对象名，撤销一起回滚。反向（改对象名）**不同步记录** —— 要改名请改记录。
- **`deleteMaterial` 删掉默认材质时自动顶替**：`settings.defaultMaterialId` 切到剩余第一个材质，没有剩余则置 `null`。不会留下悬空 id。

---

## 十、渲染输入

**`BuildFrameOptions`** — `{ cameraObjectId?, time?, animationId?, width, height, quality?, transparentBackground? }`

**`RenderFrameState`**

| 字段 | 类型 | 说明 |
|---|---|---|
| `time` | `number` | 秒 |
| `animationId` | `AnimationId \| null` | |
| `camera` | `ResolvedCamera` | viewMatrix / projectionMatrix / position / near / far / fov / orthoHeight / projection |
| `lights` | `Light[]` | 已按可见性过滤 |
| `atmosphere` | `AtmosphereState` | |
| **`materials`** | `Record<string, Material>` | **v1.0 新增**：本帧用到的材质表 |
| **`defaultMaterialId`** | `MaterialId \| null` | **v1.0 新增**：item.materialKey 为 null 时用它 |
| `items` | `RenderItem[]` | objectId / matrix / geometryKey / materialKey / castShadow / receiveShadow |
| `width` `height` | `number` | 像素 |
| `transparentBackground` | `boolean` | |
| `quality` | `'preview' \| 'final'` | |

**`geometryKey` 等于 `objectId`**，渲染端按它调 `getGeometry` 并做缓存。

---

## 十一、事件

| 事件 | 载荷 |
|---|---|
| `object:created` | `{ id }` |
| `object:updated` | `{ id, changed }` |
| `object:deleted` | `{ id, removedIds }` |
| `object:reparented` | `{ id, from, to }` |
| `material:changed` | `{ id }` |
| `camera:changed` | `{ id }` |
| `light:changed` | `{ id }` |
| `document:loaded` | `{ meta }` |
| `document:dirty` | `{ dirty }` |
| `history:changed` | `{ undo, redo }` |
| `error` | `{ code, message, detail }` |

**同步写操作里，`history:changed` 先于具体对象事件派发。**

---

## 十二、错误

`SceneError` — `{ code, message, detail }`，`message` 是英文短句，界面文案由 B 线翻译。

| code | 场景 |
|---|---|
| `E_NOT_FOUND` | 对象/材质/相机/灯光不存在 |
| `E_INVALID_ARGUMENT` | 参数不合法 |
| `E_PARENT_CYCLE` | 挂到自己的后代下 |
| `E_LOCKED` | 锁定对象不可删 |
| `E_SERIALIZE_INVALID` | 文档校验失败 |
| `E_NOT_IMPLEMENTED` | 未注入 FileIo 就调落盘 |
| `E_PLUGIN_MANIFEST` / `E_PLUGIN_DENIED` | 插件（C9，未实现） |

---

## 十三、已决定不做（评审记录）

| 项 | 决定 | 理由 |
|---|---|---|
| **布尔运算 3 种**（并/差/交） | **不做** | 工程体量里几乎用不到。箱梁内腔、涵洞洞口都是参数直接拼出来的；真要开洞再单独提。这条是明确决策，不是漏做 |

排期表 W5—W6 里的「三种布尔」按此作废。

## 十四、运行环境

- **引擎不依赖 DOM / Three.js / Node 内置模块。**
- 文件能力通过 `FileIo` 注入；主进程用 `@bimvz/scene-core/node-io`，渲染进程自己实现（IPC 或 IndexedDB）。
- 未注入时调 `saveTo` / `loadFrom` / `recoverFromDisk` 抛 `E_NOT_IMPLEMENTED`，不会静默失败。
