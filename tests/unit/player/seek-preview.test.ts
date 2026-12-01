import { describe, expect, it } from 'vite-plus/test'

import { layoutSeekPreview } from '../../../src/player/seek-preview'

const BOARD = {
  templateUrl: 'https://i.ytimg.com/sb/demo/M$M.jpg',
  thumbnailWidth: 320,
  thumbnailHeight: 180,
  thumbnailCount: 100,
  intervalMs: 1_000,
  columns: 5,
  rows: 5,
  sheetCount: 4,
}

const FRAME = {
  url: 'https://i.ytimg.com/sb/demo/M0.jpg',
  x: 640,
  y: 360,
  width: 320,
  height: 180,
}

describe('layoutSeekPreview', () => {
  it('keeps full 320x180 storyboard dimensions on desktop and clamps near rail edges', () => {
    const center = layoutSeekPreview({
      ratio: 0.5,
      railWidth: 1_000,
      playerHeight: 562,
      frame: FRAME,
      board: BOARD,
      heatmapVisible: false,
      previewWidth: 324,
    })
    expect(center).toEqual({
      clampedLeft: 500,
      frameWidth: 320,
      frameHeight: 180,
      sheetWidth: 1_600,
      bgX: 640,
      bgY: 360,
    })

    const leftEdge = layoutSeekPreview({
      ratio: 0.01,
      railWidth: 1_000,
      playerHeight: 562,
      frame: FRAME,
      board: BOARD,
      heatmapVisible: false,
      previewWidth: 324,
    })
    expect(leftEdge.clampedLeft).toBe(162)

    const rightEdge = layoutSeekPreview({
      ratio: 0.99,
      railWidth: 1_000,
      playerHeight: 562,
      frame: FRAME,
      board: BOARD,
      heatmapVisible: false,
      previewWidth: 324,
    })
    expect(rightEdge.clampedLeft).toBe(1_000 - 162)
  })

  it('scales thumbnails proportionally on 390px and 320px mobile players with and without heatmap', () => {
    const phone390Normal = layoutSeekPreview({
      ratio: 0.5,
      railWidth: 366,
      playerHeight: 219,
      frame: FRAME,
      board: BOARD,
      heatmapVisible: false,
    })
    expect(phone390Normal.frameWidth).toBe(153)
    expect(phone390Normal.frameHeight).toBe(86)
    expect(phone390Normal.sheetWidth).toBeCloseTo(153 * 5, 0)
    expect(phone390Normal.bgX).toBeCloseTo(phone390Normal.frameWidth! * 2, 0)
    expect(phone390Normal.bgY).toBeCloseTo(phone390Normal.frameHeight! * 2, 0)

    const phone390Heatmap = layoutSeekPreview({
      ratio: 0.5,
      railWidth: 366,
      playerHeight: 219,
      frame: FRAME,
      board: BOARD,
      heatmapVisible: true,
    })
    expect(phone390Heatmap.frameHeight).toBe(59)
    expect(phone390Heatmap.frameWidth).toBe(105)

    const phone320Normal = layoutSeekPreview({
      ratio: 0.5,
      railWidth: 296,
      playerHeight: 180,
      frame: FRAME,
      board: BOARD,
      heatmapVisible: false,
    })
    expect(phone320Normal.frameHeight).toBe(60)
    expect(phone320Normal.frameWidth).toBe(107)

    const phone320Heatmap = layoutSeekPreview({
      ratio: 0.5,
      railWidth: 296,
      playerHeight: 180,
      frame: FRAME,
      board: BOARD,
      heatmapVisible: true,
    })
    expect(phone320Heatmap.frameHeight).toBe(24)
    expect(phone320Heatmap.frameWidth).toBe(43)
  })

  it('uses wider measured preview width (such as long chapter pills) when clamping to edges', () => {
    const wideChapter = layoutSeekPreview({
      ratio: 0.98,
      railWidth: 296,
      playerHeight: 180,
      frame: FRAME,
      board: BOARD,
      heatmapVisible: false,
      previewWidth: 240,
    })
    expect(wideChapter.clampedLeft).toBe(296 - 120)
  })
})
