import type { Page } from '@playwright/test'

import { installGeneratedStream } from './generated-stream'
import { frameApiLog, installFrameApiMonitor } from './live-monitor'
import { expect, plainTest as test, test as generated } from './test'

// Ashland's 24/7 rail camera has a twelve-hour window and live chat. The finished broadcast is from NASA.
const LIVE = '4XYbh4Pegzw'
const ENDED = 'rSvCuSQhC3w'

const sample = (page: Page) => page.evaluate(() => {
  const video = document.querySelector<HTMLVideoElement>('[data-player-root] video')
  const manifest = (globalThis as { __liveManifest?: { manifest: string } }).__liveManifest?.manifest ?? ''
  const last = [...manifest.matchAll(/<S t="(\d+)" d="(\d+)"\/>/g)].at(-1)
  return {
    time: video?.currentTime ?? 0,
    readyState: video?.readyState ?? 0,
    // where the delivered timeline ends, which is where the server's head was when it was last answered
    edge: last ? (Number(last[1]) + Number(last[2])) / 1_000 : undefined,
  }
})

const chatRows = (page: Page) => page.locator('.log .row').count()

// the pointer over the player wakes its controls
const wake = async (page: Page) => {
  const box = (await page.locator('[data-player-root] video').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3)
}

const playback = (name: string, check: (args: { page: Page }) => Promise<void>, finished = false) => {
  test(name, { tag: '@youtube' }, check)
  generated(name + ' (generated)', async ({ page }) => {
    await installGeneratedStream(page, finished ? { duration: 7_200 } : { windowSeconds: 43_200 })
    await check({ page })
  })
}

playback('a 24/7 live stream plays near its head for 60 s on one engine, with its chat', async ({ page }) => {
  test.setTimeout(300_000)
  await installFrameApiMonitor(page)
  await page.goto(`/watch/${LIVE}`)
  await page.waitForFunction(() => performance.getEntriesByName('yt:first-frame').length > 0, null, { timeout: 120_000 })
  const chatAtStart = (await frameApiLog(page)).chatAnswers.length
  const samples: Awaited<ReturnType<typeof sample>>[] = []
  for (let second = 0; second <= 60; second += 1) {
    samples.push(await sample(page))
    await page.waitForTimeout(1_000)
  }
  // only steps of real play count: the player also jumps forward over missing media, which a frozen stream does too
  const steps = samples.slice(1).map((point, index) => {
    const step = point.time - samples[index]!.time
    return step > 0 && step < 1.5 && point.readyState >= 3 ? step : 0
  })
  const played = steps.reduce((total, step) => total + step, 0)
  const playedLast = steps.slice(-10).reduce((total, step) => total + step, 0)
  const behind = Math.max(...samples.map((point) => (point.edge ?? Infinity) - point.time))
  const edges = samples.map((point) => point.edge ?? 0)
  const advanced = edges.at(-1)! - edges[0]!
  const log = await frameApiLog(page)
  const { engineLoads, openPlayback, firstStream } = log
  const rows = await chatRows(page)
  const report = `live: played ${played.toFixed(1)} s of 60 (${playedLast.toFixed(1)} of the last 10), at most ${behind.toFixed(1)} s behind the timeline's end, `
    + `which moved ${advanced.toFixed(1)} s; engine loads ${engineLoads}, playback attempts ${openPlayback}, first stream on attempt ${firstStream?.openPlayback}, `
    + `video formats ${[...new Set(log.videoKeys)].join(' ')} against ${log.selectedVideoKeys.join(' ')}, chat rows ${rows}`
  console.log(report)
  expect(played, `the stream did not keep playing\n${report}`).toBeGreaterThan(45)
  expect(playedLast, `the stream stopped playing before the end\n${report}`).toBeGreaterThan(7)
  expect(behind, `the playhead fell behind the live timeline\n${report}`).toBeLessThan(60)
  // the timeline follows the server's head in real time, not a race through the 12 h DVR window behind it
  expect(advanced).toBeGreaterThan(30)
  expect(advanced).toBeLessThan(90)
  // An unanswered attempt before YouTube sends the first stream is a startup retry.
  // Once it sends one, even an unsuccessful attempt to reopen it must fail this check.
  expect(log.selectedVideoKeys, report).toHaveLength(1)
  expect(engineLoads, `the engine was replaced\n${report}`).toBe(firstStream?.engineLoads)
  expect(openPlayback, `the playback was opened again\n${report}`).toBe(firstStream?.openPlayback)
  // Shaka asks for the format the frame's session already streams
  expect([...new Set(log.videoKeys)]).toEqual(log.selectedVideoKeys)
  expect(rows, report).toBeGreaterThan(0)
  expect(log.chatAnswers.length, report).toBeGreaterThan(chatAtStart)
})

