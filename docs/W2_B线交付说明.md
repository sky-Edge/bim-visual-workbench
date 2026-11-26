# B 线 W2 交付说明（2026-11-25）

## 本轮完成（三项全部真机验证）

1. **双击大纲机位节点切机位**
   - 双击「鸟瞰／主视角」进入对应机位，视口左上显示 `机位：xxx / 退出`
   - `Esc` 或点「退出」回自由视角；自己拖动视角也会自动退出
   - 机位矩阵取 A 线 `doc.cameras` 记录，不受相机对象 transform 全 0 影响

2. **「出图」接真 PNG 保存**
   - 工具栏「出图」→ 离屏 1920×1080 渲染 → PNG → 主进程 `dialog.showSaveDialog` → 写盘
   - 实测：捕获+编码 **1067 ms**，PNG **约 380–405 KB**，样张见 `docs\W2_出图样张.png`
   - 菜单 `render.image` 走同一函数

3. **属性面板可编辑**
   - 名称、位置 XYZ、缩放 XYZ 可直接改，回车/失焦提交，Esc 还原
   - 显示/隐藏、锁定/解锁按钮生效；隐藏后 `buildFrameState().items` 立即剔除该对象
   - 所有写操作走 `sceneApi.updateObject` 命令栈，`Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y` 可撤销重做（已用真实键盘事件验证）
   - 切换选中对象时名称输入框会同步成新对象，不再残留上一个名字

## 本轮修掉的两个硬问题

- **大纲把「鸟瞰」显示成「第1孔箱梁」**：数据层探针验证 `buildNodes()` 输出正确，根因是开发期 Electron HTTP 缓存了旧 fixture。已在 dev 启动时 `session.defaultSession.clearCache()`，重启后 24 对象与「鸟瞰／主视角」全部正确。
- **出图卡死**：离屏 `WebGLRenderTarget` 开了 `samples: 4`，部分驱动上 `readRenderTargetPixels` 会挂起。已改为 `samples: 0`，出图 1 秒完成。

## 验证结果

- 根 `pnpm typecheck`：0 错
- 桌面 `pnpm --filter @bimvz/desktop typecheck`：0 错
- `pnpm test`：**11 文件 / 132 测试全过**
- 界面截图：`docs\W2_交互截图.png`（24 对象、鸟瞰机位、属性可编辑、状态栏 24/18/2/2）

## 已知约束

- 保存对话框是 Windows 模态框，主窗口最小化时系统会把对话框挂起（不是代码 bug）；正常前台点击出图不受影响。
- 相机对象 `transform` 仍是 0,0,0，真实位置在 `doc.cameras`；B 线机位切换暂读记录，W5 拖相机对象前必须和 A 统一双源规则。

## 给 A 线的下一轮事项

1. `buildFrameState` 目前只采样了相机的 `fov`，**eye/target 仍直接取 `doc.cameras` 记录**（`api.ts` 405–415 行）。W3 要播相机运动，必须在采样结果里同时输出相机位置/目标。
2. 把「相机对象 transform ↔ camera 记录」的合并规则写进 `CONTRACT-v1.0.md`，明确谁是权威源，避免 W5 拖动时两套数据打架。
3. C3 布置工具已看到 `layout.test.ts` 19 条通过，B 线后续构件库拖放可直接接。

## B 线下一步（W3）

- 时间轴真播放：播放/暂停、逐帧步进、倍速、关键帧点击定位
- 帧状态统一走 `sceneApi.buildFrameState({time, animationId})`，视口按 `revision` 重绘
- 相机运动等 A 的 eye/target 采样落地后再接；先做构件动画与时间游标
