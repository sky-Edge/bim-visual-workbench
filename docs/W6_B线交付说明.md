# W6 / C6 时间轴完整版交付说明（B 线）

日期：2026-11-26
范围：`apps/desktop`、`packages/timeline`，未修改 A 线目录。

## 一、交付结论

C6 时间轴完整版已接入工作台：多动画切换、按对象/属性的轨道视图、对象/相机/灯光关键帧编辑、六种缓动（含 Bezier 四参数）、时间轴标记、播放预览与时长编辑。所有写操作经 `sceneApi` 命令栈，支持 Ctrl+Z / Ctrl+Y；B 侧只把时间交给 A 的 `buildFrameState`，插值仍由 A 负责。

当前基线：

- `pnpm test`：17 个测试文件通过、1 skipped；**197 passed + 1 skipped**
- 根 `pnpm typecheck`：0
- 桌面 `pnpm typecheck`：0

## 二、界面结构

底栏在原有单行时间轴基础上扩展，保持 34px 高度：

- 动画下拉：显示全部动画名与时长，切换后自动夹取当前时间；
- 五个播放按钮：上一关键帧、上一帧、播放/暂停、下一帧、下一关键帧；
- 原有 0.5× / 1× / 2× 倍速、可拖动刻度、关键帧菱形、标记旗标、播放头；
- 右侧「轨道」按钮展开 312px 高的时间轴轨道抽屉；抽屉从底栏向上覆盖视口下沿，不改变四区布局。

抽屉分左右两段：

- 左侧：标记尺 + 轨道表。每条轨按 `targetId + path` 聚合，左侧标签显示对象名和中文属性名，颜色点区分对象/机位/灯光；轨道左侧「+」直接在该轨播放头位置打键。
- 右侧：轨道检查器 / 关键帧编辑 / 标记编辑；底部固定动画时长设置。

## 三、功能明细

### 1. 多动画切换

- 下拉读取 `sceneApi.listAnimations()`，选项带时长；
- 切换调用 `selectAnimation`，同步 `scene.setSceneAnimation(id)`；
- 时间夹到新动画 `duration`，停止播放并刷新关键帧时间与标记；
- 动画名、关键帧数、标记数在底栏与抽屉标题同步更新。

验证：`anim-crane`（龙门吊过孔，12s，3 关键帧、2 标记）→ `anim-dolly`（推镜，8s，2 关键帧、0 标记）。抽屉从 2 轨变 1 轨，机位预览按钮出现。

### 2. 轨道视图

- `timelineViewOf(animationId)` 从 A 的 `Animation` 快照生成只读视图：关键帧按对象/路径归轨、按时间排序、标记按时间排序；
- 轨道表共用时间轴栅格与播放头；点击任意刻度/轨道定位时间；
- 轨道标签点击会把对象设为当前选中，并把「打关键帧」的属性预选到该轨；
- 轨道颜色：对象绿、机位蓝、灯光黄、组紫；
- 轨道列表可纵向滚动；动画没有关键帧时显示空态提示。

### 3. 关键帧编辑

打键入口有两处：

- 抽屉顶部：当前选中对象 + 属性下拉 +「+ 关键帧」；
- 轨道行左侧「+」：直接给该轨在播放头位置打键。

按对象类型给出属性：

- 网格/组：位置、旋转（四元数 X/Y/Z/W）、缩放；
- 机位：机位位置、看向点、视场角；
- 灯光：光照强度。

新键初值：

- 位置/旋转/缩放/看向点取对象当前记录值；
- 机位位置与视场角从当前帧取（`buildFrameState`），已有动画时不会跳回机位记录值；
- 同一轨同一时间已有键时复用并选中，不重复叠菱形。

编辑能力：

- 点菱形选中，右侧显示对象名、属性、时间、缓动、关键值；
- 时间、值、缓动可改，立即 `setKeyframe` 覆盖同 `id`；
- 支持删除；Ctrl+Z 恢复；
- 值类型自适应：数值单输入、三维向量三格、四元数四格、布尔下拉；对象显隐轨已于 2026-11-27 开放（A 修复布尔端点后）。

验证：

