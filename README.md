# BIM 可视化工作台

轻量三维场景编辑器（有 3ds Max 的骨架，没有它的花活）。Electron + React + Three.js，
内核与插件分离，契约冻结在 `docs/CONTRACT-v1.0.md`。

## 为什么推倒重来

做到 v0.11 时，三条线在并行：图纸翻模、画面渲染、场景编辑。
每条都做到一半，功能堆得多，但单独拿出去一样都不完整。
继续加下去只会更乱，所以停下来重定方向。

## 旧版本归档

完整源码（不含 node_modules）：

```
D:/app/bim开发_归档_v0.11_20261125.tar.gz   47 MB
```

解压即可回到 v0.11 的状态，包括当时所有文档与样例图。

## 现在只剩两份文档

| 文件 | 是什么 |
|---|---|
| `docs/BIM可视化工作台_产品开发说明书与AI提示词包.docx` | 产品定义：做什么、不做什么、五条设计原则 |
| `docs/AI提示词包_复制即用.md` | 开发提示词：项目主提示词、验收、防跑偏 |

## 当前状态

引擎线（A）已完成 W0—W4，C3 构件全部交付；界面线（B）的 Electron 外壳、视口、面板已接上引擎。

| 模块 | 状态 |
|---|---|
| C0 场景内核 | SceneDocument / .esscene 原子写 / 自动保存 / 崩溃恢复 / buildFrameState |
| C2 对象与层级 | 增删改 / 父子 / 图层 / 标签 / 批量 / 撤销 200 步 / 相机灯光对象化 |
| C3 参数化构件 | 12 基础体 + 25 工程构件，全部输出 GeometryData |
| C9 插件宿主 | 已接界面：清单校验 / 能力裁剪 / 装卸载 / 命令执行，内置示例插件「场景体检」 |

契约已冻结：`docs/CONTRACT-v1.0.md`。

## 怎么打开

双击根目录的 **`启动.bat`**。第一次会自动构建，之后直接开窗口。

打不开或者想看日志，双击 **`启动-调试.bat`**，那个窗口不会关，报错留在上面。

命令行方式：

```bash
pnpm install
pnpm typecheck   # 含 fixtures 的跨线接口校验
pnpm test
pnpm --filter @bimvz/desktop dev
```

## 一个环境坑

如果窗口没出来、只看到一个后台进程，检查环境变量 **`ELECTRON_RUN_AS_NODE`**。
它一旦被设成 `1`，Electron 就以 Node 模式跑，永远不弹窗口。
`启动.bat` 里已经 `set ELECTRON_RUN_AS_NODE=` 清掉了；手动跑命令的话要自己清。

## 工程约定（跨线）

- **包管理器统一 pnpm**（版本见根 `package.json` 的 `packageManager`）。npm 的 lock 与 `workspaces` 字段已移除。
- 包内引用同仓依赖一律写 `workspace:*`，不要写版本号 —— 写版本号 pnpm 会去 registry 找，直接报 404。
- `pnpm-workspace.yaml` 里 `allowBuilds` 要放行 `esbuild` 和 `electron`：pnpm 11 默认拦截依赖的 postinstall，esbuild 拿不到平台二进制 vitest 就起不来，electron 不跑 postinstall 则 `pnpm dev` 起不了窗口。（旧字段 `onlyBuiltDependencies` 已不被 pnpm 11 读取。）
- 引擎线（`core-types` / `scene-core` / `component-lib` / `ext-host` / `fixtures`）由 A 线负责；`viewport` / `panels` / `timeline` / `render-export` / `annotate` / `apps` 由 B 线负责，跨线改动走变更单。
