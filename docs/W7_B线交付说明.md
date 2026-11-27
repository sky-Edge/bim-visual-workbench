# W7 / C7 渲染与导出 — B 线交付说明

日期：2026-11-26
范围：C7 图片导出、批量机位出图、MP4 出片、进度/暂停/断点续渲。
结论：**W7 的 M0“能出十秒片”已达成**。10 秒 1080p H.264 样片已生成并通过 FFmpeg 校验；PPT 与 C8 标注按排期留在 W9。

## 一、验收结果

| 验收项 | 状态 | 证据 |
| --- | --- | --- |
| 单图 PNG/JPG | 通过 | `W7_1080p_JPG示例.jpg`、`W7_4K示例.png`、`W7_A4_300dpi示例.png` |
| 多尺寸 1080p/2K/4K/A4 300dpi | 通过 | 4K 3840×2160 实测 936 KB；A4 3508×2480 实测 292 KB |
| 背景 场景/纯白/透明 | 通过 | 纯白图不含网格；透明 PNG 四角 Alpha=0 |
| 单机位、多机位批量 | 通过 | 主视角/鸟瞰两张 + CSV 清单 |
| MP4 H.264 出片 | 通过 | `W7_十秒出片_1080p.mp4`：10.00 s、250 帧、1920×1080、H.264 Main、25 fps |
| 进度/暂停/断点续渲 | 通过 | 50 帧任务暂停在 10 帧；从第 10 帧续渲成功；应用重启后任务自动转为可续渲 |
| 原生保存/文件夹对话框 | 通过 | 单图原生“保存出图”对话框已自动填入路径并点击保存，落盘 373,239 B PNG；文件夹/视频对话框共用同一套 Electron dialog 代码 |

## 二、实现结构

- `packages/render-export/`：纯函数内核。分辨率表、文件名清洗、批量命名、CSV、按 `[start,end)` 切帧、FFmpeg 参数、进度 ETA。7 条单测。
- `apps/desktop/src/main/export.ts`：主进程导出 IPC、文件夹/保存对话框、批量写入、视频任务持久化、FFmpeg 编码、暂停/取消、任务列表/丢弃/续渲。
- `apps/desktop/src/renderer/src/export-runner.ts`：渲染进程执行器。单图、批量、逐帧视频；UI 只传参数和显示进度。
- `apps/desktop/src/renderer/src/components/ExportDialog.tsx`：图片 / 视频 / 批量机位三个 Tab，统一从工具栏和菜单打开。
- `apps/desktop/src/renderer/src/viewport-bridge.ts`：任意 `ViewportFrame` 的离屏截图与 PNG/JPG 编码。
- `packages/viewport/src/surface.ts` / `adapter.ts`：`capture(size, frame?)`；出图隐藏选择 helper；透明/纯白时隐藏天空盒与地面网格；离屏目标按尺寸复用。
- `apps/desktop/src/preload/index.ts` / `index.d.ts`：`saveImage`、`chooseExportFolder`、`writeExportFile`、`writeExportText`、`pickVideoPath`、`createVideoJob`、`writeVideoFrame`、`pauseVideoJob`、`encodeVideoJob`、`listVideoJobs`、`getVideoJob`、`discardVideoJob`、`showInFolder`、`onExportProgress`。旧的 `savePng` 已移除。

任务根：`app.getPath('userData')/bimvz-render-jobs/<jobId>/job.json + frames/frame-%06d.jpg`。

## 三、图片导出

- 尺寸：1080p 1920×1080、2K 2560×1440、4K 3840×2160、A4 300dpi 3508×2480。
- 格式：PNG/JPG；JPG 质量滑杆默认 95%。透明只允许 PNG，切 JPG 自动改白底。
- 背景：场景、纯白、透明。纯白与透明截图会隐藏天空盒、地面网格和选择 helper。
- 机位：主视角 `cam-main`、鸟瞰 `cam-aerial`；时间可调，走 A 的动画采样。
- 单图走系统保存框，默认 Pictures。实测 1080p PNG 约 36–41 ms、373 KB；JPG 约 81 KB；4K PNG 约 210 ms、936 KB；A4 PNG 约 292 KB。

关键修复：

- 导出图曾带蓝色选择框，已在 `captureFrame` 里临时隐藏 `helperRoot` 并恢复。
- 纯白/透明图曾保留地面网格，已在透明截图分支同时隐藏 `grid` 并恢复；场景背景仍保留网格。
- 离屏目标改为按尺寸复用，不再每帧新建/销毁 GPU RenderTarget。这是 10 秒 250 帧连续出片稳定的关键。

## 四、批量机位出图

- 勾选机位、部位名、时间、尺寸、格式、背景、输出文件夹。
- 命名：`项目_部位_机位_序号`。当前测试产物为：
  - `沪昆铁路_跨线桥_主视角_01.png`
  - `沪昆铁路_跨线桥_鸟瞰_02.png`
  - `沪昆铁路_跨线桥_批量出图清单.csv`
- CSV 为 UTF-8 BOM + CRLF，字段：序号、机位、时间(s)、分辨率、格式、文件。
- 单张失败抛出后整批停止（当前两机位稳定）；UI 可取消，已完成的文件保留。

## 五、视频出片

