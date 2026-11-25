/**
 * 文档校验：装载前跑一遍，宁可拒绝也不要把坏文档放进内存。
 * 报错带出错的位置（哪个对象的哪个字段），方便定位。
 */
import { type SceneDocument } from '@bimvz/core-types';
/** 校验文档结构；返回空数组表示通过 */
export declare function checkDocument(doc: unknown): string[];
/** 校验并抛错 */
export declare function assertDocument(doc: unknown): asserts doc is SceneDocument;
//# sourceMappingURL=validate.d.ts.map