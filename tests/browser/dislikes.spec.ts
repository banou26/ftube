import type { Page, Request, Route } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, test } from './test'

/* Dislike counts on the watch page of a made-up video with 5K likes, with Return YouTube Dislike answered by the spec. */

const VIDEO_ID = 'dockvid0001'
const LOOKUP_URL = `https://returnyoutubedislikeapi.com/votes?videoId=${VIDEO_ID}`

// a returnyoutubedislikeapi.com/votes answer, recorded 2026-11-09
const RICK_ROLL = { id: VIDEO_ID, dateCreated: '2022-04-09T22:01:38.222268Z', likes: 19496469, rawDislikes: 6720, rawLikes: 130554, dislikes: 521680, rating: 4.895758593863998, viewCount: 1835084823, deleted: false }

const answer = (body: unknown, status = 200) => (route: Route) =>
  route.fulfill({ status, headers: { 'access-control-allow-origin': '*' }, json: body })

const routeLookups = async (page: Page, handle: (route: Route) => unknown) => {
  const requests: Request[] = []
  await page.route('https://returnyoutubedislikeapi.com/**', (route) => {
    requests.push(route.request())
    return handle(route)
  })
  return requests
}

const likeButtons = (page: Page) => ({
  like: page.locator('main .like-pill .like'),
  dislike: page.locator('main .like-pill .dislike'),
})

// the lookup's answer has reached the page and a render has passed since
const answered = async (page: Page) => {
  const response = await page.waitForResponse(LOOKUP_URL)
  await response.finished()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}

// a lookup routed by a spec wins over the made-up video's own answer
test.beforeEach(({ page }) => installMockPlayback(page))

test('shows the dislike count in the Dislike button, written like the like count', async ({ page }) => {
  const requests = await routeLookups(page, answer(RICK_ROLL))
  await page.goto(`/watch?v=${VIDEO_ID}`)
  const { like, dislike } = likeButtons(page)
  await expect(dislike).toHaveText('522K', { timeout: 30_000 })
  await expect(like).toHaveText('5K')

  expect(requests.map(request => `${request.method()} ${request.url()}`)).toEqual([`GET ${LOOKUP_URL}`])
  // a custom header would cost a preflight and is not needed
  const sent = Object.keys(await requests[0]!.allHeaders())
  expect(sent.filter(name => !/^(accept|accept-language|origin|referer|user-agent|sec-[a-z-]+)$/.test(name))).toEqual([])

  // the count, not the thumb's own span
  const text = (button: typeof like) => button.locator('span', { hasText: /\S/ }).evaluate((element) => {
    const style = getComputedStyle(element)
    return `${style.fontSize} ${style.fontWeight}`
  })
  expect(await text(dislike)).toBe(await text(like))
})

test('shows no count when the service is over its rate limit', async ({ page }) => {
  // a body that would show a count, so only the status keeps it hidden
  const requests = await routeLookups(page, answer(RICK_ROLL, 429))
  const done = answered(page)
  await page.goto(`/watch?v=${VIDEO_ID}`)
  await done
  const { like, dislike } = likeButtons(page)
  await expect(like).toHaveText('5K', { timeout: 30_000 })
  expect(requests).toHaveLength(1)
  await expect(dislike).toHaveText('')
})

test('renders the watch page without waiting for a lookup that never answers', async ({ page }) => {
  const requests = await routeLookups(page, () => {})
  await page.goto(`/watch?v=${VIDEO_ID}`)
  await expect.poll(() => requests.length, { timeout: 30_000 }).toBe(1)
  const { like, dislike } = likeButtons(page)
  await expect(page.locator('main h1')).toBeVisible({ timeout: 30_000 })
  await expect(like).toHaveText('5K')
  await expect(dislike).toHaveText('')
  const video = page.locator('[data-player-root] video')
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime), { timeout: 30_000 }).toBeGreaterThan(1)
})

test('asks for nothing while the setting is off', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({ showDislikes: false })))
  const requests = await routeLookups(page, answer(RICK_ROLL))
  await page.goto(`/watch?v=${VIDEO_ID}`)
  const { like, dislike } = likeButtons(page)
  // the lookup starts as the page mounts, long before the watch answer brings the like count
  await expect(like).toHaveText('5K', { timeout: 30_000 })
  expect(requests).toHaveLength(0)
  await expect(dislike).toHaveText('')
})
