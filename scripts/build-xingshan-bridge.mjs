/**
 * 嘉善县兴善公路（晋阳西路—浙苏省界）全桥三维 BIM 建模脚本
 *
 * 依据图纸：《兴善公路_桥梁建模用_含变更_合并.pdf》（233页，含 2026 年 1#墩、19#墩变更）
 *   - 第一册：第一合同段（高架1号桥，K1+605.345 ~ K1+830.345，0#~6#墩，225.0m）
 *             第一联 (35+55+35)m 钢板叠合梁 + 第二联 4×25m 预应力小箱梁
 *   - 第二册：涉铁段（上跨沪昆铁路立交工程，K1+830.345 ~ K2+381.845，涉铁1#~19#墩，551.5m）
 *             第三联 (2×30+29+30+28.5)m + 第四联 (27.055+28+27)m +
 *             第五联 (36+4×35)m 跨铁路变宽主桥 + 第六联 (29+30+29.945)m 变宽 +
 *             第七联 2×28.5m（含 A 匝道分流）
 * 全桥总长：776.500 m，7 联 25 跨 26 个墩位。
 *
 * 坐标系：
 *   - 原始平面坐标采用 CGCS2000（120°47' 中央子午线），高程采用 1985 国家高程基准（m）
 *   - 刚体平移旋转至场景局部坐标：+X 沿全桥总弦向（小里程→大里程），+Y 为真实 1985 国家高程（m），+Z 指向路线前进方向右侧（右手系）
 *   - 完整保留一切真实曲线半径、斜交角度、纵坡、横坡超高与桥下净空
 */

import fs from 'node:fs'
import path from 'node:path'
import {
  appendDetailedRailway,
  createRailwayBuckets,
  railwayBucketStats,
  REFINED_RAILWAY_MATERIALS,
} from './lib/railway-builder.mjs'
import {
  buildHumanEnvironment,
  HUMAN_ENV_MATERIALS,
} from './lib/human-env-builder.mjs'

// ============================================================================
// 1. 原始设计数据（全部取自官方施工图及 2026 变更图）
// ============================================================================

/** 第一册 1#~6# 墩桩位坐标（S4-3-5〔2026变更替换〕, X=N, Y=E） */
const VOL1_PILES = {
  1: {
    left: [
      { id: '1a-0a', n: 3412863.759, e: 510284.859 },
      { id: '1a-0b', n: 3412860.649, e: 510279.015 },
      { id: '1b-0', n: 3412865.515, e: 510280.175 },
    ],
    right: [
      { id: '1a-1', n: 3412868.603, e: 510296.622 },
      { id: '1b-1', n: 3412873.017, e: 510294.273 },
    ],
  },
  2: {
    left: [
      { id: '2a-0', n: 3412908.541, e: 510253.588 },
      { id: '2b-0', n: 3412913.098, e: 510255.645 },
    ],
    right: [
      { id: '2a-1', n: 3412916.126, e: 510268.445 },
      { id: '2b-1', n: 3412920.425, e: 510265.892 },
    ],
  },
  3: {
    left: [
      { id: '3a-0', n: 3412940.732, e: 510241.205 },
      { id: '3b-0', n: 3412944.530, e: 510238.792 },
    ],
    right: [
      { id: '3a-1', n: 3412947.166, e: 510251.334 },
      { id: '3b-1', n: 3412950.964, e: 510248.921 },
    ],
  },
  4: {
    left: [
      { id: '4a-0', n: 3412961.192, e: 510227.062 },
      { id: '4b-0', n: 3412964.938, e: 510224.568 },
    ],
    right: [
      { id: '4a-1', n: 3412968.673, e: 510238.300 },
      { id: '4b-1', n: 3412972.419, e: 510235.806 },
    ],
  },
  5: {
    left: [
      { id: '5a-0', n: 3412980.754, e: 510211.677 },
      { id: '5b-0', n: 3412984.453, e: 510209.100 },
    ],
    right: [
      { id: '5a-1', n: 3412990.357, e: 510225.420 },
      { id: '5b-1', n: 3412994.297, e: 510223.247 },
    ],
  },
  6: {
    left: [
      { id: '6a-0', n: 3412999.907, e: 510195.810 },
      { id: '6b-0', n: 3413003.543, e: 510193.159 },
    ],
    right: [
      { id: '6a-1', n: 3413012.103, e: 510212.536 },
      { id: '6b-1', n: 3413015.739, e: 510209.885 },
    ],
  },
}

/** 第二册涉铁段 1#~19# 墩桩基坐标（高(桥)-08 + 19#墩按高(桥)-63〔2026变更〕） */
const VOL2_PILES = {
  1: [
    [3413019.510, 510181.070],
    [3413023.486, 510178.038],
    [3413032.242, 510197.769],
    [3413036.218, 510194.738],
  ],
  2: [
    [3413047.675, 510167.662],
    [3413050.598, 510165.313],
    [3413050.024, 510170.585],
    [3413052.947, 510168.236],
    [3413052.374, 510173.508],
    [3413055.296, 510171.159],
  ],
  3: [
    [3413070.771, 510148.668],
    [3413073.632, 510146.245],
    [3413073.194, 510151.530],
    [3413076.056, 510149.107],
    [3413075.618, 510154.392],
    [3413078.479, 510151.968],
  ],
  4: [
    [3413092.627, 510129.750],
    [3413095.427, 510127.257],
    [3413095.120, 510132.551],
    [3413097.921, 510130.057],
    [3413097.614, 510135.352],
    [3413100.415, 510132.858],
  ],
  5: [
    [3413114.736, 510109.616],
    [3413117.472, 510107.052],
    [3413117.300, 510112.352],
    [3413120.036, 510109.787],
    [3413119.865, 510115.088],
    [3413122.601, 510112.523],
  ],
  6: [
    [3413135.255, 510089.970],
    [3413137.927, 510087.339],
    [3413137.885, 510092.642],
    [3413140.558, 510090.012],
    [3413140.516, 510095.315],
    [3413143.188, 510092.684],
  ],
  7: [
    [3413154.285, 510070.862],
    [3413156.896, 510068.171],
    [3413156.977, 510073.473],
    [3413159.588, 510070.782],
    [3413159.668, 510076.084],
    [3413162.279, 510073.393],
  ],
  8: [
    [3413173.510, 510050.629],
    [3413176.055, 510047.876],
    [3413176.263, 510053.175],
    [3413178.809, 510050.422],
    [3413179.016, 510055.721],
    [3413181.562, 510052.968],
  ],
  9: [
    [3413192.647, 510027.602],
    [3413193.019, 510031.335],
    [3413196.065, 510029.148],
    [3413195.207, 510034.381],
    [3413198.253, 510032.194],
    [3413198.625, 510035.928],
  ],
  10: [
    [3413210.654, 509997.019],
    [3413214.714, 509994.101],
    [3413215.331, 510002.461],
    [3413218.377, 510000.274],
    [3413217.518, 510005.507],
    [3413220.564, 510003.320],
    [3413219.706, 510008.553],
    [3413222.752, 510006.366],
    [3413229.305, 510021.817],
    [3413231.699, 510018.932],
  ],
  11: [
    [3413226.885, 509962.083],
    [3413229.192, 509959.127],
    [3413237.192, 509975.346],
    [3413240.145, 509973.035],
    [3413239.503, 509978.299],
    [3413242.456, 509975.988],
    [3413241.813, 509981.253],
    [3413244.767, 509978.942],
    [3413252.550, 509994.885],
    [3413254.858, 509991.929],
  ],
  12: [
    [3413249.609, 509934.903],
    [3413251.827, 509931.878],
    [3413259.256, 509948.496],
    [3413262.303, 509946.309],
    [3413261.444, 509951.542],
    [3413264.490, 509949.355],
    [3413263.631, 509954.588],
    [3413266.677, 509952.401],
    [3413273.844, 509968.653],
    [3413276.061, 509965.629],
  ],
  13: [
    [3413271.952, 509909.271],
    [3413274.337, 509906.377],
    [3413280.516, 509921.304],
    [3413283.562, 509919.117],
    [3413282.703, 509924.350],
    [3413285.749, 509922.163],
    [3413284.891, 509927.396],
    [3413287.937, 509925.209],
    [3413294.907, 509941.162],
    [3413297.051, 509938.085],
  ],
  14: [
    [3413290.642, 509878.965],
    [3413293.689, 509876.778],
    [3413298.516, 509889.931],
    [3413301.562, 509887.744],
    [3413300.703, 509892.977],
    [3413303.749, 509890.790],
    [3413302.890, 509896.023],
    [3413305.937, 509893.836],
    [3413315.229, 509913.010],
    [3413317.336, 509909.908],
  ],
  15: [
    [3413302.730, 509859.474],
    [3413304.832, 509856.368],
    [3413314.325, 509867.319],
    [3413316.427, 509864.213],
    [3413317.431, 509869.421],
    [3413319.533, 509866.315],
    [3413320.537, 509871.522],
    [3413322.639, 509868.416],
    [3413336.066, 509882.029],
    [3413338.168, 509878.923],
  ],
  16: [
    [3413317.664, 509833.272],
    [3413319.776, 509830.174],
    [3413331.174, 509842.481],
    [3413333.286, 509839.383],
    [3413334.272, 509844.594],
    [3413336.384, 509841.495],
    [3413337.371, 509846.706],
    [3413339.483, 509843.607],
    [3413352.119, 509856.759],
    [3413354.232, 509853.661],
  ],
  17: [
    [3413333.341, 509807.512],
    [3413335.478, 509804.431],
    [3413348.134, 509817.767],
    [3413350.270, 509814.685],
    [3413351.216, 509819.903],
    [3413353.352, 509816.821],
    [3413354.298, 509822.040],
    [3413356.434, 509818.958],
    [3413367.091, 509831.669],
    [3413369.940, 509827.559],
  ],
  18: [
    [3413349.055, 509783.414],
    [3413351.227, 509780.357],
    [3413364.505, 509794.386],
    [3413366.677, 509791.329],
    [3413367.563, 509796.558],
    [3413369.739, 509793.496],
    [3413370.620, 509798.729],
    [3413372.792, 509795.672],
  ],
  // 19# 墩按 2026-09 变更图 兴善公路施变(桥)-63（7根桩：左2根Φ2.0 + 中3根Φ2.0 + 右2根Φ1.5）
  19: [
    [3413378.080, 509769.704],
    [3413381.037, 509765.672],
    [3413393.340, 509783.954],
    [3413395.807, 509779.606],
    [3413398.274, 509775.257],
    [3413420.767, 509800.232],
    [3413422.777, 509797.066],
  ],
}

/** 涉铁段及全桥 26 个墩位的完整纵横断面设计参数（米） */
// crossSlope > 0 表示左低右高（面向大里程），与施工图约定一致
const PIERS_SPEC = [
  // ---- 第一合同段（0#~6#墩）----
  {
    idx: 0, code: '0#', globalNo: 0, section: 'vol1', label: '0#墩（一期接顺）',
    station: 1605.345, designElev: 17.640, groundElev: 3.795, crossSlope: 0.03,
    leftW: 13.50, rightW: 13.50,
    capLenL: 12.90, capLenR: 12.90, capW: 2.50, capH: 2.50, capEndH: 1.50,
    capTopCenter: 14.490, // 17.640 - 0.10铺装 - 0.35桥面板 - 2.40钢梁 - 0.30支座
    pileCapTop: 1.50, pileCapH: 2.70, pileLen: 68.0, pileDia: 1.8,
    cols: [{ offset: -6.75, wT: 2.0, wL: 1.8 }, { offset: 6.75, wT: 2.0, wL: 1.8 }],
  },
  {
    idx: 1, code: '1#', globalNo: 1, section: 'vol1', label: '1#墩（2026变更）',
    station: 1640.345, designElev: 17.938, groundElev: 3.760, crossSlope: 0.03,
    leftW: 13.50, rightW: 13.50,
    capLenL: 12.90, capLenR: 12.90, capW: 2.50, capH: 2.80, capEndH: 1.50,
    capTopCenter: (14.401 + 15.175) / 2, // 14.788
    pileCapTop: -0.50, pileCapH: 3.00,
    leftPileLen: 61.0, rightPileLen: 75.5, pileDia: 2.0,
    cols: [{ offset: -10.20, wT: 2.2, wL: 2.4 }, { offset: 5.77, wT: 2.2, wL: 2.4 }],
    isVol1ChangePier1: true,
  },
  {
    idx: 2, code: '2#', globalNo: 2, section: 'vol1', label: '2#墩（钢混主墩）',
    station: 1695.345, designElev: 18.284, groundElev: 3.067, crossSlope: 0.03,
    leftW: 13.50, rightW: 13.50,
    capLenL: 12.90, capLenR: 12.90, capW: 2.50, capH: 2.80, capEndH: 1.50,
    capTopCenter: (14.747 + 15.521) / 2, // 15.134
    pileCapTop: 2.50, pileCapH: 3.00,
    leftPileLen: 69.5, rightPileLen: 89.5, pileDia: 2.0,
    cols: [{ offset: -10.20, wT: 2.2, wL: 2.4 }, { offset: 4.40, wT: 2.2, wL: 2.4 }],
  },
  {
    idx: 3, code: '3#', globalNo: 3, section: 'vol1', label: '3#墩（钢混/小箱梁过渡）',
    station: 1730.345, designElev: 18.347, groundElev: 3.079, crossSlope: 0.03,
    leftW: 13.50, rightW: 13.50,
    capLenL: 12.90, capLenR: 12.90, capW: 2.50, capH: 2.50, capEndH: 1.50,
    capTopCenter: (15.860 + 16.634) / 2, // 16.247
    pileCapTop: 2.50, pileCapH: 2.70, pileLen: 69.8, pileDia: 1.8,
    cols: [{ offset: -6.00, wT: 2.0, wL: 1.8 }, { offset: 6.00, wT: 2.0, wL: 1.8 }],
  },
  {
    idx: 4, code: '4#', globalNo: 4, section: 'vol1', label: '4#墩',
    station: 1755.345, designElev: 18.318, groundElev: 3.310, crossSlope: 0.03,
    leftW: 13.50, rightW: 13.50,
    capLenL: 12.75, capLenR: 12.75, capW: 2.50, capH: 2.50, capEndH: 1.50,
    capTopCenter: (15.8355 + 16.6005) / 2, // 16.218
    pileCapTop: 2.70, pileCapH: 2.70, pileLen: 70.0, pileDia: 1.8,
    cols: [{ offset: -6.75, wT: 2.0, wL: 1.8 }, { offset: 6.75, wT: 2.0, wL: 1.8 }],
  },
  {
    idx: 5, code: '5#', globalNo: 5, section: 'vol1', label: '5#墩',
    station: 1780.345, designElev: 18.225, groundElev: 3.420, crossSlope: 0.03,
    leftW: 13.50, rightW: 13.50,
    capLenL: 12.75, capLenR: 12.75, capW: 2.50, capH: 2.50, capEndH: 1.50,
    capTopCenter: (15.7425 + 16.5075) / 2, // 16.125
    pileCapTop: 2.90, pileCapH: 2.70, pileLen: 70.2, pileDia: 1.8,
    cols: [{ offset: -8.50, wT: 2.0, wL: 1.8 }, { offset: 8.50, wT: 2.0, wL: 1.8 }],
  },
  {
    idx: 6, code: '6#', globalNo: 6, section: 'vol1', label: '6#墩',
    station: 1805.345, designElev: 18.077, groundElev: 3.867, crossSlope: 0.03,
    leftW: 13.50, rightW: 13.50,
    capLenL: 12.75, capLenR: 12.75, capW: 2.50, capH: 2.50, capEndH: 2.50,
    capTopCenter: (15.5945 + 16.3595) / 2, // 15.977
    pileCapTop: 3.20, pileCapH: 2.70, pileLen: 70.5, pileDia: 1.8,
    cols: [{ offset: -10.35, wT: 2.0, wL: 1.8 }, { offset: 10.35, wT: 2.0, wL: 1.8 }],
  },

  // ---- 第二册 涉铁段（涉铁1#~19#墩，对应全桥7#~25#）----
  {
    idx: 7, code: '涉铁1#', globalNo: 7, railNo: 1, section: 'vol2', label: '涉铁1#墩（总7#·合同分界）',
    station: 1830.345, designElev: 18.063, groundElev: 4.221, crossSlope: 0.03,
    leftW: 13.50, rightW: 13.50,
    capLenL: 12.75, capLenR: 12.75, capW: 2.50, capH: 2.50, capEndH: 2.50,
    capTopCenter: 15.963, // 18.063 - 0.20铺装 - 1.60梁 - 0.30支座
    pileCapTop: 3.463, pileCapBot: 0.163, pileCapH: 3.30, pileLen: 70.0, pileDia: 2.0,
    pierType: 'portal2',
    cols: [{ offset: -10.50, wT: 2.2, wL: 1.8 }, { offset: 10.50, wT: 2.2, wL: 1.8 }],
  },
  {
    idx: 8, code: '涉铁2#', globalNo: 8, railNo: 2, section: 'vol2', label: '涉铁2#墩（总8#）',
    station: 1860.345, designElev: 17.913, groundElev: 4.176, crossSlope: 0.03,
    leftW: 13.50, rightW: 13.50,
    capLenL: 12.75, capLenR: 12.75, capW: 2.50, capH: 2.50, capEndH: 1.50,
    capTopCenter: 15.813,
    pileCapTop: 3.313, pileCapBot: 0.813, pileCapH: 2.50, pileLen: 65.0, pileDia: 1.5,
    pierType: 'center2',
    cols: [{ offset: -3.00, wT: 2.0, wL: 1.8 }, { offset: 3.00, wT: 2.0, wL: 1.8 }],
  },
  {
    idx: 9, code: '涉铁3#', globalNo: 9, railNo: 3, section: 'vol2', label: '涉铁3#墩（总9#·嘉善塘南岸）',
    station: 1890.345, designElev: 17.805, groundElev: 2.632, crossSlope: 0.03,
    leftW: 13.50, rightW: 13.50,
    capLenL: 12.75, capLenR: 12.75, capW: 2.50, capH: 2.50, capEndH: 1.50,
    capTopCenter: 15.705,
    pileCapTop: 0.705, pileCapBot: -1.795, pileCapH: 2.50, pileLen: 66.0, pileDia: 1.5,
    pierType: 'center2',
    cols: [{ offset: -3.00, wT: 2.0, wL: 1.8 }, { offset: 3.00, wT: 2.0, wL: 1.8 }],
  },
  {
    idx: 10, code: '涉铁4#', globalNo: 10, railNo: 4, section: 'vol2', label: '涉铁4#墩（总10#·嘉善塘水中墩）',
    station: 1919.345, designElev: 17.862, groundElev: -2.442, crossSlope: 0.03,
    leftW: 13.50, rightW: 13.50,
    capLenL: 12.75, capLenR: 12.75, capW: 2.50, capH: 2.50, capEndH: 1.50,
    capTopCenter: 15.762,
    pileCapTop: -3.738, pileCapBot: -6.238, pileCapH: 2.50, pileLen: 68.0, pileDia: 1.5,
    pierType: 'center2',
    cols: [{ offset: -3.00, wT: 2.0, wL: 1.8 }, { offset: 3.00, wT: 2.0, wL: 1.8 }],
  },
  {
    idx: 11, code: '涉铁5#', globalNo: 11, railNo: 5, section: 'vol2', label: '涉铁5#墩（总11#·嘉善塘水中墩）',
    station: 1949.345, designElev: 18.098, groundElev: -2.689, crossSlope: 0.03,
    leftW: 13.50, rightW: 13.50,
    capLenL: 12.75, capLenR: 12.75, capW: 2.50, capH: 2.50, capEndH: 1.50,
    capTopCenter: 15.998,
    pileCapTop: -4.002, pileCapBot: -6.502, pileCapH: 2.50, pileLen: 68.0, pileDia: 1.5,
    pierType: 'center2',
    cols: [{ offset: -3.00, wT: 2.0, wL: 1.8 }, { offset: 3.00, wT: 2.0, wL: 1.8 }],
  },
  {
    idx: 12, code: '涉铁6#', globalNo: 12, railNo: 6, section: 'vol2', label: '涉铁6#墩（总12#·3/4联过渡）',
    station: 1977.845, designElev: 18.489, groundElev: 1.138, crossSlope: 0.03,
    leftW: 13.50, rightW: 13.50,
    capLenL: 12.75, capLenR: 12.75, capW: 2.50, capH: 2.50, capEndH: 1.50,
    capTopCenter: 16.389,
    pileCapTop: -1.111, pileCapBot: -3.611, pileCapH: 2.50, pileLen: 60.0, pileDia: 1.5,
    pierType: 'center2',
    cols: [{ offset: -3.00, wT: 2.0, wL: 1.8 }, { offset: 3.00, wT: 2.0, wL: 1.8 }],
  },
  {
    idx: 13, code: '涉铁7#', globalNo: 13, railNo: 7, section: 'vol2', label: '涉铁7#墩（总13#）',
    station: 2004.900, designElev: 18.988, groundElev: 1.992, crossSlope: 0.03,
    leftW: 13.60, rightW: 13.60,
    capLenL: 12.75, capLenR: 12.75, capW: 2.50, capH: 2.50, capEndH: 1.50,
    capTopCenter: 16.888,
    pileCapTop: 1.388, pileCapBot: -1.112, pileCapH: 2.50, pileLen: 60.0, pileDia: 1.5,
    pierType: 'center2',
    cols: [{ offset: -3.00, wT: 2.0, wL: 1.8 }, { offset: 3.00, wT: 2.0, wL: 1.8 }],
  },
  {
    idx: 14, code: '涉铁8#', globalNo: 14, railNo: 8, section: 'vol2', label: '涉铁8#墩（总14#）',
    station: 2032.900, designElev: 19.520, groundElev: 1.982, crossSlope: 0.03,
    leftW: 13.60, rightW: 13.60,
    capLenL: 12.75, capLenR: 12.75, capW: 2.50, capH: 2.50, capEndH: 1.50,
    capTopCenter: 17.420,
    pileCapTop: 1.420, pileCapBot: -1.080, pileCapH: 2.50, pileLen: 60.0, pileDia: 1.5,
    pierType: 'center2',
    cols: [{ offset: -3.00, wT: 2.0, wL: 1.8 }, { offset: 3.00, wT: 2.0, wL: 1.8 }],
  },
  {
    idx: 15, code: '涉铁9#', globalNo: 15, railNo: 9, section: 'vol2', label: '涉铁9#墩（总15#·主桥跨铁起点·斜交77.1°）',
    station: 2059.900, designElev: 20.033, groundElev: 1.987, crossSlope: 0.03,
    leftW: 13.997, rightW: 13.600,
    capLenL: 13.85, capLenR: 13.10, capW: 2.50, capH: 2.70, capEndH: 1.70,
    capTopCenter: 17.733, // 接 36m 跨 1.8m 梁: 20.033 - 0.20 - 1.80 - 0.30
    pileCapTop: 1.033, pileCapBot: -1.467, pileCapH: 2.50, pileLen: 71.0, pileDia: 1.5,
    pierType: 'skew9',
    cols: [{ offset: -3.00, wT: 2.0, wL: 1.8 }, { offset: 3.00, wT: 2.0, wL: 1.8 }],
  },
  {
    idx: 16, code: '涉铁10#', globalNo: 16, railNo: 10, section: 'vol2', label: '涉铁10#墩（总16#·跨枫南市域铁路）',
    station: 2095.900, designElev: 20.643, groundElev: 1.999, crossSlope: 0.03,
    leftW: 16.439, rightW: 15.458,
    capLenL: 16.52, capLenR: 20.80, capW: 2.50, capH: 2.70, capEndH: 2.70,
    capTopCenter: 18.343,
    pileCapTop: 1.643, pileCapBot: -0.857, pileCapH: 2.50, pileLen: 70.0, pileDia: 1.5,
    leftCapBig: true, leftPileDia: 2.0, leftPileLen: 73.0, leftCapH: 3.30,
    pierType: 'portal4',
    cols: [
      { offset: -10.90, wT: 1.5, wL: 2.0 },
      { offset: -3.00, wT: 2.0, wL: 1.8 },
      { offset: 3.00, wT: 2.0, wL: 1.8 },
      { offset: 19.65, wT: 1.5, wL: 2.0 },
    ],
  },
  {
    idx: 17, code: '涉铁11#', globalNo: 17, railNo: 11, section: 'vol2', label: '涉铁11#墩（总17#·跨沪昆铁路）',
    station: 2130.900, designElev: 21.081, groundElev: 2.077, crossSlope: 0.03,
    leftW: 18.350, rightW: 18.494,
    capLenL: 22.15, capLenR: 21.80, capW: 2.50, capH: 2.70, capEndH: 2.70,
    capTopCenter: 18.781,
    pileCapTop: 1.581, pileCapBot: -0.919, pileCapH: 2.50, pileLen: 70.0, pileDia: 1.5,
    sidePileLenL: 71.0, sidePileLenR: 71.0,
    pierType: 'portal4',
    cols: [
      { offset: -21.00, wT: 1.5, wL: 2.0 },
      { offset: -3.00, wT: 2.0, wL: 1.8 },
      { offset: 3.00, wT: 2.0, wL: 1.8 },
      { offset: 20.65, wT: 1.5, wL: 2.0 },
    ],
  },
  {
    idx: 18, code: '涉铁12#', globalNo: 18, railNo: 12, section: 'vol2', label: '涉铁12#墩（总18#·跨沪昆/货运线）',
    station: 2165.900, designElev: 21.366, groundElev: 2.503, crossSlope: 0.03,
    leftW: 18.350, rightW: 21.023,
    capLenL: 20.65, capLenR: 23.20, capW: 2.50, capH: 2.70, capEndH: 2.70,
    capTopCenter: 19.066,
    pileCapTop: 1.866, pileCapBot: -0.634, pileCapH: 2.50, pileLen: 70.0, pileDia: 1.5,
    pierType: 'portal4',
    cols: [
      { offset: -19.50, wT: 1.5, wL: 2.0 },
      { offset: -1.50, wT: 2.0, wL: 1.8 },
      { offset: 4.50, wT: 2.0, wL: 1.8 },
      { offset: 22.05, wT: 1.5, wL: 2.0 },
    ],
  },
  {
    idx: 19, code: '涉铁13#', globalNo: 19, railNo: 13, section: 'vol2', label: '涉铁13#墩（总19#·跨货运走行线）',
    station: 2200.900, designElev: 21.497, groundElev: 2.518, crossSlope: 0.0181,
    leftW: 18.357, rightW: 22.971,
    capLenL: 18.60, capLenR: 24.40, capW: 2.50, capH: 2.70, capEndH: 2.70,
    capTopCenter: 19.197,
    pileCapTop: 1.997, pileCapBot: -0.503, pileCapH: 2.50, pileLen: 70.0, pileDia: 1.5,
    sidePileLenL: 81.0, sidePileLenR: 68.0,
    pierType: 'portal4',
    cols: [
      { offset: -15.90, wT: 1.5, wL: 2.0 },
      { offset: 0.00, wT: 2.0, wL: 1.8 },
      { offset: 6.00, wT: 2.0, wL: 1.8 },
      { offset: 23.25, wT: 1.5, wL: 2.0 },
    ],
  },
  {
    idx: 20, code: '涉铁14#', globalNo: 20, railNo: 14, section: 'vol2', label: '涉铁14#墩（总20#·主桥跨铁终点）',
    station: 2235.900, designElev: 21.476, groundElev: 2.533, crossSlope: 0.0065,
    leftW: 18.559, rightW: 24.715,
    capLenL: 19.00, capLenR: 25.25, capW: 2.50, capH: 2.70, capEndH: 2.70,
    capTopCenter: 19.176,
    pileCapTop: 1.976, pileCapBot: -0.524, pileCapH: 2.50, pileLen: 73.0, pileDia: 1.5,
    sidePileLenL: 71.0, sidePileLenR: 81.0,
    pierType: 'portal4',
    cols: [
      { offset: -17.25, wT: 1.5, wL: 2.0 },
      { offset: -3.00, wT: 2.0, wL: 1.8 },
      { offset: 3.00, wT: 2.0, wL: 1.8 },
      { offset: 24.10, wT: 1.5, wL: 2.0 },
    ],
  },
  {
    idx: 21, code: '涉铁15#', globalNo: 21, railNo: 15, section: 'vol2', label: '涉铁15#墩（总21#·变宽段）',
    station: 2264.900, designElev: 21.351, groundElev: 2.545, crossSlope: -0.0031,
    leftW: 19.521, rightW: 25.718,
    capLenL: 18.80, capLenR: 24.90, capW: 2.50, capH: 2.50, capEndH: 2.50,
    capTopCenter: 19.251,
    pileCapTop: 1.750, pileCapBot: -0.750, pileCapH: 2.50, pileLen: 68.0, pileDia: 1.5,
    sidePileLenL: 68.0, sidePileLenR: 78.0,
    pierType: 'portal4',
    cols: [
      { offset: -17.75, wT: 1.5, wL: 2.0 },
      { offset: -3.00, wT: 2.0, wL: 1.8 },
      { offset: 3.00, wT: 2.0, wL: 1.8 },
      { offset: 22.50, wT: 1.5, wL: 2.0 },
    ],
  },
  {
    idx: 22, code: '涉铁16#', globalNo: 22, railNo: 16, section: 'vol2', label: '涉铁16#墩（总22#·变宽段）',
    station: 2294.900, designElev: 21.201, groundElev: 2.558, crossSlope: -0.0128,
    leftW: 21.912, rightW: 26.104,
    capLenL: 21.15, capLenR: 25.28, capW: 2.50, capH: 2.50, capEndH: 2.50,
    capTopCenter: 19.101,
    pileCapTop: 1.600, pileCapBot: -0.900, pileCapH: 2.50, pileLen: 68.0, pileDia: 1.5,
    sidePileLenL: 68.0, sidePileLenR: 78.0,
    pierType: 'portal4',
    cols: [
      { offset: -20.10, wT: 1.5, wL: 2.0 },
      { offset: -3.00, wT: 2.0, wL: 1.8 },
      { offset: 3.00, wT: 2.0, wL: 1.8 },
      { offset: 21.60, wT: 1.5, wL: 2.0 },
    ],
  },
  {
    idx: 23, code: '涉铁17#', globalNo: 23, railNo: 17, section: 'vol2', label: '涉铁17#墩（总23#·最宽48.56m/A匝道分流鼻）',
    station: 2324.845, designElev: 21.051, groundElev: 2.383, crossSlope: -0.0224,
    leftW: 23.454, rightW: 25.105,
    capLenL: 22.80, capLenR: 24.75, capW: 2.50, capH: 2.50, capEndH: 2.50,
    capTopCenter: 18.951,
    pileCapTop: 1.451, pileCapBot: -1.049, pileCapH: 2.50, pileLen: 68.0, pileDia: 1.5,
    rightCapBig: true, rightPileDia: 2.0, rightPileLen: 67.0, rightCapH: 3.30,
    pierType: 'portal4',
    cols: [
      { offset: -21.75, wT: 1.5, wL: 2.0 },
      { offset: -3.00, wT: 2.0, wL: 1.8 },
      { offset: 3.00, wT: 2.0, wL: 1.8 },
      { offset: 19.75, wT: 1.5, wL: 2.0 },
    ],
  },
  {
    idx: 24, code: '涉铁18#', globalNo: 24, railNo: 18, section: 'vol2', label: '涉铁18#墩（总24#·B匝道合流鼻）',
    station: 2353.345, designElev: 20.909, groundElev: 2.180, crossSlope: -0.03,
    leftW: 24.463, rightW: 13.500,
    capLenL: 24.11, capLenR: 12.75, capW: 2.50, capH: 2.50, capEndH: 1.50,
    capTopCenter: 18.809,
    pileCapTop: 1.309, pileCapBot: -1.191, pileCapH: 2.50, pileLen: 68.0, pileDia: 1.5,
    sidePileLenL: 65.0,
    pierType: 'portal3_left',
    cols: [
      { offset: -22.70, wT: 1.5, wL: 2.0 },
      { offset: -3.00, wT: 2.0, wL: 1.8 },
      { offset: 3.00, wT: 2.0, wL: 1.8 },
    ],
  },
  {
    idx: 25, code: '涉铁19#', globalNo: 25, railNo: 19, section: 'vol2', label: '涉铁19#墩（总25#·2026变更·59.1m超宽盖梁）',
    station: 2381.845, designElev: 20.805, groundElev: 1.986, crossSlope: -0.03,
    leftW: 13.500, rightW: 13.500,
    // 2026-09 变更图 (桥)-62, (桥)-33-14: 盖梁总长 59.10m (-12.75 ~ +46.35)
    capLenL: 12.75, capLenR: 46.35, capW: 2.50, capH: 2.50, capEndH: 2.50,
    capTopCenter: 18.605, // 20.805 - 0.20 - 1.60 - 0.40支座垫石 (H1=18.988, H4=16.105+2.50=18.605)
    pileCapTop: 0.215, pileCapBot: -3.085, pileCapH: 3.30,
    // 左/中/右三承台独立标高及桩长（见 19#桥墩参数表 p182_tbl）
    pier19Change: {
      left: { top: 1.105, bot: -2.195, h: 3.30, len: 8.20, wid: 3.20, pileDia: 2.0, pileLen: 73.0, colW: 2.2, colL: 2.2 },
      mid: { top: 0.215, bot: -3.085, h: 3.30, len: 13.20, wid: 3.20, pileDia: 2.0, pileLen: 80.0, colW: 2.2, colL: 2.2 },
      right: { top: -0.251, bot: -2.751, h: 2.50, len: 6.25, wid: 2.50, pileDia: 1.5, pileLen: 51.0, colW: 1.5, colL: 2.0 },
    },
    pierType: 'pier19_2026',
    cols: [
      { offset: -7.15, wT: 2.2, wL: 2.2 },
      { offset: 13.00, wT: 2.2, wL: 2.2 },
      { offset: 45.20, wT: 1.5, wL: 2.0 },
    ],
  },
]

