import type { ConsoleMessage } from '@playwright/test'

import { expect, test } from './test'

test('plays a complete static YouTube video', async ({ page }) => {
  test.setTimeout(420_000)
  const logs: string[] = []
  page.on('console', (message) => logs.push(message.text()))
  await page.goto('/watch/dQw4w9WgXcQ')
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 30_000 })
  const video = page.locator('video')
  await expect(video).toBeVisible()
  const fail = async (error: Error): Promise<never> => {
    const media = await video.evaluate((element) => {
      const player = element as HTMLVideoElement
      return {
        currentTime: player.currentTime,
        duration: player.duration,
        ended: player.ended,
        networkState: player.networkState,
        paused: player.paused,
        readyState: player.readyState,
        buffered: Array.from({ length: player.buffered.length }, (_, index) => [
          player.buffered.start(index),
          player.buffered.end(index),
        ]),
        error: player.error?.message,
      }
    })
    const api = await page.locator('html').getAttribute('data-frame-api').catch(() => null)
    const segmentStartMs = await page.locator('html').getAttribute('data-segment-start-ms').catch(() => null)
    const content = await page.locator('main').innerText()
    throw new Error(`${error.message}\nmedia=${JSON.stringify(media)}\napi=${api}\nsegmentStartMs=${segmentStartMs}\ncontent=${JSON.stringify(content)}\nconsole=${JSON.stringify(logs)}`)
  }
  await expect.poll(
    () => video.evaluate((element) => (element as HTMLVideoElement).currentTime),
    { timeout: 100_000 },
  ).toBeGreaterThan(0).catch(fail)
  // at double speed every segment is still asked for, appended and played, in half the time
  await video.evaluate((element) => { (element as HTMLVideoElement).playbackRate = 2 })
  await expect.poll(
    () => video.evaluate((element) => (element as HTMLVideoElement).duration),
    { timeout: 30_000 },
  ).toBeGreaterThan(120).catch(fail)
  expect(await video.evaluate((element) => (element as HTMLVideoElement).duration)).toBeLessThan(240)
  await expect.poll(
    async () => Number(await page.locator('html').getAttribute('data-segment-start-ms')),
    { timeout: 150_000 },
  ).toBeGreaterThanOrEqual(60_000).catch(fail)
  await expect.poll(
    () => video.evaluate((element) => (element as HTMLVideoElement).ended),
    { timeout: 180_000 },
  ).toBe(true).catch(fail)
})

test('starts repeated playback sessions in one frame', async ({ page }) => {
  test.setTimeout(300_000)
  const logs: string[] = []
  const startupWarnings: { text: string, location: ReturnType<ConsoleMessage['location']> }[] = []
  page.on('console', (message) => {
    logs.push(message.text())
    if (logs.length > 100) logs.shift()
    if (message.text().includes('target origin provided') || message.text().startsWith('CAUGHT ERROR')) {
      startupWarnings.push({ text: message.text(), location: message.location() })
    }
  })
  await page.goto('/watch/dQw4w9WgXcQ')
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 30_000 })
  // The pointer can land over a recommendation when Watch replaces the dock.
  const video = page.locator('[data-player-root] video')
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    if (attempt > 1) {
      await page.evaluate(() => {
        history.pushState(null, '', '/')
        dispatchEvent(new PopStateEvent('popstate'))
      })
      /* leaving the watch page KEEPS the video playing in the miniplayer, so close the dock first or the next attempt re-measures the running session */
      await page.getByRole('button', { name: 'Close miniplayer' }).click()
      await expect(video).toHaveCount(0)
      await page.evaluate(() => {
        history.pushState(null, '', '/watch/dQw4w9WgXcQ')
        dispatchEvent(new PopStateEvent('popstate'))
      })
    }
    await expect(video).toBeVisible()
    await expect.poll(
      () => video.evaluate((element) => (element as HTMLVideoElement).currentTime),
      { timeout: 100_000, message: `playback session ${attempt} did not start` },
    ).toBeGreaterThan(1).catch(async (error) => {
      const api = await page.locator('html').getAttribute('data-frame-api').catch(() => null)
      throw new Error(`${error.message}\napi=${api}\nconsole=${JSON.stringify(logs)}`)
    })
  }
  expect(startupWarnings).toEqual([])
})

