// 磁盘插件入口（CommonJS 风格，不 import 任何 @bimvz 包）。
// 宿主会执行本文件并调用 module.exports.activate(ctx)。
// ctx.api 是受限的 SceneApi：本插件只声明了 scene:read，只能读不能写。
module.exports = {
  activate(ctx) {
    const api = ctx.api

    // 演示事件订阅：场景里新建对象时记一条日志（面板「插件日志」可见）
    const off = api.on('object:created', (e) => {
      ctx.log('磁盘插件观察到新建对象 ' + e.id)
    })

    return {
      commands: {
        'hello.greet': () => {
          const s = api.getStats()
          return (
            '你好，来自磁盘插件！当前场景有 ' +
            s.objects + ' 个对象、' +
            s.meshes + ' 个网格、' +
            s.triangles + ' 个三角面。'
          )
        },
      },
      dispose() {
        off()
      },
    }
  },
}
