import { readFileSync } from 'node:fs'

import { FILES } from './fixtures/kept-files'
import { installKeptPlayback } from './kept-playback'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, startCaptionsOff, test } from './test'

test('a stalled player restarts without interrupting an audio download', async ({ page }) => {
  await hideFknNotice(page)
  await startCaptionsOff(page)
  await page.clock.install()
  await installMockPlayback(page)
  await page.unroute('**/src/player/shaka.ts*')
  await installKeptPlayback(page)
  await installEngineHook(page, audio => {
    const release = Promise.withResolvers<void>()
    const transfer = { opens: 0, starts: 0, polls: 0, finish: release.resolve }
    Object.assign(window, { transfer })
    let dropped = false
    return {
      call: async ({ method, args, next }) => {
        if (method === 'openPlayback') transfer.opens++
        if (method === 'requestSegment' && !dropped) {
          dropped = true
          document.documentElement.dataset.lostPiece = 'true'
          return new Promise(() => {})
        }
        if (method === 'cancelSegment') return
        if (method === 'downloadFormats') return {
          videoId: args[0], durationMs: 16_000, isLive: false, videoFormats: [],
          audioFormats: [{
            key: 'audio', itag: 249, kind: 'audio', codec: 'Opus', container: 'webm',
            qualityLabel: '18 kbps', mimeType: 'audio/webm; codecs="opus"', bitrate: 18_000,
          }],
        }
        if (method === 'startDownload') {
          transfer.starts++
          return { downloadId: 'file', container: 'webm', mimeType: 'audio/webm' }
        }
        if (method === 'pollDownload') {
          const first = ++transfer.polls === 1
          if (!first) await release.promise
          const data = Uint8Array.from(atob(audio), c => c.charCodeAt(0))
          const half = data.length >> 1
          return {
            videoChunks: [], audioChunks: [first ? data.slice(0, half).buffer : data.slice(half).buffer],
            loadedBytes: first ? half : data.length, done: !first,
          }
        }
        return next(...args)
      },
    }
  }, FILES.audio)

  await page.goto('/watch?v=dockvid0001')
  await expect(page.locator('html')).toHaveAttribute('data-lost-piece', 'true', { timeout: 30_000 })
  await page.getByRole('button', { name: 'Download', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Download', exact: true })
  await dialog.getByRole('button', { name: 'Download', exact: true }).click()
  const tray = page.getByRole('dialog', { name: 'Downloads' })
  await expect(tray.getByRole('progressbar')).toBeVisible()
  await expect.poll(() => page.evaluate(() => (window as unknown as { transfer: { polls: number } }).transfer.polls)).toBe(2)
  await page.clock.fastForward(20_001)
  await expect(page.locator('html')).toHaveAttribute('data-playback-recovery', /requestSegment timed out/)
  await expect.poll(() => page.locator('[data-player-root] video').evaluate((el: HTMLVideoElement) => el.currentTime), { timeout: 20_000 }).toBeGreaterThan(0.3)
  await expect(tray.getByRole('progressbar')).toBeVisible()
  const [file, state] = await Promise.all([
    page.waitForEvent('download', { timeout: 10_000 }),
    page.evaluate(() => {
      const { transfer } = window as unknown as { transfer: { starts: number, opens: number, finish: () => void } }
      transfer.finish()
      return { starts: transfer.starts, opens: transfer.opens }
    }),
  ])
  expect(state).toEqual({ starts: 1, opens: 2 })
  expect(readFileSync((await file.path())!).toString('base64')).toBe(FILES.audio)
})
