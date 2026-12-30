import type { Page, Request } from '@playwright/test'

import { installKeptPlayback } from './kept-playback'
import { holdAnswers, releaseAnswer } from './mock-channel'
import { installMockPlayback, useFramePlayback } from './mock-playback'
import { expect, test } from './test'

/* SponsorBlock on `jNQXAC9IVRw`, whose hash prefix is 6745, which `zzzzzzzzzzz` is made to share. All replies are
   local. The tests that need native seeks play generated media through Shaka. */

const VIDEO_ID = 'jNQXAC9IVRw'

declare global {
  interface Window { playerTimes?: number[] }
}

const sponsor = (start: number, end: number) => ({ category: 'sponsor', actionType: 'skip', segment: [start, end], UUID: `${start}-${end}`, videoDuration: 19 })

const answerSponsors = async (page: Page, parts = [sponsor(5, 6.5)]) => {
  const requests: Request[] = []
  await page.route('https://sponsor.ajay.app/**', (route) => {
    requests.push(route.request())
    return route.fulfill({
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify([{ videoID: VIDEO_ID, segments: parts }, { videoID: 'zzzzzzzzzzz', segments: [sponsor(3, 4)] }]),
    })
  })
  return requests
}

// every time the player's clock reported, from the first video element on, restarts included
const logTimes = (page: Page) => page.addInitScript(() => {
  const times: number[] = []
  window.playerTimes = times
  document.addEventListener('timeupdate', (event) => {
    const video = event.target as HTMLVideoElement
    if (video.closest('[data-player-root]')) times.push(video.currentTime)
  }, true)
})

const timesFrom = async (page: Page, index: number) => (await page.evaluate(() => window.playerTimes ?? [])).slice(index)
const logged = (page: Page) => page.evaluate(() => window.playerTimes?.length ?? 0)

const startPlayback = async (page: Page, past = 0) => {
  const video = page.locator('[data-player-root] video')
  await expect(video).toBeVisible({ timeout: 60_000 })
  await expect.poll(
    () => video.evaluate(element => (element as HTMLVideoElement).currentTime),
    { timeout: 120_000, message: 'playback did not start' },
  ).toBeGreaterThan(past)
  return video
}

const currentTime = (page: Page) => page.locator('[data-player-root] video').evaluate(element => (element as HTMLVideoElement).currentTime)

// a seek made from outside the player, like the viewer's: the player's own come before playback starts
const seek = (page: Page, seconds: number) => page.locator('[data-player-root] video').evaluate((element, to) => {
  (element as HTMLVideoElement).currentTime = to
}, seconds)

const passes = (page: Page, seconds: number) =>
  expect.poll(() => currentTime(page), { timeout: 60_000, message: `playback did not pass ${seconds} s` }).toBeGreaterThan(seconds)

const marks = (page: Page) => page.locator('[data-player-root] .rail .sponsor')
const control = (page: Page, name: string) => page.locator('[data-player-root]').getByRole('button', { name, exact: true })

const within = (times: number[], low: number, high: number) => times.filter(time => time >= low && time < high)

const openWithSponsor = async (page: Page, parts?: ReturnType<typeof sponsor>[], { real = false, start = 0 } = {}) => {
  if (real) {
    await useFramePlayback(page)
    await installKeptPlayback(page)
  } else await installMockPlayback(page)
  const requests = await answerSponsors(page, parts)
  await logTimes(page)
  if (start) {
    // The sponsor part must already be known when Shaka seeks to the start time.
    await holdAnswers(page, ['openPlayback'])
    const answer = page.waitForResponse('https://sponsor.ajay.app/**')
    await page.goto(`/watch?v=${VIDEO_ID}&t=${start}`)
    await (await answer).finished()
    await releaseAnswer(page, 'openPlayback')
  } else await page.goto(`/watch?v=${VIDEO_ID}`)
  await startPlayback(page, real ? 1 : 0)
  await expect(marks(page)).toHaveCount(1, { timeout: 30_000 })
  return requests
}