/** 25 跨（7 联）上部结构定义 */
const SPANS_SPEC = [
  // 第一联：35+55+35 钢板叠合梁（跨晋阳西路）
  { spanNo: 1, link: 1, from: 0, to: 1, type: 'steelComposite', designLen: 35.0, girders: 7, h: 2.75 },
  { spanNo: 2, link: 1, from: 1, to: 2, type: 'steelComposite', designLen: 55.0, girders: 7, h: 2.75 },
  { spanNo: 3, link: 1, from: 2, to: 3, type: 'steelComposite', designLen: 35.0, girders: 7, h: 2.75 },
  // 第二联：4×25 小箱梁
  { spanNo: 4, link: 2, from: 3, to: 4, type: 'boxGirder', designLen: 25.0, girders: 9, h: 1.60 },
  { spanNo: 5, link: 2, from: 4, to: 5, type: 'boxGirder', designLen: 25.0, girders: 9, h: 1.60 },
  { spanNo: 6, link: 2, from: 5, to: 6, type: 'boxGirder', designLen: 25.0, girders: 9, h: 1.60 },
  { spanNo: 7, link: 2, from: 6, to: 7, type: 'boxGirder', designLen: 25.0, girders: 9, h: 1.60 },
  // 第三联：2×30+29+30+28.5 小箱梁（跨嘉善塘）
  { spanNo: 8, link: 3, from: 7, to: 8, type: 'boxGirder', designLen: 30.0, girders: 9, h: 1.60 },
  { spanNo: 9, link: 3, from: 8, to: 9, type: 'boxGirder', designLen: 30.0, girders: 9, h: 1.60 },
  { spanNo: 10, link: 3, from: 9, to: 10, type: 'boxGirder', designLen: 29.0, girders: 9, h: 1.60 },
  { spanNo: 11, link: 3, from: 10, to: 11, type: 'boxGirder', designLen: 30.0, girders: 9, h: 1.60 },
  { spanNo: 12, link: 3, from: 11, to: 12, type: 'boxGirder', designLen: 28.5, girders: 9, h: 1.60 },
  // 第四联：27.055+28+27 小箱梁
  { spanNo: 13, link: 4, from: 12, to: 13, type: 'boxGirder', designLen: 27.055, girders: 9, h: 1.60 },
  { spanNo: 14, link: 4, from: 13, to: 14, type: 'boxGirder', designLen: 28.0, girders: 9, h: 1.60 },
  { spanNo: 15, link: 4, from: 14, to: 15, type: 'boxGirder', designLen: 27.0, girders: 9, h: 1.60 },
  // 第五联：36+4×35 主桥变宽小箱梁（跨枫南市域铁路、沪昆铁路、货运走行线）
  { spanNo: 16, link: 5, from: 15, to: 16, type: 'boxGirder', designLen: 36.0, girders: 10, h: 1.80, antiThrow: 'both' },
  { spanNo: 17, link: 5, from: 16, to: 17, type: 'boxGirder', designLen: 35.0, girders: 11, h: 1.80, antiThrow: 'both' },
  { spanNo: 18, link: 5, from: 17, to: 18, type: 'boxGirder', designLen: 35.0, girders: 13, h: 1.80, antiThrow: 'both' },
  { spanNo: 19, link: 5, from: 18, to: 19, type: 'boxGirder', designLen: 35.0, girders: 13, h: 1.80, antiThrow: 'both' },
  { spanNo: 20, link: 5, from: 19, to: 20, type: 'boxGirder', designLen: 35.0, girders: 14, h: 1.80, antiThrow: 'both' },
  // 第六联：29+30+29.945 变宽小箱梁（至最宽 48.558m）
  { spanNo: 21, link: 6, from: 20, to: 21, type: 'boxGirder', designLen: 29.0, girders: 15, h: 1.60, antiThrow: 'right' },
  { spanNo: 22, link: 6, from: 21, to: 22, type: 'boxGirder', designLen: 30.0, girders: 15, h: 1.60, antiThrow: 'right' },
  { spanNo: 23, link: 6, from: 22, to: 23, type: 'boxGirder', designLen: 29.945, girders: 15, h: 1.60, antiThrow: 'right' },
  // 第七联：2×28.5 简支小箱梁（17#~18# 12片+A匝道，18#~19# 主线9片+A匝道4片）
  {
    spanNo: 24, link: 7, from: 23, to: 24, type: 'boxGirder', designLen: 28.5, girders: 12, h: 1.60,
    leftW0: 23.454, rightW0: 13.500, leftW1: 24.463, rightW1: 13.500,
    rampA: { girders: 4, inner0: 14.38, outer0: 25.10, inner1: 14.00, outer1: 24.72 },
  },
  {
    spanNo: 25, link: 7, from: 24, to: 25, type: 'boxGirder', designLen: 28.5, girders: 9, h: 1.60,
    leftW0: 13.500, rightW0: 13.500, leftW1: 13.500, rightW1: 13.500,
    rampA: { girders: 4, inner0: 14.00, outer0: 24.72, inner1: 13.835, outer1: 24.555 },
  },
]

/** 伸缩缝所在墩位（0#、3#、涉铁1#、涉铁6#、涉铁9#、涉铁14#、涉铁17#、涉铁18#、涉铁19#） */
const EXPANSION_JOINT_PIERS = new Map([
  [0, '160型'],
  [3, '160型'],
  [7, '160型'],
  [12, '160型'],
  [15, '160型'],
  [20, '160型'],
  [23, '160型'],
  [24, '80型'],
  [25, '160型'],
])

// ============================================================================
// 2. 坐标几何计算：从官方 CGCS2000 桩基坐标反算精确路线中心点、切向与桥墩轴线
// ============================================================================

function avgPts(pts) {
  let n = 0, e = 0
  for (const p of pts) { n += p.n; e += p.e }
  return { n: n / pts.length, e: e / pts.length }
}

function norm2(dn, de) {
  const l = Math.hypot(dn, de) || 1
  return { dn: dn / l, de: de / l }
}

/** 根据各墩承台桩位与设计偏移，精确反算该墩路线中心线 CGCS2000 坐标 (n, e) 及横桥向/盖梁方向向量 */
function resolveAllPierGeometry() {
  const geo = new Array(PIERS_SPEC.length)

  // Step 1: 涉铁段 1#~19# 墩（idx 7..25）
  for (let railNo = 1; railNo <= 19; railNo++) {
    const idx = railNo + 6
    const raw = VOL2_PILES[railNo].map(([n, e], i) => ({ id: `${railNo}-${i + 1}`, n, e }))
    const spec = PIERS_SPEC[idx]
    let center, transDir, longDir

    if (railNo === 1) {
      // 1#墩：4根桩对称分布于 ±10.50m（左1,2；右3,4）
      const leftC = avgPts([raw[0], raw[1]])
      const rightC = avgPts([raw[2], raw[3]])
      center = avgPts([leftC, rightC])
      transDir = norm2(rightC.n - leftC.n, rightC.e - leftC.e)
      longDir = norm2(raw[1].n - raw[0].n, raw[1].e - raw[0].e)
    } else if (railNo >= 2 && railNo <= 8) {
      // 2#~8#墩：中央承台 6 根桩（1,2左列；3,4中列在路线中心线上；5,6右列）
      center = avgPts(raw)
      const colL = avgPts([raw[0], raw[1]])
      const colR = avgPts([raw[4], raw[5]])
      transDir = norm2(colR.n - colL.n, colR.e - colL.e)
      longDir = norm2(raw[1].n - raw[0].n, raw[1].e - raw[0].e)
    } else if (railNo === 9) {
      // 9#墩：斜交 77.1° 承台 6 根桩，中心在 6 桩均值处；盖梁沿斜交轴（桩1→桩6 方向微调）
      center = avgPts(raw)
      // 桩 1,3,5 为小里程排，2,4,6 为大里程排；或者看 p143 9#示意：1-2-4-6 与 3-5 构成倒角六边形
      // 核对向量：p1->p5 与 p2->p6
      const pL = avgPts([raw[0], raw[1]])
      const pR = avgPts([raw[4], raw[5]])
      transDir = norm2(pR.n - pL.n, pR.e - pL.e)
      // 盖梁中心线沿 (p1->p6)? 检验 p1->p5: dn=5.606, de=4.592 (dist 7.247)
      // 顺桥向取路线切线稍后统一修正，这里先给盖梁法向
      longDir = { dn: transDir.de, de: -transDir.dn }
    } else if (railNo >= 10 && railNo <= 17) {
      // 10#~17#墩：10根桩（1,2左独立承台；3~8中承台6桩；9,10右独立承台）
      const midC = avgPts(raw.slice(2, 8))
      const leftC = avgPts([raw[0], raw[1]])
      const rightC = avgPts([raw[8], raw[9]])
      // 中承台内3排桩方向（即盖梁轴线方向，已包含 10#~14# 的斜交角！）
      transDir = norm2(rightC.n - leftC.n, rightC.e - leftC.e)
      // 12#、13# 中承台中心相对路线中心略有偏心（见 p174, p175：12#中承台中心偏右 +1.50m，13#偏右 +3.00m）
      let midCapOffset = 0
      if (railNo === 12) midCapOffset = 1.50
      if (railNo === 13) midCapOffset = 3.00
      center = {
        n: midC.n - transDir.dn * midCapOffset,
        e: midC.e - transDir.de * midCapOffset,
      }
      longDir = norm2(raw[3].n - raw[2].n, raw[3].e - raw[2].e)
    } else if (railNo === 18) {
      // 18#墩：8根桩（1,2左承台；3~8中承台在路线中心）
      const leftC = avgPts([raw[0], raw[1]])
      const midC = avgPts(raw.slice(2, 8))
      center = midC
      transDir = norm2(midC.n - leftC.n, midC.e - leftC.e)
      longDir = norm2(raw[3].n - raw[2].n, raw[3].e - raw[2].e)
    } else if (railNo === 19) {
      // 19#墩（2026变更）：7根桩（1,2左承台@-7.15m；3,4,5中承台@+13.00m；6,7右承台@+45.20m）
      const leftC = avgPts([raw[0], raw[1]])
      const midC = raw[3] // 4号桩正处中承台中心 (+13.00m)
      const rightC = avgPts([raw[5], raw[6]])
      transDir = norm2(rightC.n - leftC.n, rightC.e - leftC.e)
      // 路线中心线位于左承台右侧 7.15m / 中承台左侧 13.00m（检验间距：7.15+13.00=20.15m）
      center = {
        n: leftC.n + transDir.dn * 7.15,
        e: leftC.e + transDir.de * 7.15,
      }
      longDir = norm2(raw[1].n - raw[0].n, raw[1].e - raw[0].e)
    }

    geo[idx] = { center, transDir, longDir, piles: raw }
  }

  // Step 2: 第一册 1#~6# 墩（idx 1..6）
  for (let pNo = 1; pNo <= 6; pNo++) {
    const spec = PIERS_SPEC[pNo]
    const rawL = VOL1_PILES[pNo].left
    const rawR = VOL1_PILES[pNo].right
    const leftC = avgPts(rawL)
    const rightC = avgPts(rawR)

    // 各墩柱中心相对路线中心线的横桥向偏移（左负右正）
    const offL = spec.cols[0].offset // e.g. -10.20, -6.00, ...
    const offR = spec.cols[1].offset // e.g. +5.77, +6.00, ...
    // 1#墩变更后左承台3根桩重心偏于柱中心略小，用右承台和已知切向/法向更精确，先由左右承台连线求方向
    let transDir = norm2(rightC.n - leftC.n, rightC.e - leftC.e)
    let center
    if (pNo === 1) {
      // 1#墩变更：右承台中心精确位于路线中心线右侧 +5.77m，用右两桩方向求路线切向（顺桥向），再旋 90°得径向
      const vLong = norm2(rawR[1].n - rawR[0].n, rawR[1].e - rawR[0].e)
      // 在 CGCS2000 (N, E) 中：面向大里程前进方向为 vLong（大致西北：dn>0, de<0）
      // 顺时针旋转 90° 即指向右侧：right = (-de, dn)
      transDir = norm2(-vLong.de, vLong.dn)
      center = {
        n: rightC.n - transDir.dn * offR,
        e: rightC.e - transDir.de * offR,
      }
    } else if (pNo === 2) {
      // 2#墩：右承台非斜交，沿路线径向位于 +4.40m；两桩连线为顺桥向
      const vLong = norm2(rawR[1].n - rawR[0].n, rawR[1].e - rawR[0].e)
      transDir = norm2(-vLong.de, vLong.dn)
      center = {
        n: rightC.n - transDir.dn * offR,
        e: rightC.e - transDir.de * offR,
      }
    } else {
      // 3#~6#墩：左右对称于路线中心线 (±6.00, ±6.75, ±8.50, ±10.35)
      center = avgPts([leftC, rightC])
    }
    const longDir = norm2(transDir.de, -transDir.dn) // 逆时针90°：前进方向（大里程）
    geo[pNo] = {
      center,
      transDir,
      longDir,
      piles: [...rawL, ...rawR],
      leftPiles: rawL,
      rightPiles: rawR,
    }
  }

  // Step 3: 0# 墩（K1+605.345，位于 R=1170m 左偏圆曲线上，在 1# 墩前 35.0m 处）
  // 由 1#~7# 在同一 R=1170m 左偏圆曲线上精确计算圆心
  {
    const R = 1170.0
    const p1 = geo[1].center
    // 左偏圆曲线圆心在 1# 墩左侧 R=1170m 处（-transDir * R）
    // 用 1# 与 涉铁1#(idx 7) 两点反算精确圆心，确保全段 R=1170m 误差 < 0.05m
    const p7 = geo[7].center
    const dn = p7.n - p1.n
    const de = p7.e - p1.e
    const chord = Math.hypot(dn, de)
    const midN = (p1.n + p7.n) / 2
    const midE = (p1.e + p7.e) / 2
    const h = Math.sqrt(Math.max(0, R * R - (chord / 2) * (chord / 2)))
    // 左法向（面向 p1->p7 的左侧）：(+de, -dn) / chord
    const leftN = de / chord
    const leftE = -dn / chord
    const ocN = midN + leftN * h
    const ocE = midE + leftE * h

    // 1# 在圆上的角度，退回 35.0m 弧长（顺时针，即减少左偏角）
    const rad1N = (p1.n - ocN) / R
    const rad1E = (p1.e - ocE) / R
    const dTheta = 35.0 / R // 约 0.02991 rad
    // 左偏前进时，(radN, radE) 从圆心指向右侧，前进切向为 (+radE, -radN)
    // 退回 dTheta：rad0 = rad1 * cos(dTheta) - tangent1 * sin(dTheta)
    const tan1N = rad1E
    const tan1E = -rad1N
    const rad0N = rad1N * Math.cos(dTheta) - tan1N * Math.sin(dTheta)
    const rad0E = rad1E * Math.cos(dTheta) - tan1E * Math.sin(dTheta)
    const c0 = { n: ocN + rad0N * R, e: ocE + rad0E * R }
    const trans0 = norm2(rad0N, rad0E)
    const long0 = norm2(trans0.de, -trans0.dn)
    // 为 0# 墩生成 4 根示意桩（±6.75m，纵向 ±2.25m）
    const p0Piles = []
    for (const offT of [-6.75, 6.75]) {
      for (const offL of [-2.25, 2.25]) {
        p0Piles.push({
          id: `0-${p0Piles.length + 1}`,
          n: c0.n + trans0.dn * offT + long0.dn * offL,
          e: c0.e + trans0.de * offT + long0.de * offL,
        })
      }
    }
    geo[0] = { center: c0, transDir: trans0, longDir: long0, piles: p0Piles }
  }

  // Step 4: 为每座墩同时计算精确的「路线切向 routeTan」和「路线右法向 routeRight」（与可能斜交的盖梁轴 transDir 区分开！）
  for (let i = 0; i < geo.length; i++) {
    const prev = geo[Math.max(0, i - 1)].center
    const next = geo[Math.min(geo.length - 1, i + 1)].center
    const routeTan = norm2(next.n - prev.n, next.e - prev.e)
    const routeRight = norm2(-routeTan.de, routeTan.dn)
    geo[i].routeTan = routeTan
    geo[i].routeRight = routeRight
    // 校验 transDir 指向右侧（与 routeRight 同向）
    if (geo[i].transDir.dn * routeRight.dn + geo[i].transDir.de * routeRight.de < 0) {
      geo[i].transDir = { dn: -geo[i].transDir.dn, de: -geo[i].transDir.de }
    }
    // 计算斜交角（盖梁轴与路线径向的夹角，度）
    const dot = Math.max(-1, Math.min(1, geo[i].transDir.dn * routeRight.dn + geo[i].transDir.de * routeRight.de))
    geo[i].skewDeg = (Math.acos(dot) * 180) / Math.PI
  }

  return geo
}

