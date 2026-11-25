/**
 * 命令：所有写操作的唯一载体。
 *
 * 纪律：
 * - do 与 undo 必须严格互逆，且都只改传入的文档，不碰外部状态。
 * - 可重入：同一个命令对象被 do 多次（或 undo 多次）结果必须一致，
 *   所以命令内部不累积「已执行」标记，只依赖文档当前状态做幂等处理。
 * - 外部拿不到命令对象，只通过 sceneApi 触发。
 */

import type { SceneDocument } from '@bimvz/core-types'

export interface Command {
  readonly label: string
  do(doc: SceneDocument): void
  undo(doc: SceneDocument): void
}

/** 用一对闭包构造命令，省掉十几份样板类 */
export function command(
  label: string,
  doFn: (doc: SceneDocument) => void,
  undoFn: (doc: SceneDocument) => void,
): Command {
  return { label, do: doFn, undo: undoFn }
}

export const HISTORY_LIMIT = 200

/**
 * 历史栈。
 * 支持事务：事务内的多条命令合并成一条，撤销时一次性回退。
 */
export class CommandStack {
  private undoStack: Command[] = []
  private redoStack: Command[] = []
  private txDepth = 0
  private txLabel = ''
  private txBatch: Command[] = []
  private limit: number

  constructor(limit = HISTORY_LIMIT) {
    this.limit = limit
  }

  /** 执行并记录 */
  run(cmd: Command, doc: SceneDocument): void {
    cmd.do(doc)
    this.redoStack = []
    if (this.txDepth > 0) {
      this.txBatch.push(cmd)
      return
    }
    this.undoStack.push(cmd)
    if (this.undoStack.length > this.limit) this.undoStack.shift()
  }

  /** 开始事务 */
  begin(label: string): void {
    if (this.txDepth === 0) {
      this.txLabel = label
      this.txBatch = []
    }
    this.txDepth++
  }

  /** 结束事务；事务内没有命令则不产生历史记录 */
  end(): void {
    if (this.txDepth === 0) return
    this.txDepth--
    if (this.txDepth > 0) return
    const batch = this.txBatch
    this.txBatch = []
    if (!batch.length) return
    const label = this.txLabel
    this.undoStack.push({
      label,
      do: (doc) => {
        for (const c of batch) c.do(doc)
      },
      undo: (doc) => {
        for (let i = batch.length - 1; i >= 0; i--) batch[i].undo(doc)
      },
    })
    if (this.undoStack.length > this.limit) this.undoStack.shift()
  }

  undo(doc: SceneDocument): boolean {
    const cmd = this.undoStack.pop()
    if (!cmd) return false
    cmd.undo(doc)
    this.redoStack.push(cmd)
    return true
  }

  redo(doc: SceneDocument): boolean {
    const cmd = this.redoStack.pop()
    if (!cmd) return false
    cmd.do(doc)
    this.undoStack.push(cmd)
    return true
  }

  canUndo(): boolean {
    return this.undoStack.length > 0
  }

  canRedo(): boolean {
    return this.redoStack.length > 0
  }

  state(): { undo: number; redo: number } {
    return { undo: this.undoStack.length, redo: this.redoStack.length }
  }

  clear(): void {
    this.undoStack = []
    this.redoStack = []
    this.txDepth = 0
    this.txBatch = []
  }
}
