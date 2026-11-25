/**
 * 品牌化的 ID 类型。
 * 用普通 string 也能跑，但场景里对象、材质、相机、灯光的 ID 混用是高频事故，
 * 这里用「品牌类型」在编译期隔开，运行时仍然是字符串，序列化不受影响。
 */
/** 运行时构造（不做校验，校验留给 sceneApi 的入参守卫） */
export const ObjectId = (v) => v;
export const MaterialId = (v) => v;
export const CameraId = (v) => v;
export const LightId = (v) => v;
export const AnimationId = (v) => v;
export const LayerId = (v) => v;
export const PluginId = (v) => v;
/** 生成带前缀的 ID。时间戳 + 随机后缀，单机场景足够，不需要 UUID v4 的开销。 */
export function makeId(prefix) {
    const t = Date.now().toString(36);
    const r = Math.random().toString(36).slice(2, 8);
    return `${prefix}-${t}-${r}`;
}
export const newObjectId = () => makeId('obj');
export const newMaterialId = () => makeId('mat');
export const newCameraId = () => makeId('cam');
export const newLightId = () => makeId('lit');
export const newAnimationId = () => makeId('anim');
export const newLayerId = () => makeId('lay');
//# sourceMappingURL=ids.js.map