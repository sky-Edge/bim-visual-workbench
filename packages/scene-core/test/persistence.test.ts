/**
 * 持久化验收：原子写、落盘往返、自动保存、崩溃恢复、断电不留半截文件。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSceneApi, writeAtomic, type FileIo } from '../src/index.js'
import { createNodeFileIo } from '../src/node-io.js'

let dir = ''
let io: FileIo
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'bimvz-'))
  io = await createNodeFileIo()
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

describe('原子写', () => {
  it('写成功后内容可读回', async () => {
    const p = join(dir, 'a.esscene')
    await writeAtomic(io, p, '{"x":1}', () => null)
    expect(readFileSync(p, 'utf8')).toBe('{"x":1}')
  })

  it('校验失败时不覆盖原文件，也不留临时文件', async () => {
    const p = join(dir, 'b.esscene')
    writeFileSync(p, 'OLD', 'utf8')
    await expect(writeAtomic(io, p, 'NEW', () => '不合法')).rejects.toThrow(/校验失败/)
    expect(readFileSync(p, 'utf8')).toBe('OLD')
    expect(readdirSync(dir).filter((f) => f.includes('.tmp-'))).toHaveLength(0)
  })

  it('rename 失败时清掉临时文件，原文件不动', async () => {
    const failing: FileIo = {
      ...io,
      rename: async () => {
        throw new Error('磁盘断开')
      },
    }
    const p = join(dir, 'c.esscene')
    writeFileSync(p, 'OLD', 'utf8')
    await expect(writeAtomic(failing, p, 'NEW', () => null)).rejects.toThrow(/磁盘断开/)
    expect(readFileSync(p, 'utf8')).toBe('OLD')
    expect(readdirSync(dir).filter((f) => f.includes('.tmp-'))).toHaveLength(0)
  })
})

describe('落盘与重开', () => {
  it('大几何的手动保存使用紧凑 JSON，保持坐标、索引与中文文本完整', async () => {
    const api = createSceneApi(undefined, { io })
    const positions = new Float32Array(30_000)
    for (let i = 0; i < positions.length; i++) positions[i] = (i % 300) / 7
    api.registerImportedGeometry('large-mesh', {
      positions,
      indices: new Uint32Array([0, 1, 2]),
      normals: new Float32Array(positions.length),
      uvs: new Float32Array(20_000),
      bounds: { min: [0, 0, 0], max: [50, 50, 50] },
    })
    const id = api.createObject({ name: '大模型\n标注', kind: 'mesh', importedGeometryKey: 'large-mesh' })
    const path = join(dir, 'large.esscene')
    await api.saveTo(path)
    const text = readFileSync(path, 'utf8')
    const parsed = JSON.parse(text)
    expect(text).toBe(JSON.stringify(parsed))
    expect(api.serialize()).toBe(text)
    expect(text.length).toBeLessThan(JSON.stringify(parsed, null, 2).length / 2)
    const reopened = createSceneApi(undefined, { io })
    await reopened.loadFrom(path)
    expect(reopened.getObject(id)?.name).toBe('大模型\n标注')
    expect(reopened.getGeometry(id)?.positions).toEqual(positions)
    expect(reopened.getGeometry(id)?.indices).toEqual(new Uint32Array([0, 1, 2]))
  })

  it('存盘后重新装载，内容一致', async () => {
    const api = createSceneApi(undefined, { io })
    const mat = api.createMaterial({ name: '混凝土', preset: 'concrete' })
    const g = api.createObject({ name: '墩', kind: 'group' })
    api.createObject({ name: '桩', kind: 'mesh', parentId: g, materialId: mat })

    const p = join(dir, 'scene.esscene')
    await api.saveTo(p)
    expect(api.isDirty()).toBe(false)

    const reopened = createSceneApi(undefined, { io })
    await reopened.loadFrom(p)
    expect(reopened.getStats().objects).toBe(2)
    expect(reopened.getObject(g)!.children).toHaveLength(1)
    expect(reopened.getMaterial(mat)!.name).toBe('混凝土')
  })

  it('文件内容坏了会被拒绝，当前文档不受影响', async () => {
    const api = createSceneApi(undefined, { io })
    api.createObject({ name: 'A', kind: 'mesh' })
    const p = join(dir, 'bad.esscene')
    writeFileSync(p, '{"formatVersion":"1.0"}', 'utf8')
    await expect(api.loadFrom(p)).rejects.toThrow(/not a valid scene|校验/)
    expect(api.getStats().objects).toBe(1)
  })

  it('覆盖保存时旧文件不会先被清空', async () => {
    const api = createSceneApi(undefined, { io })
    api.createObject({ name: 'A', kind: 'mesh' })
    const p = join(dir, 'over.esscene')
    await api.saveTo(p)
    const first = readFileSync(p, 'utf8')
    api.createObject({ name: 'B', kind: 'mesh' })
    await api.saveTo(p)
    const second = readFileSync(p, 'utf8')
    expect(second.length).toBeGreaterThan(first.length)
    expect(JSON.parse(second).objects).toBeDefined()
  })
})

describe('自动保存与恢复', () => {
  it('序列化失败时保留旧快照，后续自动保存可重试', async () => {
    vi.useFakeTimers()
    const api = createSceneApi(undefined, { io })
    const id = api.createObject({ name: '上一次成功快照', kind: 'group' })
    api.snapshotNow()
    api.updateObject(id, { name: '新的改动' })
    const stop = api.startAutoSave({ intervalMs: 100 })
    const stringify = vi.spyOn(JSON, 'stringify').mockImplementation(() => { throw new RangeError('Invalid string length') })
    try {
      await vi.advanceTimersByTimeAsync(100)
      stringify.mockRestore()
      expect(api.recoverFromSnapshot()).toBe(true)
      expect(api.getObject(id)?.name).toBe('上一次成功快照')
      api.updateObject(id, { name: '重试成功' })
      await vi.advanceTimersByTimeAsync(100)
      expect(api.recoverFromSnapshot()).toBe(true)
      expect(api.getObject(id)?.name).toBe('重试成功')
    } finally {
      stringify.mockRestore()
      stop()
      vi.useRealTimers()
    }
  })

  it('定时把脏文档写到 .autosave', async () => {
    const api = createSceneApi(undefined, { io })
    api.createObject({ name: 'A', kind: 'mesh' })
    const p = join(dir, 'auto.esscene')
    const stop = api.startAutoSave({ intervalMs: 40, path: p })
    await sleep(160)
    stop()
    const auto = `${p}.autosave`
    expect(readFileSync(auto, 'utf8')).toContain('"A"')

    const fresh = createSceneApi(undefined, { io })
    expect(await fresh.recoverFromDisk(p)).toBe(true)
    expect(fresh.getStats().objects).toBe(1)
  })

  it('没有 autosave 时恢复返回 false', async () => {
    const api = createSceneApi(undefined, { io })
    expect(await api.recoverFromDisk(join(dir, 'none.esscene'))).toBe(false)
  })

  it('autosave 坏了不恢复', async () => {
    const p = join(dir, 'broken.esscene')
    writeFileSync(`${p}.autosave`, 'not json', 'utf8')
    const api = createSceneApi(undefined, { io })
    expect(await api.recoverFromDisk(p)).toBe(false)
  })

  it('停掉自动保存后不再写盘', async () => {
    const api = createSceneApi(undefined, { io })
    const p = join(dir, 'stop.esscene')
    const stop = api.startAutoSave({ intervalMs: 30, path: p })
    stop()
    api.createObject({ name: 'A', kind: 'mesh' })
    await sleep(100)
    expect(() => readFileSync(`${p}.autosave`, 'utf8')).toThrow()
  })
})