test('asks SponsorBlock by hash prefix only, then skips the video\'s own sponsor part', async ({ page }) => {
  const requests = await openWithSponsor(page)

  expect(requests).toHaveLength(1)
  const [request] = requests
  const url = new URL(request!.url())
  expect(url.pathname).toBe('/api/skipSegments/6745')
  expect([url.searchParams.get('categories'), url.searchParams.get('actionTypes')]).toEqual(['["sponsor"]', '["skip"]'])
  const headers = await request!.allHeaders()
  // the page's origin alone, so a Referer was there to look at
  expect(headers.referer).toBe(`${new URL(page.url()).origin}/`)
  expect(JSON.stringify([request!.url(), headers])).not.toContain(VIDEO_ID)

  const mark = await marks(page).evaluate((element) => {
    const rail = element.parentElement!.getBoundingClientRect()
    const box = element.getBoundingClientRect()
    return { left: (box.left - rail.left) / rail.width, width: box.width / rail.width }
  })
  const duration = await page.locator('[data-player-root] video').evaluate(element => (element as HTMLVideoElement).duration)
  expect(mark.left).toBeCloseTo(5 / duration, 3)
  expect(mark.width).toBeCloseTo(1.5 / duration, 3)

  const from = await logged(page)
  await seek(page, 2.8)
  await expect(control(page, 'Skip sponsor')).toBeVisible()
  await expect(control(page, 'Undo')).toBeVisible({ timeout: 30_000 })
  await expect(control(page, 'Skip sponsor')).toHaveCount(0)
  await passes(page, 7)

  const times = await timesFrom(page, from)
  expect(within(times, 3.2, 3.8).length, 'the part of another video sharing the prefix was skipped').toBeGreaterThan(0)
  expect(within(times, 5.3, 6.5), 'the sponsor part played on').toEqual([])
})

test('Undo goes back to where the skip started and plays the part', async ({ page }) => {
  await openWithSponsor(page)
  await seek(page, 4.5)
  await expect(control(page, 'Undo')).toBeVisible({ timeout: 30_000 })
  const from = await logged(page)
  await control(page, 'Undo').click()
  await passes(page, 6.75)
  const times = await timesFrom(page, from)
  expect(Math.min(...times), 'where the skip started').toBeCloseTo(5, 0)
  expect(within(times, 5.5, 6.5).length, 'the part was skipped again').toBeGreaterThan(2)
})

test('Skip sponsor jumps over the coming part now, and Undo then plays all of it', async ({ page }) => {
  await openWithSponsor(page)
  // paused, so that the part does not come before the press
  await page.locator('[data-player-root] video').evaluate(element => (element as HTMLVideoElement).pause())
  await seek(page, 3)
  await control(page, 'Skip sponsor').click()
  await expect.poll(() => currentTime(page), { timeout: 5_000 }).toBe(6.5)

  const from = await logged(page)
  await control(page, 'Undo').click()
  await expect.poll(async () => within(await timesFrom(page, from), 3.2, 4.5).length).toBeGreaterThan(0)
  // read once, not retried: the part is under 5 s away, where Skip sponsor would show for a part not chosen
  expect(await control(page, 'Skip sponsor').count()).toBe(0)
  expect(await currentTime(page)).toBeLessThan(5)
  await passes(page, 6.75)
  expect(within(await timesFrom(page, from), 5.2, 6.5).length, 'the part was skipped after Undo').toBeGreaterThan(2)
})

// Chrome reads a seek to 8.2 back as 8.199999, inside the part, so the skip's own seek is told apart by more than equality
test('the skip of a part whose end Chrome rounds down still offers Undo', async ({ page }) => {
  test.setTimeout(240_000)
  await openWithSponsor(page, [sponsor(5, 8.2)], { real: true })
  await seek(page, 3)
  const from = await logged(page)
  await expect(control(page, 'Undo')).toBeVisible({ timeout: 30_000 })
  await passes(page, 9)
  // read once, not retried: the Undo shows from 8.2 to 13.2
  expect(await control(page, 'Undo').count()).toBe(1)
  expect(await currentTime(page)).toBeLessThan(13)
  expect(within(await timesFrom(page, from), 6, 8.1), 'the sponsor part played on past its first second').toEqual([])
})

