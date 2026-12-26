import { STREAM_REFUSED, YOUTUBE_REFUSES } from '../../src/frame/protocol'
import { rejectFramePlayback } from './mock-playback'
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
