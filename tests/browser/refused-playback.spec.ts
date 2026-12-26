import { STREAM_REFUSED, YOUTUBE_REFUSES } from '../../src/frame/protocol'
import { installEngineHook } from './mock-engine'
import { rejectFramePlayback } from './mock-playback'
import { setupShortsRoutes } from './mock-shorts'
import { expect, hideFknNotice, test } from './test'

test('a refused video says so while it is tried again a few times, and after that, with Retry (APP-2508)', async ({ page }) => {
  await hideFknNotice(page)
  await page.clock.install()
  await rejectFramePlayback(page, `${STREAM_REFUSED} (SABR stream status 2 after 3 attempts)`)
  await page.goto('/watch?v=dockvid0001')
  const tries = () => page.locator('html').getAttribute('data-playback-attempts')
  const status = page.locator('.playback-status')
  const retry = page.getByRole('button', { name: 'Retry', exact: true })
  const now = () => page.evaluate(() => Date.now())
  // moves the page's clock on until the video is tried again, and says how long that took on it
  const nextTry = async (count: number) => {
    const since = await now()
    await expect.poll(async () => {
      await page.clock.fastForward(1_000)
      return tries()
    }, { message: `try ${count} did not come`, intervals: [50], timeout: 30_000 }).toBe(String(count))
    return await now() - since
  }

  await expect.poll(tries, { timeout: 30_000 }).toBe('1')
  for (const [index, wait] of [5_000, 15_000, 45_000].entries()) {
    await expect(status).toContainText(`${YOUTUBE_REFUSES}. Trying again`)
    // the wait began a moment before the clock was read
    expect(await nextTry(index + 2)).toBeGreaterThan(wait - 1_000)
  }
  await expect(status).not.toContainText('Trying again')
  await expect(status).toContainText(YOUTUBE_REFUSES)
  await expect(retry).toBeVisible()
  await page.clock.fastForward(60_000)
  await expect(status).toHaveCount(1)
  expect(await tries()).toBe('4')

  // the viewer's own try is made at once, and the waits start again after it
  await retry.click()
  await expect.poll(tries).toBe('5')
  await nextTry(6)
  // and so is one made during a wait
  await expect(status).toContainText('Trying again')
  await retry.click()
  await expect.poll(tries).toBe('7')
})

test('a Short that was refused while it was loaded ahead is asked for anew once it is seen', async ({ page }) => {
  await page.clock.install()
  await setupShortsRoutes(page)
  await installEngineHook(page, ({ words }) => ({
    call: ({ method, args, next }) => {
      const { dataset } = document.documentElement
      if (method !== 'openPlayback' || args[0] !== 'shortvid002' || dataset.answers) return next(...args)
      dataset.tries = String(Number(dataset.tries ?? 0) + 1)
      throw new Error(words)
    },
  }), { words: `${STREAM_REFUSED} (SABR stream status 2 after 3 attempts)` })
  await page.goto('/shorts/shortvid001')
  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-tries', '1', { timeout: 60_000 })
  // until every wait is spent
  await expect.poll(async () => {
    await page.clock.fastForward(1_000)
    return html.getAttribute('data-tries')
  }, { intervals: [50], timeout: 60_000 }).toBe('4')
  await html.evaluate((element) => { element.dataset.answers = 'yes' })
  await page.keyboard.press('ArrowDown')
  const next = page.locator('[data-short-id="shortvid002"]')
  await expect(next.locator('video')).toHaveJSProperty('paused', false)
  await expect(next.locator('.status')).toHaveCount(0)
})

test('a refused Short says so as soon as the first try fails, and is tried again a few times by itself', async ({ page }) => {
  await page.clock.install()
  await setupShortsRoutes(page)
  await installEngineHook(page, ({ words }) => ({
    call: ({ method, args, next }) => {
      if (method !== 'openPlayback') return next(...args)
      const { dataset } = document.documentElement
      if (args[0] === 'shortvid001') dataset.tries = String(Number(dataset.tries ?? 0) + 1)
      throw new Error(words)
    },
  }), { words: `${STREAM_REFUSED} (SABR stream status 2 after 3 attempts)` })
  await page.goto('/shorts/shortvid001')
  const tries = page.locator('html')
  const status = page.locator('[data-shorts-player-root]').first().locator('.status')
  await expect(tries).toHaveAttribute('data-tries', '1', { timeout: 60_000 })
  for (const [index, wait] of [5_000, 15_000, 45_000].entries()) {
    await expect(status).toContainText(`${YOUTUBE_REFUSES}. Trying again`)
    await expect(tries).toHaveAttribute('data-tries', String(index + 1))
    await page.clock.runFor(wait)
    await expect(tries).toHaveAttribute('data-tries', String(index + 2))
  }
  await expect(status).toHaveText(`${YOUTUBE_REFUSES}Retry`)
  await status.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(tries).toHaveAttribute('data-tries', '5')
  await expect(status).toContainText('Trying again')
})
