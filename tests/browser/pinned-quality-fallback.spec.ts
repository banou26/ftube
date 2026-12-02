import { expect, plainTest as test } from './test'

const VIDEO_ID = 'dQw4w9WgXcQ'

test('pinned 2160p steps down smoothly instead of timing out or freezing when segment throughput cannot carry 4K', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'WebKit does not expose 2160p VP9/AV1 in MediaSource for pinned 4K reproduction')
  test.setTimeout(180_000)

  await page.setViewportSize({ width: 1280, height: 720 })
  await page.addInitScript(() => {
    if (window === top) {
      localStorage.setItem('yt-client:settings', JSON.stringify({ quality: 2160, captionsEnabled: false, captionsChosen: true }))
      return
    }
    // Pace large engine-frame media streams at ~4 Mbps (500 B/ms, 25 KB chunks) so pinned 2160p cannot sustain real time.
    const bytesPerMs = 500
    const chunkSize = 25_000
    const nativeRead = Reflect.get(ReadableStreamDefaultReader.prototype, 'read') as ReadableStreamDefaultReader<Uint8Array>['read']
    const states = new WeakMap<ReadableStreamDefaultReader<Uint8Array>, {
      queue: Uint8Array[]
      offset: number
      totalBytes: number
      nextAt: number
      done: boolean
    }>()
    ReadableStreamDefaultReader.prototype.read = async function (this: ReadableStreamDefaultReader<Uint8Array>) {
      let state = states.get(this)
      if (!state) {
        state = { queue: [], offset: 0, totalBytes: 0, nextAt: performance.now(), done: false }
        states.set(this, state)
      }
      while (state.queue.length === 0 && !state.done) {
        const result = await nativeRead.call(this)
        if (result.done) {
          state.done = true
          break
        }
        if (result.value instanceof Uint8Array && result.value.byteLength > 0) {
          state.totalBytes += result.value.byteLength
          state.queue.push(result.value)
        } else {
          return result
        }
      }
      if (state.queue.length === 0) return { done: true, value: undefined }
      if (state.totalBytes < 200_000) {
        return { done: false, value: state.queue.shift() }
      }
      const head = state.queue[0]!
      const take = Math.min(chunkSize, head.byteLength - state.offset)
      const slice = head.subarray(state.offset, state.offset + take)
      state.offset += take
      if (state.offset >= head.byteLength) {
        state.queue.shift()
        state.offset = 0
      }
      const now = performance.now()
      const waitMs = Math.max(0, state.nextAt - now)
      state.nextAt = Math.max(now, state.nextAt) + take / bytesPerMs
      if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs))
      return { done: false, value: slice }
    }
  })

  await page.goto(`/watch?v=${VIDEO_ID}`)
  const video = page.locator('[data-player-root] video')
  await expect(video).toBeVisible({ timeout: 60_000 })

  const readState = () => page.evaluate(() => {
    const el = document.querySelector<HTMLVideoElement>('[data-player-root] video')
    const badge = document.querySelector<HTMLElement>('[data-quality-badge]')
    const settings = JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}') as { quality?: unknown }
    return {
      currentTime: el?.currentTime ?? 0,
      videoHeight: el?.videoHeight ?? 0,
      badge: badge?.dataset.qualityBadge ?? '',
      playbackRecovery: document.documentElement.dataset.playbackRecovery ?? '',
      savedQuality: settings.quality,
    }
  })

  await expect.poll(async () => {
    const state = await readState()
    return state.videoHeight > 0 && state.videoHeight < 2160 && state.currentTime >= 2
  }, { timeout: 90_000, message: 'pinned 2160p did not step down and start playing on constrained link' }).toBe(true)

  const afterStepDown = await readState()
  await expect.poll(async () => (await readState()).currentTime, {
    timeout: 45_000,
    message: 'playback froze after stepping down from pinned 2160p',
  }).toBeGreaterThan(afterStepDown.currentTime + 3)

  const finalState = await readState()
  expect(finalState.playbackRecovery).toBe('')
  expect(finalState.savedQuality).toBe(2160)
  expect(finalState.videoHeight).toBeGreaterThan(0)
  expect(finalState.videoHeight).toBeLessThan(2160)
  expect(finalState.badge).not.toBe('4K')
})
