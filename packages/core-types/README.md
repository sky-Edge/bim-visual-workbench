# @bimvz/core-types

引擎与界面之间的契约：场景文档、对象、材质、相机灯光、动画、几何、sceneApi 接口。

**冻结区：只增不改。** 要改字段先发 P0.6 变更单，B 线同步改完再合。

## 关键约定

- **不出现 Three.js 类型。** 几何一律 `GeometryData`：positions / indices / normals / uvs 四个类型化数组加 bounds。转 BufferGeometry 是 B 线的事。
- **全部可 JSON 往返。** 没有类实例、没有 Map、没有函数，`stringify` 后能直接落盘。
- **错误只给结构。** `SceneError` 带 `code / message / detail`，界面文案由 B 线翻译。
- **ID 是品牌类型。** 运行时是字符串，编译期把对象、材质、相机的 ID 隔开。

## 文件

| 文件 | 内容 |
|---|---|
| `ids.ts` | 品牌化 ID 与生成器 |
| `math.ts` | Vec3/Quat/Mat4/Bounds + 四元数换算 |
| `geometry.ts` | GeometryData、包围盒计算、几何自检 |
| `component.ts` | 12 种基础体 + 25 种工程构件 |
| `object.ts` | SceneObject / Transform / 图层 / 查询条件 |
| `material.ts` | 材质参数与 7 个预设 |
| `camera.ts` | 相机、灯光、氛围 |
| `animation.ts` | 关键帧、缓动、可动画路径 |
| `document.ts` | SceneDocument、文档版本、空文档构造 |
| `api.ts` | SceneApi 全量接口与事件表 |
| `render.ts` | RenderFrameState（渲染一帧的全部输入） |
| `errors.ts` | SceneError |
