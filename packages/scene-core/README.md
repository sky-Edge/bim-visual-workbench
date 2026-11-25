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

## 持久化

`.esscene` 是 UTF-8 JSON，按 `formatVersion` 做迁移。

- **原子写**：先写 `<target>.tmp-<随机>` → 读回校验 → `rename` 覆盖。断电在任何一步，原文件都是完整的旧版本，不会留下打不开的半截文件；失败时清理临时文件。
- **自动保存**：`startAutoSave({ intervalMs, path })` 每两分钟把脏文档写到 `<path>.autosave`；写失败静默重试，不打断用户。
- **崩溃恢复**：重启后先调 `recoverFromDisk(path)`，它读 `.autosave` 并校验；返回 `false` 表示没有可恢复的快照。内存快照仍可用 `recoverFromSnapshot()`。
- **文件适配器**：`FileIo` 接口，默认懒加载 Node fs。渲染进程要换成基于 IPC 或 IndexedDB 的实现，通过 `createSceneApi(doc, { io })` 注入。

## 已知限制

- `getGeometry` 恒返回 `null`：参数化构件的几何生成属于 C3（W3—W4），届时连同"给定参数断言包围盒尺寸"的单测一起补。
- `getStats().triangles` 固定 0，原因同上。
- 自动保存不做版本轮转，只保留最近一份 `.autosave`。
