# @bimvz/plugin-dwg（A1 图纸翻模）

把 dwg / dxf 变成场景对象。独立插件，不碰内核。

## 链路

```
读图 → 坐标归零 → 剔填充图案 → 图层映射 → 构件 / 挤出 → SceneObject
```

```ts
import { readDrawing } from '@bimvz/plugin-dwg'
import { detectHatchLayers, dropLayers, recenterDrawing } from '@bimvz/plugin-dwg'
import { buildScene, defaultPlans } from '@bimvz/plugin-dwg'

const raw = await readDrawing({ name: '桥.dwg', data: buffer })
const cleaned = dropLayers(raw, detectHatchLayers(raw).map((h) => h.layer))
const { drawing, origin } = recenterDrawing(cleaned)
buildScene(api, drawing, { layers: defaultPlans(drawing), origin })
```

## 三个必须知道的坑

1. **坐标必须归零**。真实图纸常在世界坐标 50 万量级，float32 那里只剩 3 cm 分辨率，不归零模型会抖。
2. **填充图案必须剔除**。某张图的「垫石轴线」层有 489 个 0.77 m 等大方块，是 HATCH 边界，不剔除会铺满地面。判据：同层 ≥40 个轮廓且尺寸离散度 <6%，或图层名含「轴线/填充/图案」。
3. **DXF 要声明 `$DWGCODEPAGE=UTF-8`**，否则中文图层名按 ANSI 解，全是乱码。

## 实测（嘉善-锁.dwg，DWG 2018，1779 图元）

| 层 | 数量 | 表达 |
|---|---|---|
| 桩基 | 174 | 参数化 `pile`，Φ1.0/1.5/1.8/2.0 四档 |
| 承台 | 81 | 挤出 |
| 墩柱 | 56 | 挤出 |
| 承台垫层 | 51 | 挤出 |
| 钢板桩 | 48 | 挤出 |
| **合计** | **410** | **10 ms** |

## 依赖

`@node-projects/acad-ts`（MIT，纯 TS，AC1009~AC1032），不依赖 ODA、不依赖本机 CAD。

## 还没做

- 散线串接（挡块 176 条、盖梁 83 条未闭合，目前跳过）
- 构件类别识别（现在只认桩，其余一律挤出）
- 带洞轮廓（内环）
