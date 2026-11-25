# @bimvz/scene-core

场景内核（C0）与对象 API（C2）的内存实现。不依赖 DOM、Three.js、任何界面库，可在 Node 里跑单测。

## 用法

```ts
import { createSceneApi } from '@bimvz/scene-core'

const api = createSceneApi()                       // 空场景
const mat = api.createMaterial({ name: '混凝土', preset: 'concrete' })
const g = api.createObject({ name: '0#墩', kind: 'group' })

api.transaction('摆桩', () => {
  for (let i = 0; i < 4; i++)
    api.createObject({ name: `桩${i}`, kind: 'mesh', parentId: g, materialId: mat,
      component: { kind: 'pile', params: { diameter: 1.5, length: 12 } } })
})

const text = api.serialize()                       // 拿到 .esscene 文本
api.undo()                                         // 整批回退
```

## 纪律

- 所有写操作都封装成 `Command`，do/undo 严格互逆且可重入；外部只能通过 `sceneApi` 触发。
- 历史深度 200；`transaction` 把多条命令合成一次撤销。
- 装载先校验后替换：校验失败时当前文档一个字节都不动。
- 事件同步派发，顺序为 `history:changed` → 具体对象事件。

## 已知限制（第一周范围）

- `saveTo` / `loadFrom` 未接文件系统，调用抛 `E_NOT_IMPLEMENTED`。落盘（临时文件 → 校验 → rename）在第二周接 Electron 主进程时实现。
- `getGeometry` 恒返回 `null`：参数化构件的几何生成属于 C3，第二周交付，届时连同"给定参数断言包围盒尺寸"的单测一起补。
- `getStats().triangles` 固定 0，原因同上。
