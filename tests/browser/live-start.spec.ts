import { installGeneratedStream } from './generated-stream'
import { frameApiLog, installFrameApiMonitor } from './live-monitor'
import { expect, hideFknNotice, test } from './test'

for (const [how, wait] of [['at once', 0], ['only after eleven seconds', 11_000]] as const) {
  test(`a live stream that starts ${how} plays at live`, async ({ page }) => {
    test.setTimeout(120_000)
    await hideFknNotice(page)
    await installGeneratedStream(page, { wait })
    await installFrameApiMonitor(page)
    await page.goto('/watch?v=dockvid0001')
    const time = () => page.locator('[data-player-root] video').evaluate(video => (video as HTMLVideoElement).currentTime)
    await expect.poll(time, { timeout: 60_000 }).toBeGreaterThan(20.5)
    const started = await time()
    await expect.poll(time, { timeout: 30_000 }).toBeGreaterThan(started + 3)
    await expect(page.getByRole('button', { name: 'Live', exact: true })).toBeDisabled()
    expect(await frameApiLog(page)).toMatchObject({ engineLoads: 1, openPlayback: 1, selectedVideoKeys: ['278:'] })
  })
}

test('Live after a pause shows the stream within a second', async ({ page }) => {
  test.setTimeout(120_000)
  await hideFknNotice(page)
  await installGeneratedStream(page)
  await page.goto('/watch?v=dockvid0001')
  const video = page.locator('[data-player-root] video')
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime), { timeout: 60_000 }).toBeGreaterThan(20.5)
  await page.keyboard.press('k')
  // longer than what is loaded for a paused player
  await page.waitForTimeout(25_000)
  const took = video.evaluate(async (element) => {
    const next = (name: string) => new Promise(resolve => element.addEventListener(name, resolve, { once: true }))
    await next('seeking')
    const from = performance.now()
    await next('seeked')
    return performance.now() - from
  })
  // the next list would come 2.5 s after this one
  await page.evaluate(() => new Promise<void>((resolve) => { (globalThis as { __listed?: () => void }).__listed = resolve }))
  await page.getByRole('button', { name: 'Skip ahead to live broadcast' }).click()
  expect(await took).toBeLessThan(900)
})