const PIER_GEO = resolveAllPierGeometry()

// 建立全局刚体坐标变换：(N, E) -> (x, z)
// +X = 0# -> 涉铁19# 弦向（总前进方向）；+Z = 弦向右侧；原点居中于全桥中点
const P_START = PIER_GEO[0].center
const P_END = PIER_GEO[PIER_GEO.length - 1].center
const ORIGIN_N = (P_START.n + P_END.n) / 2
const ORIGIN_E = (P_START.e + P_END.e) / 2
const CHORD_X = norm2(P_END.n - P_START.n, P_END.e - P_START.e)
const CHORD_Z = norm2(-CHORD_X.de, CHORD_X.dn) // 右手系：+X × +Y = +Z

function toWorldXZ(n, e) {
  const dn = n - ORIGIN_N
  const de = e - ORIGIN_E
  return [dn * CHORD_X.dn + de * CHORD_X.de, dn * CHORD_Z.dn + de * CHORD_Z.de]
}

function dirToWorldXZ(dn, de) {
  return [dn * CHORD_X.dn + de * CHORD_X.de, dn * CHORD_Z.dn + de * CHORD_Z.de]
}

/** 绕 Y 轴偏航四元数：让局部 +X 轴对准世界 XZ 向量 (dx, dz) */
function quatFromDirX(dx, dz) {
  // Three.js / core-types: 绕 +Y 旋转 θ 时，(1,0,0) -> (cos θ, 0, -sin θ)
  // 因此要使 (cos θ, -sin θ) = (dx, dz)，取 θ = atan2(-dz, dx)
  const theta = Math.atan2(-dz, dx)
  return [0, Math.sin(theta / 2), 0, Math.cos(theta / 2)]
}

// ============================================================================
// 3. 几何校验与校验自查（确保跨径与图纸一致）
// ============================================================================

console.log('=== 全桥 25 跨平面几何自检 ===')
let totalSpanMeasured = 0
let totalSpanDesign = 0
let maxSpanErr = 0
for (const sp of SPANS_SPEC) {
  const a = PIER_GEO[sp.from].center
  const b = PIER_GEO[sp.to].center
  const dist = Math.hypot(b.n - a.n, b.e - a.e)
  const err = Math.abs(dist - sp.designLen)
  if (err > maxSpanErr) maxSpanErr = err
  totalSpanMeasured += dist
  totalSpanDesign += sp.designLen
  if (err > 0.35) {
    console.log(
      `  [WARN] Span ${sp.spanNo} (${PIERS_SPEC[sp.from].code}->${PIERS_SPEC[sp.to].code}): measured=${dist.toFixed(3)}m vs design=${sp.designLen}m (diff=${err.toFixed(3)}m)`
    )
  }
}
console.log(
  `全桥25跨累计：实测弦长=${totalSpanMeasured.toFixed(2)}m，设计跨径和=${totalSpanDesign.toFixed(3)}m，最大单跨偏差=${maxSpanErr.toFixed(3)}m`
)

// ============================================================================
// 4. 通用三维网格构建器（生成合法 GeometryData / SerializedGeometry）
// ============================================================================

class MeshCollector {
  constructor() {
    this.pos = []
    this.idx = []
    this.nrm = []
    this.uv = []
  }

  addTri(p0, p1, p2, uv0 = [0, 0], uv1 = [1, 0], uv2 = [1, 1]) {
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2]
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-10) return
    nx /= len; ny /= len; nz /= len
    const base = this.pos.length / 3
    this.pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2])
    this.nrm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz)
    this.uv.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1])
    this.idx.push(base, base + 1, base + 2)
  }

  /** 添加四角面 (p0, p1, p2, p3 逆时针向外) */
  addQuad(p0, p1, p2, p3, u0 = 0, u1 = 1, v0 = 0, v1 = 1) {
    this.addTri(p0, p1, p2, [u0, v0], [u1, v0], [u1, v1])
    this.addTri(p0, p2, p3, [u0, v0], [u1, v1], [u0, v1])
  }

  /**
   * 沿一系列截面环（每环 N 个 3D 点，按同一绕序排列）放样封闭实体（含两端封口）
   * 1) 严格保证侧面与两端封口拓扑一致（所有共享边反向匹配）
   * 2) 用散度定理精确计算封闭体有向体积 6V，若 V < 0 自动翻转全部面，
   *    100% 杜绝任何凹/凸截面的背面剔除“穿透”现象！
   */
  addLoftSolid(rings, capStart = true, capEnd = true) {
    if (rings.length < 2) return
    const n = rings[0].length
    const tris = [] // [p0, p1, p2, uv0, uv1, uv2]

    let uAcc = 0
    for (let s = 0; s < rings.length - 1; s++) {
      const a = rings[s]
      const b = rings[s + 1]
      const ds = Math.hypot(b[0][0] - a[0][0], b[0][1] - a[0][1], b[0][2] - a[0][2])
      const uNext = uAcc + ds
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n
        const v0 = i / n, v1 = (i + 1) / n
        // 侧面四边形 (a[i] -> a[j] -> b[j] -> b[i])
        tris.push([a[i], a[j], b[j], [uAcc, v0], [uAcc, v1], [uNext, v1]])
        tris.push([a[i], b[j], b[i], [uAcc, v0], [uNext, v1], [uNext, v0]])
      }
      uAcc = uNext
    }

    // 端面封口：严格与侧面边界边反向（a[i]->a[j] 对应封口 a[j]->a[i]；b[j]->b[i] 对应封口 b[i]->b[j]）
    const addCap = (ring, reverseEdge) => {
      // 对任意简单多边形（含工字梁/护栏/箱梁凹截面）使用二维投影耳切三角化，避免三角扇越出凹边！
      let cx = 0, cy = 0, cz = 0
      for (const p of ring) { cx += p[0]; cy += p[1]; cz += p[2] }
      cx /= n; cy /= n; cz /= n
      // 用 Newell 法计算该环平面法线
      let nx = 0, ny = 0, nz = 0
      for (let i = 0; i < n; i++) {
        const p = ring[i], q = ring[(i + 1) % n]
        nx += (p[1] - q[1]) * (p[2] + q[2])
        ny += (p[2] - q[2]) * (p[0] + q[0])
        nz += (p[0] - q[0]) * (p[1] + q[1])
      }
      const nl = Math.hypot(nx, ny, nz)
      if (nl < 1e-10) return
      nx /= nl; ny /= nl; nz /= nl
      // 在环平面内建立正交基 (ex, ey) 使 (ex × ey) = normal
      const ref = Math.abs(ny) < 0.9 ? [0, 1, 0] : [1, 0, 0]
      let exx = ref[1] * nz - ref[2] * ny
      let exy = ref[2] * nx - ref[0] * nz
      let exz = ref[0] * ny - ref[1] * nx
      const exl = Math.hypot(exx, exy, exz) || 1
      exx /= exl; exy /= exl; exz /= exl
      const eyx = ny * exz - nz * exy
      const eyy = nz * exx - nx * exz
      const eyz = nx * exy - ny * exx

      const pts2 = ring.map((p) => [
        (p[0] - cx) * exx + (p[1] - cy) * exy + (p[2] - cz) * exz,
        (p[0] - cx) * eyx + (p[1] - cy) * eyy + (p[2] - cz) * eyz,
      ])
      // 确保 2D 多边形为 CCW（signedArea > 0），若为 CW 则记住需要翻转
      let area2 = 0
      for (let i = 0; i < n; i++) {
        const p = pts2[i], q = pts2[(i + 1) % n]
        area2 += p[0] * q[1] - q[0] * p[1]
      }
      const idxs = []
      for (let i = 0; i < n; i++) idxs.push(i)
      if (area2 < 0) idxs.reverse()

      const cross2 = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
      const ptInTri = (p, a, b, c) => {
        const c1 = cross2(a, b, p), c2 = cross2(b, c, p), c3 = cross2(c, a, p)
        return c1 >= -1e-9 && c2 >= -1e-9 && c3 >= -1e-9
      }

      const capTrisIdx = []
      let guard = idxs.length * idxs.length + 10
      while (idxs.length > 3 && guard-- > 0) {
        let earFound = false
        for (let i = 0; i < idxs.length; i++) {
          const iPrev = idxs[(i - 1 + idxs.length) % idxs.length]
          const iCurr = idxs[i]
          const iNext = idxs[(i + 1) % idxs.length]
          const a = pts2[iPrev], b = pts2[iCurr], c = pts2[iNext]
          if (cross2(a, b, c) <= 1e-9) continue
          let inside = false
          for (let k = 0; k < idxs.length; k++) {
            const idxK = idxs[k]
            if (idxK === iPrev || idxK === iCurr || idxK === iNext) continue
            if (ptInTri(pts2[idxK], a, b, c)) { inside = true; break }
          }
          if (!inside) {
            capTrisIdx.push([iPrev, iCurr, iNext])
            idxs.splice(i, 1)
            earFound = true
            break
          }
        }
        if (!earFound) break
      }
      if (idxs.length === 3) capTrisIdx.push([idxs[0], idxs[1], idxs[2]])

      // 检查耳切生成的边界绕序是否与期望一致（原始 ring 顺序是 0->1->2...，若 area2<0 被反转过则要再反转回来）
      const flipForRing = area2 < 0
      const finalFlip = flipForRing !== reverseEdge
      for (const [i0, i1, i2] of capTrisIdx) {
        if (finalFlip) tris.push([ring[i0], ring[i2], ring[i1], [0, 0], [1, 0], [0.5, 1]])
        else tris.push([ring[i0], ring[i1], ring[i2], [0, 0], [1, 0], [0.5, 1]])
      }
    }
    if (capStart) addCap(rings[0], true)
    if (capEnd) addCap(rings[rings.length - 1], false)

    // 计算相对质心的有向体积 6V = sum((p0-c) · ((p1-c) × (p2-c)))
    let ox = 0, oy = 0, oz = 0, cnt = 0
    for (const r of rings) for (const p of r) { ox += p[0]; oy += p[1]; oz += p[2]; cnt++ }
    ox /= cnt; oy /= cnt; oz /= cnt
    let vol6 = 0
    for (const [p0, p1, p2] of tris) {
      const ax = p0[0] - ox, ay = p0[1] - oy, az = p0[2] - oz
      const bx = p1[0] - ox, by = p1[1] - oy, bz = p1[2] - oz
      const cx = p2[0] - ox, cy = p2[1] - oy, cz = p2[2] - oz
      vol6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)
    }
    const invert = vol6 < 0
    for (const [p0, p1, p2, uv0, uv1, uv2] of tris) {
      if (invert) this.addTri(p0, p2, p1, uv0, uv2, uv1)
      else this.addTri(p0, p1, p2, uv0, uv1, uv2)
    }
  }

  /** 添加垂直挤出的任意多边形（如 1#墩变更异形承台、9#墩倒角承台） */
  addExtrudedPolygon(ptsXZ, yBottom, yTop) {
    // 保证 XZ 平面逆时针（signed area < 0 在 +Y 向上观察时，实际由 addLoftSolid 自动检测法线方向！）
    const ringBot = ptsXZ.map(([x, z]) => [x, yBottom, z])
    const ringTop = ptsXZ.map(([x, z]) => [x, yTop, z])
    this.addLoftSolid([ringBot, ringTop], true, true)
  }

  /** 添加世界坐标定向长方体（底面中心 cx,yBot,cz，沿 uX/uZ 方向，长 lenX、高 h、宽 lenZ） */
  addOrientedBox(cx, yBot, cz, ux, uz, lenX, h, lenZ) {
    const vx = -uz, vz = ux // 左/右法线
    const hx = lenX / 2, hz = lenZ / 2
    const corners = [
      [cx - ux * hx - vx * hz, cz - uz * hx - vz * hz],
      [cx + ux * hx - vx * hz, cz + uz * hx - vz * hz],
      [cx + ux * hx + vx * hz, cz + uz * hx + vz * hz],
      [cx - ux * hx + vx * hz, cz - uz * hx + vz * hz],
    ]
    this.addExtrudedPolygon(corners, yBot, yBot + h)
  }

  /** 导出为局部原点归零（底面中心为 [0,0,0]）的 SerializedGeometry + 建议放置位置 */
  toCenteredSerialized() {
    let minX = Infinity, minY = Infinity, minZ = Infinity
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
    for (let i = 0; i < this.pos.length; i += 3) {
      const x = this.pos[i], y = this.pos[i + 1], z = this.pos[i + 2]
      if (x < minX) minX = x; if (x > maxX) maxX = x
      if (y < minY) minY = y; if (y > maxY) maxY = y
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z
    }
    const ox = (minX + maxX) / 2
    const oy = minY
    const oz = (minZ + maxZ) / 2
    const positions = new Array(this.pos.length)
    for (let i = 0; i < this.pos.length; i += 3) {
      positions[i] = round4(this.pos[i] - ox)
      positions[i + 1] = round4(this.pos[i + 1] - oy)
      positions[i + 2] = round4(this.pos[i + 2] - oz)
    }
    const normals = this.nrm.map(round4)
    const uvs = this.uv.map(round4)
    // 用 Float32Array 实际存储精度计算 bounds，保证反序列化后严格通过 validateGeometry(1e-6)
    let bMinX = Infinity, bMinY = Infinity, bMinZ = Infinity
    let bMaxX = -Infinity, bMaxY = -Infinity, bMaxZ = -Infinity
    for (let i = 0; i < positions.length; i += 3) {
      const x = Math.fround(positions[i])
      const y = Math.fround(positions[i + 1])
      const z = Math.fround(positions[i + 2])
      if (x < bMinX) bMinX = x; if (x > bMaxX) bMaxX = x
      if (y < bMinY) bMinY = y; if (y > bMaxY) bMaxY = y
      if (z < bMinZ) bMinZ = z; if (z > bMaxZ) bMaxZ = z
    }
    return {
      origin: [round4(ox), round4(oy), round4(oz)],
      geometry: {
        positions,
        indices: this.idx,
        normals,
        uvs,
        bounds: {
          min: [bMinX, bMinY, bMinZ],
          max: [bMaxX, bMaxY, bMaxZ],
        },
      },
    }
  }
}

function round4(v) {
  return Math.round(v * 10000) / 10000
}

// ============================================================================
// 5. 桥梁断面与放样辅助函数
// ============================================================================

/** 在给定墩位 (pierIdx) 上，根据沿桥墩盖梁横向偏移 s (左负右正) 返回世界坐标 [x, y, z] */
function pierPointWorld(pierIdx, sTrans, yElev, sLong = 0) {
  const g = PIER_GEO[pierIdx]
  const n = g.center.n + g.transDir.dn * sTrans + g.routeTan.dn * sLong
  const e = g.center.e + g.transDir.de * sTrans + g.routeTan.de * sLong
  const [wx, wz] = toWorldXZ(n, e)
  return [wx, yElev, wz]
}

/** 路线法向截面点（非斜交，沿路线法向偏移 sTrans） */
function routePointWorld(pierIdx, sTrans, yElev, sLong = 0) {
  const g = PIER_GEO[pierIdx]
  const n = g.center.n + g.routeRight.dn * sTrans + g.routeTan.dn * sLong
  const e = g.center.e + g.routeRight.de * sTrans + g.routeTan.de * sLong
  const [wx, wz] = toWorldXZ(n, e)
  return [wx, yElev, wz]
}

/** 计算给定墩位、路线横偏 s 的桥面设计标高（含超高横坡 i%） */
function deckElevAt(pierIdx, sTrans) {
  const sp = PIERS_SPEC[pierIdx]
  return sp.designElev + sTrans * sp.crossSlope
}

/** 在两墩之间按 Hermite 样条插值精确路线中心线（自动贴合 R=1170m 圆曲线 / 缓和曲线 / R=1344m 反向曲线） */
function sampleSpanCenter(i0, i1, t) {
  const g0 = PIER_GEO[i0], g1 = PIER_GEO[i1]
  const [x0, z0] = toWorldXZ(g0.center.n, g0.center.e)
  const [x1, z1] = toWorldXZ(g1.center.n, g1.center.e)
  const chord = Math.hypot(x1 - x0, z1 - z0)
  const [t0x, t0z] = dirToWorldXZ(g0.routeTan.dn, g0.routeTan.de)
  const [t1x, t1z] = dirToWorldXZ(g1.routeTan.dn, g1.routeTan.de)
  const h00 = 2 * t * t * t - 3 * t * t + 1
  const h10 = t * t * t - 2 * t * t + t
  const h01 = -2 * t * t * t + 3 * t * t
  const h11 = t * t * t - t * t
  const x = h00 * x0 + h10 * chord * t0x + h01 * x1 + h11 * chord * t1x
  const z = h00 * z0 + h10 * chord * t0z + h01 * z1 + h11 * chord * t1z

  // 切线导数
  const dh00 = 6 * t * t - 6 * t
  const dh10 = 3 * t * t - 4 * t + 1
  const dh01 = -6 * t * t + 6 * t
  const dh11 = 3 * t * t - 2 * t
  const dx = dh00 * x0 + dh10 * chord * t0x + dh01 * x1 + dh11 * chord * t1x
  const dz = dh00 * z0 + dh10 * chord * t0z + dh01 * z1 + dh11 * chord * t1z
  const dl = Math.hypot(dx, dz) || 1
  const tx = dx / dl, tz = dz / dl
  // 右法向 (+X × +Y = +Z -> (-tz, tx) 验证：tx=1,tz=0 -> (0,1)=+Z 右侧！)
  const rx = -tz, rz = tx

  // 桥墩斜交横轴平滑插值（t=0 时严格平行起点墩盖梁轴，t=1 时严格平行终点墩盖梁轴！）
  const [u0x, u0z] = dirToWorldXZ(g0.transDir.dn, g0.transDir.de)
  const [u1x, u1z] = dirToWorldXZ(g1.transDir.dn, g1.transDir.de)
  let ux = u0x * (1 - t) + u1x * t
  let uz = u0z * (1 - t) + u1z * t
  const ul = Math.hypot(ux, uz) || 1
  ux /= ul; uz /= ul

  const s0 = PIERS_SPEC[i0], s1 = PIERS_SPEC[i1]
  const y = s0.designElev * (1 - t) + s1.designElev * t
  const slope = s0.crossSlope * (1 - t) + s1.crossSlope * t
  return { x, y, z, tx, tz, rx, rz, ux, uz, slope }
}

/** 计算某墩盖梁实际支承范围内的主梁精确三维外包络，确保防震挡块与主梁保持 >=8cm 真实三维净距（全桥零穿模） */
function computePierStopperPlan(pierIdx) {
  const sp = PIERS_SPEC[pierIdx]
  const g = PIER_GEO[pierIdx]
  const [cx, cz] = toWorldXZ(g.center.n, g.center.e)
  const [ux, uz] = dirToWorldXZ(g.transDir.dn, g.transDir.de)
  const [lx, lz] = [uz, -ux]
  const blkHalfL = (sp.capW / 2) * 0.86

  const adjSpans = SPANS_SPEC.filter((s) => s.from === pierIdx || s.to === pierIdx)
  let maxBearingH = 0.30
  for (const span of adjSpans) {
    const girderDrop = span.type === 'steelComposite' ? 2.85 : 0.20 + span.h
    const hBear = (sp.designElev - girderDrop) - sp.capTopCenter
    if (hBear >= 0.08 && hBear > maxBearingH) maxBearingH = hBear
  }
  const blockH = Math.min(0.68, Math.max(0.52, maxBearingH + 0.25))
  const seismicGap = 0.08 // 8cm 抗震防撞净距（杜绝挡块与主梁腹板/底板穿模）
  const blkThick = 0.36   // 36cm 防震挡块厚
  const capEdgePad = 0.04 // 挡块外缘距盖梁端头 4cm

  // 以整幅桥（main / rampA 各自作为整体幅面）为单位收集落在本墩盖梁支承范围内的真实 3D 横桥向包络 [envL, envR]
  const deckIntervals = []
  for (const span of adjSpans) {
    const isFront = span.from === pierIdx
    const seats = computeSpanBearingSeats(span)
    const g0 = PIER_GEO[span.from], g1 = PIER_GEO[span.to]
    const chord = Math.hypot(g1.center.n - g0.center.n, g1.center.e - g0.center.e) || 1
    const tStart = span.type === 'boxGirder' ? Math.min(0.02, 0.08 / chord) : 0
    const tEnd = 1 - tStart
    const tWindow = Math.min(0.28, (sp.capW * 2.5 + 4.0) / chord)
    const tA = isFront ? tStart : Math.max(tStart, tEnd - tWindow)
    const tB = isFront ? Math.min(tEnd, tStart + tWindow) : tEnd

    const girderDrop = span.type === 'steelComposite' ? 2.85 : 0.20 + span.h
    const hBear = (sp.designElev - girderDrop) - sp.capTopCenter
    const dyAboveBot = Math.max(0, blockH - hBear + 0.08) // 预留 8cm 竖向斜坡余量
    let halfWMax = 0.50
    if (span.type === 'boxGirder') {
      const webRise = span.h - 0.34
      const frac = Math.min(1, Math.max(0, dyAboveBot / webRise))
      halfWMax = 0.50 + (0.72 - 0.50) * frac
    }

    for (const grp of [seats.main, seats.rampA]) {
      if (!grp.length) continue
      const sRefL = isFront ? grp[0].s0 : grp[0].s1
      const sRefR = isFront ? grp[grp.length - 1].s0 : grp[grp.length - 1].s1
      // 仅纳入落在本墩盖梁设计支承范围内的幅面（如涉铁18# A匝道独立成墩，不拉长主线盖梁）
      if (sRefR < -sp.capLenL - 1.2 || sRefL > sp.capLenR + 1.2) continue

      let envL = Infinity
      let envR = -Infinity
      const edgeSeats = [
        { seat: grp[0], side: -1 },
        { seat: grp[grp.length - 1], side: 1 },
      ]
      const steps = 24
      for (const { seat, side } of edgeSeats) {
        for (let k = 0; k <= steps; k++) {
          const t = tA + ((tB - tA) * k) / steps
          const c = sampleSpanCenter(span.from, span.to, t)
          const sCenter = seat.s0 * (1 - t) + seat.s1 * t
          for (const hw of [0.50, halfWMax]) {
            const sOff = sCenter + side * hw
            const wx = c.x + c.ux * sOff
            const wz = c.z + c.uz * sOff
            const dx = wx - cx
            const dz = wz - cz
            const lCap = dx * lx + dz * lz
            if (Math.abs(lCap) > blkHalfL + 0.18) continue
            const sCap = dx * ux + dz * uz
            if (side < 0 && sCap < envL) envL = sCap
            if (side > 0 && sCap > envR) envR = sCap
          }
        }
      }
      if (envL < envR) {
        deckIntervals.push([envL, envR])
      }
    }
  }

  // 合并重叠或间距不足以布置双侧挡块（< 1.30m）的幅面（17#墩前后跨自动合并为单一整幅，19#墩自然分离为主线与A匝道两幅）
  deckIntervals.sort((a, b) => a[0] - b[0])
  const merged = []
  for (const iv of deckIntervals) {
    if (merged.length && iv[0] <= merged[merged.length - 1][1] + 1.30) {
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], iv[1])
    } else {
      merged.push([iv[0], iv[1]])
    }
  }

  const stoppers = []
  let sL = -sp.capLenL
  let sR = sp.capLenR
  for (const [envL, envR] of merged) {
    const lIn = envL - seismicGap
    const lOut = lIn - blkThick
    stoppers.push({ side: -1, sIn: lIn, sOut: lOut })
    if (lOut - capEdgePad < sL) sL = lOut - capEdgePad

    const rIn = envR + seismicGap
    const rOut = rIn + blkThick
    stoppers.push({ side: 1, sIn: rIn, sOut: rOut })
    if (rOut + capEdgePad > sR) sR = rOut + capEdgePad
  }

  return { sL, sR, blockH, stoppers }
}

