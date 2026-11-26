# @bimvz/ext-host

插件宿主（C9）：清单校验、能力声明、API 权限裁剪、装卸载。

## 用法

```ts
import { PluginHost } from '@bimvz/ext-host'

const host = new PluginHost(sceneApi)
host.install(manifestJson, (ctx) => {
  // ctx.api 只放行清单里声明过的能力
  ctx.api.on('object:created', (e) => ctx.log(`新对象 ${e.id}`))
  return { dispose: () => { /* 清理 */ } }
})

host.list()            // 已装插件
host.uninstall(id)     // 卸载，会调 dispose
```

## 能力

| 能力 | 放行的方法 |
|---|---|
| `scene:read` | listObjects / getObject / getGeometry / buildFrameState / getDocument… |
| `scene:write` | createObject / updateObject / deleteObject / reparent / undo… |
| `material:write` | 材质增删改与指派 |
| `animation:write` | 关键帧增删、动画时长 |
| `file:read` / `file:write` | loadFrom / saveTo 等 |
| `ui:panel` / `exporter` | 只登记贡献，具体执行由宿主决定 |

`on` / `off` 所有插件都允许。声明 `scene:write` 必须同时声明 `scene:read`。

## 已知限制

- **不是安全沙箱**。插件与宿主同进程，Proxy 只能防"无意越权"，防不住恶意代码。真沙箱（worker / 独立进程）留给需要跑第三方代码的场景。
- 清单目前由宿主传入对象，**没有从磁盘读 manifest.json 的加载器**。
- `contributes.commands / panels / exporters` 只做校验与登记，宿主尚未把它们接到界面和导出器上。
- 装载失败会整体回滚，不会留下半装载的插件。
