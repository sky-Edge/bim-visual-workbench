/**
 * 相机、灯光、氛围。
 * 相机是"机位"——三击出图里选中的对象就是它。
 */
export const CAMERA_DEFAULTS = {
    projection: 'perspective',
    position: [60, 35, 60],
    target: [0, 5, 0],
    fov: 38,
    orthoHeight: 80,
    near: 0.5,
    far: 3000,
};
export const LIGHT_DEFAULTS = {
    color: [1, 0.95, 0.88],
    intensity: 2.2,
    position: [120, 180, 90],
    target: [0, 0, 0],
    castShadow: true,
};
//# sourceMappingURL=camera.js.map