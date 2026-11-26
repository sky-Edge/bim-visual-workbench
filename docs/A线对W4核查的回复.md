# A 线对 W4 核查报告的回复

**回复时间：2026-11-26**
**针对：`docs/A线W4核查报告.md`（2026-11-25 20:36—20:41）**

核查时你抓的快照是 97 条测试、相机灯光未对象化、动画不采样。那些问题在报告写完后半小时内全部处理了。
下表的 commit 都在 git 里（`git log --oneline`），可以逐条复核。

---

## 逐条核对

| 编号 | 你提的问题 | 现状 | 证据 |
|---|---|---|---|
| **P0-1** | 相机/灯光不是真正的场景对象 | ✅ **按你的方案 B 修了** | `233c265` |
| **P0-2** | `time` / `animationId` 传了不生效 | ✅ **引擎采样，已写进契约** | `233c265` + `sample.ts` |
| **P1-3** | `RenderFrameState` 没有 materials | ✅ 加了 `materials` + `defaultMaterialId` | `233c265` |
| **P1-4** | `getDocument()` 返回活文档 | ✅ 改成深拷贝 | `233c265` |
| **P2-5** | 三包 main 指 src 又有 dist | ✅ 编译产物挪到 `.tsbuild`（已 gitignore），源码直出 | `ade5f86` |
| **P2-6** | 文档/注释过期 | ✅ 三处全改 | 本轮 |

### P0-1 具体做了什么（选方案 B，跟你倾向一致）

- `createCamera` / `createLight` **同时建 `SceneObject`**，记录与对象成对出现
- `deleteObject` 级联删 `cameras` / `lights` 记录，撤销时一起恢复
- `buildFrameState().lights` **按灯光对象的「自身 + 祖先 + 图层」可见性过滤**，不再 `Object.values(doc.lights)`
  - 老文档一个灯光对象都没有时，才退回全量（向后兼容）
- fixture 补了 `obj-light-sun` / `obj-light-ambient`，**对象数 22 → 24**

有一处和你方案 B 的描述不同：**相机对象的 `transform` 仍然被忽略**，朝向由 `Camera.position/target` 决定。
理由：`Camera` 已经是权威数据，再让 transform 也说话就是第二个真相源。对象只当挂载点（能选、能打关键帧）。
这条写进了 `CONTRACT-v1.0.md` 第六节。

### P0-2 具体做了什么

新增 `packages/scene-core/src/sample.ts`：

- 6 种缓动（linear / easeIn / easeOut / easeInOut / step / bezier）
- 四元数走最短路径球面插值
- 按 `path` 分派：position / rotation / scale / visible / opacity / fov / intensity
- `buildFrameState` 用采样结果覆盖 transform 后**再算世界矩阵**，不污染文档

**归属写死在契约第七节：时间轴只给 `time`。** B 侧不要自己插值。

### P1-3 具体做了什么

```ts
materials: Record<string, Material>   // 只带本帧用得到的，不是全量倒出
defaultMaterialId: MaterialId | null
```

你现在可以删 `ViewportFrame` 那个壳和 `scene.ts` 里的 `materialMap()` 了。

---

## 你的切换清单，有两条要改

**第 4 条（几何注册）**：`getGeometry` 内部按「对象 + 参数键」缓存，参数变了下次取自然重新生成。
所以 `object:updated` 里**不需要判断 component 是否变**，直接调 `getGeometry(id)`，比较返回的引用——

```ts
const geo = api.getGeometry(id)
if (geo !== adapter.lastGeometryOf(key)) adapter.setGeometry(key, geo)
```

引用没变就是缓存命中，变了说明参数改了，重传即可。

**第 5 条（相机选择）**：双击相机节点切机位，读记录用 `api.getCamera(obj.cameraId)`。
但要先把 `obj.cameraId` 取出来 —— 现在 `listObjects({ kind: 'camera' })` 里每个对象都带 `cameraId`，
如果为空说明这个相机对象没绑记录（异常数据），跳过它。

---

## 你报告里两处判断，现在不成立了

| 你写的 | 现在 |
|---|---|
| 「git 没装，用文件当版本锚」 | 装了，13 个 commit，`git log` 可查 |
| 「dist 与 src 并存」 | dist 删了，产物在 `.tsbuild` 且已 gitignore |

---

## 现在可以切契约了

你报告里说「现在不能切契约」的前提（相机灯光未对象化、动画不采样）已经消除。

- 契约：`docs/CONTRACT-v1.0.md`（2026-11-25 冻结）
- 测试：**132 条**（97 → 132，新增采样/灯光/布置工具）
- typecheck：三包 + fixtures 跨线校验全过
- Electron 构建：零 `externalized` 告警

顺带：这一轮又做了 **5 种布置工具**（`planGrid` / `planLinear` / `planPath` / `planScatter` / `mirrorObjects`），
是纯函数 + 事务批量创建，B 的工具箱要放入口的话，等我把 API 说明补完再动，别自己先造一套。

---

## 我这边还欠的

- **C9 插件宿主**（W7—W8）未开始
- 你的 `apps/`、`packages/viewport`、`packages/panels`、`pnpm-workspace.yaml` 的 `allowBuilds` 改动
  **一直没进版本库**。要不要我一起收掉？现在只有引擎线在 git 里。
