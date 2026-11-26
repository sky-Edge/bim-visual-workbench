# B 线 W1 接线说明（2026-11-25 21:26）

## 已切到真场景

- 视口不再用 `demo.ts` 的硬编码立方体，`demo.ts` 已删除；`surface` 改成吃 `sceneApi.buildFrameState()` 的帧 + `getGeometry()` 的几何。
- 场景来源唯一：`fixtures/sample-scene.json` → `createSceneApi()`（22 对象 / 18 网格 / 2 机位 / 2 灯光 / 4 材质 / 3 关键帧）。
- 视口类型全部改从 `@bimvz/core-types` 取，`packages/viewport/src/contract.ts` 只剩 `CameraView` 与 `ViewportFrame = RenderFrameState & { materials }` 两个 B 侧扩展。
- 面板假数据 `fake-scene.ts` 已删除；大纲、属性、状态栏、时间轴都读同一份 sceneApi 快照，写操作（显隐）走 `updateObject`。
- 初始取景按「几何包围盒 + 世界矩阵」算，长条场景不会被包围球顶到很远；`initialView` 在 `apps/desktop/src/renderer/src/scene.ts`。
- 新增 B→A 集成测试 `packages/viewport/test/fixture-integration.test.ts`：18 网格几何齐全、矩阵有限、材质键可解析、包围球量级合理。

## 验证

- `pnpm typecheck` exit 0；`pnpm --filter @bimvz/desktop typecheck` exit 0
- `pnpm test` 9 文件 / 101 测试全过（A 线 97 + B 线 4）
- 冷启动截图：`docs/W1_真场景接线截图.png`

## 还压在 A 线的问题（不影响这次接线，但 W3/W5 会撞）

1. `RenderFrameState` 没有 `materials`：B 侧用 `ViewportFrame` 包一层 `materials`。建议 A 线只增不改地补上。
2. 灯光只有 `doc.lights` 记录、没有 `SceneObject`：大纲里没有灯光、隐藏不了、关键帧打不到 `light.intensity`。
3. `buildFrameState` 收 `time/animationId` 但不采样关键帧：W3 播放要么 B 自己算，要么 A 补采样，需写死归属。
4. 相机对象 `transform` 都是 0，真实位置在 `doc.cameras`：拖动相机对象不会改视野。
5. `getDocument()` 返回活引用：插件/面板能绕过命令栈改文档。

前 4 条已写进 `docs/A线W4核查报告.md`，可直接转 A 线。
