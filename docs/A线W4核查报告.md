# A 线 W4 核查报告（B 线视角）

- 核查时间：2026-11-25 20:36—20:41
- 核查方式：读源码 + 跑 typecheck / 单测 + 解析 fixture，**未改动 A 线任何文件**
- 核查环境：Windows / PowerShell 7.6.4，Node v22.23.2，pnpm 11.19.0

## 一句话结论

A 线做到 W4 属实，实际交付略超排期：`buildFrameState`、持久化/自动保存、25 个工程构件都已落地，97 个测试全绿。但**现在不能切契约**——A 线在 20:38 还在写文件，且「相机/灯光不是场景对象」「动画时间不生效」两处会直接在 B 的 C5/C6 撞墙，需要 A 先定死再冻结。

## 实测数据（可复现）

| 项 | 结果 |
| --- | --- |
| `pnpm typecheck`（三包 `tsc -b`） | exit 0 |
| `pnpm test`（vitest） | 8 文件 / 97 测试全过，1.06s |
| 其中 component-lib | 45（基础体 17 + 构件 28） |
| 其中 scene-core | 52（e2e 4 / fixture 8 / geometry 10 / frame 12 / history 8 / persistence 10） |
| fixture | 22 对象 / 18 mesh / 4 材质 / 2 机位记录 / 2 灯光记录 / 3 图层 / 3 关键帧 |
| 构件库 | 12 基础体 + 25 工程构件 |
| 编译产物 | core-types 52 文件 / scene-core 28 / component-lib 24（dist 与 src 并存） |
| 最后写入 | `scene-core/test/frame.test.ts` 20:38:10（核查过程中仍在写） |

## 能直接用上的（B 线收益）

- `buildFrameState`（scene-core api.ts:308—387）一次给齐 items（世界矩阵 / 几何键 / 材质键）、相机矩阵、灯光、氛围、分辨率；可见性按「自身 + 全部祖先 + 图层」三层判，B 不用自己拼。
- `getGeometry(id)` 按构件参数缓存，异常参数返回 null 不炸整场；几何原点在底面中心、向 +Y 生长，与 B 视口 `makeBoxData` 口径一致。
- 持久化是真做了：`saveTo` 原子写（tmp → 读回校验 → rename）、`loadFrom`、120s 自动存 `.autosave`、`recoverFromDisk`；B 的「打开/保存」W1 就能接。
- 事件表 + 事务 + 200 步历史齐全，面板订阅 `object:created/updated/deleted` 即可。

## 必须先解决的问题（按对 B 的阻塞程度排序）

### P0-1 相机和灯光不是真正的场景对象（数据双源、生命周期断裂）

证据：

- `createCamera`（api.ts:734）只写 `doc.cameras`，`createLight`（api.ts:800）只写 `doc.lights`，都不建 `SceneObject`。
- 全文件只有 3 处出现 `cameraId / lightId`（354、414、415），没有任何「对象 ↔ 记录」同步逻辑。
- fixture 两个机位对象 `cam-main` / `cam-aerial` 的 `transform.position` 都是 `[0,0,0]`，真实位置在记录里：`[-30,14,48]` / `[37.5,95,95]`。
- fixture 22 个对象里 `kind='light'` 的对象 **0 个**，2 盏灯只存在于 `doc.lights`。
- `deleteObject` 只删对象和几何缓存，不清理相机/灯光记录（悬空）。

后果（B 线 W5 全部会撞上）：

- 大纲/属性面板没有灯光节点，不能隐藏、锁定、选中；
- 隐藏灯光对象不生效：`buildFrameState` 直接 `Object.values(doc.lights)`（379 行），不看任何对象可见性；
- 关键帧 `targetId` 是 `ObjectId`，`light.intensity` 这类路径没有对象可打，C6 灯光动画做不了；
- 拖动相机节点只改 transform，`buildFrameState` 读记录（354 行），视野不动；
- 删除相机对象不删记录，duplicate 也不复制记录。

建议（二选一，写进契约）：

- 方案 A（干净）：对象是唯一真相，相机/灯光记录并入对象的 `component` 参数，transform 即位置，create/delete/duplicate 级联。
- 方案 B（省事）：保留双记录但强制镜像——`createCamera/createLight` 同时建对象；改对象 transform 时同步记录；`deleteObject` 级联删记录；`buildFrameState` 按灯光对象可见性过滤。

B 线倾向先走方案 B，W5 不用等大重构。

### P0-2 `time` / `animationId` 传了不生效（全包无采样）

- scene-core 搜不到 `sample / evaluate / interpolate`；
- `buildFrameState` 只把 `time / animationId` 原样塞进返回值（364—365 行），items 矩阵仍是静态世界矩阵（340 行）；
- `frame.test` 12 条没有一条测动画，fixture 的 3 个关键帧等于没验证。