/** 构造单跨带倾斜/端部变高与倒角防震挡块的盖梁 3D 实体 */
function buildCapBeamMesh(pierIdx) {
  const sp = PIERS_SPEC[pierIdx]
  const g = PIER_GEO[pierIdx]
  const [ux, uz] = dirToWorldXZ(g.transDir.dn, g.transDir.de)
  const [lx, lz] = [uz, -ux] // 垂直盖梁轴的顺桥向（半宽 capW/2）
  const [cx, cz] = toWorldXZ(g.center.n, g.center.e)

  const hw = sp.capW / 2
  const plan = computePierStopperPlan(pierIdx)
  const sL = plan.sL
  const sR = plan.sR
  // 确定外柱位置，用以在两端悬臂做真实变高倒坡
  const colMin = Math.min(...sp.cols.map((c) => c.offset))
  const colMax = Math.max(...sp.cols.map((c) => c.offset))

  const stations = [sL]
  if (colMin - 1.5 > sL + 0.5 && sp.capEndH < sp.capH - 0.05) stations.push(colMin - 1.5)
  if (colMax + 1.5 < sR - 0.5 && sp.capEndH < sp.capH - 0.05) stations.push(colMax + 1.5)
  stations.push(sR)

  const mc = new MeshCollector()
  const rings = stations.map((s) => {
    const topY = sp.capTopCenter + s * sp.crossSlope
    // 梁底标高：悬臂端收薄至 capEndH
    let h = sp.capH
    if (s <= sL + 1e-3 && colMin - 1.5 > sL + 0.5) h = sp.capEndH
    if (s >= sR - 1e-3 && colMax + 1.5 < sR - 0.5) h = sp.capEndH
    const botY = topY - h
    const px = cx + ux * s
    const pz = cz + uz * s
    return [
      [px - lx * hw, botY, pz - lz * hw],
      [px + lx * hw, botY, pz + lz * hw],
      [px + lx * hw, topY, pz + lz * hw],
      [px - lx * hw, topY, pz - lz * hw],
    ]
  })
  mc.addLoftSolid(rings, true, true)

  // 贴坡倒角防震挡块（底部严密咬合斜坡盖梁顶面，内侧距最外侧主梁腹板/底板恒保持 >= 8cm 净距）
  const blkHalfL = hw * 0.86
  const cham = 0.06
  for (const st of plan.stoppers) {
    const sIn = st.sIn
    const sOut = st.sOut
    const sCham = sIn + st.side * cham
    const prof2D = [
      [sIn, sp.capTopCenter + sIn * sp.crossSlope - 0.02],
      [sOut, sp.capTopCenter + sOut * sp.crossSlope - 0.02],
      [sOut, sp.capTopCenter + sOut * sp.crossSlope + plan.blockH],
      [sCham, sp.capTopCenter + sCham * sp.crossSlope + plan.blockH],
      [sIn, sp.capTopCenter + sIn * sp.crossSlope + plan.blockH - cham],
    ]
    const ringBack = prof2D.map(([s, y]) => [
      cx + ux * s - lx * blkHalfL,
      y,
      cz + uz * s - lz * blkHalfL,
    ])
    const ringFront = prof2D.map(([s, y]) => [
      cx + ux * s + lx * blkHalfL,
      y,
      cz + uz * s + lz * blkHalfL,
    ])
    mc.addLoftSolid([ringBack, ringFront], true, true)
  }

  return mc.toCenteredSerialized()
}

/**
 * 单一真相源：计算每一跨的支座横向坐标数组 s0[]（起点墩）与 s1[]（终点墩）
 * 及各片预制小箱梁真实非对称翼缘宽（中梁 2.40m / 窄幅 2.20m，边梁外悬臂贴齐桥边、内侧留足现浇湿接缝）。
 * 支座按此坐标精确落位；箱梁/钢板梁严格以两端支座坐标为基准放样，
 * 保证全桥每一片主梁的梁底中心与支座中心 0.000m 误差对齐！
 */
function computeSpanBearingSeats(span) {
  const p0 = PIERS_SPEC[span.from], p1 = PIERS_SPEC[span.to]
  if (span.type === 'steelComposite') {
    const offsets = [-12, -8, -4, 0, 4, 8, 12]
    return {
      main: offsets.map((s) => ({
        s0: s, s1: s,
        halfL0: 0.40, halfR0: 0.40,
        halfL1: 0.40, halfR1: 0.40,
        halfTop0: 0.40, halfTop1: 0.40,
      })),
      rampA: [],
    }
  }

  const L0 = span.leftW0 ?? p0.leftW
  const R0 = span.rightW0 ?? p0.rightW
  const L1 = span.leftW1 ?? p1.leftW
  const R1 = span.rightW1 ?? p1.rightW

  const makeSeats = (n, sL0, sR0, sL1, sR1, margin, isRamp = false) => {
    const w0 = sR0 - sL0
    const w1 = sR1 - sL1
    const pitch0 = n > 1 ? (w0 - margin * 2) / (n - 1) : 0
    const pitch1 = n > 1 ? (w1 - margin * 2) / (n - 1) : 0
    const minPitch = n > 1 ? Math.min(pitch0, pitch1) : w0
    // 国标通用图预制中梁顶宽 2.40m（±1.20m）；窄距变宽起点或 A 匝道采用 2.20m（±1.10m），
    // 确保相邻小箱梁之间始终保留 45~98cm 现浇湿接缝（变宽段由渐变湿接缝自然吸收）
    const precastHalfIn = isRamp || minPitch < 2.80 ? 1.10 : 1.20
    const out = []
    for (let g = 0; g < n; g++) {
      const s0 = n > 1 ? sL0 + margin + g * pitch0 : (sL0 + sR0) / 2
      const s1 = n > 1 ? sL1 + margin + g * pitch1 : (sL1 + sR1) / 2
      // 边梁外悬臂按 margin 贴合桥面外缘（标准边梁 1.65 + 1.20 = 2.85m），内翼缘保持工厂预制恒宽
      const halfL = g === 0 ? margin : precastHalfIn
      const halfR = g === n - 1 ? margin : precastHalfIn
      out.push({
        s0, s1,
        halfL0: halfL, halfR0: halfR,
        halfL1: halfL, halfR1: halfR,
        halfTop0: Math.max(halfL, halfR),
        halfTop1: Math.max(halfL, halfR),
      })
    }
    return out
  }

  // 标准 27m 桥宽（9片箱梁）：边梁中心距桥边 1.65m，梁间距 2.9625m（预制中梁 2.40m + 现浇湿接缝 56.25cm）
  const mainMargin = 1.65
  const main = makeSeats(span.girders, -L0, R0, -L1, R1, mainMargin, false)
  const rampA = span.rampA
    ? makeSeats(span.rampA.girders, span.rampA.inner0, span.rampA.outer0, span.rampA.inner1, span.rampA.outer1, 1.31, true)
    : []

  return { main, rampA }
}

/** 构造预制小箱梁单跨实体 + 梁间现浇湿接缝与横隔板（严格以 computeSpanBearingSeats 的两端支座中心为基准放样） */
function buildBoxGirderSpanMesh(span, segs = 6) {
  const i0 = span.from, i1 = span.to
  const seats = computeSpanBearingSeats(span)
  const g0 = PIER_GEO[i0], g1 = PIER_GEO[i1]
  const chord = Math.hypot(g1.center.n - g0.center.n, g1.center.e - g0.center.e) || 1
  // 梁端缩进墩中心线 0.08m（在墩顶形成 16cm 梁端湿接头/伸缩缝间隙，同时完全覆盖 ±0.42m 处的支座）
  const tStart = Math.min(0.02, 0.08 / chord)
  const tEnd = 1 - tStart

  const girderMc = new MeshCollector()
  const wetMc = new MeshCollector()
  const H = span.h // 1.60m 或 1.80m
  const paveH = 0.20 // 10cm C50 + 10cm 沥青砼
  const halfWebTop = 0.72
  const halfBot = 0.50
  const flangeT = 0.22

  function addSingleGirder(seat) {
    const rings = []
    for (let k = 0; k <= segs; k++) {
      const f = k / segs
      const t = tStart + (tEnd - tStart) * f
      const c = sampleSpanCenter(i0, i1, t)
      const sCenter = seat.s0 * (1 - t) + seat.s1 * t
      const halfL = seat.halfL0 * (1 - t) + seat.halfL1 * t
      const halfR = seat.halfR0 * (1 - t) + seat.halfR1 * t

      // 8点封闭预制小箱梁外形截面（底板中心精确对准 sCenter，翼缘保留真实预制宽度）
      const prof = [
        [-halfL, 0],
        [halfR, 0],
        [halfR, -flangeT],
        [halfWebTop, -flangeT - 0.12],
        [halfBot, -H],
        [-halfBot, -H],
        [-halfWebTop, -flangeT - 0.12],
        [-halfL, -flangeT],
      ]
      const ring = prof.map(([dv, dy]) => {
        const s = sCenter + dv
        const px = c.x + c.ux * s
        const pz = c.z + c.uz * s
        const py = c.y + s * c.slope - paveH + dy
        return [px, py, pz]
      })
      rings.push(ring)
    }
    girderMc.addLoftSolid(rings, true, true)
  }

  function addGroupWetJointsAndDiaphragms(group) {
    if (group.length < 2) return
    const seamReveal = 0.008 // 8mm 预制/现浇施工缝微槽（防共面闪烁且白模/写实模式均清晰可辨）
    const yStep = 0.004

    // 1) 相邻小箱梁之间的纵向现浇湿接缝（变宽跨呈线性渐变梯形带）
    for (let g = 0; g < group.length - 1; g++) {
      const seatA = group[g]
      const seatB = group[g + 1]
      const rings = []
      let valid = true
      for (let k = 0; k <= segs; k++) {
        const f = k / segs
        const t = tStart + (tEnd - tStart) * f
        const c = sampleSpanCenter(i0, i1, t)
        const sA = seatA.s0 * (1 - t) + seatA.s1 * t
        const sB = seatB.s0 * (1 - t) + seatB.s1 * t
        const halfRA = seatA.halfR0 * (1 - t) + seatA.halfR1 * t
        const halfLB = seatB.halfL0 * (1 - t) + seatB.halfL1 * t
        const sL = sA + halfRA + seamReveal
        const sR = sB - halfLB - seamReveal
        if (sR - sL < 0.04) { valid = false; break }
        const prof = [
          [sL, -yStep],
          [sR, -yStep],
          [sR, -flangeT + yStep],
          [sL, -flangeT + yStep],
        ]
        rings.push(
          prof.map(([s, dy]) => [
            c.x + c.ux * s,
            c.y + s * c.slope - paveH + dy,
            c.z + c.uz * s,
          ])
        )
      }
      if (valid && rings.length >= 2) wetMc.addLoftSolid(rings, true, true)

      // 2) 梁间现浇端横梁（距墩中 0.55m，避让支座）与跨中横隔板
      const tEndOff = Math.min(0.08, 0.55 / chord)
      const diaphSpecs = span.designLen >= 32
        ? [
            { t: tStart + tEndOff, thick: 0.30 },
            { t: 0.34, thick: 0.24 },
            { t: 0.66, thick: 0.24 },
            { t: tEnd - tEndOff, thick: 0.30 },
          ]
        : [
            { t: tStart + tEndOff, thick: 0.30 },
            { t: 0.50, thick: 0.24 },
            { t: tEnd - tEndOff, thick: 0.30 },
          ]
      const dyBot = -H + 0.26 // 距梁底抬高 26cm，严格避让支座、盖梁与防震挡块
      const webRise = H - 0.34
      const botFrac = Math.min(1, Math.max(0, 0.26 / webRise))
      const webHalfAtBot = halfBot + (halfWebTop - halfBot) * botFrac

      for (const ds of diaphSpecs) {
        const dt = Math.min(0.02, ds.thick / chord)
        const ta = Math.max(tStart + 0.002, ds.t - dt * 0.5)
        const tb = Math.min(tEnd - 0.002, ds.t + dt * 0.5)
        if (tb <= ta + 1e-4) continue
        const dRings = [ta, tb].map((t) => {
          const c = sampleSpanCenter(i0, i1, t)
          const sA = seatA.s0 * (1 - t) + seatA.s1 * t
          const sB = seatB.s0 * (1 - t) + seatB.s1 * t
          // 轻微嵌入相邻箱梁斜腹板 1.5cm 以确保无微缝
          const sTopL = sA + halfWebTop - 0.015
          const sTopR = sB - halfWebTop + 0.015
          const sBotL = sA + webHalfAtBot - 0.015
          const sBotR = sB - webHalfAtBot + 0.015
          const pts = [
            [sTopL, -flangeT + 0.01],
            [sTopR, -flangeT + 0.01],
            [sBotR, dyBot],
            [sBotL, dyBot],
          ]
          return pts.map(([s, dy]) => [
            c.x + c.ux * s,
            c.y + s * c.slope - paveH + dy,
            c.z + c.uz * s,
          ])
        })
        wetMc.addLoftSolid(dRings, true, true)
      }
    }
  }

  for (const seat of seats.main) addSingleGirder(seat)
  for (const seat of seats.rampA) addSingleGirder(seat)
  addGroupWetJointsAndDiaphragms(seats.main)
  addGroupWetJointsAndDiaphragms(seats.rampA)

  return {
    girders: girderMc.toCenteredSerialized(),
    wetJoints: wetMc.toCenteredSerialized(),
  }
}

/** 构造第一联（35+55+35m）钢板叠合梁（7道 Q355C 工字钢纵梁 + 小横梁/支点横梁 + 35cm 桥面板） */
function buildSteelCompositeSpanMeshes(span) {
  const i0 = span.from, i1 = span.to
  const segs = span.designLen > 45 ? 10 : 7
  const paveH = 0.10 // 10cm 沥青砼（见 ST-66-1）
  const slabT = 0.35 // 35cm 桥面板
  const girderH = 2.40 // 2400mm 钢板梁高

  // 1) 钢结构网格（7 道工字钢主纵梁 @ -12,-8,-4,0,4,8,12m + 横梁）
  const steelMc = new MeshCollector()
  const girderOffsets = [-12, -8, -4, 0, 4, 8, 12]
  const topW = 0.80, botW = 1.00, webW = 0.14, flgT = 0.10

  // 12点工字钢截面 (dv, dy相对钢梁顶)
  const iProf = [
    [-topW / 2, 0], [topW / 2, 0], [topW / 2, -flgT],
    [webW / 2, -flgT], [webW / 2, -girderH + flgT],
    [botW / 2, -girderH + flgT], [botW / 2, -girderH],
    [-botW / 2, -girderH], [-botW / 2, -girderH + flgT],
    [-webW / 2, -girderH + flgT], [-webW / 2, -flgT], [-topW / 2, -flgT],
  ]

  for (const sOff of girderOffsets) {
    const rings = []
    for (let k = 0; k <= segs; k++) {
      const t = k / segs
      const c = sampleSpanCenter(i0, i1, t)
      rings.push(
        iProf.map(([dv, dy]) => {
          const s = sOff + dv
          return [
            c.x + c.ux * s,
            c.y + s * c.slope - paveH - slabT + dy,
            c.z + c.uz * s,
          ]
        })
      )
    }
    steelMc.addLoftSolid(rings, true, true)
  }

  // 横梁（端/中支点横梁 + 每 ~5m 一道小横梁）
  const nCross = Math.max(4, Math.round(span.designLen / 5.5))
  for (let m = 0; m <= nCross; m++) {
    const t = m / nCross
    const c = sampleSpanCenter(i0, i1, t)
    const isSupport = m === 0 || m === nCross
    const cbH = isSupport ? 2.15 : 0.90
    const cbTopDrop = isSupport ? 0.12 : 0.65
    const cbThick = isSupport ? 0.45 : 0.25
    const hw = cbThick / 2
    const ringL = [
      [c.x + c.ux * -12 - c.tx * hw, c.y + (-12) * c.slope - paveH - slabT - cbTopDrop - cbH, c.z + c.uz * -12 - c.tz * hw],
      [c.x + c.ux * -12 + c.tx * hw, c.y + (-12) * c.slope - paveH - slabT - cbTopDrop - cbH, c.z + c.uz * -12 + c.tz * hw],
      [c.x + c.ux * -12 + c.tx * hw, c.y + (-12) * c.slope - paveH - slabT - cbTopDrop, c.z + c.uz * -12 + c.tz * hw],
      [c.x + c.ux * -12 - c.tx * hw, c.y + (-12) * c.slope - paveH - slabT - cbTopDrop, c.z + c.uz * -12 - c.tz * hw],
    ]
    const ringR = [
      [c.x + c.ux * 12 - c.tx * hw, c.y + 12 * c.slope - paveH - slabT - cbTopDrop - cbH, c.z + c.uz * 12 - c.tz * hw],
      [c.x + c.ux * 12 + c.tx * hw, c.y + 12 * c.slope - paveH - slabT - cbTopDrop - cbH, c.z + c.uz * 12 + c.tz * hw],
      [c.x + c.ux * 12 + c.tx * hw, c.y + 12 * c.slope - paveH - slabT - cbTopDrop, c.z + c.uz * 12 + c.tz * hw],
      [c.x + c.ux * 12 - c.tx * hw, c.y + 12 * c.slope - paveH - slabT - cbTopDrop, c.z + c.uz * 12 - c.tz * hw],
    ]
    steelMc.addLoftSolid([ringL, ringR], true, true)
  }

  // 2) 35cm 混凝土桥面板
  const slabMc = new MeshCollector()
  const slabRings = []
  for (let k = 0; k <= segs; k++) {
    const t = k / segs
    const c = sampleSpanCenter(i0, i1, t)
    const sL = -13.50, sR = 13.50
    slabRings.push([
      [c.x + c.ux * sL, c.y + sL * c.slope - paveH - slabT, c.z + c.uz * sL],
      [c.x + c.ux * sR, c.y + sR * c.slope - paveH - slabT, c.z + c.uz * sR],
      [c.x + c.ux * sR, c.y + sR * c.slope - paveH, c.z + c.uz * sR],
      [c.x + c.ux * sL, c.y + sL * c.slope - paveH, c.z + c.uz * sL],
    ])
  }
  slabMc.addLoftSolid(slabRings, true, true)

  return {
    steel: steelMc.toCenteredSerialized(),
    slab: slabMc.toCenteredSerialized(),
  }
}