playback('the live bar seeks back through the stream\'s 12 h window, and Live takes it back to the edge', async ({ page }) => {
  test.setTimeout(300_000)
  await page.goto(`/watch/${LIVE}`)
  const time = () => page.locator('[data-player-root] video').evaluate((video) => (video as HTMLVideoElement).currentTime)
  const seek = page.getByRole('slider', { name: 'Seek' })
  const live = page.getByRole('button', { name: 'Live', exact: true })
  const back = page.getByRole('button', { name: 'Skip ahead to live broadcast' })
  await expect(live).toBeDisabled({ timeout: 120_000 })
  await expect(seek).toHaveAttribute('aria-valuetext', 'Live')
  // youtube.com's bar spans the 12 h of the stream its server still serves (measured 2026-11-11)
  expect(Number(await seek.getAttribute('aria-valuemax'))).toBeGreaterThan(11 * 3_600)
  const edge = await time()

  await wake(page)
  const bar = (await seek.boundingBox())!
  await seek.click({ position: { x: bar.width / 2, y: bar.height - 2 } })
  await expect(back).toBeEnabled()
  // the bar names the point by how far behind the edge it is, as youtube.com does
  await expect(seek).toHaveAttribute('aria-valuetext', /^-[56]:\d\d:\d\d$/)
  const behind = await time()
  expect(edge - behind).toBeGreaterThan(5 * 3_600)
  await expect.poll(time, { timeout: 60_000 }).toBeGreaterThan(behind + 5)

  await wake(page)
  await back.click()
  await expect(live).toBeDisabled()
  const returned = await time()
  expect(returned).toBeGreaterThan(edge)
  await expect.poll(time, { timeout: 60_000 }).toBeGreaterThan(returned + 5)

  // the keys step through the window as well: j is 10 s back, past the edge, and End is the edge again
  await page.keyboard.press('j')
  await expect(back).toBeEnabled()
  await page.keyboard.press('End')
  await expect(live).toBeDisabled()
})

test('live chat keeps polling across an engine reset', async ({ page }) => {
  test.setTimeout(300_000)
  await installFrameApiMonitor(page)
  await page.goto(`/watch/${LIVE}`)
  await expect.poll(() => chatRows(page), { timeout: 120_000 }).toBeGreaterThan(0)
  // the dev server hands back the app's own module instance, so this is the reset the player itself makes
  await page.evaluate(async (module) => {
    const client = await import(/* @vite-ignore */ module) as { resetEngine: () => void }
    client.resetEngine()
  }, '/src/engine/client.ts')
  const resetAt = await page.evaluate(() => Date.now())
  const rows = await chatRows(page)
  // an answer parks up to 6 s, so a chat that keeps polling answers about every 6 s; one that stopped answers once or never
  await expect.poll(async () => (await frameApiLog(page)).chatAnswers.filter((at) => at > resetAt).length, { timeout: 60_000 })
    .toBeGreaterThanOrEqual(3)
  await expect.poll(() => chatRows(page), { timeout: 60_000 }).toBeGreaterThan(rows)
})

playback('a finished stream plays as a normal video', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto(`/watch/${ENDED}`)
  const time = () => page.locator('[data-player-root] video').evaluate((video) => (video as HTMLVideoElement).currentTime)
  await expect.poll(time, { timeout: 120_000 }).toBeGreaterThan(1)
  const duration = await page.locator('[data-player-root] video').evaluate((video) => (video as HTMLVideoElement).duration)
  expect(Number.isFinite(duration) && duration > 3_600, `duration ${duration}`).toBe(true)
  await expect(page.getByRole('button', { name: /^(Live|Skip ahead to live broadcast)$/ })).toHaveCount(0)
  const from = await time()
  await expect.poll(time, { timeout: 30_000 }).toBeGreaterThan(from + 3)
}, true)
