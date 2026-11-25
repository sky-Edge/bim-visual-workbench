/**
 * 引擎只给结构化错误，不给用户可读文案。
 * code 供程序分支判断，message 是给 B 线翻译用的英文短句，
 * detail 放原始上下文（哪一层、哪个字段）。界面文案由 B 线决定。
 */
export class SceneError extends Error {
    code;
    detail;
    constructor(code, message, detail = {}) {
        super(message);
        this.name = 'SceneError';
        this.code = code;
        this.detail = detail;
    }
    toJSON() {
        return { code: this.code, message: this.message, detail: this.detail };
    }
}
export function notFound(kind, id) {
    return new SceneError('E_NOT_FOUND', `${kind} not found`, { kind, id });
}
export function invalidArg(message, detail = {}) {
    return new SceneError('E_INVALID_ARGUMENT', message, detail);
}
//# sourceMappingURL=errors.js.map