/** 构造全桥桥面铺装、护栏、中央分隔带、伸缩缝、防抛网与国标交通标线网格 */
function buildDeckAndAppurtenances() {
  const paveMc = new MeshCollector()
  const parapetMc = new MeshCollector()
  const medianMc = new MeshCollector()
  const antiThrowMc = new MeshCollector()
  const markWhiteMc = new MeshCollector()
  const markYellowMc = new MeshCollector()

  function addStripLoft(mc, i0, i1, segs, getRange, yTopOff, yBotOff, transDivs = 1) {
    for (let d = 0; d < transDivs; d++) {
      const f0 = d / transDivs
      const f1 = (d + 1) / transDivs
      const rings = []
      for (let k = 0; k <= segs; k++) {
        const t = k / segs
        const c = sampleSpanCenter(i0, i1, t)
        const [aL, aR] = getRange(t)
        const sL = aL + (aR - aL) * f0
        const sR = aL + (aR - aL) * f1
        rings.push([
          [c.x + c.ux * sL, c.y + sL * c.slope + yBotOff, c.z + c.uz * sL],
          [c.x + c.ux * sR, c.y + sR * c.slope + yBotOff, c.z + c.uz * sR],
          [c.x + c.ux * sR, c.y + sR * c.slope + yTopOff, c.z + c.uz * sR],
          [c.x + c.ux * sL, c.y + sL * c.slope + yTopOff, c.z + c.uz * sL],
        ])
      }
      mc.addLoftSolid(rings, true, true)
    }
  }

  /** 贴坡标线带（支持任意 t0~t1 子区间，严密贴合 3%~-3% 横坡并自动避让联端伸缩缝） */
  function addMarkingRibbon(mc, i0, i1, t0, t1, segs, getCenterS, halfW, yBot = 0.002, yTop = 0.012) {
    if (t1 <= t0 + 1e-4) return
    const rings = []
    for (let k = 0; k <= segs; k++) {
      const t = t0 + ((t1 - t0) * k) / segs
      const c = sampleSpanCenter(i0, i1, t)
      const sMid = getCenterS(t)
      const sL = sMid - halfW
      const sR = sMid + halfW
      rings.push([
        [c.x + c.ux * sL, c.y + sL * c.slope + yBot, c.z + c.uz * sL],
        [c.x + c.ux * sR, c.y + sR * c.slope + yBot, c.z + c.uz * sR],
        [c.x + c.ux * sR, c.y + sR * c.slope + yTop, c.z + c.uz * sR],
        [c.x + c.ux * sL, c.y + sL * c.slope + yTop, c.z + c.uz * sL],
      ])
    }
    mc.addLoftSolid(rings, true, true)
  }

  /** 贴坡导向箭头（GB 5768.3 6m 一级公路直行大箭头：由箭杆 + 箭首两个闭合棱柱构成，100% 贴坡零倒置） */
  function addDeckArrow(mc, i0, i1, tCenter, spanLen, laneCenterS, dirSign) {
    const shaftLen = 3.6
    const headLen = 2.4
    const dtShaft = shaftLen / spanLen
    const dtHead = headLen / spanLen
    const tTail = tCenter - dirSign * (dtShaft * 0.5 + dtHead * 0.5)
    const tNeck = tTail + dirSign * dtShaft
    const tTip = tNeck + dirSign * dtHead
    const tMin = Math.min(tTail, tTip)
    const tMax = Math.max(tTail, tTip)
    if (tMin < 0.06 || tMax > 0.94) return

    const yBot = 0.002
    const yTop = 0.012
    const ringAt = (t, hw) => {
      const c = sampleSpanCenter(i0, i1, t)
      const sL = laneCenterS - hw
      const sR = laneCenterS + hw
      return [
        [c.x + c.ux * sL, c.y + sL * c.slope + yBot, c.z + c.uz * sL],
        [c.x + c.ux * sR, c.y + sR * c.slope + yBot, c.z + c.uz * sR],
        [c.x + c.ux * sR, c.y + sR * c.slope + yTop, c.z + c.uz * sR],
        [c.x + c.ux * sL, c.y + sL * c.slope + yTop, c.z + c.uz * sL],
      ]
    }
    // 箭杆（宽 0.28m）
    mc.addLoftSolid([ringAt(tTail, 0.14), ringAt(tNeck, 0.14)], true, true)
    // 箭首（底宽 0.92m 收尖至 0.06m）
    mc.addLoftSolid([ringAt(tNeck, 0.46), ringAt(tTip, 0.03)], true, true)
  }

  /** 墙式防撞护栏（SA/HA 级，底宽 0.55m，顶宽 0.25m，高 1.15m~1.30m，贴合桥面边线） */
  function addBarrierLoft(i0, i1, segs, getEdgeS, sideSign, isHA) {
    // sideSign = -1 (左侧护栏，内侧向 +s), +1 (右侧护栏，内侧向 -s)
    const H = isHA ? 1.30 : 1.10
    const baseW = isHA ? 0.60 : 0.50
    const topW = 0.24
    const rings = []
    for (let k = 0; k <= segs; k++) {
      const t = k / segs
      const c = sampleSpanCenter(i0, i1, t)
      const sOuter = getEdgeS(t)
      const sInner = sOuter - sideSign * baseW
      const sTopIn = sOuter - sideSign * topW
      const sMidIn = sOuter - sideSign * (baseW * 0.65)
      // 5点墙式护栏经典斜坡截面
      const pts = [
        [sOuter, -0.05],
        [sInner, -0.05],
        [sMidIn, 0.30],
        [sTopIn, H],
        [sOuter, H],
      ]
      rings.push(
        pts.map(([s, dy]) => [
          c.x + c.ux * s,
          c.y + s * c.slope + dy,
          c.z + c.uz * s,
        ])
      )
    }
    parapetMc.addLoftSolid(rings, true, true)
  }

  /** 防抛网（高 2.0m，位于护栏顶，每隔 2.5m 设镀锌立柱 + 上下横杆 + 半透网框） */
  function addAntiThrow(i0, i1, getEdgeS, sideSign) {
    const Hbar = 1.30
    const Hnet = 2.00
    const steps = 14
    // 上下横杆（沿曲线放样）
    for (const hOff of [Hbar + 0.15, Hbar + Hnet * 0.5, Hbar + Hnet]) {
      addStripLoft(antiThrowMc, i0, i1, 6, (t) => {
        const s = getEdgeS(t) - sideSign * 0.12
        return [s - 0.04, s + 0.04]
      }, hOff + 0.04, hOff - 0.04)
    }
    // 竖向立柱
    for (let k = 0; k <= steps; k++) {
      const t = k / steps
      const c = sampleSpanCenter(i0, i1, t)
      const s = getEdgeS(t) - sideSign * 0.12
      const px = c.x + c.ux * s
      const pz = c.z + c.uz * s
      const py = c.y + s * c.slope + Hbar
      antiThrowMc.addOrientedBox(px, py, pz, c.tx, c.tz, 0.08, Hnet, 0.08)
    }
  }

  for (const span of SPANS_SPEC) {
    const i0 = span.from, i1 = span.to
    const p0 = PIERS_SPEC[i0], p1 = PIERS_SPEC[i1]
    const L0 = span.leftW0 ?? p0.leftW
    const R0 = span.rightW0 ?? p0.rightW
    const L1 = span.leftW1 ?? p1.leftW
    const R1 = span.rightW1 ?? p1.rightW
    const segs = span.type === 'steelComposite' ? (span.designLen > 45 ? 10 : 7) : (span.designLen >= 34 ? 7 : 5)
    const paveT = span.type === 'steelComposite' ? 0.10 : 0.20
    const isHA = span.spanNo >= 13 && span.spanNo <= 23

    // 主线桥面铺装（横向分 6 条带，顶面严格位于设计标高 0.00，底面位于 -paveT 与箱梁顶面贴合）
    addStripLoft(paveMc, i0, i1, segs, (t) => [-(L0 * (1 - t) + L1 * t) + 0.50, (R0 * (1 - t) + R1 * t) - 0.50], 0.0, -paveT, 6)

    // 中央分隔带（宽 0.50m，高 0.85m 波形/墙式护栏座）
    addStripLoft(medianMc, i0, i1, segs, () => [-0.25, 0.25], 0.85, 0, 1)

    // 左右外侧防撞护栏
    addBarrierLoft(i0, i1, segs, (t) => -(L0 * (1 - t) + L1 * t), -1, isHA)
    addBarrierLoft(i0, i1, segs, (t) => R0 * (1 - t) + R1 * t, 1, isHA)

    // A 匝道桥面铺装与双侧护栏
    if (span.rampA) {
      const ra = span.rampA
      addStripLoft(paveMc, i0, i1, segs, (t) => [
        ra.inner0 * (1 - t) + ra.inner1 * t + 0.50,
        ra.outer0 * (1 - t) + ra.outer1 * t - 0.50,
      ], 0.0, -0.20, 2)
      addBarrierLoft(i0, i1, segs, (t) => ra.inner0 * (1 - t) + ra.inner1 * t, -1, false)
      addBarrierLoft(i0, i1, segs, (t) => ra.outer0 * (1 - t) + ra.outer1 * t, 1, false)
    }

    // 涉铁段防抛网（9#~14# 双侧，以及 1#~9#、14#~17# 靠既有嘉善大桥右侧）
    if (span.antiThrow === 'both') {
      addAntiThrow(i0, i1, (t) => -(L0 * (1 - t) + L1 * t), -1)
      addAntiThrow(i0, i1, (t) => R0 * (1 - t) + R1 * t, 1)
    } else if (span.antiThrow === 'right' || (span.spanNo >= 8 && span.spanNo <= 15)) {
      addAntiThrow(i0, i1, (t) => R0 * (1 - t) + R1 * t, 1)
    }

    // ---- 国标 GB 5768.3 桥面热熔反光交通标线（避让伸缩缝，贴合真实横坡与变宽曲线） ----
    const spanLen = Math.max(1, p1.station - p0.station)
    const tSafe0 = EXPANSION_JOINT_PIERS.has(i0) ? Math.min(0.05, 0.36 / spanLen) : 0
    const tSafe1 = EXPANSION_JOINT_PIERS.has(i1) ? 1 - Math.min(0.05, 0.36 / spanLen) : 1
    const leftEdgeS = (t) => -(L0 * (1 - t) + L1 * t) + 1.18
    const rightEdgeS = (t) => R0 * (1 - t) + R1 * t - 1.18

    // 1) 中央分隔带两侧黄色实边线（宽 0.20m，位于 ±0.75m）
    addMarkingRibbon(markYellowMc, i0, i1, tSafe0, tSafe1, segs, () => -0.75, 0.10)
    addMarkingRibbon(markYellowMc, i0, i1, tSafe0, tSafe1, segs, () => 0.75, 0.10)

    // 2) 左右外侧白色车行道实边线（宽 0.20m，随变宽段平滑顺延）
    addMarkingRibbon(markWhiteMc, i0, i1, tSafe0, tSafe1, segs, leftEdgeS, 0.10)
    addMarkingRibbon(markWhiteMc, i0, i1, tSafe0, tSafe1, segs, rightEdgeS, 0.10)

    // 3) 双向同向车道白色分界虚线（6m 实线段 + 9m 间隔 = 15m 周期，按全局里程连续衔接，变宽段自动展开第 4/5 车道）
    const dashCycle = 15.0
    const dashLen = 6.0
    const firstDashSta = Math.floor(p0.station / dashCycle) * dashCycle
    for (let sta = firstDashSta; sta < p1.station; sta += dashCycle) {
      const aSta = Math.max(p0.station + tSafe0 * spanLen, sta)
      const bSta = Math.min(p0.station + tSafe1 * spanLen, sta + dashLen)
      if (bSta - aSta < 0.8) continue
      const ta = (aSta - p0.station) / spanLen
      const tb = (bSta - p0.station) / spanLen
      const tm = (ta + tb) * 0.5
      const curL = -(leftEdgeS(tm))
      const curR = rightEdgeS(tm)
      // 左侧车行道分界线（标准 3.75m 车道：-4.50, -8.25, 变宽段 -12.00, -15.75, -19.50）
      for (const off of [4.50, 8.25, 12.00, 15.75, 19.50]) {
        if (off <= curL - 2.05) {
          addMarkingRibbon(markWhiteMc, i0, i1, ta, tb, 2, () => -off, 0.075)
        }
        if (off <= curR - 2.05) {
          addMarkingRibbon(markWhiteMc, i0, i1, ta, tb, 2, () => off, 0.075)
        }
      }
    }

    // 4) 第 6 联末跨（span 23，涉铁 16#~17# 墩）A 匝道分流鼻导流斑马区（V 形斜纹 + 导流外框）
    if (span.spanNo === 23) {
      const gT0 = 0.22
      const gT1 = tSafe1
      const goreLeft = (t) => 12.35 + ((t - gT0) / Math.max(0.01, gT1 - gT0)) * 0.45
      const goreRight = (t) => 12.60 + ((t - gT0) / Math.max(0.01, gT1 - gT0)) * 2.25
      addMarkingRibbon(markWhiteMc, i0, i1, gT0, gT1, 4, goreLeft, 0.09)
      addMarkingRibbon(markWhiteMc, i0, i1, gT0, gT1, 4, goreRight, 0.09)
      for (let k = 1; k <= 6; k++) {
        const tf = gT0 + ((gT1 - gT0) * k) / 7
        const ta = Math.max(gT0, tf - 0.032)
        const tb = Math.min(gT1, tf + 0.032)
        const sA = goreLeft(ta) + 0.14
        const sB = goreRight(tb) - 0.14
        if (sB - sA > 0.35) {
          const cA = sampleSpanCenter(i0, i1, ta)
          const cB = sampleSpanCenter(i0, i1, tb)
          const w = 0.22
          const ring0 = [
            [cA.x + cA.ux * sA - cA.tx * w, cA.y + sA * cA.slope + 0.002, cA.z + cA.uz * sA - cA.tz * w],
            [cA.x + cA.ux * sA + cA.tx * w, cA.y + sA * cA.slope + 0.002, cA.z + cA.uz * sA + cA.tz * w],
            [cA.x + cA.ux * sA + cA.tx * w, cA.y + sA * cA.slope + 0.012, cA.z + cA.uz * sA + cA.tz * w],
            [cA.x + cA.ux * sA - cA.tx * w, cA.y + sA * cA.slope + 0.012, cA.z + cA.uz * sA - cA.tz * w],
          ]
          const ring1 = [
            [cB.x + cB.ux * sB - cB.tx * w, cB.y + sB * cB.slope + 0.002, cB.z + cB.uz * sB - cB.tz * w],
            [cB.x + cB.ux * sB + cB.tx * w, cB.y + sB * cB.slope + 0.002, cB.z + cB.uz * sB + cB.tz * w],
            [cB.x + cB.ux * sB + cB.tx * w, cB.y + sB * cB.slope + 0.012, cB.z + cB.uz * sB + cB.tz * w],
            [cB.x + cB.ux * sB - cB.tx * w, cB.y + sB * cB.slope + 0.012, cB.z + cB.uz * sB - cB.tz * w],
          ]
          markWhiteMc.addLoftSolid([ring0, ring1], true, true)
        }
      }
    }

    // 5) 沿里程每隔 ~90m 绘制国标 6m 车道导向箭头（遵循靠右行驶：右侧 +X 正向、左侧 -X 反向）
    if (span.spanNo === 2 || span.spanNo === 5 || span.spanNo === 9 || span.spanNo === 13 || span.spanNo === 17 || span.spanNo === 20 || span.spanNo === 23 || span.spanNo === 25) {
      const midL = -(leftEdgeS(0.5))
      const midR = rightEdgeS(0.5)
      for (const laneMid of [2.625, 6.375, 10.125, 13.875, 17.625]) {
        if (laneMid <= midL - 1.1) {
          addDeckArrow(markWhiteMc, i0, i1, 0.5, spanLen, -laneMid, -1)
        }
        if (laneMid <= midR - 1.1) {
          addDeckArrow(markWhiteMc, i0, i1, 0.5, spanLen, laneMid, 1)
        }
      }
    }

    // 6) A 匝道交通标线（两侧白色实边线 + 中央双车道白色分界虚线 + 导向箭头）
    if (span.rampA) {
      const ra = span.rampA
      const rIn = (t) => ra.inner0 * (1 - t) + ra.inner1 * t + 1.12
      const rOut = (t) => ra.outer0 * (1 - t) + ra.outer1 * t - 1.12
      const rMid = (t) => (rIn(t) + rOut(t)) * 0.5
      addMarkingRibbon(markWhiteMc, i0, i1, tSafe0, tSafe1, segs, rIn, 0.09)
      addMarkingRibbon(markWhiteMc, i0, i1, tSafe0, tSafe1, segs, rOut, 0.09)
      for (let sta = firstDashSta; sta < p1.station; sta += dashCycle) {
        const aSta = Math.max(p0.station + tSafe0 * spanLen, sta)
        const bSta = Math.min(p0.station + tSafe1 * spanLen, sta + dashLen)
        if (bSta - aSta < 0.8) continue
        addMarkingRibbon(markWhiteMc, i0, i1, (aSta - p0.station) / spanLen, (bSta - p0.station) / spanLen, 2, rMid, 0.075)
      }
      if (span.spanNo === 25) {
        const sInMid = rIn(0.5), sOutMid = rOut(0.5), sCen = rMid(0.5)
        addDeckArrow(markWhiteMc, i0, i1, 0.5, spanLen, (sInMid + sCen) * 0.5, 1)
        addDeckArrow(markWhiteMc, i0, i1, 0.5, spanLen, (sCen + sOutMid) * 0.5, 1)
      }
    }
  }

  // 3) 构造贴合真实横坡与斜交角度的 3D 伸缩缝（彻底消除水平伸缩缝在 3% 超高横坡处一端凸起/一端下陷的问题）
  const expJointMc = new MeshCollector()
  function addSlopedExpansionJoint(pierIdx, sLeft, sRight, ejType) {
    const sp = PIERS_SPEC[pierIdx]
    const g = PIER_GEO[pierIdx]
    const [cx, cz] = toWorldXZ(g.center.n, g.center.e)
    const [ux, uz] = dirToWorldXZ(g.transDir.dn, g.transDir.de)
    const [lx, lz] = [uz, -ux] // 垂直伸缩缝线的顺桥向
    const totalW = ejType === '160型' ? 0.42 : 0.24
    const plateW = totalW * 0.34
    const gapW = totalW - plateW * 2
    // 三条带（前齿板 + 中央橡胶止水带 + 后齿板），顶面略高出沥青铺装 6mm，底面嵌入铺装内 14cm
    const bands = [
      { l0: -totalW / 2, l1: -gapW / 2, topOff: 0.006, botOff: -0.14 },
      { l0: -gapW / 2, l1: gapW / 2, topOff: 0.002, botOff: -0.12 },
      { l0: gapW / 2, l1: totalW / 2, topOff: 0.006, botOff: -0.14 },
    ]
    for (const b of bands) {
      const rings = [sLeft, sRight].map((s) => {
        const yDeck = sp.designElev + s * sp.crossSlope
        const px = cx + ux * s
        const pz = cz + uz * s
        return [
          [px + lx * b.l0, yDeck + b.botOff, pz + lz * b.l0],
          [px + lx * b.l1, yDeck + b.botOff, pz + lz * b.l1],
          [px + lx * b.l1, yDeck + b.topOff, pz + lz * b.l1],
          [px + lx * b.l0, yDeck + b.topOff, pz + lz * b.l0],
        ]
      })
      expJointMc.addLoftSolid(rings, true, true)
    }
  }

  for (const [pierIdx, ejType] of EXPANSION_JOINT_PIERS) {
    const sp = PIERS_SPEC[pierIdx]
    // 主线伸缩缝（严格位于左右护栏内侧之间，完全贴合 3%~0%~-3% 横坡）
    addSlopedExpansionJoint(pierIdx, -sp.leftW + 0.52, sp.rightW - 0.52, ejType)
    // 17#、18#、19# 墩 A 匝道同步设置贴坡伸缩缝
    if (pierIdx === 23) addSlopedExpansionJoint(pierIdx, 14.38 + 0.52, 25.10 - 0.52, ejType)
    if (pierIdx === 24) addSlopedExpansionJoint(pierIdx, 14.00 + 0.52, 24.72 - 0.52, ejType)
    if (pierIdx === 25) addSlopedExpansionJoint(pierIdx, 13.835 + 0.52, 24.555 - 0.52, ejType)
  }

  return {
    pavement: paveMc.toCenteredSerialized(),
    parapet: parapetMc.toCenteredSerialized(),
    median: medianMc.toCenteredSerialized(),
    antiThrow: antiThrowMc.toCenteredSerialized(),
    expansionJoints: expJointMc.toCenteredSerialized(),
    markingWhite: markWhiteMc.toCenteredSerialized(),
    markingYellow: markYellowMc.toCenteredSerialized(),
  }
}

// ============================================================================
// 6. 构造 1#墩变更异形左承台 & 9#墩倒角承台 & 周边环境（铁路、航道、晋阳西路）
// ============================================================================

/** 1# 墩 2026 变更异形多边形左承台（S4-3-7-1 p010：9.82m×6.95m 切角六边形，高3.0m） */
function buildPier1LeftCapMesh() {
  const g = PIER_GEO[1]
  const raw = VOL1_PILES[1].left
  // 围绕 3 根 Φ2.0m 桩按 p010 轮廓外扩 1.60m 生成精确六边形承台
  const pts = raw.map((p) => toWorldXZ(p.n, p.e))
  const cx = (pts[0][0] + pts[1][0] + pts[2][0]) / 3
  const cz = (pts[0][1] + pts[1][1] + pts[2][1]) / 3
  // 按 p010 的局部坐标系（沿盖梁轴 ux 和路线前进方向）精确放样六边形顶点
  const [ux, uz] = dirToWorldXZ(g.transDir.dn, g.transDir.de)
  const [tx, tz] = [uz, -ux] // 顺桥向
  // 计算三桩在 (sT, sL) 局部坐标下的范围，向外扩 1.60m 并切角
  let minT = Infinity, maxT = -Infinity, minL = Infinity, maxL = -Infinity
  for (const [x, z] of pts) {
    const dt = (x - cx) * ux + (z - cz) * uz
    const dl = (x - cx) * tx + (z - cz) * tz
    if (dt < minT) minT = dt; if (dt > maxT) maxT = dt
    if (dl < minL) minL = dl; if (dl > maxL) maxL = dl
  }
  const pad = 1.65
  const t0 = minT - pad, t1 = maxT + pad
  const l0 = minL - pad, l1 = maxL + pad
  const cut = 2.2
  const polyLocal = [
    [t0, l0],
    [t1, l0],
    [t1, l1 - cut],
    [t1 - cut, l1],
    [t0 + cut, l1],
    [t0, l1 - cut],
  ]
  const polyXZ = polyLocal.map(([st, sl]) => [cx + ux * st + tx * sl, cz + uz * st + tz * sl])
  const mc = new MeshCollector()
  mc.addExtrudedPolygon(polyXZ, -3.50, -0.50)
  return mc.toCenteredSerialized()
}

/** 9# 墩倒角六边形承台（兴善公路施(桥)-33-04 p171：12.75m×6.25m×2.50m） */
function buildPier9CapMesh() {
  const g = PIER_GEO[15] // 涉铁9#
  const [cx, cz] = toWorldXZ(g.center.n, g.center.e)
  const [ux, uz] = dirToWorldXZ(g.transDir.dn, g.transDir.de)
  const [tx, tz] = [uz, -ux]
  const hw = 12.75 / 2, hd = 6.25 / 2, ch = 1.75
  const polyLocal = [
    [-hw + ch, -hd],
    [hw - ch, -hd],
    [hw, -hd + ch],
    [hw, hd - ch],
    [hw - ch, hd],
    [-hw + ch, hd],
    [-hw, hd - ch],
    [-hw, -hd + ch],
  ]
  const polyXZ = polyLocal.map(([st, sl]) => [cx + ux * st + tx * sl, cz + uz * st + tz * sl])
  const mc = new MeshCollector()
  mc.addExtrudedPolygon(polyXZ, -1.467, 1.033)
  return mc.toCenteredSerialized()
}

/** 根据桥墩桩基里程插值任意里程处路线中心点世界坐标 */
function pointAtStation(station) {
  for (let i = 0; i < PIERS_SPEC.length - 1; i++) {
    const s0 = PIERS_SPEC[i].station
    const s1 = PIERS_SPEC[i + 1].station
    if (station >= s0 && station <= s1) {
      const t = (station - s0) / (s1 - s0)
      return sampleSpanCenter(i, i + 1, t)
    }
  }
  return sampleSpanCenter(0, 1, 0)
}

/** 构造周边环境：三条高精细电气化铁路（枫南市域铁路、沪昆铁路、货运走行线）、嘉善塘航道、晋阳西路 */
function buildContextMeshes() {
  const railBuckets = createRailwayBuckets()

  // 三条铁路精确交叉桩号、夹桥墩位与轨顶高程（见 高(桥)-07-01 p141 与 高(桥)-06-01 p132_R）
  // 关键：9#~14# 桥墩就是专门按平行于三条既有/新建铁路的角度进行斜交布置的！
  // 直接取相邻两侧斜交墩盖梁轴线（transDir）的平均方向作为铁路走向，与施工图平面完全一致且零冲突！
  const railways = [
    { name: '嘉兴至枫南市域铁路', station: 2115.755, pierA: 16, pierB: 17, railTop: 5.08, tracks: 2, trackSpacing: 4.0, len: 180 },
    { name: '沪昆铁路（上/下行）', station: 2144.426, pierA: 17, pierB: 18, railTop: 5.13, tracks: 2, trackSpacing: 4.2, len: 180 },
    { name: '货运走行线', station: 2180.518, pierA: 18, pierB: 19, railTop: 5.30, tracks: 1, trackSpacing: 0, len: 180 },
  ]

  const railLinesForCheck = []
  let totalSleepers = 0
  for (const rw of railways) {
    const c = pointAtStation(rw.station)
    // 取两侧斜交桥墩 transDir 均值方向（严格平行于桥墩斜交角，杜绝与墩柱/承台体积冲突）
    const gA = PIER_GEO[rw.pierA], gB = PIER_GEO[rw.pierB]
    const [ax, az] = dirToWorldXZ(gA.transDir.dn, gA.transDir.de)
    const [bx, bz] = dirToWorldXZ(gB.transDir.dn, gB.transDir.de)
    let dx = ax + bx, dz = az + bz
    const dl = Math.hypot(dx, dz) || 1
    dx /= dl; dz /= dl
    const nx = -dz, nz = dx

    const info = appendDetailedRailway(railBuckets, {
      name: rw.name,
      cx: c.x,
      cz: c.z,
      dx,
      dz,
      nx,
      nz,
      railTop: rw.railTop,
      groundY: 2.4,
      tracks: rw.tracks,
      trackSpacing: rw.trackSpacing,
      len: rw.len,
      mastSpan: 48.0,
      sleeperSpacing: 0.6,
      fastenerZoneHalfLen: 42,
      electrified: true,
      cutSlopeOuter: true,
    })
    totalSleepers += info.sleeperCount
    railLinesForCheck.push({
      ...info,
      tracks: rw.tracks,
      trackSpacing: rw.trackSpacing,
      pierA: rw.pierA,
      pierB: rw.pierB,
    })
  }

  const railParts = {
    slope: railBuckets.slope.toCenteredSerialized(),
    subgrade: railBuckets.subgrade.toCenteredSerialized(),
    ballast: railBuckets.ballast.toCenteredSerialized(),
    sleeper: railBuckets.sleeper.toCenteredSerialized(),
    railSteel: railBuckets.railSteel.toCenteredSerialized(),
    clip: railBuckets.clip.toCenteredSerialized(),
    catenarySteel: railBuckets.catenarySteel.toCenteredSerialized(),
    insulator: railBuckets.insulator.toCenteredSerialized(),
    wire: railBuckets.wire.toCenteredSerialized(),
  }
  const railStats = { ...railwayBucketStats(railBuckets), totalSleepers }

  // 嘉善塘 VII 级航道水体 + 实体护岸挡墙/河床底板（位于涉铁 3#~6# 墩之间，K1+903 ~ K1+965，通航水位 +1.76m）
  const riverMc = new MeshCollector()
  const riverBankMc = new MeshCollector()
  const riverBedMc = new MeshCollector()
  let riverCutout = null
  {
    const c = pointAtStation(1934.0)
    const dx = c.rx, dz = c.rz
    const nx = -dz, nz = dx
    const riverLen = 220.0
    const riverWid = 62.0
    // 1) 水体（-2.50m 河床顶至 +1.76m 通航水位）
    riverMc.addOrientedBox(c.x, -2.50, c.z, dx, dz, riverLen, 4.26, riverWid)
    // 2) 河床防冲底板（-2.88m ~ -2.50m，透水观察时呈现深色河床底，杜绝透穿见空）
    riverBedMc.addOrientedBox(c.x, -2.88, c.z, dx, dz, riverLen + 2.4, 0.38, riverWid + 2.4)
    // 3) 南北两岸重力式混凝土护岸挡墙 + 顶面压顶步道（与沙盘 +2.32m 镂空口完美咬合收口）
    for (const side of [-1, 1]) {
      const wallOff = side * (riverWid * 0.5 + 0.65)
      riverBankMc.addOrientedBox(
        c.x + nx * wallOff,
        -2.88,
        c.z + nz * wallOff,
        dx,
        dz,
        riverLen + 3.2,
        5.32,
        1.50
      )
      const copeOff = side * (riverWid * 0.5 + 1.30)
      riverBankMc.addOrientedBox(
        c.x + nx * copeOff,
        2.28,
        c.z + nz * copeOff,
        dx,
        dz,
        riverLen + 4.0,
        0.22,
        2.60
      )
    }
    // 4) 航道两端沙盘剖切收口端墙 + 压顶（形成完整防漏水下沉式展台河槽）
    for (const endSign of [-1, 1]) {
      const endOff = endSign * (riverLen * 0.5 + 0.65)
      riverBankMc.addOrientedBox(
        c.x + dx * endOff,
        -2.88,
        c.z + dz * endOff,
        dx,
        dz,
        1.50,
        5.32,
        riverWid + 2.8
      )
      const endCopeOff = endSign * (riverLen * 0.5 + 1.05)
      riverBankMc.addOrientedBox(
        c.x + dx * endCopeOff,
        2.28,
        c.z + dz * endCopeOff,
        dx,
        dz,
        2.20,
        0.22,
        riverWid + 4.8
      )
    }
    riverCutout = {
      cx: round4(c.x),
      cz: round4(c.z),
      dx: round4(dx),
      dz: round4(dz),
      halfLen: riverLen * 0.5 + 0.2,
      halfWid: riverWid * 0.5 + 0.4,
    }
  }

  // 晋阳西路（第 1 联 55m 钢混组合梁主跨下方，K1+668，平行于 1#~2# 墩径向，路面标高 +3.50m）
  const roadMc = new MeshCollector()
  const roadMarkWhiteMc = new MeshCollector()
  const roadMarkYellowMc = new MeshCollector()
  let jinyangRoadSpec = null
  {
    const c = pointAtStation(1668.0)
    const g1 = PIER_GEO[1], g2 = PIER_GEO[2]
    const [ax, az] = dirToWorldXZ(g1.transDir.dn, g1.transDir.de)
    const [bx, bz] = dirToWorldXZ(g2.transDir.dn, g2.transDir.de)
    let dx = ax + bx, dz = az + bz
    const dl = Math.hypot(dx, dz) || 1
    dx /= dl; dz /= dl
    const nx = -dz, nz = dx
    jinyangRoadSpec = { cx: c.x, cz: c.z, dx, dz, nx, nz, halfLen: 80, halfRoadW: 13.0 }
    roadMc.addOrientedBox(c.x, 3.10, c.z, dx, dz, 160, 0.40, 26.0)
    // 晋阳西路标线：中央双黄实线 + 两侧白实边线 + 同向车道白虚线
    for (const sOff of [-0.18, 0.18]) {
      roadMarkYellowMc.addOrientedBox(c.x + nx * sOff, 3.502, c.z + nz * sOff, dx, dz, 158, 0.010, 0.15)
    }
    for (const sOff of [-11.6, 11.6]) {
      roadMarkWhiteMc.addOrientedBox(c.x + nx * sOff, 3.502, c.z + nz * sOff, dx, dz, 158, 0.010, 0.18)
    }
    for (const sOff of [-7.7, -3.9, 3.9, 7.7]) {
      for (let along = -72; along <= 70; along += 14) {
        roadMarkWhiteMc.addOrientedBox(
          c.x + dx * along + nx * sOff,
          3.502,
          c.z + dz * along + nz * sOff,
          dx,
          dz,
          6.0,
          0.010,
          0.15
        )
      }
    }
  }

  return {
    railParts,
    railStats,
    river: riverMc.toCenteredSerialized(),
    riverBank: riverBankMc.toCenteredSerialized(),
    riverBed: riverBedMc.toCenteredSerialized(),
    riverCutout,
    road: roadMc.toCenteredSerialized(),
    roadMarkWhite: roadMarkWhiteMc.toCenteredSerialized(),
    roadMarkYellow: roadMarkYellowMc.toCenteredSerialized(),
    jinyangRoadSpec,
    railLinesForCheck,
  }
}

