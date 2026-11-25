/**
 * 命令：所有写操作的唯一载体。
 *
 * 纪律：
 * - do 与 undo 必须严格互逆，且都只改传入的文档，不碰外部状态。
 * - 可重入：同一个命令对象被 do 多次（或 undo 多次）结果必须一致，
 *   所以命令内部不累积「已执行」标记，只依赖文档当前状态做幂等处理。
 * - 外部拿不到命令对象，只通过 sceneApi 触发。
 */
import type { SceneDocument } from '@bimvz/core-types';
export interface Command {
    readonly label: string;
    do(doc: SceneDocument): void;
    undo(doc: SceneDocument): void;
}
/** 用一对闭包构造命令，省掉十几份样板类 */
export declare function command(label: string, doFn: (doc: SceneDocument) => void, undoFn: (doc: SceneDocument) => void): Command;
export declare const HISTORY_LIMIT = 200;
/**
 * 历史栈。
 * 支持事务：事务内的多条命令合并成一条，撤销时一次性回退。
 */
export declare class CommandStack {
    private undoStack;
    private redoStack;
    private txDepth;
    private txLabel;
    private txBatch;
    private limit;
    constructor(limit?: number);
    /** 执行并记录 */
    run(cmd: Command, doc: SceneDocument): void;
    /** 开始事务 */
    begin(label: string): void;
    /** 结束事务；事务内没有命令则不产生历史记录 */
    end(): void;
    undo(doc: SceneDocument): boolean;
    redo(doc: SceneDocument): boolean;
    canUndo(): boolean;
    canRedo(): boolean;
    state(): {
        undo: number;
        redo: number;
    };
    clear(): void;
}
//# sourceMappingURL=command.d.ts.map