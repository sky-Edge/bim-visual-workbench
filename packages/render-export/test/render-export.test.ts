import { describe, expect, it } from 'vitest'
import {
  batchImageFileName,
  buildBatchCsv,
  buildFfmpegArgs,
  estimateProgress,
  frameCountForRange,
  frameTimeFor,
  imageExtension,
  resolutionOf,
  sanitizeFilePart,
  singleImageFileName,
  videoFileName,
} from '../src'

describe('C7 导出内核', () => {
  it('分辨率表含 1080p/2K/4K/A4', () => {
    expect(resolutionOf('hd')).toMatchObject({ width: 1920, height: 1080 })
    expect(resolutionOf('a4')).toMatchObject({ width: 3508, height: 2480 })
    expect(resolutionOf('4k')).toMatchObject({ width: 3840, height: 2160 })
    expect(resolutionOf('unknown')).toMatchObject({ width: 1920, height: 1080 })
  })

  it('文件名清洗 Windows 非法字符与首尾点空格', () => {
    expect(sanitizeFilePart('  A/B:C*D?  ')).toBe('A_B_C_D_')
    expect(sanitizeFilePart('..')).toBe('未命名')
    expect(sanitizeFilePart('第三孔箱梁（架设中）')).toBe('第三孔箱梁（架设中）')
  })

  it('单图与批量图命名符合项目_部位_机位_序号', () => {
    expect(
      batchImageFileName({
        projectName: '沪昆铁路',
        partName: '跨线桥',
        cameraName: '鸟瞰',
        index: 2,
        format: 'png',
      })
    ).toBe('沪昆铁路_跨线桥_鸟瞰_02.png')
    expect(imageExtension('jpeg')).toBe('jpg')
    expect(
      singleImageFileName({ projectName: '沪昆铁路', cameraName: '鸟瞰', format: 'jpeg', stamp: '20261126_200000' })
    ).toBe('沪昆铁路_鸟瞰_20261126_200000.jpg')
    expect(videoFileName('沪昆铁路', '龙门吊过孔', '鸟瞰', '20261126_200000')).toBe(
      '沪昆铁路_龙门吊过孔_鸟瞰_20261126_200000.mp4'
    )
  })

  it('批量 CSV 有 BOM、CRLF 并转义逗号', () => {
    const csv = buildBatchCsv([
      { index: 1, cameraName: '鸟瞰,主', time: 3.2, width: 1920, height: 1080, format: 'png', file: 'a.png' },
    ])
    expect(csv.startsWith('\ufeff序号,机位')).toBe(true)
    expect(csv).toContain('"鸟瞰,主"')
    expect(csv).toContain('1920×1080')
    expect(csv.endsWith('\r\n')).toBe(true)
  })

  it('视频按 [start,end) 切帧', () => {
    expect(frameCountForRange(0, 8, 25)).toBe(200)
    expect(frameCountForRange(3, 4, 25)).toBe(25)
    expect(frameCountForRange(5, 5, 25)).toBe(0)
    expect(frameTimeFor(199, 0, 25)).toBeCloseTo(7.96)
    expect(frameTimeFor(10, 3, 25)).toBeCloseTo(3.4)
  })

  it('FFmpeg 参数：软编 CRF、硬编 CQ、帧率与 faststart', () => {
    const soft = buildFfmpegArgs({
      inputPattern: 'C:\\tmp\\frame-%06d.jpg',
      outputPath: 'C:\\out\\a b.mp4',
      fps: 25,
      encoder: 'libx264',
      quality: 18,
    })
    expect(soft).toContain('libx264')
    expect(soft).toContain('-crf')
    expect(soft[soft.indexOf('-i') + 1]).toBe('C:\\tmp\\frame-%06d.jpg')
    expect(soft.join(' ')).toContain('+faststart')
    const hard = buildFfmpegArgs({
      inputPattern: 'f-%06d.jpg',
      outputPath: 'a.mp4',
      fps: 25,
      encoder: 'h264_nvenc',
      quality: 19,
    })
    expect(hard).toContain('h264_nvenc')
    expect(hard).toContain('-cq')
  })

  it('进度外推：按平均帧耗时算剩余', () => {
    expect(estimateProgress(0, 200, 0)).toBeNull()
    const e = estimateProgress(50, 200, 25000)
    expect(e?.percent).toBe(25)
    expect(e?.remainingSeconds).toBe(75)
    expect(e?.etaText).toContain('1 分')
  })
})
