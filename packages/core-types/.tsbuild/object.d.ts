/**
 * 场景对象：场景里唯一的一种东西。
 * 导入物、参数化构件、相机、灯光、标注、分组，全部是 SceneObject，
 * 只是 kind 和携带的数据不同。这是原则 1「场景即真相」的落地。
 */
import type { ComponentRef } from './component.js';
import type { CameraId, LayerId, LightId, MaterialId, ObjectId } from './ids.js';
import type { Quat, Vec3 } from './math.js';
export type ObjectKind = 
/** 网格体：由参数化构件生成，或从外部导入 */
'mesh'
/** 相机：出图机位 */
 | 'camera'
/** 灯光 */
 | 'light'
/** 空物体：当父级用，不渲染 */
 | 'group'
/** 标注：文字、尺寸线、剖切符号 */
 | 'annotation';
export interface Transform {
    position: Vec3;
    /** 四元数 [x, y, z, w] */
    rotation: Quat;
    scale: Vec3;
}
export declare const IDENTITY_TRANSFORM: Transform;
/** 标注对象的载荷。文字内容由 B 线填写，引擎只存不算。 */
export interface AnnotationPayload {
    type: 'text' | 'dimension' | 'leader' | 'section';
    text?: string;
    /** 尺寸线的两个端点（世界坐标） */
    from?: Vec3;
    to?: Vec3;
    /** 字号（米），屏幕上按距离缩放 */
    size?: number;
}
export interface SceneObject {
    id: ObjectId;
    name: string;
    kind: ObjectKind;
    /** 父对象；null 表示挂在场景根下 */
    parentId: ObjectId | null;
    /** 子对象顺序即渲染层级顺序 */
    children: ObjectId[];
    transform: Transform;
    visible: boolean;
    /** 锁定后不可选中、不可编辑，但可渲染 */
    locked: boolean;
    /** 参数化构件来源；为空表示几何直接来自 importedGeometryKey */
    component?: ComponentRef;
    /** 导入几何在几何仓库里的键。C0 只存键，不存几何本体。 */
    importedGeometryKey?: string;
    /** 材质引用；为空则用场景默认材质 */
    materialId?: MaterialId;
    /** 相机对象的参数（kind === 'camera' 时有效） */
    cameraId?: CameraId;
    /** 灯光对象的参数（kind === 'light' 时有效） */
    lightId?: LightId;
    /** 标注载荷（kind === 'annotation' 时有效） */
    annotation?: AnnotationPayload;
    /** 所属图层；为空表示未分类 */
    layerId?: LayerId;
    /** 自由标签，用于筛选与批量操作 */
    tags: string[];
    /** 插件或用户自定义数据，引擎不解释 */
    userData?: Record<string, unknown>;
}
/** 图层：只做分类与显隐，不做独立坐标系 */
export interface SceneLayer {
    id: LayerId;
    name: string;
    visible: boolean;
    locked: boolean;
    /** 排序号，小的先渲染 */
    order: number;
}
/** 新建对象时的输入：只给必填项，其余走默认值 */
export interface CreateObjectSpec {
    name: string;
    kind: ObjectKind;
    parentId?: ObjectId | null;
    transform?: Partial<Transform>;
    component?: ComponentRef;
    importedGeometryKey?: string;
    materialId?: MaterialId;
    cameraId?: CameraId;
    lightId?: LightId;
    annotation?: AnnotationPayload;
    layerId?: LayerId;
    tags?: string[];
    userData?: Record<string, unknown>;
}
/** 可批量更新的字段。id / kind / children 不允许直接改。 */
export interface ObjectPatch {
    name?: string;
    parentId?: ObjectId | null;
    transform?: Partial<Transform>;
    visible?: boolean;
    locked?: boolean;
    component?: ComponentRef;
    materialId?: MaterialId | null;
    layerId?: LayerId | null;
    tags?: string[];
    userData?: Record<string, unknown>;
}
/** 列表查询条件，各条件之间是「与」的关系 */
export interface ObjectFilter {
    kind?: ObjectKind;
    layerId?: LayerId;
    /** 必须同时带有这些标签 */
    tags?: string[];
    /** 只返回可见对象（自身可见，且不因父级隐藏而隐藏） */
    visibleOnly?: boolean;
    /** 名称包含该子串（大小写不敏感） */
    nameContains?: string;
}
//# sourceMappingURL=object.d.ts.map