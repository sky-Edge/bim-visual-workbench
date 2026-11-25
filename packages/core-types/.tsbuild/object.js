/**
 * 场景对象：场景里唯一的一种东西。
 * 导入物、参数化构件、相机、灯光、标注、分组，全部是 SceneObject，
 * 只是 kind 和携带的数据不同。这是原则 1「场景即真相」的落地。
 */
export const IDENTITY_TRANSFORM = {
    position: [0, 0, 0],
    rotation: [0, 0, 0, 1],
    scale: [1, 1, 1],
};
//# sourceMappingURL=object.js.map