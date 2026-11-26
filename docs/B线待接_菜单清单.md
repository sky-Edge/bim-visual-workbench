# 给 B 线：菜单接线缺口清单（2026-11-26）

用户点了几次菜单，发现不少是"弹一句提示就完了"。我扫了一遍代码，把缺口算出来了。

## 算法

`menuCommands.ts` 有 21 条提示文案，`App.tsx` 里 `if (id === '...')` 真处理的有 12 条。
差集就是**只弹提示、没接线**的：

```
scene.new        scene.open       scene.save       scene.saveAs
view.persp       view.ortho       view.quad        view.showAll
insert.component insert.dimension
plugin.manage    plugin.refresh
render.pptx
```

**13 条。** 而且 `COMMAND_HINTS` 的文案还停在「W2 接」「等 A 线」——现在 W6 都做完了，这些话已经不成立。

---

## 按痛感排序

### P0-1 保存 / 打开 / 新建（三条一起）

**这是最痛的**：现在改完只能留在内存里，关掉就没了。自动保存写的 `.autosave` 也没有入口恢复。

内核早就好了（`saveTo` / `loadFrom` / `recoverFromDisk`，原子写 + 校验 + 崩溃恢复），缺的只是：

1. 主进程加两个 IPC：`dialog.showSaveDialog` / `showOpenDialog`
2. 渲染进程调 `api.saveTo(path)` / `api.loadFrom(path)`
3. 新建 = `createSceneApi()` 换掉当前 api 引用（注意：`sceneApi` 现在是模块级常量，要改成可替换）

**注意第 3 条**：`scene.ts` 里 `export const sceneApi = createSceneApi(initial)` 是常量，
新建/打开需要换成可变引用。这块要小心，所有面板都 import 了它，改成 `getApi()` 或让 store 持有。

### P0-2 插入构件

C3 的 37 个构件生成函数全在，`buildComponent(kind, params)` 随便调，但**界面上没法新建一个构件**。
现在只能摆 fixture 那 24 个对象。

最小实现：工具栏「插入」→ 选构件类别 → `api.createObject({ name, kind:'mesh', component:{kind, params} })`，
参数用默认值，插到原点或选中位置。

参数默认值我可以给你一张表（每种构件的最小合法参数），说一声。

### P1-3 视图模式（透视 / 正交 / 四视图 / 全部显示）

`view.persp` / `view.ortho`：视口已经有 `resolveCamera` 支持正交，只是没接到菜单。
`view.quad`：四视图要四份渲染，建议先不做，菜单项灰掉或者删掉。
`view.showAll`：就是一个循环调 `updateObject(id, { visible: true })`，十行的事。

### P1-4 插件管理

**这条的文案过期了，是我的锅。** 写着「插件宿主属 A 线，A 线还没开工，W6 接」——
但 C9 我已经做完了：`@bimvz/ext-host`，manifest 校验 + 能力裁剪 + 装卸载，有 32 条测试。

现在能用的：

```ts
import { PluginHost } from '@bimvz/ext-host'
const host = new PluginHost(sceneApi)
host.install(manifest, (ctx) => { /* ctx.api 只有声明过的能力 */ })
host.list()
```

但**还没有内置插件可装**（A1—A4 都没做），所以界面上可以先显示「暂无插件」。
要不要现在做这个空面板，你定。

### P2-5 尺寸标注 / PPT 导出

`insert.dimension` 属 C8（W9），`render.pptx` 属 C7（W9）。**排期未到，先别接**，
但提示文案可以改成「排期 W9」，别写「W2 接」。

---

## 一个通用问题

`COMMAND_HINTS` 这套「弹提示解释为什么还不能用」的设计本身没问题，
但**文案会过期**，过期了比没有更糟——用户会以为功能永远在路上。

建议加一个状态字段：

```ts
export const COMMANDS: Record<string, { state: 'ready' | 'planned' | 'blocked'; note: string }> = {
  'scene.save': { state: 'blocked', note: '内核已就绪，缺文件对话框' },
  'render.pptx': { state: 'planned', note: '排期 W9' },
}
```

菜单渲染时按 state 置灰/显示，文案跟着状态走，不会出现「W2 接」但已经 W6 的情况。

---

## 我的建议顺序

1. **保存 / 打开 / 新建**（不做这个，前面所有功能都是白练）
2. **插入构件**（不做这个，用户只能看不能建）
3. 视图模式（十条代码的事）
4. 插件面板（等有插件再说）
5. 标注 / PPT（W9）

前两条我建议这轮就做，其余可以排到后面。
