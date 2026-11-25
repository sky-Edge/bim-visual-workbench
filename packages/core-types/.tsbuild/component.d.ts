/**
 * 参数化构件的类别清单。
 *
 * 十二种基础体是"几何原语"，二十五种工程构件是"行业语义"。
 * 两者都只是标签 + 参数字典，具体怎么生成几何是 C3 的事，
 * 这里只保证类型层面认得出来。
 */
/** 十二种基础体 */
export type PrimitiveKind = 'box' | 'cylinder' | 'cone' | 'sphere' | 'capsule' | 'torus' | 'plane' | 'disc' | 'wedge' | 'pyramid' | 'prism' | 'tube';
/**
 * 二十五种工程构件。
 * 分组：下部结构 7 / 上部结构 5 / 附属 5 / 临建与机械 5 / 通用 3。
 */
export type EngineeringKind = 'pile' | 'pileCap' | 'pierShaft' | 'pierCap' | 'abutment' | 'footing' | 'bearing' | 'boxGirder' | 'tGirder' | 'slab' | 'deckPavement' | 'expansionJoint' | 'parapet' | 'retainingWall' | 'slope' | 'drainage' | 'culvert' | 'siteFence' | 'siteOffice' | 'temporaryRoad' | 'gantryCrane' | 'launchingGantry' | 'column' | 'wall' | 'beam';
export type ComponentKind = PrimitiveKind | EngineeringKind;
export declare function isPrimitiveKind(k: string): k is PrimitiveKind;
export declare function isEngineeringKind(k: string): k is EngineeringKind;
export declare function isComponentKind(k: string): k is ComponentKind;
/** 构件参数：全部是 JSON 可序列化的标量，不含嵌套对象 */
export type ComponentParamValue = number | string | boolean;
/**
 * 构件引用：对象身上的"这是什么、按什么参数生成"。
 * 参数改了就重新生成几何（没有编辑历史，没有堆栈），这是原则 1「场景即真相」的直接后果。
 */
export interface ComponentRef {
    kind: ComponentKind;
    params: Record<string, ComponentParamValue>;
}
//# sourceMappingURL=component.d.ts.map