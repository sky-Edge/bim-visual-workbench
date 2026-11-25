# @bimvz/component-lib

参数化构件的几何生成。全部是纯函数：参数进，`GeometryData` 出，不持有任何场景状态、不碰 Three.js。

## 约定

- **原点在底面中心，向 +Y 生长。** 摆放时对象的 y 就是标高，不用记偏移量。
- **圆的分段取 4 的倍数。** 这样 ±x、±z 四个方向都有顶点落在圆周上，包围盒等于直径；用 14 段时 z 方向会短 2.5%，量尺寸会量错。
- **面法线（平坦着色）。** 工程体量要棱角，不要圆滑。
- 输出经 `validateGeometry` 自检：索引不越界、法线与顶点数一致、bounds 与实际范围吻合。

## 内容

| 文件 | 内容 |
|---|---|
| `builder.ts` | GeoBuilder：box / cylinder / cone / sphere / capsule / torus / plane / disc / prism / wedge / pyramid / tube，可任意拼合 |
| `primitives.ts` | 十二种基础体的参数化封装，带参数守卫 |
| `components-lower.ts` | 桩、承台、墩身、盖梁、桥台、扩大基础、支座 |
| `components-upper.ts` | 箱梁、T 梁、桥面板、桥面铺装、伸缩缝 |
| `components-misc.ts` | 护栏、挡墙、边坡、排水沟、涵洞、围挡、板房、便道、龙门吊、架桥机、柱、墙、梁 |
| `index.ts` | 注册表：`buildComponent(kind, params)` 按类别统一出几何 |

25 种工程构件 + 12 种基础体，每一种都有一条单测断言包围盒尺寸。改实现时数字一变就红。
