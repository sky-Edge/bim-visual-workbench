/**
 * 插件宿主：清单校验、能力裁剪、装卸载。
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { ObjectId, SceneDocument } from '@bimvz/core-types'
import { createSceneApi } from '@bimvz/scene-core'
import { PluginHost, checkManifest, restrictApi, type PluginManifest } from '../src/index.js'

const load = (): SceneDocument =>
  JSON.parse(readFileSync(new URL('../../../fixtures/sample-scene.json', import.meta.url), 'utf8')) as SceneDocument

const baseManifest = (over: Partial<PluginManifest> = {}): PluginManifest => ({
  id: 'com.bimvz.demo',
  name: '示例插件',
  version: '1.0.0',
  apiVersion: '1.0',
  capabilities: ['scene:read'],
  entry: 'index.js',
  ...over,
})

describe('清单校验', () => {
  it('合法清单零问题', () => {
    expect(checkManifest(baseManifest())).toEqual([])
  })

  it('id 必须是反域名式', () => {
    const issues = checkManifest(baseManifest({ id: 'demo' }))
    expect(issues.some((i) => i.field === 'id')).toBe(true)
  })

  it('版本必须是 x.y.z', () => {
    expect(checkManifest(baseManifest({ version: '1.0' })).some((i) => i.field === 'version')).toBe(true)
  })

  it('未知能力被拒', () => {
    const issues = checkManifest(baseManifest({ capabilities: ['scene:read', 'root:all' as never] }))
    expect(issues.some((i) => i.message.includes('未知能力'))).toBe(true)
  })

  it('写权限必须带读权限', () => {
    const issues = checkManifest(baseManifest({ capabilities: ['scene:write'] }))
    expect(issues.some((i) => i.message.includes('scene:read'))).toBe(true)
  })

  it('entry 不能跳出插件目录', () => {
    expect(checkManifest(baseManifest({ entry: '../../etc/passwd' })).some((i) => i.field === 'entry')).toBe(true)
    expect(checkManifest(baseManifest({ entry: '/abs/path.js' })).some((i) => i.field === 'entry')).toBe(true)
  })

  it('问题一次全报，不是遇到第一个就停', () => {
    const issues = checkManifest({ id: 'x', version: 'bad' })
    expect(issues.length).toBeGreaterThan(2)
  })
})

describe('权限裁剪', () => {
  it('只读插件调不了写接口', () => {
    const api = createSceneApi(load())
    const p = restrictApi(api, ['scene:read'], 'com.bimvz.demo')
    expect(() => p.createObject({ name: 'x', kind: 'mesh' })).toThrow(/capability not granted/)
    expect(p.listObjects({ kind: 'mesh' })).toHaveLength(18)
  })

  it('有写权限的插件能建对象', () => {
    const api = createSceneApi(load())
    const p = restrictApi(api, ['scene:read', 'scene:write'], 'com.bimvz.demo')
    const id = p.createObject({ name: '插件建的', kind: 'mesh' })
    expect(api.getObject(id)).not.toBeNull()
  })

  it('能读不能删', () => {
    const api = createSceneApi(load())
    const p = restrictApi(api, ['scene:read'], 'com.bimvz.demo')
    expect(() => p.deleteObject('girder-1' as ObjectId)).toThrow(/capability not granted/)
  })

  it('事件订阅总是允许', () => {
    const api = createSceneApi(load())
    const p = restrictApi(api, ['scene:read'], 'com.bimvz.demo')
    expect(typeof p.on).toBe('function')
    const off = p.on('object:created', () => undefined)
    expect(typeof off).toBe('function')
  })

  it('没声明 file:write 不能落盘', () => {
    const api = createSceneApi(load())
    const p = restrictApi(api, ['scene:read'], 'com.bimvz.demo')
    // 拦截发生在方法取值时，同步抛；await 调用同样接得住
    expect(() => p.saveTo('x')).toThrow(/capability not granted/)
  })
})

describe('装卸载', () => {
  it('装载后出现在列表里', () => {
    const host = new PluginHost(createSceneApi(load()))
    host.install(baseManifest(), () => undefined)
    expect(host.list()).toHaveLength(1)
    expect(host.list()[0].id).toBe('com.bimvz.demo')
  })

  it('apiVersion 主版本不符拒绝装载', () => {
    const host = new PluginHost(createSceneApi(load()))
    expect(() => host.install(baseManifest({ apiVersion: '2.0' }), () => undefined)).toThrow(/incompatible/)
  })

  it('重复 id 拒绝', () => {
    const host = new PluginHost(createSceneApi(load()))
    host.install(baseManifest(), () => undefined)
    expect(() => host.install(baseManifest(), () => undefined)).toThrow(/already installed/)
  })

  it('工厂抛错时整体回滚，不留记录', () => {
    const host = new PluginHost(createSceneApi(load()))
    expect(() =>
      host.install(baseManifest(), () => {
        throw new Error('初始化失败')
      }),
    ).toThrow(/factory threw/)
    expect(host.list()).toHaveLength(0)
  })

  it('卸载会调插件的 dispose', () => {
    const host = new PluginHost(createSceneApi(load()))
    let disposed = false
    host.install(baseManifest(), () => ({ dispose: () => { disposed = true } }))
    expect(host.uninstall('com.bimvz.demo')).toBe(true)
    expect(disposed).toBe(true)
    expect(host.list()).toHaveLength(0)
  })

  it('dispose 抛错不影响卸载', () => {
    const host = new PluginHost(createSceneApi(load()))
    host.install(baseManifest(), () => ({
      dispose: () => {
        throw new Error('清理炸了')
      },
    }))
    expect(host.uninstall('com.bimvz.demo')).toBe(true)
  })

  it('插件日志能收集，不直接写控制台', () => {
    const host = new PluginHost(createSceneApi(load()))
    host.install(baseManifest(), (ctx) => {
      ctx.log('装载完成')
    })
    const logs = host.drainLogs()
    expect(logs).toHaveLength(1)
    expect(logs[0].message).toBe('装载完成')
    expect(host.drainLogs()).toHaveLength(0)
  })

  it('runCommand 执行插件注册的命令并返回结果', () => {
    const host = new PluginHost(createSceneApi(load()))
    host.install(
      baseManifest({ contributes: { commands: [{ id: 'demo.hello', title: '打招呼' }] } }),
      () => ({
        commands: { 'demo.hello': () => 'hi' },
      }),
    )
    expect(host.runCommand('com.bimvz.demo', 'demo.hello')).toBe('hi')
  })

  it('runCommand 对未注册命令与未装载插件抛错', () => {
    const host = new PluginHost(createSceneApi(load()))
    host.install(baseManifest(), () => undefined)
    expect(() => host.runCommand('com.bimvz.demo', 'nope')).toThrow(/command not found/)
    expect(() => host.runCommand('com.bimvz.missing', 'x')).toThrow(/not installed/)
  })
})