- 相机 `anim-dolly` 已有 0/8s 两帧，在 4s 打第三帧，初值取到采样位置 `[-35,15,55]`，不是机位记录 `[-30,14,48]`；撤销后回到 2 帧。
- 把该帧缓动改 `bezier`，A 中写入 `bezier:[0.25,0,0.75,1]`，右侧出现四个 Bezier 参数输入。
- 修改 X 为 0，A 中值变 `[0,14,48]`；修改时间为 5s，播放头跟到 5s；全部撤销后回到原状。
- 对象：给 `girder-1` 在 3s 打 `transform.position`，值 `[12.5,9.5,0]`；改 X=20 后 `getFrame().items` 中该对象矩阵平移 X 立即变 20；撤销后回到 3 帧。

### 4. 六种缓动

下拉固定六项：

| 值 | 中文 |
|---|---|
| `linear` | 线性 |
| `easeIn` | 缓入 |
| `easeOut` | 缓出 |
| `easeInOut` | 缓入缓出 |
| `step` | 阶梯 |
| `bezier` | 贝塞尔 |

选择 `bezier` 时写默认四参数 `[0.25,0,0.75,1]` 并显示 P1–P4 四个数值输入；切回其它缓动时不再携带 `bezier`。采样仍由 A 的 `sampleAnimation` 执行。

### 5. 时间轴标记

- 抽屉顶部「+ 标记」在当前播放头加标记，颜色按 6 色轮换，默认标签「标记 N」；
- 标记尺显示彩色菱形 + 标签，底栏刻度也显示彩色小旗；
- 点旗标选中，右侧可改标签、时间、颜色，可删除；
- 所有标记走 `setMarker` / `removeMarker` 命令栈，支持撤销。

验证：在 `anim-dolly` 3s 加标记，改标签「列车通过」、颜色 `#00A0B0`，时间轴即时更新；删除后标记为 0，撤销后恢复。

### 6. 播放预览

- 保留原 0.5× / 1× / 2× 播放，时间只推进 store，A 按 `currentTime + activeAnimationId` 采样；
- 轨道含相机时，抽屉顶部出现「机位预览 / 退出机位」，一键进入对应机位；
- 进入机位后播放，视口取景跟着 `camera.position` 关键帧走；`anim-dolly` 6s 帧采样位置 `[-16.25,12.75,36.25]`，与画面一致；
- 灯光关键帧可编辑、持久化；A 已于 2026-11-27 修复灯光强度采样，预览亮度按关键帧生效（实测 2s=2.5）。

### 7. 动画时长

- 右侧底部可改时长（0.1s 精度），只改动画边界，不移动关键帧；
- 改后刷新 store duration 与底栏总时长；
- 相同值不产生空命令（避免“改回去也要按两次撤销”）。

## 四、接线与数据

- `apps/desktop/src/renderer/src/timeline-model.ts`（新增）：动画/轨道/关键帧/标记视图类型，中文属性名，六种缓动标签，按对象类型的可选属性。
- `apps/desktop/src/renderer/src/components/TimelineEditor.tsx`（新增）：轨道抽屉、轨道表、关键帧/标记检查器、时长编辑、机位预览。
- `apps/desktop/src/renderer/src/components/TimelineBar.tsx`：动画下拉、五键播放控制、标记旗标、抽屉开关；保留原播放循环。
- `apps/desktop/src/renderer/src/store.ts`：新增 `animationOptions`、`selectAnimation`；`readTimeline` 改为按当前 `animationId` 读取，不再永远取第一个动画。
- `apps/desktop/src/renderer/src/scene.ts`：新增 `listAnimationOptions`、`timelineViewOf`、`defaultKeyframeValue`、`add/update/deleteTimelineKeyframe`、`add/update/deleteTimelineMarker`、`changeAnimationDuration`。
- `packages/timeline/src/index.ts`：新增 `markerTimes`、`nearestKeyframeTime`、`groupKeyframesByPath`，保持纯逻辑、不依赖 core-types。
- `apps/desktop/src/renderer/src/styles.css`：C6 时间轴抽屉、轨道、关键帧、标记、检查器样式。

## 五、验证记录