// ============================================================================
// 7. 组装完整 SceneDocument (.esscene v1.0)
// ============================================================================

function buildSceneDocument() {
  const now = Date.now()
  const doc = {
    formatVersion: '1.0',
    meta: {
      id: `scene-xingshan-full-${now.toString(36)}`,
      name: '嘉善兴善公路全桥模型（含2026变更）',
      projectName: '嘉善县兴善公路（晋阳西路—浙苏省界）桥梁工程',
      createdAt: now,
      updatedAt: now,
      author: 'bimvz-bridge-builder',
    },
    settings: {
      unit: 'm',
      gridSize: 20,
      gridDivisions: 60,
      backgroundColor: [0.09, 0.12, 0.16],
      upAxis: 'y',
      defaultMaterialId: 'mat-c40-sub',
      atmosphere: {
        id: 'clear',
        skyTop: [0.08, 0.25, 0.56],
        skyHorizon: [0.58, 0.72, 0.86],
        skyGround: [0.28, 0.29, 0.31],
        sunDir: [0.52, 0.62, 0.58],
        sunColor: [1, 0.96, 0.88],
        sunIntensity: 2.55,
        ambientIntensity: 0.44,
        fog: { color: [0.64, 0.74, 0.85], near: 820, far: 3400 },
        exposure: 1.06,
        technical: false,
        renderMode: 'pbr',
      },
    },
    objects: {},
    rootIds: [],
    materials: {
      'mat-c50-girder': {
        id: 'mat-c50-girder', name: 'C50预应力混凝土（预制主梁）', preset: 'concrete',
        baseColor: [0.75, 0.76, 0.77], roughness: 0.82, metalness: 0.02, opacity: 1, doubleSided: false, textureScale: 4,
      },
      'mat-c50-wetjoint': {
        id: 'mat-c50-wetjoint', name: 'C50现浇湿接缝混凝土（湿接缝·横隔板）', preset: 'concrete',
        baseColor: [0.58, 0.61, 0.65], roughness: 0.87, metalness: 0.02, opacity: 1, doubleSided: false, textureScale: 3,
      },
      'mat-c40-sub': {
        id: 'mat-c40-sub', name: 'C40结构混凝土（盖梁·墩柱）', preset: 'concrete',
        baseColor: [0.64, 0.66, 0.68], roughness: 0.86, metalness: 0.02, opacity: 1, doubleSided: false, textureScale: 4,
      },
      'mat-c30-found': {
        id: 'mat-c30-found', name: 'C30水下混凝土（承台·桩基）', preset: 'concrete',
        baseColor: [0.52, 0.53, 0.51], roughness: 0.90, metalness: 0.01, opacity: 1, doubleSided: false, textureScale: 5,
      },
      'mat-q355-steel': {
        id: 'mat-q355-steel', name: 'Q355C桥梁结构钢（钢板叠合梁）', preset: 'steel',
        baseColor: [0.32, 0.43, 0.55], roughness: 0.30, metalness: 0.82, opacity: 1, doubleSided: false, textureScale: 2,
      },
      'mat-asphalt': {
        id: 'mat-asphalt', name: 'SMA沥青混凝土（桥面铺装）', preset: 'asphalt',
        baseColor: [0.18, 0.19, 0.21], roughness: 0.78, metalness: 0.04, opacity: 1, doubleSided: false, textureScale: 6,
      },
      'mat-parapet': {
        id: 'mat-parapet', name: '防撞护栏混凝土（SA/HA级）', preset: 'concrete',
        baseColor: [0.82, 0.83, 0.84], roughness: 0.78, metalness: 0.02, opacity: 1, doubleSided: false, textureScale: 3,
      },
      'mat-antithrow': {
        id: 'mat-antithrow', name: '涉铁防抛网（热镀锌钢）', preset: 'steel',
        baseColor: [0.64, 0.70, 0.75], roughness: 0.28, metalness: 0.86, opacity: 1, doubleSided: false, textureScale: 1,
      },
      'mat-bearing': {
        id: 'mat-bearing', name: '支座与伸缩缝（钢胶）', preset: 'steel',
        baseColor: [0.15, 0.16, 0.19], roughness: 0.42, metalness: 0.62, opacity: 1, doubleSided: false, textureScale: 1,
      },
      'mat-water': {
        id: 'mat-water', name: '嘉善塘水体', preset: 'glass',
        baseColor: [0.10, 0.34, 0.46], roughness: 0.08, metalness: 0.04, opacity: 0.82, doubleSided: true, textureScale: 8,
      },
      'mat-rail-bed': {
        id: 'mat-rail-bed', name: '铁路道砟路基', preset: 'soil',
        baseColor: [0.38, 0.35, 0.32], roughness: 0.96, metalness: 0.01, opacity: 1, doubleSided: false, textureScale: 8,
      },
      ...REFINED_RAILWAY_MATERIALS,
      ...HUMAN_ENV_MATERIALS,
      'mat-road': {
        id: 'mat-road', name: '晋阳西路现状路面', preset: 'asphalt',
        baseColor: [0.24, 0.25, 0.27], roughness: 0.82, metalness: 0.03, opacity: 1, doubleSided: false, textureScale: 8,
      },
      'mat-marking-white': {
        id: 'mat-marking-white', name: '热熔反光交通标线（白色）', preset: 'custom',
        baseColor: [0.92, 0.93, 0.94], roughness: 0.42, metalness: 0.04, opacity: 1, doubleSided: false, textureScale: 2,
      },
      'mat-marking-yellow': {
        id: 'mat-marking-yellow', name: '热熔反光交通标线（黄色）', preset: 'custom',
        baseColor: [0.96, 0.72, 0.08], roughness: 0.40, metalness: 0.04, opacity: 1, doubleSided: false, textureScale: 2,
      },
    },
    cameras: {},
    lights: {},
    animations: {},
    layers: {
      'layer-piles': { id: 'layer-piles', name: '下部结构·桩基', visible: true, locked: false, order: 1 },
      'layer-pilecaps': { id: 'layer-pilecaps', name: '下部结构·承台', visible: true, locked: false, order: 2 },
      'layer-piers': { id: 'layer-piers', name: '下部结构·墩柱与盖梁', visible: true, locked: false, order: 3 },
      'layer-steel': { id: 'layer-steel', name: '上部结构·钢混组合梁', visible: true, locked: false, order: 4 },
      'layer-boxgirder': { id: 'layer-boxgirder', name: '上部结构·预制小箱梁', visible: true, locked: false, order: 5 },
      'layer-deck': { id: 'layer-deck', name: '桥面系与附属', visible: true, locked: false, order: 6 },
      'layer-context': { id: 'layer-context', name: '周边环境（铁路·航道·道路·人文景观）', visible: true, locked: false, order: 7 },
      'layer-labels': { id: 'layer-labels', name: '墩号与里程标注', visible: true, locked: false, order: 8 },
    },
    importedGeometries: {},
  }

  let seq = 0
  const nextId = (prefix) => `${prefix}-${++seq}`

  function addObject(spec) {
    const id = spec.id ?? nextId(spec.kind)
    const obj = {
      id,
      name: spec.name,
      kind: spec.kind,
      parentId: spec.parentId ?? null,
      children: [],
      transform: {
        position: spec.position ?? [0, 0, 0],
        rotation: spec.rotation ?? [0, 0, 0, 1],
        scale: spec.scale ?? [1, 1, 1],
      },
      visible: spec.visible ?? true,
      locked: spec.locked ?? false,
      ...(spec.component ? { component: spec.component } : {}),
      ...(spec.importedGeometryKey ? { importedGeometryKey: spec.importedGeometryKey } : {}),
      ...(spec.materialId ? { materialId: spec.materialId } : {}),
      ...(spec.cameraId ? { cameraId: spec.cameraId } : {}),
      ...(spec.lightId ? { lightId: spec.lightId } : {}),
      ...(spec.annotation ? { annotation: spec.annotation } : {}),
      ...(spec.layerId ? { layerId: spec.layerId } : {}),
      tags: spec.tags ?? [],
      ...(spec.userData ? { userData: spec.userData } : {}),
    }
    doc.objects[id] = obj
    if (obj.parentId === null) {
      doc.rootIds.push(id)
    } else {
      doc.objects[obj.parentId].children.push(id)
    }
    return id
  }

  function addCustomMesh(name, parentId, layerId, materialId, tags, built, userData) {
    const key = `xingshan:${nextId('geo')}`
    doc.importedGeometries[key] = built.geometry
    return addObject({
      name,
      kind: 'mesh',
      parentId,
      position: built.origin,
      importedGeometryKey: key,
      materialId,
      layerId,
      tags,
      userData,
    })
  }

  // ---- 顶层分组 ----
  const rootBridge = addObject({
    id: 'grp-bridge-root',
    name: '兴善公路全桥（K1+605.345~K2+381.845 · 776.5m）',
    kind: 'group',
    tags: ['全桥'],
    userData: {
      crs: 'CGCS2000_120d47m',
      verticalDatum: '1985国家高程基准',
      originN: ORIGIN_N,
      originE: ORIGIN_E,
      chordVecNE: CHORD_X,
      totalLengthM: 776.5,
      spanCount: 25,
      pierCount: 26,
    },
  })

  const grpVol1 = addObject({ name: '第一合同段·高架1号桥（0#~6#墩 · 225.0m）', kind: 'group', parentId: rootBridge, tags: ['第一合同段'] })
  const grpVol1Sub = addObject({ name: '下部结构（0#~6#墩）', kind: 'group', parentId: grpVol1, tags: ['下部结构'] })
  const grpLink1 = addObject({ name: '第一联·35+55+35m钢板叠合梁', kind: 'group', parentId: grpVol1, tags: ['上部结构', '钢混组合梁'] })
  const grpLink2 = addObject({ name: '第二联·4×25m预应力小箱梁', kind: 'group', parentId: grpVol1, tags: ['上部结构', '小箱梁'] })

  const grpVol2 = addObject({ name: '涉铁段·上跨沪昆铁路立交（涉铁1#~19#墩 · 551.5m）', kind: 'group', parentId: rootBridge, tags: ['涉铁段'] })
  const grpVol2Sub = addObject({ name: '下部结构（涉铁1#~19#墩）', kind: 'group', parentId: grpVol2, tags: ['下部结构'] })
  const grpLinksVol2 = {
    3: addObject({ name: '第三联·2×30+29+30+28.5m小箱梁（跨嘉善塘）', kind: 'group', parentId: grpVol2, tags: ['上部结构', '小箱梁'] }),
    4: addObject({ name: '第四联·27.055+28+27m小箱梁', kind: 'group', parentId: grpVol2, tags: ['上部结构', '小箱梁'] }),
    5: addObject({ name: '第五联·36+4×35m主桥变宽小箱梁（跨铁路）', kind: 'group', parentId: grpVol2, tags: ['上部结构', '主桥', '小箱梁'] }),
    6: addObject({ name: '第六联·29+30+29.945m变宽小箱梁', kind: 'group', parentId: grpVol2, tags: ['上部结构', '小箱梁'] }),
    7: addObject({ name: '第七联·2×28.5m小箱梁（含A匝道分流）', kind: 'group', parentId: grpVol2, tags: ['上部结构', '小箱梁', 'A匝道'] }),
  }

  const grpDeck = addObject({ name: '桥面系与附属设施', kind: 'group', parentId: rootBridge, tags: ['桥面系'] })
  const grpContext = addObject({ name: '周边环境与人文景观（铁路·航道·道路·建筑·绿化）', kind: 'group', parentId: rootBridge, tags: ['周边环境'] })
  const grpLabels = addObject({ name: '墩号与里程核对标注', kind: 'group', parentId: rootBridge, tags: ['标注'] })

  // ==========================================================================
  // 7A. 逐墩构建全部 26 座桥墩（桩基 + 承台 + 墩柱 + 斜坡变高盖梁 + 支座）
  // ==========================================================================
  let totalPiles = 0
  let totalPileCaps = 0
  let totalColumns = 0

  /** 在两根桩上方自动按实际两桩连线方向建矩形倒角承台 */
  function placeTwoPileCap(name, parentId, pA, pB, capW, capL, capH, capBotY, extraData = {}) {
    const [ax, az] = toWorldXZ(pA.n, pA.e)
    const [bx, bz] = toWorldXZ(pB.n, pB.e)
    const mx = (ax + bx) / 2, mz = (az + bz) / 2
    const dx = bx - ax, dz = bz - az
    const dl = Math.hypot(dx, dz) || 1
    // pileCap width 沿局部 X，depth 沿局部 Z；让局部 X 对准两桩连线方向
    const rot = quatFromDirX(dx / dl, dz / dl)
    totalPileCaps++
    return addObject({
      name,
      kind: 'mesh',
      parentId,
      position: [round4(mx), round4(capBotY), round4(mz)],
      rotation: rot,
      component: { kind: 'pileCap', params: { width: capL, height: capH, depth: capW, chamfer: 0.20 } },
      materialId: 'mat-c30-found',
      layerId: 'layer-pilecaps',
      tags: ['下部结构', '承台'],
      userData: extraData,
    })
  }

  function placePile(name, parentId, n, e, dia, len, capBotY, extraData = {}) {
    const [px, pz] = toWorldXZ(n, e)
    const tipY = capBotY - len
    totalPiles++
    return addObject({
      name,
      kind: 'mesh',
      parentId,
      position: [round4(px), round4(tipY), round4(pz)],
      component: { kind: 'pile', params: { diameter: dia, length: len, segments: 12 } },
      materialId: 'mat-c30-found',
      layerId: 'layer-piles',
      tags: ['下部结构', '桩基'],
      userData: { N: n, E: e, diameter: dia, length: len, tipElev: round4(tipY), ...extraData },
    })
  }

  for (let idx = 0; idx < PIERS_SPEC.length; idx++) {
    const sp = PIERS_SPEC[idx]
    const g = PIER_GEO[idx]
    const subParent = sp.section === 'vol1' ? grpVol1Sub : grpVol2Sub
    const pierGrp = addObject({
      name: `${sp.label}（K${Math.floor(sp.station / 1000)}+${(sp.station % 1000).toFixed(3)}）`,
      kind: 'group',
      parentId: subParent,
      tags: ['桥墩', sp.code],
      userData: {
        pierCode: sp.code,
        station: sp.station,
        designElev: sp.designElev,
        crossSlope: sp.crossSlope,
        skewDeg: round4(g.skewDeg),
      },
    })

    const [ux, uz] = dirToWorldXZ(g.transDir.dn, g.transDir.de)
    const capRot = quatFromDirX(ux, uz)

    // 1) 盖梁（真三维斜坡+悬臂变高+防震挡块）
    addCustomMesh(
      `${sp.code}-盖梁`,
      pierGrp,
      'layer-piers',
      'mat-c40-sub',
      ['下部结构', '盖梁', sp.code],
      buildCapBeamMesh(idx),
      { pierCode: sp.code, capLen: sp.capLenL + sp.capLenR, capH: sp.capH, crossSlope: sp.crossSlope }
    )

    // 2) 桩基与承台（按各墩真实图号分别精准构建）
    if (idx === 0) {
      // 0# 墩（一期接顺）
      const capBot = sp.pileCapTop - sp.pileCapH
      for (const p of g.piles) placePile(`${sp.code}-桩-${p.id}`, pierGrp, p.n, p.e, sp.pileDia, sp.pileLen, capBot)
      placeTwoPileCap(`${sp.code}-左承台`, pierGrp, g.piles[0], g.piles[1], 2.90, 7.40, sp.pileCapH, capBot)
      placeTwoPileCap(`${sp.code}-右承台`, pierGrp, g.piles[2], g.piles[3], 2.90, 7.40, sp.pileCapH, capBot)
    } else if (sp.isVol1ChangePier1) {
      // 1# 墩〔2026 变更〕：左异形六边形 3 桩承台 (Φ2.0m×61m) + 右 8.2×3.2×3.0m 2 桩承台 (Φ2.0m×75.5m)
      const capBot = -3.50
      for (const p of g.leftPiles) placePile(`${sp.code}-左桩-${p.id}`, pierGrp, p.n, p.e, 2.0, 61.0, capBot, { change2026: true })
      for (const p of g.rightPiles) placePile(`${sp.code}-右桩-${p.id}`, pierGrp, p.n, p.e, 2.0, 75.5, capBot, { change2026: true })
      addCustomMesh(
        `${sp.code}-左承台（2026变更异形9.82×6.95×3.0m）`,
        pierGrp,
        'layer-pilecaps',
        'mat-c30-found',
        ['下部结构', '承台', '2026变更'],
        buildPier1LeftCapMesh(),
        { change2026: true }
      )
      totalPileCaps++
      placeTwoPileCap(`${sp.code}-右承台（8.2×3.2×3.0m）`, pierGrp, g.rightPiles[0], g.rightPiles[1], 3.20, 8.20, 3.00, capBot, { change2026: true })
    } else if (sp.section === 'vol1') {
      // 第一册 2#~6# 墩
      const capBot = sp.pileCapTop - sp.pileCapH
      const lenL = sp.leftPileLen ?? sp.pileLen
      const lenR = sp.rightPileLen ?? sp.pileLen
      const capW = idx === 2 ? 3.20 : 2.90
      const capL = idx === 2 ? 8.20 : 7.40
      for (const p of g.leftPiles) placePile(`${sp.code}-左桩-${p.id}`, pierGrp, p.n, p.e, sp.pileDia, lenL, capBot)
      for (const p of g.rightPiles) placePile(`${sp.code}-右桩-${p.id}`, pierGrp, p.n, p.e, sp.pileDia, lenR, capBot)
      placeTwoPileCap(`${sp.code}-左承台`, pierGrp, g.leftPiles[0], g.leftPiles[1], capW, capL, sp.pileCapH, capBot)
      placeTwoPileCap(`${sp.code}-右承台`, pierGrp, g.rightPiles[0], g.rightPiles[1], capW, capL, sp.pileCapH, capBot)
    } else if (sp.pierType === 'portal2') {
      // 涉铁 1# 墩：左/右各 8.2×3.2×3.3m 承台 + 2×Φ2.0m×70m 桩
      for (const p of g.piles) placePile(`${sp.code}-桩-${p.id}`, pierGrp, p.n, p.e, 2.0, 70.0, sp.pileCapBot)
      placeTwoPileCap(`${sp.code}-左承台（8.2×3.2×3.3m）`, pierGrp, g.piles[0], g.piles[1], 3.20, 8.20, 3.30, sp.pileCapBot)
      placeTwoPileCap(`${sp.code}-右承台（8.2×3.2×3.3m）`, pierGrp, g.piles[2], g.piles[3], 3.20, 8.20, 3.30, sp.pileCapBot)
    } else if (sp.pierType === 'center2') {
      // 涉铁 2#~8# 墩：中央 10.0×6.25×2.5m 承台 + 6×Φ1.5m 桩
      for (const p of g.piles) placePile(`${sp.code}-桩-${p.id}`, pierGrp, p.n, p.e, 1.5, sp.pileLen, sp.pileCapBot)
      const [mx, mz] = toWorldXZ(g.center.n, g.center.e)
      totalPileCaps++
      addObject({
        name: `${sp.code}-承台（10.0×6.25×2.5m）`,
        kind: 'mesh',
        parentId: pierGrp,
        position: [round4(mx), round4(sp.pileCapBot), round4(mz)],
        rotation: capRot,
        component: { kind: 'pileCap', params: { width: 10.0, height: 2.50, depth: 6.25, chamfer: 0.25 } },
        materialId: 'mat-c30-found',
        layerId: 'layer-pilecaps',
        tags: ['下部结构', '承台'],
      })
    } else if (sp.pierType === 'skew9') {
      // 涉铁 9# 墩：斜交 12.75×6.25×2.5m 倒角承台 + 6×Φ1.5m×71m 桩
      for (const p of g.piles) placePile(`${sp.code}-桩-${p.id}`, pierGrp, p.n, p.e, 1.5, 71.0, sp.pileCapBot)
      addCustomMesh(
        `${sp.code}-斜交承台（12.75×6.25×2.5m）`,
        pierGrp,
        'layer-pilecaps',
        'mat-c30-found',
        ['下部结构', '承台'],
        buildPier9CapMesh()
      )
      totalPileCaps++
    } else if (sp.pierType === 'portal4') {
      // 涉铁 10#~17# 墩：左2桩承台 + 中6桩承台(10.0×6.25×2.5m) + 右2桩承台 = 10桩
      const leftH = sp.leftCapBig ? sp.leftCapH : 2.50
      const leftBot = sp.pileCapTop - leftH
      const leftDia = sp.leftCapBig ? sp.leftPileDia : 1.5
      const leftLen = sp.leftCapBig ? sp.leftPileLen : (sp.sidePileLenL ?? sp.pileLen)

      const rightH = sp.rightCapBig ? sp.rightCapH : 2.50
      const rightBot = sp.pileCapTop - rightH
      const rightDia = sp.rightCapBig ? sp.rightPileDia : 1.5
      const rightLen = sp.rightCapBig ? sp.rightPileLen : (sp.sidePileLenR ?? sp.pileLen)

      // 左2桩 + 左承台
      for (const p of g.piles.slice(0, 2)) placePile(`${sp.code}-左桩-${p.id}`, pierGrp, p.n, p.e, leftDia, leftLen, leftBot)
      placeTwoPileCap(
        `${sp.code}-左承台`,
        pierGrp,
        g.piles[0],
        g.piles[1],
        sp.leftCapBig ? 3.20 : 2.50,
        sp.leftCapBig ? 8.20 : 6.25,
        leftH,
        leftBot
      )

      // 中6桩 + 中承台 (10.0×6.25×2.5m)
      const midPiles = g.piles.slice(2, 8)
      for (const p of midPiles) placePile(`${sp.code}-中桩-${p.id}`, pierGrp, p.n, p.e, 1.5, sp.pileLen, sp.pileCapBot)
      const midC = avgPts(midPiles)
      const [mcx, mcz] = toWorldXZ(midC.n, midC.e)
      // 中承台朝向沿中承台内第1列到第3列的方向（斜交段中承台顺路线/斜交角以实际桩位连线为准）
      const mColL = avgPts([midPiles[0], midPiles[1]])
      const mColR = avgPts([midPiles[4], midPiles[5]])
      const [mdx, mdz] = dirToWorldXZ(mColR.n - mColL.n, mColR.e - mColL.e)
      const mdl = Math.hypot(mdx, mdz) || 1
      totalPileCaps++
      addObject({
        name: `${sp.code}-中承台（10.0×6.25×2.5m）`,
        kind: 'mesh',
        parentId: pierGrp,
        position: [round4(mcx), round4(sp.pileCapBot), round4(mcz)],
        rotation: quatFromDirX(mdx / mdl, mdz / mdl),
        component: { kind: 'pileCap', params: { width: 10.0, height: 2.50, depth: 6.25, chamfer: 0.25 } },
        materialId: 'mat-c30-found',
        layerId: 'layer-pilecaps',
        tags: ['下部结构', '承台'],
      })

      // 右2桩 + 右承台
      for (const p of g.piles.slice(8, 10)) placePile(`${sp.code}-右桩-${p.id}`, pierGrp, p.n, p.e, rightDia, rightLen, rightBot)
      placeTwoPileCap(
        `${sp.code}-右承台`,
        pierGrp,
        g.piles[8],
        g.piles[9],
        sp.rightCapBig ? 3.20 : 2.50,
        sp.rightCapBig ? 8.20 : 6.25,
        rightH,
        rightBot
      )
    } else if (sp.pierType === 'portal3_left') {
      // 涉铁 18# 墩：左2桩承台 + 中6桩承台 = 8桩
      for (const p of g.piles.slice(0, 2)) placePile(`${sp.code}-左桩-${p.id}`, pierGrp, p.n, p.e, 1.5, sp.sidePileLenL, sp.pileCapBot)
      placeTwoPileCap(`${sp.code}-左承台（6.25×2.5×2.5m）`, pierGrp, g.piles[0], g.piles[1], 2.50, 6.25, 2.50, sp.pileCapBot)
      const midPiles = g.piles.slice(2, 8)
      for (const p of midPiles) placePile(`${sp.code}-中桩-${p.id}`, pierGrp, p.n, p.e, 1.5, sp.pileLen, sp.pileCapBot)
      const midC = avgPts(midPiles)
      const [mcx, mcz] = toWorldXZ(midC.n, midC.e)
      totalPileCaps++
      addObject({
        name: `${sp.code}-中承台（10.0×6.25×2.5m）`,
        kind: 'mesh',
        parentId: pierGrp,
        position: [round4(mcx), round4(sp.pileCapBot), round4(mcz)],
        rotation: capRot,
        component: { kind: 'pileCap', params: { width: 10.0, height: 2.50, depth: 6.25, chamfer: 0.25 } },
        materialId: 'mat-c30-found',
        layerId: 'layer-pilecaps',
        tags: ['下部结构', '承台'],
      })
    } else if (sp.pierType === 'pier19_2026') {
      // 涉铁 19# 墩〔2026-09 变更〕：
      // 左承台 8.2×3.2×3.3m (2×Φ2.0m×73m) + 中承台 13.2×3.2×3.3m (3×Φ2.0m×80m, 桥-64) + 右承台 6.25×2.5×2.5m (2×Φ1.5m×51m)
      const c19 = sp.pier19Change
      // 左2桩 + 左承台
      for (const p of g.piles.slice(0, 2)) placePile(`${sp.code}-左桩-${p.id}`, pierGrp, p.n, p.e, c19.left.pileDia, c19.left.pileLen, c19.left.bot, { change2026: true })
      placeTwoPileCap(`${sp.code}-左承台（8.2×3.2×3.3m）`, pierGrp, g.piles[0], g.piles[1], c19.left.wid, c19.left.len, c19.left.h, c19.left.bot, { change2026: true })
      // 中3桩 + 中承台 (13.2×3.2×3.3m)
      for (const p of g.piles.slice(2, 5)) placePile(`${sp.code}-中桩-${p.id}（2026变更）`, pierGrp, p.n, p.e, c19.mid.pileDia, c19.mid.pileLen, c19.mid.bot, { change2026: true })
      placeTwoPileCap(`${sp.code}-中承台（2026变更13.2×3.2×3.3m）`, pierGrp, g.piles[2], g.piles[4], c19.mid.wid, c19.mid.len, c19.mid.h, c19.mid.bot, { change2026: true })
      // 右2桩 + 右承台
      for (const p of g.piles.slice(5, 7)) placePile(`${sp.code}-右桩-${p.id}`, pierGrp, p.n, p.e, c19.right.pileDia, c19.right.pileLen, c19.right.bot, { change2026: true })
      placeTwoPileCap(`${sp.code}-右承台（6.25×2.5×2.5m）`, pierGrp, g.piles[5], g.piles[6], c19.right.wid, c19.right.len, c19.right.h, c19.right.bot, { change2026: true })
    }

    // 3) 墩柱（精确连接承台顶至盖梁底）
    for (let ci = 0; ci < sp.cols.length; ci++) {
      const col = sp.cols[ci]
      let colBaseY = sp.pileCapTop
      if (sp.pierType === 'pier19_2026') {
        colBaseY = ci === 0 ? sp.pier19Change.left.top : ci === 1 ? sp.pier19Change.mid.top : sp.pier19Change.right.top
      }
      const capBotAtCol = sp.capTopCenter + col.offset * sp.crossSlope - sp.capH
      const colH = Math.max(1.0, capBotAtCol - colBaseY)
      const [px, , pz] = pierPointWorld(idx, col.offset, colBaseY)
      totalColumns++
      addObject({
        name: `${sp.code}-墩柱${ci + 1}`,
        kind: 'mesh',
        parentId: pierGrp,
        position: [round4(px), round4(colBaseY), round4(pz)],
        rotation: capRot,
        component: { kind: 'column', params: { width: col.wT, height: round4(colH), depth: col.wL } },
        materialId: 'mat-c40-sub',
        layerId: 'layer-piers',
        tags: ['下部结构', '墩柱', sp.code],
      })
    }

    // 4) 支座与垫石（单一真相源：严格按相连各跨 computeSpanBearingSeats 落位，
    //    每座支座中心精确对准正上方箱梁/钢板梁底板中心，高度严格衔接盖梁顶至梁底！）
    const [uxB, uzB] = dirToWorldXZ(g.transDir.dn, g.transDir.de)
    // 垂直盖梁轴指向大里程侧的单位向量（使支座沿盖梁顶顺桥向正确偏移 ±0.42m）
    let [lxB, lzB] = [uzB, -uxB]
    const [rtX, rtZ] = dirToWorldXZ(g.routeTan.dn, g.routeTan.de)
    if (lxB * rtX + lzB * rtZ < 0) { lxB = -lxB; lzB = -lzB }
    const [pierCx, pierCz] = toWorldXZ(g.center.n, g.center.e)

    const backSpan = SPANS_SPEC.find((s) => s.to === idx)
    const frontSpan = SPANS_SPEC.find((s) => s.from === idx)
    const placePierBearingsForSpan = (span, isFront) => {
      if (!span) return
      const seats = computeSpanBearingSeats(span)
      const allSeats = [...seats.main, ...seats.rampA]
      // 钢板梁在中间连续墩（1#、2#）为单排球型支座；小箱梁在每个墩为双排支座（小里程侧 -0.42m、大里程侧 +0.42m）
      if (span.type === 'steelComposite' && !isFront && frontSpan?.type === 'steelComposite') return
      const sLong =
        span.type === 'steelComposite'
          ? (idx === 0 ? 0.40 : idx === 3 ? -0.40 : 0)
          : (isFront ? 0.42 : -0.42)
      const girderDrop = span.type === 'steelComposite' ? 2.85 : 0.20 + span.h
      const sideTag = isFront ? '大里程' : '小里程'
      for (let bi = 0; bi < allSeats.length; bi++) {
        const seat = allSeats[bi]
        const s = isFront ? seat.s0 : seat.s1
        const capTopY = sp.capTopCenter + s * sp.crossSlope
        const girderBotY = sp.designElev + s * sp.crossSlope - girderDrop
        // 3# 过渡墩小里程侧为 2.4m 钢板梁（比小箱梁深 1.05m），该侧梁底标高低于盖梁顶，仅放置支座垫板示意
        const hTotal = girderBotY - capTopY
        if (hTotal < 0.08) continue
        const bx = pierCx + uxB * s + lxB * sLong
        const bz = pierCz + uzB * s + lzB * sLong
        addObject({
          name: `${sp.code}-${sideTag}支座${bi + 1}`,
          kind: 'mesh',
          parentId: pierGrp,
          position: [round4(bx), round4(capTopY), round4(bz)],
          rotation: capRot,
          component: { kind: 'bearing', params: { width: 0.56, height: round4(hTotal), depth: 0.64 } },
          materialId: 'mat-bearing',
          layerId: 'layer-piers',
          tags: ['支座', sp.code],
        })
      }
    }
    placePierBearingsForSpan(backSpan, false)
    placePierBearingsForSpan(frontSpan, true)

    // 5) 墩顶三维核对标注
    const [lx, , lz] = pierPointWorld(idx, 0, sp.designElev)
    addObject({
      name: `标注 · ${sp.code}`,
      kind: 'annotation',
      parentId: grpLabels,
      annotation: {
        type: 'text',
        text: `${sp.code}  K${Math.floor(sp.station / 1000)}+${(sp.station % 1000).toFixed(1)}  H=${sp.designElev.toFixed(2)}m`,
        from: [round4(lx), round4(sp.designElev + 4.5), round4(lz)],
        size: 0.65,
      },
      layerId: 'layer-labels',
      tags: ['标注', sp.code],
    })
  }

  // ==========================================================================
  // 7B. 逐跨构建全部 25 跨上部结构（第 1 联钢混组合梁 + 第 2~7 联预制小箱梁）
  // ==========================================================================
  for (const span of SPANS_SPEC) {
    const fromCode = PIERS_SPEC[span.from].code
    const toCode = PIERS_SPEC[span.to].code
    const parentGrp = span.link === 1 ? grpLink1 : span.link === 2 ? grpLink2 : grpLinksVol2[span.link]

    if (span.type === 'steelComposite') {
      const { steel, slab } = buildSteelCompositeSpanMeshes(span)
      addCustomMesh(
        `第${span.spanNo}跨（${fromCode}~${toCode} · ${span.designLen}m）钢板主梁与横梁`,
        parentGrp,
        'layer-steel',
        'mat-q355-steel',
        ['上部结构', '钢板梁', `第${span.link}联`],
        steel,
        { spanNo: span.spanNo, designLen: span.designLen, girders: span.girders }
      )
      addCustomMesh(
        `第${span.spanNo}跨（${fromCode}~${toCode} · ${span.designLen}m）35cm混凝土桥面板`,
        parentGrp,
        'layer-steel',
        'mat-c50-girder',
        ['上部结构', '桥面板', `第${span.link}联`],
        slab,
        { spanNo: span.spanNo, thickness: 0.35 }
      )
    } else {
      const boxBuilt = buildBoxGirderSpanMesh(span, span.designLen >= 34 ? 7 : 5)
      const labelExtra = span.rampA ? ` + A匝道4片` : ''
      addCustomMesh(
        `第${span.spanNo}跨（${fromCode}~${toCode} · ${span.designLen}m · ${span.girders}片${span.h}m高预制小箱梁${labelExtra}）`,
        parentGrp,
        'layer-boxgirder',
        'mat-c50-girder',
        ['上部结构', '小箱梁', `第${span.link}联`],
        boxBuilt.girders,
        { spanNo: span.spanNo, designLen: span.designLen, girders: span.girders, girderHeight: span.h }
      )
      if (boxBuilt.wetJoints && boxBuilt.wetJoints.geometry && boxBuilt.wetJoints.geometry.indices.length > 0) {
        addCustomMesh(
          `第${span.spanNo}跨（${fromCode}~${toCode}）现浇湿接缝与横隔板`,
          parentGrp,
          'layer-boxgirder',
          'mat-c50-wetjoint',
          ['上部结构', '湿接缝', '横隔板', `第${span.link}联`],
          boxBuilt.wetJoints,
          { spanNo: span.spanNo, wetJointCount: (span.girders - 1) + (span.rampA ? span.rampA.girders - 1 : 0) }
        )
      }
    }
  }

  // ==========================================================================
  // 7C. 桥面系与附属设施（铺装、护栏、中分带、贴坡伸缩缝、防抛网）
  // ==========================================================================
  const deckParts = buildDeckAndAppurtenances()
  addCustomMesh('全桥桥面沥青铺装层（含变宽段及A匝道）', grpDeck, 'layer-deck', 'mat-asphalt', ['桥面系', '铺装'], deckParts.pavement)
  addCustomMesh('全桥两侧SA/HA级墙式防撞护栏', grpDeck, 'layer-deck', 'mat-parapet', ['桥面系', '护栏'], deckParts.parapet)
  addCustomMesh('全桥中央分隔带护栏', grpDeck, 'layer-deck', 'mat-parapet', ['桥面系', '中分带'], deckParts.median)
  addCustomMesh('全桥联端160/80型伸缩缝（贴合真实横坡与斜交角）', grpDeck, 'layer-deck', 'mat-bearing', ['桥面系', '伸缩缝'], deckParts.expansionJoints)
  addCustomMesh('涉铁段跨铁路及临桥防抛网', grpDeck, 'layer-deck', 'mat-antithrow', ['桥面系', '防抛网'], deckParts.antiThrow)
  addCustomMesh('全桥及A匝道白色反光交通标线（边线·虚线·导流区·箭头）', grpDeck, 'layer-deck', 'mat-marking-white', ['桥面系', '标线'], deckParts.markingWhite)
  addCustomMesh('全桥中央分隔带双侧黄色实边线', grpDeck, 'layer-deck', 'mat-marking-yellow', ['桥面系', '标线'], deckParts.markingYellow)

  // ==========================================================================
  // 7D. 周边环境参照（三条高精细电气化铁路、嘉善塘航道、晋阳西路）+ 全线净距与净空自检
  // ==========================================================================
  const ctxParts = buildContextMeshes()
  const grpRailways = addObject({
    name: '跨铁区段三条电气化铁路（枫南市域·沪昆双线·货运走行线）',
    kind: 'group',
    parentId: grpContext,
    tags: ['环境', '铁路'],
  })
  addCustomMesh('跨铁区段铁路 · 1:1.5拱形骨架生态护坡与路堑收口', grpRailways, 'layer-context', 'mat-rail-slope', ['环境', '铁路', '护坡', '边坡'], ctxParts.railParts.slope)
  addCustomMesh('跨铁区段铁路 · 路基基床、电缆槽盖板、排水侧沟与支柱基础', grpRailways, 'layer-context', 'mat-rail-subgrade', ['环境', '铁路', '路基'], ctxParts.railParts.subgrade)
  addCustomMesh('跨铁区段铁路 · 1:1.75特级花岗岩碎石道砟道床', grpRailways, 'layer-context', 'mat-rail-ballast', ['环境', '铁路', '道砟'], ctxParts.railParts.ballast)
  addCustomMesh(`跨铁区段铁路 · III型预应力混凝土轨枕（0.60m间距·${ctxParts.railStats.totalSleepers}根）`, grpRailways, 'layer-context', 'mat-rail-sleeper', ['环境', '铁路', '轨枕'], ctxParts.railParts.sleeper)
  addCustomMesh('跨铁区段钢轨（60kg/m工字断面·1.435m准轨）', grpRailways, 'layer-context', 'mat-rail-steel', ['环境', '铁路', '钢轨'], ctxParts.railParts.railSteel)
  addCustomMesh('跨铁区段铁路 · 钢轨弹条扣件与垫板', grpRailways, 'layer-context', 'mat-rail-clip', ['环境', '铁路', '扣件'], ctxParts.railParts.clip)
  addCustomMesh('跨铁区段铁路 · 25kV接触网H型镀锌钢柱与双腕臂支持装置', grpRailways, 'layer-context', 'mat-catenary-steel', ['环境', '铁路', '接触网'], ctxParts.railParts.catenarySteel)
  addCustomMesh('跨铁区段铁路 · 接触网棒式陶瓷绝缘子串', grpRailways, 'layer-context', 'mat-catenary-insulator', ['环境', '铁路', '接触网', '绝缘子'], ctxParts.railParts.insulator)
  addCustomMesh('跨铁区段铁路 · 接触线(5.85m)+抛物线承力索+吊弦+回流线', grpRailways, 'layer-context', 'mat-catenary-wire', ['环境', '铁路', '接触网', '导线'], ctxParts.railParts.wire)

  addCustomMesh('嘉善塘 VII 级航道水体（通航水位 +1.76m）', grpContext, 'layer-context', 'mat-water', ['环境', '航道'], ctxParts.river)
  addCustomMesh('嘉善塘航道重力式护岸挡墙与压顶步道', grpContext, 'layer-context', 'mat-c40-sub', ['环境', '航道', '护岸'], ctxParts.riverBank)
  addCustomMesh('嘉善塘航道河床底板（-2.50m）', grpContext, 'layer-context', 'mat-c30-found', ['环境', '航道', '河床'], ctxParts.riverBed)
  addCustomMesh('晋阳西路现状路面（第1联55m跨下方）', grpContext, 'layer-context', 'mat-road', ['环境', '道路'], ctxParts.road)
  addCustomMesh('晋阳西路白色车道标线', grpContext, 'layer-context', 'mat-marking-white', ['环境', '道路', '标线'], ctxParts.roadMarkWhite)
  addCustomMesh('晋阳西路中央双黄实线', grpContext, 'layer-context', 'mat-marking-yellow', ['环境', '道路', '标线'], ctxParts.roadMarkYellow)

  // ==========================================================================
  // 7D-2. 周边人文环境精细建模（人行道与慢行系统·江南民居/商住/厂房·多树种绿化·市政与滨水设施）
  // ==========================================================================
  const pierGuards = PIERS_SPEC.map((sp, idx) => {
    const [x, z] = toWorldXZ(PIER_GEO[idx].center.n, PIER_GEO[idx].center.e)
    const halfW = Math.max(13.5, (sp.capLen ?? 25.8) * 0.5 + 1.8)
    return {
      x,
      z,
      capRadius: 5.5,
      deckHalfW: halfW,
      deckBotY: sp.designElev - 2.6,
    }
  })
  // 补充每一个实际落位的承台/墩柱包围圆，保障超宽多柱墩（如涉铁10#~19#）边柱零碰撞
  const pierObstacles = [...pierGuards]
  for (const o of Object.values(doc.objects)) {
    if (o.layerId !== 'layer-piers' && o.layerId !== 'layer-pilecaps') continue
    if (!o.tags?.includes('墩柱') && !o.tags?.includes('承台')) continue
    const [px, , pz] = o.transform.position
    pierObstacles.push({
      x: px,
      z: pz,
      capRadius: o.tags?.includes('承台') ? 4.8 : 2.2,
    })
  }
  const humanEnv = buildHumanEnvironment({
    groundY: 2.4,
    piers: pierGuards,
    pierObstacles,
    railways: ctxParts.railLinesForCheck.map((rw) => ({
      cx: rw.cx,
      cz: rw.cz,
      dx: rw.dx,
      dz: rw.dz,
      nx: rw.nx,
      nz: rw.nz,
      halfFullOuterW: rw.halfFullOuterW,
      halfLen: 92,
    })),
    river: ctxParts.riverCutout,
    jinyangRoad: ctxParts.jinyangRoadSpec,
  })

  const grpHumanRoads = addObject({
    name: '市政道路、人行道与滨水慢行步道',
    kind: 'group',
    parentId: grpContext,
    tags: ['环境', '人文环境', '道路', '人行道'],
  })
  const grpHumanBuildings = addObject({
    name: '沿线建筑群落（商住综合楼·江南水乡民居·现代产业园）',
    kind: 'group',
    parentId: grpContext,
    tags: ['环境', '人文环境', '建筑'],
  })
  const grpHumanTrees = addObject({
    name: '生态绿化与多树种乔灌木（香樟·垂柳·水杉·银杏）',
    kind: 'group',
    parentId: grpContext,
    tags: ['环境', '人文环境', '绿化', '树木'],
  })
  const grpHumanFurniture = addObject({
    name: '市政设施与滨水人文（路灯·公交亭·观景亭·栏杆·驳船）',
    kind: 'group',
    parentId: grpContext,
    tags: ['环境', '人文环境', '市政设施'],
  })

  const addEnvPart = (key, name, parentId, matId, extraTags) => {
    const built = humanEnv.parts[key]
    if (!built) return
    addCustomMesh(name, parentId, 'layer-context', matId, ['环境', '人文环境', 'context', ...extraTags], built)
  }

  // 1) 道路与人行道系统
  addEnvPart('asphalt', '周边地面辅道、村道与园区沥青路面', grpHumanRoads, 'mat-env-asphalt', ['道路'])
  addEnvPart('bikeLane', '晋阳西路两侧红褐透水非机动车道', grpHumanRoads, 'mat-env-bikelane', ['道路', '非机动车道'])
  addEnvPart('sidewalk', '全线花岗岩透水砖人行道系统', grpHumanRoads, 'mat-env-sidewalk', ['道路', '人行道'])
  addEnvPart('curb', '花岗岩路缘石与行道树池石框', grpHumanRoads, 'mat-env-curb', ['道路', '人行道'])
  addEnvPart('tactile', '人行道黄色无障碍盲道引导带', grpHumanRoads, 'mat-env-tactile', ['道路', '人行道', '标线'])
  addEnvPart('markingWhite', '晋阳西路斑马线、停止线与园区停车标线', grpHumanRoads, 'mat-marking-white', ['道路', '标线'])
  addEnvPart('markingYellow', '周边地面辅道中央黄色虚标线', grpHumanRoads, 'mat-marking-yellow', ['道路', '标线'])
  addEnvPart('plazaStone', '滨水亲水青石步道、观景广场与建筑院坪', grpHumanRoads, 'mat-env-plaza-stone', ['广场', '步道'])
  addEnvPart('woodDeck', '滨水防腐木栈道码头、廊凳与木栏扶手', grpHumanFurniture, 'mat-env-wood-deck', ['滨水', '木栈道'])

  // 2) 沿线建筑群落
  addEnvPart('wallWhite', '江南粉墙民居与社区白灰外立面', grpHumanBuildings, 'mat-env-wall-white', ['建筑', '民居'])
  addEnvPart('wallWarm', '现代商住综合楼暖米色真石漆外墙', grpHumanBuildings, 'mat-env-wall-warm', ['建筑', '商住'])
  addEnvPart('wallPlinth', '建筑石材防潮勒脚、路基收口与阳台挑板', grpHumanBuildings, 'mat-env-wall-plinth', ['建筑'])
  addEnvPart('wallFactory', '东段现代产业园轻钢厂房与办公楼外墙', grpHumanBuildings, 'mat-env-wall-factory', ['建筑', '厂房'])
  addEnvPart('accentBlue', '园区厂房湖蓝檐口饰带、商铺招牌与雨棚', grpHumanBuildings, 'mat-env-accent-blue', ['建筑'])
  addEnvPart('roofTile', '江南黛瓦坡屋顶、马头墙瓦檐与观景亭攒尖顶', grpHumanBuildings, 'mat-env-roof-tile', ['建筑', '屋顶'])
  addEnvPart('roofTerracotta', '现代多层社区红陶坡屋顶瓦面', grpHumanBuildings, 'mat-env-roof-terracotta', ['建筑', '屋顶'])
  addEnvPart('roofMetal', '轻钢厂房金属双坡屋面、采光气楼与驳船舱盖', grpHumanBuildings, 'mat-env-roof-metal', ['建筑', '屋顶'])
  addEnvPart('windowGlass', '沿线建筑反光门窗、商业橱窗、幕墙与候车亭玻璃', grpHumanBuildings, 'mat-env-window-glass', ['建筑', '玻璃'])
  addEnvPart('trimDark', '建筑铝合金窗框、阳台护栏、卷帘门与信号灯箱', grpHumanBuildings, 'mat-env-trim-dark', ['建筑'])
  addEnvPart('woodDoor', '江南观景亭红木立柱与民居入户大门', grpHumanBuildings, 'mat-env-wood-door', ['建筑', '观景亭'])

  // 3) 生态绿化与多树种乔灌木
  addEnvPart('lawn', '道路绿化隔离带、桥下生态绿廊与滨水草坪', grpHumanTrees, 'mat-env-lawn', ['绿化', '草皮', '护坡'])
  addEnvPart('hedge', '市政道路隔离带与桥下修剪灌木绿篱', grpHumanTrees, 'mat-env-hedge', ['绿化', '灌木', '护坡'])
  addEnvPart('bark', `沿线乔木树干与一级主枝（共 ${humanEnv.stats.treeCount} 株）`, grpHumanTrees, 'mat-env-bark', ['绿化', '树木', '护坡'])
  addEnvPart('foliageCamphor', '香樟常绿乔木多瓣阔叶树冠', grpHumanTrees, 'mat-env-foliage-camphor', ['绿化', '树木', '护坡'])
  addEnvPart('foliageWillow', '滨水垂柳与生态防护林水杉树冠', grpHumanTrees, 'mat-env-foliage-willow', ['绿化', '树木', '护坡'])
  addEnvPart('foliageAccent', '银杏与暖秋点景乔木金橄榄树冠', grpHumanTrees, 'mat-env-foliage-accent', ['绿化', '树木', '护坡'])

  // 4) 市政设施与内河驳船
  addEnvPart('lampPole', '市政路灯杆、交通信号悬臂杆、滨水与铁路防护栏杆', grpHumanFurniture, 'mat-env-lamp-pole', ['市政', '路灯', '栏杆'])
  addEnvPart('lampGlow', '路灯暖白发光灯具、庭院草坪灯与公交站灯箱', grpHumanFurniture, 'mat-env-lamp-glow', ['市政', '路灯', '标线'])
  addEnvPart('bargeHull', `嘉善塘航道内河货运驳船（${humanEnv.stats.bargeCount} 艘）`, grpHumanFurniture, 'mat-env-barge-hull', ['航道', '驳船'])

  console.log('\n=== 周边人文环境精细建模统计 ===')
  console.log(
    `  合批三角面总数: ${humanEnv.stats.totalTriangles} tris（${humanEnv.stats.drawCalls} 个 draw calls）| 建筑 ${humanEnv.stats.buildingCount} 座 | 乔木 ${humanEnv.stats.treeCount} 株 | 内河驳船 ${humanEnv.stats.bargeCount} 艘 | 自动避让剔除 ${humanEnv.stats.rejectedByGuard} 处潜在冲突`
  )

  // 铁路（含 1:1.5 护坡/排水沟外缘及接触网 H 型钢柱）与全部桥墩墩柱/承台净距自动校验 + 工程概况涉铁净距明细表
  console.log('\n=== 三条精细电气化铁路净距与跨桥净空自检 ===')
  console.log(`  铁路合批三角面总数: ${ctxParts.railStats.totalTriangles} tris（9 个 draw calls，共 ${ctxParts.railStats.totalSleepers} 根 III 型轨枕）`)
  const pierRailRows = []
  const pierClearanceBest = new Map()
  for (const rw of ctxParts.railLinesForCheck) {
    let minCenterDist = Infinity
    let minOuterClear = Infinity
    let minMastClear = Infinity
    let nearestObj = ''
    const mastAbsT = rw.halfBedW - 0.24
    const mastSides = rw.tracks === 2 ? [-1, 1] : [1]
    for (const o of Object.values(doc.objects)) {
      if (o.layerId !== 'layer-piers' && o.layerId !== 'layer-pilecaps') continue
      if (!o.tags?.includes('墩柱') && !o.tags?.includes('承台')) continue
      const [px, , pz] = o.transform.position
      const perp = Math.abs((px - rw.cx) * rw.nx + (pz - rw.cz) * rw.nz)
      const halfObj = o.tags?.includes('承台') ? 3.2 : 1.1
      const clearToCenter = perp
      const clearToBedEdge = perp - rw.halfBedW - halfObj
      const clearToOuterEdge = perp - rw.halfFullOuterW - halfObj
      if (clearToOuterEdge < minOuterClear) minOuterClear = clearToOuterEdge
      if (clearToCenter < minCenterDist) {
        minCenterDist = clearToCenter
        nearestObj = `${o.name} (中心距=${clearToCenter.toFixed(2)}m, 路肩边净距=${clearToBedEdge.toFixed(2)}m, 坡脚排水沟外净距=${clearToOuterEdge.toFixed(2)}m)`
      }
      if (clearToBedEdge < 0.5) {
        throw new Error(`铁路路基体积冲突！${rw.name} 与 ${o.name} 路基边净距仅 ${clearToBedEdge.toFixed(2)}m`)
      }
      if (clearToOuterEdge < 0.15) {
        throw new Error(`铁路护坡排水沟与桥墩冲突！${rw.name} 与 ${o.name} 外缘净距仅 ${clearToOuterEdge.toFixed(2)}m`)
      }
      for (const ms of rw.mastPositions) {
        for (const side of mastSides) {
          const mx = rw.cx + rw.dx * ms + rw.nx * (side * mastAbsT)
          const mz = rw.cz + rw.dz * ms + rw.nz * (side * mastAbsT)
          const d = Math.hypot(px - mx, pz - mz) - halfObj - 0.4
          if (d < minMastClear) minMastClear = d
        }
      }
      const mCode = o.name.match(/^(涉铁\d+#|\d+#)/)
      if (mCode && clearToBedEdge < 45) {
        const code = mCode[1]
        const prev = pierClearanceBest.get(code)
        if (!prev || clearToBedEdge < prev.clearToBedEdge) {
          pierClearanceBest.set(code, {
            code,
            railName: rw.name.replace(/（.*）/, ''),
            clearToCenter,
            clearToBedEdge,
            partType: o.tags?.includes('承台') ? '承台' : '墩柱',
          })
        }
      }
    }
    if (minMastClear < 1.5) {
      throw new Error(`接触网支柱与桥墩冲突！${rw.name} 最小水平净距仅 ${minMastClear.toFixed(2)}m`)
    }
    // 校验接触网柱顶距正上方跨桥主梁底垂直净空
    const girderBotApprox = Math.min(PIERS_SPEC[rw.pierA].designElev, PIERS_SPEC[rw.pierB].designElev) - 2.2
    const vertClear = girderBotApprox - rw.mastTopElev
    if (vertClear < 3.0) {
      throw new Error(`接触网与箱梁底垂直净空不足！${rw.name} 仅 ${vertClear.toFixed(2)}m`)
    }
    console.log(`  ✓ ${rw.name}: 最近桥墩 ${nearestObj} | 接触网柱净距=${minMastClear.toFixed(2)}m | 梁底垂净=${vertClear.toFixed(2)}m`)
  }
  const sortedClearances = Array.from(pierClearanceBest.values()).sort((a, b) => a.clearToBedEdge - b.clearToBedEdge)
  for (const item of sortedClearances) {
    pierRailRows.push({
      id: `clr-${item.code}`,
      label: item.code,
      cells: [item.railName, item.partType, `${item.clearToCenter.toFixed(2)} m`, `${item.clearToBedEdge.toFixed(2)} m`],
      focusNamePatterns: [`^${item.code}-`],
    })
  }

  // ==========================================================================
  // 7E. 专业汇报灯光与 6 组工程机位
  // ==========================================================================
  const addLight = (id, name, spec) => {
    doc.lights[id] = { id, name, ...spec }
    addObject({
      id: `obj-${id}`,
      name,
      kind: 'light',
      lightId: id,
      position: spec.position,
      tags: ['灯光'],
    })
  }
  addLight('light-sun', '主日光（晴天侧逆光）', {
    kind: 'directional',
    color: [1, 0.96, 0.88],
    intensity: 2.55,
    position: [195, 232, 218],
    target: [0, 12, 0],
    castShadow: true,
  })
  addLight('light-hemi', '天空环境光', {
    kind: 'hemisphere',
    color: [0.56, 0.74, 0.94],
    groundColor: [0.28, 0.29, 0.31],
    intensity: 0.65,
    position: [0, 200, 0],
    target: [0, 0, 0],
    castShadow: false,
  })

  const addCamera = (id, name, pos, target, fov = 38) => {
    doc.cameras[id] = {
      id,
      name,
      projection: 'perspective',
      position: pos.map(round4),
      target: target.map(round4),
      fov,
      orthoHeight: 120,
      near: 0.5,
      far: 4500,
    }
    addObject({
      id: `obj-${id}`,
      name,
      kind: 'camera',
      cameraId: id,
      position: pos.map(round4),
      tags: ['机位'],
    })
  }

  const pLink1Mid = toWorldXZ(PIER_GEO[1].center.n, PIER_GEO[1].center.e)
  const pRailMid = toWorldXZ(PIER_GEO[18].center.n, PIER_GEO[18].center.e) // 涉铁12# 跨沪昆铁路
  const p19Pos = toWorldXZ(PIER_GEO[25].center.n, PIER_GEO[25].center.e) // 涉铁19# 变更墩

  addCamera('cam-overview', '01 全桥鸟瞰主视角', [-220, 155, 340], [20, 12, -10], 40)
  addCamera('cam-steel', '02 第一联·跨晋阳西路钢混组合梁', [pLink1Mid[0] - 55, 42, pLink1Mid[1] + 95], [pLink1Mid[0] + 25, 14, pLink1Mid[1]], 38)
  addCamera('cam-railway', '03 第五联·上跨沪昆铁路变宽主桥', [pRailMid[0] - 85, 58, pRailMid[1] + 125], [pRailMid[0] + 15, 16, pRailMid[1]], 38)
  addCamera('cam-pier19', '04 涉铁19#墩（2026变更·59.1m超宽盖梁）', [p19Pos[0] + 68, 36, p19Pos[1] + 82], [p19Pos[0] - 8, 12, p19Pos[1] + 12], 38)
  addCamera('cam-elev', '05 全桥立面侧视', [0, 32, 520], [0, -10, 0], 35)
  addCamera('cam-piles', '06 地下桩基与承台透视', [-180, -35, 290], [40, -30, 0], 42)
  const rwHukun = ctxParts.railLinesForCheck[1]
  addCamera(
    'cam-rail-detail',
    '07 跨铁区段精细轨道与25kV接触网特写',
    [rwHukun.cx - rwHukun.dx * 38 + rwHukun.nx * 16, 13.5, rwHukun.cz - rwHukun.dz * 38 + rwHukun.nz * 16],
    [rwHukun.cx - rwHukun.dx * 12, 8.2, rwHukun.cz - rwHukun.dz * 12],
    36
  )
  addCamera(
    'cam-human-waterfront',
    '08 嘉善塘滨水人文与江南民居视角',
    [-162, 34, 168],
    [-68, 8, 52],
    38
  )
  addCamera(
    'cam-jinyang-street',
    '09 晋阳西路人行道·行道树与第1联街景视角',
    [-335, 16, 98],
    [-318, 9, 10],
    40
  )

  // ==========================================================================
  // 7E-2. 预置两条开箱即播的工程动画（1.全桥重点机位巡航  2.全桥 4D 施工建造模拟）
  // ==========================================================================
  const overviewCam = doc.cameras['cam-overview']
  addCamera('cam-tour-cine', '巡航动画机位', overviewCam.position, overviewCam.target, overviewCam.fov)

  const tourStops = [
    { t: 0.0, cam: 'cam-overview', label: '全桥鸟瞰起点', color: '#38bdf8' },
    { t: 3.5, cam: 'cam-steel', label: '第1联钢混组合梁', color: '#2dd4bf' },
    { t: 7.0, cam: 'cam-railway', label: '跨三条营业线主桥', color: '#fbbf24' },
    { t: 10.5, cam: 'cam-rail-detail', label: '精细轨道与接触网', color: '#f97316' },
    { t: 14.0, cam: 'cam-pier19', label: '涉铁19#超宽盖梁', color: '#a78bfa' },
    { t: 17.5, cam: 'cam-piles', label: '深基础桩基与标尺', color: '#34d399' },
    { t: 21.0, cam: 'cam-elev', label: '全桥立面纵览', color: '#60a5fa' },
    { t: 24.0, cam: 'cam-overview', label: null, color: '#38bdf8' },
  ]
  const tourKeyframes = []
  const tourMarkers = []
  let kfSeq = 1
  for (const stop of tourStops) {
    const c = doc.cameras[stop.cam]
    tourKeyframes.push(
      { id: `kf-tour-${kfSeq++}`, time: stop.t, targetId: 'obj-cam-tour-cine', path: 'camera.position', value: [...c.position], easing: 'easeInOut' },
      { id: `kf-tour-${kfSeq++}`, time: stop.t, targetId: 'obj-cam-tour-cine', path: 'camera.target', value: [...c.target], easing: 'easeInOut' },
      { id: `kf-tour-${kfSeq++}`, time: stop.t, targetId: 'obj-cam-tour-cine', path: 'camera.fov', value: c.fov, easing: 'easeInOut' },
    )
    if (stop.label) {
      tourMarkers.push({ id: `mk-tour-${tourMarkers.length + 1}`, time: stop.t, label: stop.label, color: stop.color })
    }
  }
  doc.animations['anim-cam-tour'] = {
    id: 'anim-cam-tour',
    name: '全桥重点机位巡航',
    duration: 24,
    loop: true,
    keyframes: tourKeyframes,
    markers: tourMarkers,
  }

  // 第二条预置动画：全桥 4D 施工建造模拟（18s，既有铁路/河道/道路常显，桥梁结构按真实工序沿里程渐进生长）
  const bridgeMeshes = Object.values(doc.objects).filter((o) => o.kind === 'mesh' && o.layerId !== 'layer-context')
  let minMeshX = Infinity
  let maxMeshX = -Infinity
  for (const m of bridgeMeshes) {
    const x = m.transform.position[0]
    if (x < minMeshX) minMeshX = x
    if (x > maxMeshX) maxMeshX = x
  }
  const meshSpanX = Math.max(1, maxMeshX - minMeshX)
  const build4DKeyframes = []
  let kf4dSeq = 1
  for (const m of bridgeMeshes) {
    let start = 8.0
    let span = 3.0
    if (m.layerId === 'layer-piles') {
      start = 1.2
      span = 2.8
    } else if (m.layerId === 'layer-pilecaps') {
      start = 4.4
      span = 2.2
    } else if (m.layerId === 'layer-piers') {
      start = 7.0
      span = 2.4
    } else if (m.layerId === 'layer-steel' || m.layerId === 'layer-boxgirder') {
      if (m.tags && m.tags.includes('湿接缝')) {
        start = 10.2
        span = 4.5
      } else {
        start = 9.8
        span = 4.6
      }
    } else if (m.layerId === 'layer-deck') {
      start = 15.0
      span = 1.8
    }
    const progress = Math.max(0, Math.min(1, (m.transform.position[0] - minMeshX) / meshSpanX))
    const appearAt = Math.max(0.3, Math.min(17.5, Math.round((start + progress * span) / 0.3) * 0.3))
    const roundedAt = Math.round(appearAt * 100) / 100
    build4DKeyframes.push(
      { id: `kf-4d-${kf4dSeq++}`, time: 0, targetId: m.id, path: 'visible', value: false, easing: 'step' },
      { id: `kf-4d-${kf4dSeq++}`, time: roundedAt, targetId: m.id, path: 'visible', value: true, easing: 'step' },
    )
  }
  doc.animations['anim-4d-build'] = {
    id: 'anim-4d-build',
    name: '全桥 4D 施工建造模拟',
    duration: 18,
    loop: false,
    keyframes: build4DKeyframes,
    markers: [
      { id: 'mk-4d-1', time: 0.0, label: '0.既有铁路与河道', color: '#94a3b8' },
      { id: 'mk-4d-2', time: 1.2, label: '1.钻孔桩基施工', color: '#38bdf8' },
      { id: 'mk-4d-3', time: 4.4, label: '2.承台浇筑成型', color: '#2dd4bf' },
      { id: 'mk-4d-4', time: 7.0, label: '3.墩柱盖梁支座', color: '#a78bfa' },
      { id: 'mk-4d-5', time: 9.8, label: '4.主梁逐跨架设', color: '#fbbf24' },
      { id: 'mk-4d-6', time: 15.0, label: '5.桥面系全线贯通', color: '#34d399' },
    ],
  }

  // ==========================================================================
  // 7F. 写入沙盘配置（薄裙边 10m + 完整外露桩基 + 深度标尺）与工程概况剧本
  // ==========================================================================
  doc.objects[rootBridge].userData = {
    ...doc.objects[rootBridge].userData,
    railAxes: ctxParts.railLinesForCheck.map((rw) => ({
      name: rw.name,
      cx: round4(rw.cx),
      cz: round4(rw.cz),
      nx: round4(rw.nx),
      nz: round4(rw.nz),
      halfBedW: round4(rw.halfBedW),
    })),
    sandtable: {
      groundY: 2.4,
      thinSkirt: true,
      skirtDepth: 10,
      showDepthRuler: true,
      cutouts: ctxParts.riverCutout ? [ctxParts.riverCutout] : [],
    },
    overviewTour: {
      programTitle: '嘉善县兴善公路全桥 · 工程概况与节点特写',
      chapters: [
        {
          id: 'xingshan-overview',
          section: '（一）全桥总体布局',
          title: '兴善公路全桥总体概况（776.5m · 7联25跨）',
          description:
            '兴善公路（晋阳西路—浙苏省界）全桥起讫桩号 K1+605.345 ~ K2+381.845，全长 776.500m，共 7 联 25 跨 26 座桥墩。\n\n高程采用 1985 国家高程基准（地面 +2.4m），沙盘采用 10m 薄裙边并保留切口剖面线与深度标尺，完整展示深入至 -90m 的钻孔灌注桩体系。',
          cameraId: 'cam-overview',
          triModeHighlight: true,
        },
        {
          id: 'node-closure-link1',
          section: '（二）节点全息特写',
          title: '第一合拢段 · 跨晋阳西路钢混组合梁（第1联）',
          description:
            '第一联采用 (35 + 55 + 35)m 连续钢板叠合梁上跨现状晋阳西路，55m 主跨为全桥第一关键合拢段。\n\n本幕自动激活节点全息投影抬升与体积光束（并与粒子模式互斥，自动降级粒子以保障清晰度与帧率），便于直观审视钢板主梁、横联与 35cm 混凝土桥面板组合截面。',
          focusGroupIds: [grpLink1],
          cameraId: 'cam-steel',
          hologram: true,
          hologramLift: 26,
          accentColor: '#38e8ff',
          triModeHighlight: true,
        },
        {
          id: 'node-rail-swivel',
          section: '（二）节点全息特写',
          title: '跨营业线转体主桥 · 上跨沪昆等三铁路（第5联）',
          description:
            '第五联采用 (36 + 4×35)m 变宽预应力小箱梁主桥，以真实斜交角依次上跨枫南市域铁路、既有沪昆铁路及货运线三条营业铁路。\n\n本幕绑定节点全息特写：主桥箱梁向上悬浮投影并投射体积光束，下方三条营业线同步高亮对照，直观核验跨营业线转体/架设净空与墩位安全包络。',
          focusGroupIds: [grpLinksVol2[5]],
          focusNamePatterns: ['跨铁区段钢轨', '碎石道砟', '接触网H型镀锌钢柱', '抛物线承力索'],
          cameraId: 'cam-railway',
          hologram: true,
          hologramLift: 30,
          accentColor: '#38e8ff',
          triModeHighlight: true,
        },
        {
          id: 'pier1-change-2026',
          section: '（三）重点结构与变更节点',
          title: '1# 墩〔2026 变更〕异形三桩承台与第2联',
          description:
            '依据 S4-3-5〔2026 变更替换〕施工图，1# 墩左幅由传统矩形承台优化为 9.82×6.95×3.0m 异形六边形三桩承台（3×Φ2.0m×61m），右幅配 8.2×3.2×3.0m 两桩承台（2×Φ2.0m×75.5m），衔接第2联 4×25m 预应力小箱梁。',
          focusGroupIds: [grpLink2],
          focusNamePatterns: ['^1#-'],
        },
        {
          id: 'link3-jiashantang',
          section: '（三）重点结构与变更节点',
          title: '第3~4联 · 上跨嘉善塘 VII 级航道',
          description:
            '涉铁段第3联 (2×30+29+30+28.5)m 与第4联 (27.055+28+27)m 上跨嘉善塘 VII 级航道（通航水位 +1.76m），全段随曲线半径平滑过渡横坡超高（3% → 0% → -3%），支座与箱梁底严格共心落位。',
          focusGroupIds: [grpLinksVol2[3], grpLinksVol2[4]],
          focusNamePatterns: ['嘉善塘'],
        },
        {
          id: 'link6-7-rampA',
          section: '（三）重点结构与变更节点',
          title: '第6~7联 · 桥面展宽段与 A 匝道分流',
          description:
            '第6联 (29+30+29.945)m 至第7联 2×28.5m 处桥面持续展宽并分流出 A 匝道（新增 4 片小箱梁），联端 160/80 型伸缩缝严格贴合真实三维横坡与斜交角。',
          focusGroupIds: [grpLinksVol2[6], grpLinksVol2[7]],
        },
        {
          id: 'pier19-change-2026',
          section: '（三）重点结构与变更节点',
          title: '涉铁 19# 墩〔2026 变更〕59.1m 超宽盖梁',
          description:
            '依据高(桥)-63/64〔2026-09 变更〕，涉铁 19# 墩总盖梁宽达 59.1m，下部采用三座独立承台（左 8.2×3.2×3.3m、中 13.2×3.2×3.3m 变更三桩承台配 Φ2.0m×80m 长桩、右 6.25×2.5×2.5m），同步承托主线与 A 匝道上部荷载。',
          focusNamePatterns: ['^涉铁19#-'],
          cameraId: 'cam-pier19',
        },
        {
          id: 'rail-clearance-table',
          section: '（四）涉铁安全与深基础体系',
          title: '涉铁桥墩与三条营业线净距核验',
          description:
            '涉铁 10#~13# 等临铁桥墩均按平行于铁路线斜交布置。右侧同步明细表由建模脚本按真实 CGCS2000 坐标逐墩计算生成，点击表中任意墩号即可飞镜高亮定位该墩位，随时点击「返回本幕全景」复原。',
          focusNamePatterns: ['跨铁区段', '^涉铁(9|10|11|12|13|14)#-'],
          cameraId: 'cam-railway',
          table: {
            title: '临近铁路墩位水平净距一览',
            note: '净距按真实三维模型承台/墩柱外缘至相邻铁路路基边缘垂距自动校核，全线零冲突。',
            columns: ['墩号', '邻近线路', '部位', '中心距', '路基边净距'],
            rows: pierRailRows,
          },
        },
        {
          id: 'deep-piles-ruler',
          section: '（四）涉铁安全与深基础体系',
          title: '钻孔灌注桩深基础（薄裙边 + 深度标尺至 -90m）',
          description:
            '全桥共布设钻孔灌注桩 176 根，软土地区主墩桩长 61m ~ 89.5m，桩底深入至 -90m 高程。\n\n沙盘采用 10m 薄裙边与切口剖面线，不对地下桩身做实心裁切，左侧深度标尺实时对照地面（+2.4m）、切口底（-7.6m）至桩底（-90m）的真实空间尺度。',
          focusTags: ['桩基', '承台'],
          cameraId: 'cam-piles',
          triModeHighlight: true,
        },
      ],
    },
  }

  return {
    doc,
    stats: {
      totalObjects: Object.keys(doc.objects).length,
      totalPiles,
      totalPileCaps,
      totalColumns,
      importedGeoCount: Object.keys(doc.importedGeometries).length,
      totalImportedTriangles: Object.values(doc.importedGeometries).reduce((s, g) => s + g.indices.length / 3, 0),
    },
  }
}

// ============================================================================
// 8. 写出 .esscene 场景文件
// ============================================================================

const { doc, stats } = buildSceneDocument()
const outDir = path.resolve('d:\\app\\bim开发\\scenes')
fs.mkdirSync(outDir, { recursive: true })
const outPath = path.join(outDir, '兴善公路全桥模型.esscene')
const json = JSON.stringify(doc)
fs.writeFileSync(outPath, json, 'utf8')

console.log('\n=== 生成完成 ===')
console.log('输出文件:', outPath)
console.log('文件大小:', (Buffer.byteLength(json, 'utf8') / 1024 / 1024).toFixed(2), 'MB')
console.log('场景统计:', stats)
