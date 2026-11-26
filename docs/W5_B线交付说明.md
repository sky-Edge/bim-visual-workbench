# W5 B 线交付说明（C5 相机、灯光与氛围）

## 结论

C5 已完成并通过验证：右侧属性面板能直接编辑 Camera / Light 记录；构件库可新建机位与灯光；8 种氛围可一键切换，白模/线框/蓝图在视口与离屏出图里都是真正的技术表达，不是只换天空色。所有写操作走 A 线 `sceneApi`，进命令栈，可 Ctrl+Z 撤销。

验证基线：根 typecheck 0、桌面 typecheck 0；17 个测试文件通过、1 skipped，193 passed + 1 skipped；含 C5 新增 `packages/panels/test/color.test.ts` 4 条与适配器几何热替换回归 3 条。

## 已交付功能

### 1. 相机面板

选中机位对象时，属性页不再显示通用「变换」，改为「相机参数」：

- 投影：透视 / 正交切换；透视改视场角，正交改正交高度。
- 眼睛位置、看向的点：XYZ 分量编辑，直接写 Camera 记录。
- 视场角 5°–120°，近/远裁剪可改。
- 六种机位预设：全场鸟瞰 / 正面 / 侧面 / 俯视 / 低角度 / 背面。
- 预设按当前场景几何包围盒重新取景，保留当前投影类型；不依赖用户轨道相机当前位置。
- 面板提示明确：机位对象自己的 transform 不参与取景，改的是 Camera 记录。

### 2. 灯光面板

选中灯光对象时，显示「灯光参数」：

- 四种类型：平行光 / 环境光 / 半球光 / 点光。
- 颜色（取色器 sRGB ↔ 线性色）、强度。
- 非环境光可改位置/目标点；点光可改衰减半径；半球光可改地面色；平行光可开关阴影。
- 面板提示明确：灯光对象 transform 不参与照明，改的是 Light 记录。

### 3. 新建机位 / 灯光

- 构件库新增「机位」「灯光」两个入口，和 8 个构件 chip 同一网格布局。
- 新建机位按全场鸟瞰取景，返回新对象并自动选中，右侧切到属性页。
- 新建灯光默认平行光，放在场景中心斜上方，强度 2.2，生成后可继续改类型（含创建 API 不支持的 range / groundColor）。
- 两个入口同时接到应用菜单 `insert.camera` / `insert.sun`。

### 4. 氛围面板

右列第三个页签「环境」，8 个预设：

| id | 标签 | 技术表达 |
| --- | --- | --- |
| clear | 晴天 | 否 |
| cloudy | 多云 | 否 |
| overcast | 阴 | 否 |
| dusk | 黄昏 | 否 |
| night | 夜景 | 否 |
| white | 白模 | 是 |
| wireframe | 线框 | 是 |
| blueprint | 蓝图 | 是 |

可编辑项：天空顶部 / 地平线 / 地面 / 太阳颜色、太阳强度、环境光、曝光、雾开关、雾颜色、雾起点/终点。修改任一字段后状态 id 变 `custom`（技术模式除外），全部走 `setAtmosphere`，进命令栈。

### 5. 技术表达渲染

`packages/viewport` 适配器新增技术材质分支：

- 白模：统一浅灰白 PBR 材质，隐藏地面网格，关阴影，保留天空/灯光塑造体积。
- 线框：统一浅蓝线框材质，隐藏网格。
- 蓝图：深蓝天空 + 浅蓝线框，隐藏网格。
- 其余氛围继续走原 PBR 材质缓存。
- 技术模式只认 `id` 为 white / wireframe / blueprint 且 `technical=true`；自定义氛围不会误套技术材质。

### 6. 视口信息与出图

- 视口右上角不再硬编码「透视 · 视场 38°」。机位模式下按 Camera 记录显示：
  - 透视：`透视 · 视场 60° · 捕捉 1 m`
  - 正交：`正交 · 高度 80 m · 捕捉 1 m`
- 离屏出图继续复用同一个渲染适配器；实测蓝图出图 1920×1080，与视口一致，没有退回普通 PBR。

## 主要代码改动

- `packages/panels/src/color.ts` 新增：`linToSrgb` / `colorToHex` / `hexToColor`；`MaterialPanel` 改用共享颜色工具。
- `packages/panels/src/AtmospherePanel.tsx` 新增：8 预设按钮、天空/光照/雾分组、当前预设标签。
- `packages/panels/src/InspectorPanel.tsx` 新增：`CameraSection`、`LightSection`；选中相机/灯光时隐藏通用变换区，保留对象操作与名称。
- `packages/panels/src/types.ts` 新增：`CameraViewData / CameraPatchView / CameraPresetView`、`LightKindView / LightViewData / LightPatchView`、`AtmosphereView / AtmospherePatchView / AtmospherePresetView / AtmospherePanelProps`。
- `packages/panels/src/panels.css` 新增相机/灯光/氛围面板样式。
- `apps/desktop/src/renderer/src/scene.ts` 新增：`cameraPresetViews`、`cameraDataOf`、`patchCameraOf`、`applyCameraPreset`、`addCamera`、`lightDataOf`、`patchLightOf`、`addLight`、8 氛围预设、`atmosphereView`、`applyAtmospherePreset`、`patchAtmosphere`；`fitView` 抽取复用。
- `apps/desktop/src/renderer/src/App.tsx` 接线：右列三页签、相机/灯光 props、氛围面板、构件库两个入口、菜单命令、三套 handlers。
- `apps/desktop/src/renderer/src/components/Viewport.tsx` 视口信息按 activeCamera 记录显示。
- `apps/desktop/src/renderer/src/styles.css` 构件库高度 204→232px，新增机位/灯光 chip 强调色。
- `packages/viewport/src/adapter.ts` 技术材质分支、技术模式隐藏网格与阴影。
- `apps/desktop/src/renderer/src/menuCommands.ts` 更新 `insert.camera` / `insert.sun` / `render.image` 提示。