test('starts promptly with sound and sustains fast playback after rapid seeks', async ({ page }) => {
  test.setTimeout(300_000)
  await page.goto('/watch/dQw4w9WgXcQ')
  const video = page.locator('video')
  await expect.poll(
    () => video.evaluate((element) => (element as HTMLVideoElement).currentTime),
    { timeout: 35_000, message: 'playback did not start within 35 seconds' },
  ).toBeGreaterThan(1)
  await expect(page.locator('html')).toHaveAttribute('data-player-engine', 'shaka')
  // a browser that lets a video start with sound leaves nothing to ask for
  expect(await video.evaluate((element) => {
    const { muted, paused } = element as HTMLVideoElement
    return { muted, paused }
  })).toEqual({ muted: false, paused: false })
  await expect(page.getByRole('region', { name: 'Audio permission' })).toHaveCount(0)

  for (const target of [150, 30, 120]) {
    await video.evaluate((element, time) => {
      const player = element as HTMLVideoElement
      player.playbackRate = 2
      player.currentTime = time
    }, target)
    await page.waitForTimeout(500)
  }

  await video.evaluate(async (element) => {
    const player = element as HTMLVideoElement
    player.currentTime = 60
    await player.play().catch(() => {})
  })
  await expect.poll(
    () => video.evaluate((element) => (element as HTMLVideoElement).currentTime),
    { timeout: 10_000, message: 'playback did not resume promptly after rapid seeks' },
  ).toBeGreaterThan(64)
  expect(await video.evaluate((element) => (element as HTMLVideoElement).playbackRate)).toBe(2)

  // new segments keep coming while it plays: the buffer it plays from grows at its end too
  const progress = () => video.evaluate((element) => {
    const { buffered, currentTime } = element as HTMLVideoElement
    const ends = Array.from({ length: buffered.length }, (_, index) => ({ start: buffered.start(index), end: buffered.end(index) }))
    return { currentTime, bufferedTo: ends.find(({ start, end }) => start <= currentTime && currentTime <= end)?.end ?? currentTime }
  })
  // one wait for the line right after the seeks may pass, then it has to go on for six seconds
  await expect(async () => {
    const before = await progress()
    await page.waitForTimeout(6_000)
    const after = await progress()
    expect(after.currentTime - before.currentTime).toBeGreaterThan(9)
    expect(after.bufferedTo - before.bufferedTo).toBeGreaterThanOrEqual(5)
  }).toPass({ timeout: 30_000 })
})

test('rebuilds the engine after a lost segment request', async ({ page }) => {
  test.setTimeout(180_000)
  await page.route('**/__yt_engine__/local.ts*', async (route) => {
    const response = await route.fetch()
    const source = await response.text()
    const patched = source.replace(
      /const startLocalEngine =/,
      'const __origStartLocalEngine =',
    ) + `
export const startLocalEngine = async (opts) => {
  const handle = await __origStartLocalEngine(opts);
  const origReq = handle.api.requestSegment;
  handle.api.requestSegment = (req, progress) => {
    if (!window.__testDroppedSegment) {
      window.__testDroppedSegment = true;
      document.documentElement.dataset.testDroppedSegment = 'true';
      return new Promise(() => {});
    }
    return origReq(req, progress);
  };
  return handle;
};
`.replace('export { __origStartLocalEngine as startLocalEngine }', '')
    await route.fulfill({ response, body: patched })
  })
  // the page waits 20 s for a segment that says nothing: here only the rebuild after it matters
  await page.route('**/src/engine/client.ts*', async (route) => {
    const response = await route.fetch()
    const source = await response.text()
    const patched = source.replace(/(=== ['"]requestSegment['"] \? )(?:20_000|20000|2e4)/, '$18_000')
    if (patched === source) throw new Error('the time a segment has was not found in client.ts')
    await route.fulfill({ response, body: patched })
  })
  await page.goto('/watch/dQw4w9WgXcQ')
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 30_000 })
  await expect(page.locator('html')).toHaveAttribute('data-test-dropped-segment', 'true', { timeout: 75_000 })
  await expect(page.locator('html')).toHaveAttribute('data-playback-recovery', /requestSegment timed out/, { timeout: 30_000 })
  const video = page.locator('video')
  await expect.poll(
    () => video.evaluate((element) => (element as HTMLVideoElement).currentTime),
    { timeout: 150_000 },
  ).toBeGreaterThan(1)
})

test('boots the in-process engine and loads YouTube search results', async ({ page }) => {
  const errors: string[] = []
  const logs: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => logs.push(message.text()))
  await page.goto('/search/rick%20astley')
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 30_000 }).catch(async (error) => {
    const stage = await page.locator('html').getAttribute('data-stage').catch(() => null)
    throw new Error(`${error.message}\nstage=${stage}\nconsole=${JSON.stringify(logs)}`)
  })
  await expect(page.locator('html')).toHaveAttribute('data-stage', 'ready')
  await expect(page.getByRole('heading', { name: 'Results for rick astley' })).toBeVisible()
  await expect(page.locator('article').first()).toBeVisible({ timeout: 75_000 }).catch(async (error) => {
    const content = await page.locator('main').innerText()
    const api = await page.locator('html').getAttribute('data-frame-api').catch(() => null)
    const request = await page.locator('html').getAttribute('data-frame-request')
    const response = await page.locator('html').getAttribute('data-frame-response')
    throw new Error(`${error.message}\ncontent=${JSON.stringify(content)}\nrequest=${request}\nresponse=${response}\napi=${api}\nconsole=${JSON.stringify(logs)}`)
  })
  expect(errors.filter((error) => error.includes('yt-client'))).toEqual([])
})
