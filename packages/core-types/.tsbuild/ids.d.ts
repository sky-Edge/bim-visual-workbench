/**
 * 品牌化的 ID 类型。
 * 用普通 string 也能跑，但场景里对象、材质、相机、灯光的 ID 混用是高频事故，
 * 这里用「品牌类型」在编译期隔开，运行时仍然是字符串，序列化不受影响。
 */
declare const brand: unique symbol;
type Brand<T, B extends string> = T & {
    readonly [brand]: B;
};
export type ObjectId = Brand<string, 'ObjectId'>;
export type MaterialId = Brand<string, 'MaterialId'>;
export type CameraId = Brand<string, 'CameraId'>;
export type LightId = Brand<string, 'LightId'>;
export type AnimationId = Brand<string, 'AnimationId'>;
export type LayerId = Brand<string, 'LayerId'>;
export type PluginId = Brand<string, 'PluginId'>;
/** 运行时构造（不做校验，校验留给 sceneApi 的入参守卫） */
export declare const ObjectId: (v: string) => ObjectId;
export declare const MaterialId: (v: string) => MaterialId;
export declare const CameraId: (v: string) => CameraId;
export declare const LightId: (v: string) => LightId;
export declare const AnimationId: (v: string) => AnimationId;
export declare const LayerId: (v: string) => LayerId;
export declare const PluginId: (v: string) => PluginId;
/** 生成带前缀的 ID。时间戳 + 随机后缀，单机场景足够，不需要 UUID v4 的开销。 */
export declare function makeId(prefix: string): string;
export declare const newObjectId: () => ObjectId;
export declare const newMaterialId: () => MaterialId;
export declare const newCameraId: () => CameraId;
export declare const newLightId: () => LightId;
export declare const newAnimationId: () => AnimationId;
export declare const newLayerId: () => LayerId;
export {};
//# sourceMappingURL=ids.d.ts.map