## 验证记录

### 静态与测试

- `corepack pnpm typecheck`：通过。
- `corepack pnpm --filter @bimvz/desktop typecheck`：通过。
- `corepack pnpm test`：17 个测试文件通过、1 skipped；193 passed + 1 skipped。

### UI 实测（CDP + 真实键盘/输入）

- 选中 `cam-main`：显示相机参数；无通用变换区；无「材质」误显示。
- 视场角 38→60：`getCamera('camera-main').fov=60`；进入机位后视口信息显示 `视场 60°`；Ctrl+Z 回 38。
- 机位预设「正面」：相机 position/target 重算；Ctrl+Z 恢复 `[-30,14,48] → [37.5,8,0]`。
- 正交切换：`projection=orthographic`，视场角行隐藏、正交高度行出现；进入机位信息显示 `正交 · 高度 80 m`；撤销回透视。
- 灯光 `太阳`：类型平行光→半球光，出现地面色行，Light.kind=hemisphere；Ctrl+Z 回 directional。
- 新建机位：对象 24→25、cameras 2→3，新相机记录独立（`cam-...`），撤销回 24/2。
- 新建灯光：对象 24→25、lights 2→3，默认平行光 intensity 2.2，撤销回 24/2。
- 氛围「黄昏」：`getAtmosphere().id=dusk`，`getFrame().atmosphere.id=dusk`，太阳强度 2.8、曝光 1.02；撤销回 clear。
- 氛围「白模 / 线框 / 蓝图」：渲染分别切换为白模、浅蓝线框、深蓝底蓝线框；技术模式隐藏网格。
- 氛围自定义：太阳强度 2.3→3.4，id 变 custom，frame 同值；Ctrl+Z 回 clear/2.3。
- 离屏出图：蓝图模式下导出 1920×1080 PNG，画面为蓝图线框，与视口一致。

## 已知边界与 A 线最新契约

1. A 已新增 `AtmosphereState.renderMode?: 'pbr'|'white'|'wireframe'|'blueprint'`。B 已迁移：8 个预设显式写 renderMode，适配器以 renderMode 为准，旧 `technical` 只做兼容推断。
2. A 已让 `updateCamera` / `updateLight` 同步对象名称；B 的改名已改为按对象类型走 `updateCamera` / `updateLight`。实测对象名与记录名同时变、同时撤销。
3. 技术模式自定义 patch 会保留原 renderMode/id（白模仍是白模），不会退回 PBR；面板仍显示原技术预设选中。
4. `createLight` 不支持 `range` / `groundColor`，新建灯光先创建记录，后续切点光/半球光时再 `updateLight` 补齐。
5. A 已修默认材质删除：删默认材质会自动顶替，只剩一个材质再删会变 null；B 已放开材质面板的默认材质删除限制，实测 4→3 且默认从混凝土切到钢构，撤销恢复。
6. A 已给 `Animation` 增加 `markers` 与 `setMarker` / `removeMarker`；C6 可以直接接标记，不再有契约缺口。

## 适配器补丁（回应 A 线《B线待修》）

- P0-1/P0-2：`setGeometry` 先替换所有引用同一 geometryKey 的 mesh，再 dispose 旧 buffer；mesh 创建时补 `geometryKey`。实测桩径 1.5→3，模型立即变粗，撤销恢复。
- P0-3：`setGeometry` 替换时清掉红色占位标记；`syncObjects` 再加一层兜底，几何迟到也会换掉占位。
- P1-4：A 每帧 clone 材质对象，引用比较无法命中，改为在 `mat.userData` 存标量戳，材质值没变就不写属性。实测材质改红仍立即生效。
- P2-5：暂不改。当前先清 dirty 再 render，render 中再次 requestRender 会保留到下一帧；若改成 render 后清，反而会吞掉回调里的 dirty。
- 新增 `packages/viewport/test/adapter-geometry.test.ts` 3 条回归；全量 193 passed。

## 截图

- `W5_相机面板截图.png`：选中主视角，相机参数与六种机位预设。
- `W5_灯光面板截图.png`：选中太阳，四类灯光与阴影/位置/目标点。
- `W5_氛围_黄昏截图.png`：黄昏氛围，天空、雾、光照与曝光面板。
- `W5_氛围_白模截图.png`：白模技术表达，网格隐藏、统一浅灰材质。
- `W5_蓝图出图样张.png`：1920×1080 离屏出图，蓝图技术表达。
- `W5_几何热更新修复.png`：桩径 1.5→3 后视口立即变粗，专用参数同步。