后果：W3 时间轴一播放就得 B 自己算关键帧，等于推翻「FrameState 矩阵已算好」的承诺；两边都算必然不一致（贝塞尔 / 缓动）。

建议：契约写死一条。推荐 A 采样（这个结构本名就叫「渲染输入」），B 只负责放时间。

### P1-3 `RenderFrameState` 没有 materials

- `RenderItem` 只有 `materialKey`（render.ts），FrameState 无材质表；而文件头写「B 的渲染端只认这个结构，不反过来问场景要东西」（api.ts:130—131）。
- B 现在要么再调 `listMaterials()` 拼一份（两套来源、易不同步），要么本地包一层。

建议（只增不改，不算破坏性变更）：`materials: Record<MaterialId, Material>`，默认材质用已有 `settings.defaultMaterialId`，`buildFrameState` 顺手填。

B 侧兜底：A 暂不加，B 就在 viewport 内用 `RenderFrameState & { materials }` 包一层，不改 A 类型，等 A 加完再拆。

### P1-4 `getDocument()` 返回活文档

- api.ts:219 `getDocument: () => doc`；类型只是浅 `Readonly<SceneDocument>`，`objects` 内部照样可改。
- 风险：插件 / 面板顺手改字段，绕过命令栈——dirty 不置位、undo 丢步、事件不发。
- 建议：返回深拷贝，或 dev 下 `deepFreeze` 抓住误写；出图这类性能敏感路径再单独取。

### P2-5 打包口径没定

三包 `main/types/exports` 都指 `./src/index.ts`，`files` 只有 `src`，但磁盘上又存在 dist。现在能跑是因为 pnpm workspace + Vite 直接读 TS；将来 Electron 打包或外部消费会拿到源码。W8 前定死一套：源码直出 + Vite 编译，或 dist 直出 + prebuild，别两套并存。

### P2-6 文档 / 注释过期（会误导下一个接手的 AI）

- 根 README 仍写「已重置、等方向确认、不动手写代码」；
- `scene-core/src/api.ts` 顶部注释仍写「saveTo / loadFrom 未接文件系统，调用抛 E_NOT_IMPLEMENTED」，实际已实现；
- 根 README 的 `pnpm.onlyBuiltDependencies` 说明过时（pnpm 11 读 `pnpm-workspace.yaml` 的 `allowBuilds`，已按此配好）。

## B 线切换清单（W1 开工照做，约 1 天）

1. 删 `packages/viewport/src/contract.ts`，类型全部改从 `@bimvz/core-types` 取；保留 `ViewportFrameState = RenderFrameState & { materials }` 过渡别名。
2. `adapter.ts`：`LightSpec → Light`（补 name/range/groundColor，point 灯用上 range）、`AtmosphereSpec → AtmosphereState`（多 id/sunDir，sunDir 先按灯光走）、`MaterialSpec → Material`（preset/textureScale 先忽略）。
3. `surface.ts`：去掉 `createDemoScene` 自建帧，改吃注入的 `getFrame(): ViewportFrameState`；视口相机用 OrbitRig 的 `CameraView` 覆盖 `frame.camera`，出图时用 `buildFrameState(cameraObjectId)`。
4. 几何注册：`geometryKey = objectId`，逐个 `api.getGeometry(id) → adapter.setGeometry`；监听 `object:updated` 里 component 变化时重设（否则改参数后缓存不更新）。
5. 相机选择：store 记 `selectedCameraObjectId`；双击相机节点 = 切机位（读 cameras 记录）。
6. 面板：`fake-scene` 换 `api.listObjects() + getPath/getChildren`；属性面板读 `object.component.params`（先只读，W2 再开写）。
7. fixture 装载：`import scene from '../../../../fixtures/sample-scene.json'`（`tsconfig.web` 开 `resolveJsonModule`），打包时 JSON 随包。
8. `packages/viewport/package.json` 加 devDependency `@bimvz/scene-core: workspace:*`，写第一条 B→A 集成测试：装 fixture → buildFrameState → 18 items 全有几何 → 矩阵有限。

## 要 A 线现在做的 3 件事

1. **停手并冻结**：core-types 不再改，落一份 `docs/CONTRACT-v1.0.md`（字段清单 + 日期 + 已知缺口），后续只增不改。git 没装，用文件当版本锚。
2. **修 P0-1、P0-2，补 P1-3**：对象/记录统一或镜像、谁采样写死、FrameState 加 materials。三条都是小改，拖到 W5/W6 就是返工。
3. **同步 README 与 api.ts 头注释**，别让下一个 AI 按旧文档判断。

## 边界声明

- 本次核查未改 A 线任何文件，报告与后续 B 侧改动只落在 `docs/` 与 B 线自己的包目录。
- 复现命令：`cd D:\app\bim开发; pnpm typecheck; pnpm test`。
