/**
 * 引擎只给结构化错误，不给用户可读文案。
 * code 供程序分支判断，message 是给 B 线翻译用的英文短句，
 * detail 放原始上下文（哪一层、哪个字段）。界面文案由 B 线决定。
 */

export type SceneErrorCode =
  | 'E_NOT_FOUND'
  | 'E_DUPLICATE_ID'
  | 'E_INVALID_ARGUMENT'
  | 'E_PARENT_CYCLE'
  | 'E_HAS_CHILDREN'
  | 'E_READONLY'
  | 'E_LOCKED'
  | 'E_COMMAND_FAILED'
  | 'E_SERIALIZE_INVALID'
  | 'E_VERSION_UNSUPPORTED'
  | 'E_PLUGIN_MANIFEST'
  | 'E_PLUGIN_DENIED'
  | 'E_NOT_IMPLEMENTED'

export class SceneError extends Error {
  readonly code: SceneErrorCode
  readonly detail: Record<string, unknown>

  constructor(code: SceneErrorCode, message: string, detail: Record<string, unknown> = {}) {
    super(message)
    this.name = 'SceneError'
    this.code = code
    this.detail = detail
  }

  toJSON(): { code: SceneErrorCode; message: string; detail: Record<string, unknown> } {
    return { code: this.code, message: this.message, detail: this.detail }
  }
}

export function notFound(kind: string, id: string): SceneError {
  return new SceneError('E_NOT_FOUND', `${kind} not found`, { kind, id })
}

export function invalidArg(message: string, detail: Record<string, unknown> = {}): SceneError {
  return new SceneError('E_INVALID_ARGUMENT', message, detail)
}