test('a seek into a sponsor part plays it, and leaves the Undo of an earlier skip behind', async ({ page }) => {
  await openWithSponsor(page, [sponsor(5, 7)])
  await seek(page, 4.5)
  await expect(control(page, 'Undo')).toBeVisible({ timeout: 30_000 })
  const from = await logged(page)
  await seek(page, 5.5)
  await passes(page, 7.25)
  expect(within(await timesFrom(page, from), 5.6, 7).length, 'the part the viewer sought into was skipped').toBeGreaterThan(2)
  // read once, not retried: the first skip's Undo would show again from 7 to 12
  expect(await control(page, 'Undo').count()).toBe(0)
  expect(await currentTime(page)).toBeLessThan(12)
})

test('a start inside a sponsor part still skips it, since the player\'s own seek there is not the viewer\'s', async ({ page }) => {
  test.setTimeout(240_000)
  await openWithSponsor(page, [sponsor(5, 13)], { real: true, start: 6 })
  await expect(control(page, 'Undo')).toBeVisible({ timeout: 30_000 })
  expect(await currentTime(page)).toBeGreaterThanOrEqual(13)
  const times = await timesFrom(page, 0)
  expect(within(times, 5.9, 7), 'the video did not start inside the sponsor part').not.toEqual([])
  expect(within(times, 8, 13)).toEqual([])
})

test('the video plays on while SponsorBlock never answers', async ({ page }) => {
  await installMockPlayback(page)
  let asked = 0
  await page.route('https://sponsor.ajay.app/**', () => {
    asked += 1
  })
  await page.goto(`/watch?v=${VIDEO_ID}`)
  await startPlayback(page)
  await expect.poll(() => asked).toBe(1)
  await passes(page, await currentTime(page) + 1.5)
  await expect(marks(page)).toHaveCount(0)
  await expect(control(page, 'Skip sponsor')).toHaveCount(0)
  await expect(control(page, 'Undo')).toHaveCount(0)
})

test('with Skip sponsors off, SponsorBlock is never asked and the part plays', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({ skipSponsors: false })))
  await installMockPlayback(page)
  const requests = await answerSponsors(page)
  await logTimes(page)
  await page.goto(`/watch?v=${VIDEO_ID}`)
  // the lookup waits on the watch query the title comes from, so no request before it proves nothing
  await expect(page.locator('main h1')).toHaveText('First Search Video', { timeout: 60_000 })
  await startPlayback(page)
  await seek(page, 4.5)
  await passes(page, 6.75)
  expect(within(await timesFrom(page, 0), 5.2, 6.5).length).toBeGreaterThan(2)
  expect(requests).toHaveLength(0)
  await expect(marks(page)).toHaveCount(0)
})

// the shared fixture's answers, which keep every other spec off the live data: SponsorBlock's live answer for 6745 is a 200
test('a spec that routes nothing gets the empty answers', async ({ page }) => {
  await page.goto('/privacy')
  const answers = await page.evaluate(id => Promise.all([
    'https://sponsor.ajay.app/api/skipSegments/6745',
    // its live answer for this video carries its counts, with its id and date
    `https://returnyoutubedislikeapi.com/votes?videoId=${id}`,
  ].map(url => fetch(url).then(async response => [response.status, await response.json()]))), VIDEO_ID)
  expect(answers).toEqual([[404, []], [200, { likes: 0, dislikes: 0 }]])
})

test('Settings turns Skip sponsors off and on, and credits SponsorBlock', async ({ page }) => {
  await page.goto('/settings')
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Add-ons', exact: true }).click()
  const toggle = page.getByRole('checkbox', { name: 'Skip sponsors' })
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}').skipSponsors)).toBe(false)
  await toggle.click()
  await expect(toggle).toBeChecked()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}').skipSponsors)).toBe(true)
  const row = page.locator('main .row').filter({ has: toggle })
  await expect(row).toHaveText('Skip sponsors')
  await expect(page.getByRole('link', { name: 'Visit SponsorBlock' })).toHaveAttribute('href', 'https://sponsor.ajay.app')
})
