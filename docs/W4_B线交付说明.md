# B 线 W4 交付说明（2026-11-26）

## 本轮完成：C4 材质 + C2 对象管理

### 1. 右侧材质页（C4）

`packages/panels` 新增 `MaterialPanel`，右列改为「属性 / 材质」双页签：

- 材质列表：颜色色块、名称、预设、使用数量角标（混凝土 12 / 钢构 2 / 沥青 2 / 涂装 2）
- 参数编辑：名称、基础色（取色器，线性色↔sRGB 互转）、粗糙度、金属度、不透明度、双面、贴图密度
- 指定材质：`assignMaterial([objectId], materialId)`，单对象一次调用只入一条历史
- 新建材质：`createMaterial({ name, preset: 'custom' })`
- 删除材质：`deleteMaterial`，引用它的对象由内核清空 `materialId`，回落到默认材质，可撤销
- 滑块在 `pointerup / keyup` 提交，拖动过程只更新本地草稿，避免一次拖动塞进几十条历史
- 默认材质禁止删除：A 线 `deleteMaterial` 不会同步改 `settings.defaultMaterialId`，删默认材质会让回落目标指向不存在的记录，B 侧先禁掉这个入口（已写进给 A 的同步）

### 2. 构件库与对象管理（C2）

左列构件库从占位按钮换成 8 个可插入项，默认参数全部满足 `component-lib` 的 `need()` 校验：

| 按钮 | component.kind | 默认参数 |
|---|---|---|
| 立方体 | `box` | 3 × 3 × 3 |
| 圆柱 | `cylinder` | r1.5 × h5 |
| 钻孔灌注桩 | `pile` | d1.5 × L20 |
| 承台 | `pileCap` | 6 × 2 × 6 |
| 墩身 | `pierShaft` | 2.4 × 8 × 2，收坡 0.12 |
| 预制箱梁 | `boxGirder` | L25 × W8 × H1.8 |
| 龙门吊 | `gantryCrane` | 跨 30 × 高 18 × 长 8 |
| 围挡 | `siteFence` | 长 30 × 高 2.5 × 厚 0.1 |

对象操作全部走 `sceneApi` 命令栈：

- 新建：`createObject`，挂在根级，使用场景默认材质，位置在场景包围盒中心东侧 10 m
- 复制：`duplicateObject(id, { deep: true, offset: [3,0,3] })`，复制后自动选中根副本
- 删除：`deleteObject`，级联子对象/相机/灯光记录，可撤销
- 改父子：大纲行可拖拽
  - 拖到组节点 → 成为该组子级
  - 拖到网格/机位/灯光 → 与它同级（挂到它的父级）
  - 拖到空白 → 移到根级
  - 循环父子由内核 `E_PARENT_CYCLE` 拦截，界面提示失败原因
- 快捷键：`Ctrl+D` 复制、`Delete` 删除；属性页「对象操作」也放了同样的两个按钮
- 选择清理：`store.reload` 会清掉已不存在对象的 `selectedId / activeCamera`，撤销删除后不会留下幽灵选中

### 3. 验证

- 根 `typecheck` 0；桌面 `typecheck` 0
- `pnpm test`：14 个测试文件 / **173 passed + 1 skipped**
- 材质 UI 实测：
  - 粗糙度 `0.90 → 0.50`，`getMaterial('mat-concrete').roughness` 同步，`Ctrl+Z` 回 `0.90`
  - 基础色改 `#FF0000`，内核 `baseColor=[1,0,0]`，色块/十六进制同步，`Ctrl+Z` 回 `#DDDEDF`
  - 新建材质 4→5，指定给 `girder-1` 后该对象 `materialId` 指向新材质、角标 `usedBy=1`，两次 `Ctrl+Z` 恢复到 4 个材质与原材质
  - 新建后删除，5→4，选中回落到混凝土
- 对象 UI 实测：
  - 插入钻孔灌注桩：24→25 对象、18→19 网格，选中新对象且几何可解析
  - 复制该桩：25→26，副本位置偏移 `+3/+3`；`Delete` 删除回 25；连续撤销 26→25→24
  - 复制机位 `cam-main`：副本拿到独立 `cameraId`，`cameras` 2→3，撤销回 2（A 线连体机位修复已核验）
  - 拖拽 `pile-1` 从「桥梁下部」到「桥梁上部」：`parentId` 变为 `grp-sup`，提示正确；`Ctrl+Z` 回 `grp-sub`
- 截图：`docs\W4_材质面板截图.png`、`docs\W4_对象管理截图.png`、`docs\W4_拖拽改父子截图.png`

### 4. 对 A 线 fixture 新变化的适配

- fixture 现在是 24 对象 / 2 动画 / 5 关键帧；时间轴仍按第一个动画「龙门吊过孔」初始化，状态栏显示该动画的 3 个关键帧
- 「推镜（相机位置）」已存在，但界面还没有动画切换器；W6 做时间轴完整版时补
- `getDocument()` 深拷贝：B 侧所有写操作都走 `updateObject / duplicateObject / reparent / updateMaterial`，没有直接改 doc

## 对 A 的请求

1. `deleteMaterial` 如果删的是 `settings.defaultMaterialId`，建议同步把默认材质切到剩余材质，或在契约里明确「默认材质不可删除」。B 侧现在先禁用这个入口。
2. 如已有按材质反查对象的 API，可省掉 B 面板里对 `doc.objects` 的遍历；目前 24 对象量级无性能问题。

## 下一步

W5：C5 相机与灯光（新建/选中/参数编辑、机位切换与出图机位联动），以及工具栏「出片」占位收口。