- 打开抽屉：`anim-crane` 显示 2 轨 / 3 关键帧 / 2 标记；轨道为「第3孔箱梁（架设中）· 位置」「龙门吊（MD30）· 位置」；两个标记「封锁命令下达」「落梁就位」。
- 切换动画：`anim-dolly` 显示 1 轨 / 2 关键帧 / 0 标记，轨道「主视角 · 机位位置」，出现「机位预览」。
- 相机预览：点击「机位预览」后视口信息仍为 `透视 · 视场 38°`，6s 帧相机眼位 `[-16.25,12.75,36.25]`，画面为推镜后近景；按钮变「退出机位」。
- 打键：轨道「+」、顶部「+ 关键帧」、重复时间复用、删除/撤销均通过。对象、相机、灯光三类都实际写入 A 命令栈。
- 缓动：六项下拉完整；`bezier` 写入四参数并出现 P1–P4。
- 标记：增加、改名、改色、删除、撤销全部通过。
- 时长：`anim-dolly` 8→10→8，store 与 A 同步；相同值不再产生空命令。
- 底栏上一/下一关键帧按钮：按去重关键帧时间跳转，不把当前帧算作下一帧。

## 六、测试与类型

- `pnpm test`：17 文件通过 + 1 skipped，197 passed + 1 skipped；其中 `packages/timeline/test/timeline.test.ts` 17 条（新增标记时间、相邻关键帧、轨道分组 4 条）。
- 2026-11-27 收口复跑（含 W7）：19 文件通过 + 1 skipped，210 passed + 1 skipped。
- `pnpm typecheck`：根 0。
- `pnpm --filter @bimvz/desktop typecheck`：0。

## 七、A 线回复与收口（2026-11-27）

A 线已在 `A线同步_20261126_W6回复.md` 回复：P0 / P1 / P2 全部修复，提交 `ceab310 fix: B 线 W6 提的三个问题`。B 线本轮完成以下收口。

### 已修复并验证

1. **灯光强度采样 P0**：`collectLights(sampled)` 已按灯光对象 id 覆盖 `intensity`，返回副本不改 `doc.lights`。实测 `obj-light-sun` 在 0s=1、4s=4 线性插值，`buildFrameState` 2s 取到 `2.5`（原记录值 2.3）。
2. **布尔端点采样 P1**：`sample.ts` 改为 `k >= 1 ? Boolean(b) : Boolean(a)`。实测两帧 `0s=true / 4s=false` 时：0s 显示、2s 显示、4s 隐藏；单帧 `2s=false` 时 2s/3s 都隐藏。
3. **`setKeyframe` 时长回滚 P2**：A 已补 `durationBefore` 快照，undo 会恢复 duration。

### B 线同步动作

- `TimelineEditor.tsx` 已删除抽屉标题的「灯光预览待 A」告警，并移除对应 `tl-warn` 样式。
- `timeline-model.ts` 已给 `mesh` 对象开放 `visible` 属性；分组/相机/灯光不暴露，因为当前 frame 只把 `sampled.visible` 作用于 mesh。
- 新增截图 `docs/W6_显隐轨_已开放.png`：`girder-1` 在 2s 打「显隐」关键帧并设为「隐藏」，抽屉标题无告警，检查器显示布尔下拉。
- 当前全量 `pnpm test`：19 文件通过 + 1 skipped，210 passed + 1 skipped；桌面 typecheck 0。

### 剩余限制

1. **新键初值策略**：对象的位置/旋转/缩放和相机看向点取记录值；相机位置/视场角取当前帧采样值。已有对象动画时，建议在起始帧打键或手动校正值。
2. **`setKeyframe` 时间夹取**：A 已能回滚 duration，但 C6 UI 仍把关键帧时间限制在 `[0, duration]`，避免把动画拖长；这是交互选择，不是阻塞项。

## 八、截图

- `docs/W6_时间轴完整版截图.png`：2 轨 / 3 关键帧 / 2 标记整体视图
- `docs/W6_关键帧编辑截图.png`：选中关键帧后的时间、缓动、值编辑
- `docs/W6_相机动画预览截图.png`：`anim-dolly` 6s 机位预览
- `docs/W6_标记编辑截图.png`：标记标签/时间/颜色/删除
- `docs/W6_显隐轨_已开放.png`：显隐关键帧 + 布尔检查器，标题无 A 告警