- 设置：机位、动画、起止秒、720p/1080p/2K/4K、24/25/30 fps。默认 1080p 25 fps。
- 流程：逐帧 `buildFrameState` → JPEG → 主进程写帧 → FFmpeg 编码。
- FFmpeg：`ffmpeg-static` 5.3.0；H.264、`yuv420p`、`+faststart`、`-r fps`。
- 编码器：优先 `h264_nvenc`，失败自动回落 `libx264`。本机 10 秒样片实际编码器为 `h264_nvenc`（FFmpeg 元数据显示 `Lavc60.31.102 h264_nvenc`）。
- 10 秒样片实测：250 帧、1920×1080、25 fps、H.264 Main、538,223 字节；整段渲染+编码约 **11.0 s**（窗口最小化状态）。抽帧见 `W7_十秒片_抽帧.jpg`。

## 六、暂停与断点续渲

- 暂停会保留已写帧，任务状态 `paused`，返回 `nextFrame`；继续时从第一个缺失帧开始。
- 实测 50 帧任务在 10 帧暂停：`status=paused, writtenFrames=10, nextFrame=10`；继续后成功出片。
- 应用异常退出后，启动清理会把 `rendering/encoding` 归一为 `paused`，任务列表可以继续。
- `listVideoJobs` 只读，不再在每次读取时把正在渲染的任务改成 `paused`；只有启动清理会修正异常退出状态。
- 窗口最小化曾把渲染降到约 1 帧/秒，已在 `BrowserWindow.webPreferences` 加 `backgroundThrottling: false`；加完后最小化状态 250 帧仍约 11 秒完成。

## 七、测试与构建

- 全量 `pnpm test`：**19 个测试文件通过、1 个跳过；210 passed + 1 skipped**。
- `pnpm --filter @bimvz/desktop typecheck`：0。
- `pnpm --filter @bimvz/desktop build`：0；main 23.31 kB、preload 2.18 kB、renderer bundle 2.13 MB。
- 根 `pnpm typecheck`：0（A 线引擎包与 fixture）。
- C7 纯函数测试：`packages/render-export/test/render-export.test.ts` 7 条通过。

## 八、A 线问题收口与已知问题

### A 线三项已修复（2026-11-27）

A 线在 `docs/A线同步_20261126_W6回复.md` 回复并提交 `ceab310`，W6 提的 P0 / P1 / P2 全部修复：

1. **灯光强度采样 P0 已修**：`collectLights(sampled)` 按灯光对象 id 覆盖 `intensity`，返回副本。实测 `obj-light-sun` 0s=1、4s=4，2s 取到 `2.5`；W7 出图/出片走同一 `buildFrameState`，灯光关键帧亮度现在会进入成片。
2. **布尔端点 P1 已修**：`sample.ts` 改为 `k >= 1 ? Boolean(b) : Boolean(a)`。实测两帧 `0s=true / 4s=false` 时 2s 显示、4s 隐藏；单帧 `2s=false` 时 2s/3s 都隐藏。B 已开放 `mesh` 对象的「显隐」关键帧，并删除「灯光预览待 A」告警，截图见 `docs/W6_显隐轨_已开放.png`。
3. **`setKeyframe` 时长回滚 P2 已修**：A 已补 `durationBefore`，undo 恢复 duration；B 仍保留 UI 时间夹取。

### 剩余问题

1. 文件夹/视频原生对话框与单图保存框共用 Electron dialog 代码，未逐项自动点击；文件写入路径已实测。
2. PPT 页面导出、C8 尺寸标注按产品排期在 W9，不在 W7 范围；菜单提示已更新。
3. 主进程 `buildFfmpegArgs` 与 `@bimvz/render-export` 的参数构造各有一份，逻辑一致但存在维护重复；后续可抽到共享常量。

## 九、文件清单

界面与样例：

- `docs/W7_导出面板_图片.png`
- `docs/W7_导出面板_视频.png`
- `docs/W7_导出面板_批量机位.png`
- `docs/W7_断点续渲_任务列表.png`
- `docs/W7_十秒出片_1080p.mp4`
- `docs/W7_十秒片_抽帧.jpg`
- `docs/W7_4K示例.png`
- `docs/W7_A4_300dpi示例.png`
- `docs/W7_1080p_JPG示例.jpg`
- `docs/W7_纯白背景示例.png`
- `docs/W7_透明背景示例.png`
- `docs/沪昆铁路_跨线桥_主视角_01.png`
- `docs/沪昆铁路_跨线桥_鸟瞰_02.png`
- `docs/沪昆铁路_跨线桥_批量出图清单.csv`

代码：

- `packages/render-export/src/index.ts`
- `packages/render-export/test/render-export.test.ts`
- `apps/desktop/src/main/export.ts`
- `apps/desktop/src/renderer/src/export-runner.ts`
- `apps/desktop/src/renderer/src/components/ExportDialog.tsx`
- `apps/desktop/src/preload/index.ts` / `index.d.ts`
- `apps/desktop/src/renderer/src/viewport-bridge.ts`
- `apps/desktop/src/renderer/src/scene.ts`
- `apps/desktop/src/renderer/src/store.ts`
- `apps/desktop/src/renderer/src/App.tsx`
- `apps/desktop/src/renderer/src/components/Toolbar.tsx`
- `apps/desktop/src/renderer/src/styles.css`
- `apps/desktop/src/renderer/src/main.tsx`（DEV 探针）
- `apps/desktop/src/main/index.ts`
- `packages/viewport/src/surface.ts`
- `packages/viewport/src/adapter.ts`
- `apps/desktop/package.json`
- `pnpm-workspace.yaml`

## 十、下一步

- W8：围绕 M0 做整段链路验收与体验收口；补原生保存框手工验收。
- W9：PPT 导出、C8 尺寸标注与出图融合。
- A 线排期已清空，A1 CAD 翻模待启动；A 明确按插件方式走 `ext-host` manifest，不碰内核。B 线暂不需要为此改渲染或导出，若插件需要前端入口再单独接。
