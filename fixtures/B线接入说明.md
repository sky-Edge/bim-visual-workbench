# A 线 → B 线 接入说明

给 B 线的视口接 sceneApi 用。样例代码在 `example-adapter.ts`，**它是能编译的**（`pnpm typecheck:fixtures` 会验），照抄就行。

## 一句话

视口的 `getFrame` / `getGeometry` 两个回调，接到 `sceneApi.buildFrameState` / `getGeometry` 上。

## 三步

**1. 建 api**

```ts
import { createSceneApi } from '@bimvz/scene-core'
import sampleDoc from '../fixtures/sample-scene.json'

const api = createSceneApi(sampleDoc)   // 或者 createSceneApi() 建空场景
```

**2. 建 bridge**

```ts
import { createViewportBridge } from '../fixtures/example-adapter'

const bridge = createViewportBridge(api)
```

**3. 传给视口**

```ts
const surface = new ViewportSurface(canvas, {
  ...bridge,
  onPick: (id) => { /* 选中 */ },
})
```

## 四个必须知道的约定

| 约定 | 说明 |
|---|---|
| **几何键 = 对象 ID** | `buildFrameState` 给的 `item.geometryKey` 就是 `item.objectId`。渲染端按它缓存几何，调 `api.getGeometry(key as ObjectId)` |
| **几何原点在底面中心，向 +Y 生长** | 所以 `item.matrix` 的平移 y 就是构件底面标高。不用再算"中心对齐还是底面贴地" |
| **每帧只遍历对象、算矩阵，不重算几何** | 几何按「对象 + 参数键」缓存，拖动相机时是查表 |
| **材质要多取一张表** | `RenderFrameState` 只给 `materialKey`；`ViewportFrame` 要 `materials`。用 `api.listMaterials()` 拼一下，见样例 |

## 出图

同一套组装，只换画质档和背景：

```ts
import { buildCaptureFrame } from '../fixtures/example-adapter'

const frame = buildCaptureFrame(api, 3840, 2160, { transparent: true, cameraObjectId })
await adapter.captureFrame(frame, { width: 3840, height: 2160, transparent: true })
```

`quality: 'final'` 只是个标记，渲染端自己决定降不降采样。

## 可见性已经处理好了

`buildFrameState` 里做了三级过滤：对象自身可见 **且** 所有祖先可见 **且** 所属图层可见。B 线不用再判一遍。

隐藏某个分组，它下面 9 个子对象会一次性从 `items` 里消失 —— 这条是单测验过的。

## 相机

- 不传 `cameraObjectId` 就取场景里第一个 `kind === 'camera'` 的对象
- 相机的 `position` / `target` / `fov` / `orthoHeight` 说了算，**对象自身的 transform 被忽略**（对象只是个挂载点）
- `viewMatrix` / `projectionMatrix` 已是列主序，`THREE.Matrix4.fromArray()` 直接吃
- 正对天顶时 `up` 与视线共线，代码里会自动换参考轴，不会出 NaN

## 每帧成本

`buildFrameState` 遍历一次全部对象。10 万构件量级还没测过，W9—W10 会做空间分块和 LOD 数据侧。

如果 B 线发现卡，先告诉我数据量，别自己加缓存 —— 缓存策略应该在内核里统一。

## 改动会影响这个文件

`example-adapter.ts` 同时 import 两条线的包。**谁改契约改坏了，这里第一个编译不过**。

```bash
pnpm typecheck:fixtures
```
