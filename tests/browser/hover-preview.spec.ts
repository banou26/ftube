import type { Locator, Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { answerLookups, dismissFknNotice, expect, hideFknNotice, plainTest, test } from './test'

// Blender Guru's 4 h donut course, with English captions: long enough that every 5% of the bar is minutes. Signed-out
// results are reordered per visitor, so the row is found by its link rather than its place.
const COURSE = 'z-Xl9tGqH14'
const SEARCH = '/results?search_query=blender+guru+donut+full+course'

const courseRow = (page: Page) =>
  page.locator('article.result').filter({ has: page.locator(`a.thumb[href="/watch?v=${COURSE}"]`) })

/* The inline preview must never paint over a thumbnail it cannot yet replace: its root is an opaque black box mounted the moment the pointer lands.
   Sampled continuously because the defect is a flash, which a before-and-after assertion passes straight through. */

test('keeps the thumbnail until the preview has a frame, then fades it in', async ({ page }) => {
  test.setTimeout(240_000)

  await page.goto(SEARCH)
  const card = courseRow(page)
  await expect(card.locator('a.thumb img')).toBeVisible({ timeout: 120_000 })
  await page.waitForTimeout(3000)

  await page.evaluate(() => {
    const w = window as unknown as { __samples: { opacity: number, painted: boolean, ready: number }[] }
    w.__samples = []
    const timer = setInterval(() => {
      const video = document.querySelector('article video') as HTMLVideoElement | null
      const root = video?.parentElement
      if (!root || !video) return
      w.__samples.push({
        opacity: Number(getComputedStyle(root).opacity),
        painted: root.hasAttribute('data-painted'),
        ready: video.readyState,
      })
      if (w.__samples.length > 600) clearInterval(timer)
    }, 40)
  })

  await card.locator('a.thumb').hover()
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          (window as unknown as { __samples: { painted: boolean }[] }).__samples.some(s => s.painted)),
      { timeout: 90_000 },
    )
    .toBe(true)
  await page.waitForTimeout(1000)

  const samples = await page.evaluate(() =>
    (window as unknown as { __samples: { opacity: number, painted: boolean, ready: number }[] }).__samples)

  const tooEarly = samples.filter(sample => sample.opacity > 0.05 && sample.ready < 2)
  expect(samples.length, 'no samples were taken, so nothing was proven').toBeGreaterThan(3)
  expect(tooEarly, `the preview was visible with no decodable frame: ${JSON.stringify(tooEarly.slice(0, 3))}`)
    .toHaveLength(0)
  expect(samples.some(sample => sample.painted && sample.opacity > 0.95)).toBe(true)
})

const plain = plainTest.extend({
  page: async ({ page }, use) => {
    await hideFknNotice(page)
    await use(page)
  },
})

const seconds = (clock: string) => clock.split(':').reduce((total, part) => total * 60 + Number(part), 0)

const hoverCourse = async (page: Page) => {
  await page.goto(SEARCH)
  const card = courseRow(page)
  await expect(card.locator('a.thumb img')).toBeVisible({ timeout: 120_000 })
  await card.locator('a.thumb').hover()
  await expect(card.locator('[data-painted]')).toBeVisible({ timeout: 90_000 })
  await expect(card.locator('.scrubber')).toBeVisible()
  return card
}

const countSeeks = async (page: Page, card: Locator) => {
  await card.locator('video').evaluate((video: HTMLVideoElement) => {
    const counter = window as unknown as { seeks: number }
    counter.seeks = 0
    video.addEventListener('seeking', () => {
      counter.seeks += 1
    })
  })
  return () => page.evaluate(() => (window as unknown as { seeks: number }).seeks)
}

plain('a click on the bar seeks there, and a drag scrubs storyboard frames and seeks once, on release', async ({ page }) => {
  plain.setTimeout(240_000)
  const card = await hoverCourse(page)
  const video = card.locator('video')
  const seeks = await countSeeks(page, card)
  const duration = await video.evaluate((element: HTMLVideoElement) => element.duration)
  expect(duration).toBeGreaterThan(600)
  const bar = (await card.locator('.scrubber').boundingBox())!
  const y = bar.y + bar.height - 3
  const at = (ratio: number) => bar.x + bar.width * ratio

  await page.mouse.click(at(0.3), y)
  await expect.poll(seeks).toBe(1)
  expect(Math.abs(await video.evaluate((element: HTMLVideoElement) => element.currentTime) - duration * 0.3))
    .toBeLessThan(duration * 0.01)
  expect(new URL(page.url()).pathname).toBe('/results')

  await page.mouse.move(at(0.2), y)
  await page.mouse.down()
  const frame = card.locator('.scrub-frame')
  const shown: string[] = []
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(at(0.2 + step * 0.0625), y)
    await page.waitForTimeout(150)
    shown.push(await frame.evaluateAll((elements: HTMLElement[]) =>
      elements.map(element => element.style.backgroundImage + element.style.backgroundPosition).join()))
  }
  expect(await seeks(), 'the video seeked while the button was still down').toBe(1)
  expect(new Set(shown).size, 'the scrub frame did not follow the pointer').toBeGreaterThan(1)
  const root = (await card.locator('[data-painted]').boundingBox())!
  const cover = (await frame.boundingBox())!
  expect(cover.width).toBeGreaterThanOrEqual(root.width - 2)
  expect(cover.height).toBeGreaterThanOrEqual(root.height - 2)
  expect(Math.abs(seconds(await card.locator('.scrub-time').innerText()) - duration * 0.7)).toBeLessThan(duration * 0.01)
  const mute = card.getByRole('button', { name: /mute preview/i })
  await expect(mute).toHaveCount(0)

  await page.mouse.up()
  await expect.poll(seeks).toBeGreaterThanOrEqual(2)
  expect(await seeks()).toBe(2)
  const landed = await video.evaluate((element: HTMLVideoElement) => element.currentTime)
  expect(Math.abs(landed - duration * 0.7)).toBeLessThan(duration * 0.01)
  await expect(frame).toHaveCount(0)
  await expect(mute).toHaveCount(1)
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 30_000 })
    .toBeGreaterThan(landed + 1)
  expect(new URL(page.url()).pathname).toBe('/results')
})

plain('a playing preview counts down the time left, shows its knob only over the bar, mutes on request and stops when the pointer leaves', async ({ page }) => {
  plain.setTimeout(240_000)
  const card = await hoverCourse(page)
  const video = card.locator('video')
  const left = card.locator('[data-painted] .time')
  await expect(left).toHaveText(/^\d+(:\d{2}){1,2}$/)
  const first = seconds(await left.innerText())
  const [current, duration] = await video.evaluate((element: HTMLVideoElement) => [element.currentTime, element.duration])
  expect(Math.abs(first - (duration - current))).toBeLessThanOrEqual(2)
  await expect.poll(async () => seconds(await left.innerText()), { timeout: 15_000 }).toBeLessThan(first)

  const knob = card.locator('.knob')
  const knobOpacity = () => knob.evaluate((element: HTMLElement) => getComputedStyle(element).opacity)
  expect(await knobOpacity(), 'the knob shows at rest').toBe('0')
  const bar = (await card.locator('.scrubber').boundingBox())!
  await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height - 3)
  await expect(left).toHaveCount(0)
  await expect.poll(knobOpacity).toBe('1')
  await page.mouse.move(bar.x + bar.width / 2, bar.y - 40)
  await expect(left).toHaveCount(1)
  await expect.poll(knobOpacity).toBe('0')

  await card.getByRole('button', { name: 'Unmute preview' }).click()
  expect(await video.evaluate((element: HTMLVideoElement) => element.muted)).toBe(false)
  await card.getByRole('button', { name: 'Mute preview' }).click()
  expect(await video.evaluate((element: HTMLVideoElement) => element.muted)).toBe(true)
  expect(new URL(page.url()).pathname).toBe('/results')

  const row = (await card.boundingBox())!
  await page.mouse.move(row.x - 40, row.y + row.height / 2, { steps: 4 })
  await expect(card.locator('video')).toHaveCount(0)
})

plain('a preview shows captions by default, and its CC button turns them off', async ({ page }) => {
  plain.setTimeout(240_000)
  const card = await hoverCourse(page)
  const video = card.locator('video')
  const cc = card.getByRole('button', { name: 'Subtitles/CC' })
  await expect(cc).toHaveAttribute('aria-pressed', 'true')
  const showing = () => video.evaluate((element: HTMLVideoElement) =>
    [...element.textTracks].filter(track => track.mode === 'showing').map(track => track.activeCues?.length ?? 0))
  await expect.poll(async () => (await showing()).some(cues => cues > 0), { timeout: 20_000 }).toBe(true)

  await cc.click()
  await expect(cc).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(showing).toEqual([])
  expect(new URL(page.url()).pathname).toBe('/results')
})

plain('a click on a preview in its first 10 s opens the video from its start', async ({ page }) => {
  plain.setTimeout(240_000)
  const card = await hoverCourse(page)
  const played = await card.locator('video').evaluate((element: HTMLVideoElement) => element.currentTime)
  expect(played, 'the preview was already near 10 s, so the click proves nothing').toBeLessThan(7)
  await card.locator('[data-painted]').click({ position: { x: 40, y: 40 } })
  await expect(page).toHaveURL(new RegExp(`/watch\\?v=${COURSE}$`))
})

// what the app asks the engine for, `{ id, method, args }`, each passed on
const recordAsked = () => {
  if (window.top !== window) return
  const state = window as unknown as Asked
  state.asked = []
  const post = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'postMessage')!.value as (this: MessagePort, message: unknown, ...rest: unknown[]) => void
  MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown, ...rest: unknown[]) {
    const request = message as { method?: string, args?: unknown[] } | null
    if (request?.method) state.asked.push({ method: request.method, args: request.args ?? [] })
    return post.call(this, message, ...rest)
  } as typeof MessagePort.prototype.postMessage
}

plain('a click on a preview moved past its start opens the video where the preview is, with the card\'s params', async ({ page }) => {
  plain.setTimeout(240_000)
  await page.addInitScript(recordAsked)
  const card = await hoverCourse(page)
  const preview = card.locator('[data-painted]')
  const bar = (await card.locator('.scrubber').boundingBox())!
  await page.mouse.click(bar.x + bar.width / 2, bar.y + bar.height - 3)
  const duration = await card.locator('video').evaluate((element: HTMLVideoElement) => element.duration)
  await expect.poll(() => card.locator('video').evaluate((element: HTMLVideoElement) => element.currentTime))
    .toBeGreaterThan(duration * 0.45)
  const at = await card.locator('video').evaluate((element: HTMLVideoElement) => element.currentTime)

  await preview.click({ position: { x: 40, y: 40 } })
  await expect(page).toHaveURL(new RegExp(`/watch\\?v=${COURSE}&t=\\d+s$`))
  const asked = Number(/[?&]t=(\d+)s/.exec(page.url())![1])
  expect(Math.abs(asked - at)).toBeLessThanOrEqual(5)
  const watch = page.locator('[data-player-root] video')
  await expect.poll(() => watch.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 120_000 })
    .toBeGreaterThan(asked - 1)
  expect(await watch.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeLessThan(asked + 60)
  const requests = (method: string) => page.evaluate((method) =>
    (window as unknown as Asked).asked.filter((request) => request.method === method).map(({ args }) => args), method)
  const opens = (await requests('openPlayback')).filter(([videoId]) => videoId === COURSE).map((args) => args[2])
  expect(opens.length, 'the preview and the watch page did not both open the video').toBeGreaterThan(1)
  expect(typeof opens[0], 'the preview opened without params').toBe('string')
  expect(opens.filter((params) => params !== opens[0]), 'the watch page did not open with the card\'s params').toHaveLength(0)
  // the answer to the params leaves the end screen out, so the watch page asks for the plain page's
  await expect.poll(async () => (await requests('endScreen')).map(([videoId]) => videoId)).toContain(COURSE)
})

// youtube.com's "lofi" search has kept several 24/7 streams among its first rows (6 or 7 of 20 on 2026-11-11)
plain('a live row previews muted under a LIVE badge, and a click opens the stream at its edge', async ({ page }) => {
  plain.setTimeout(240_000)
  await page.goto('/results?search_query=lofi')
  const row = page.locator('article.result').filter({ has: page.locator('.badge.live') }).first()
  await expect(row.locator('a.thumb img')).toBeVisible({ timeout: 120_000 })
  const href = await row.locator('a.thumb').getAttribute('href')
  await row.locator('a.thumb').hover()
  const preview = row.locator('[data-painted]')
  await expect(preview).toBeVisible({ timeout: 90_000 })
  const video = row.locator('video')
  const started = await video.evaluate((element: HTMLVideoElement) => element.currentTime)
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 15_000 })
    .toBeGreaterThan(started + 1)
  expect(await video.evaluate((element: HTMLVideoElement) => element.muted)).toBe(true)
  await expect(preview.locator('.time')).toHaveText('LIVE')
  await expect(preview.locator('.scrubber .fill')).toHaveAttribute('style', /width: 100%/)

  expect(started, 'the stream clock is under 10 s, so a carried position would not show').toBeGreaterThan(10)
  await preview.click({ position: { x: 40, y: 40 } })
  await expect(page).toHaveURL(new RegExp(`${href!.replace('?', '\\?')}$`))
})

test('a related video plays its moving thumbnail on hover, in place of the duration', async ({ browser, baseURL }) => {
  test.setTimeout(480_000)
  /* Upstream sends these stills per visitor: on 2026-11-10 seven of nine fresh visitors got one on nearly every related
     row and two got none, the same as youtube.com itself would draw. So a fresh visitor is a fresh draw, up to three. */
  let played = false
  for (let visitor = 0; visitor < 3 && !played; visitor += 1) {
    const context = await browser.newContext({ baseURL })
    await answerLookups(context)
    const page = await context.newPage()
    await dismissFknNotice(page)
    const dislikes = page.waitForResponse(response => response.url().startsWith('https://returnyoutubedislikeapi.com/'))
    await page.goto(`/watch?v=${COURSE}`)
    expect(await (await dislikes).json(), 'the dislike lookup reached the live service').toEqual({ likes: 0, dislikes: 0 })
    const row = page.locator('aside.secondary article').nth(1)
    await expect(row.locator('a.thumb img')).toBeVisible({ timeout: 120_000 })
    await expect(row.locator('img.moving')).toHaveCount(0)
    await row.locator('a.thumb').hover()
    const moving = row.locator('img.moving')
    played = await moving.waitFor({ timeout: 3_000 }).then(() => true, () => false)
    if (played) {
      await expect(moving).toHaveAttribute('src', /^https:\/\/i\.ytimg\.com\/an_webp\//)
      await expect.poll(() => moving.evaluate((image: HTMLImageElement) => image.naturalWidth), { timeout: 15_000 })
        .toBeGreaterThan(0)
      await expect(row.locator('.badge')).toHaveCount(0)
      const box = (await row.boundingBox())!
      await page.mouse.move(box.x - 60, box.y + box.height / 2, { steps: 4 })
      await expect(moving).toHaveCount(0)
      await expect(row.locator('.badge')).toHaveCount(1)
    }
    await context.close()
  }
  expect(played, 'no related row played a moving thumbnail for three visitors').toBe(true)
})

type Asked = { asked: { method: string, args: unknown[] }[] }

// the app asks the engine over a MessagePort, `{ id, method, args }`: a playback is answered here, so no YouTube answer is read
const answerPlaybackHere = () => {
  if (window.top !== window) return
  const state = window as unknown as Asked
  state.asked = []
  const post = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'postMessage')!.value as (this: MessagePort, message: unknown, ...rest: unknown[]) => void
  MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown, ...rest: unknown[]) {
    const request = message as { id?: number, method?: string, args?: unknown[] } | null
    if (request?.method !== 'openPlayback' && request?.method !== 'prefetchPlayback') return post.call(this, message, ...rest)
    state.asked.push({ method: request.method, args: request.args ?? [] })
    const answer = request.method === 'openPlayback' ? { id: request.id, error: 'answered by the spec' } : { id: request.id, result: null }
    setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: answer })), 0)
  } as typeof MessagePort.prototype.postMessage
}

test('a row or card with inline params opens its preview with them, and one without plays its moving thumbnail', async ({ page }) => {
  test.setTimeout(240_000)
  await hideFknNotice(page)
  await page.addInitScript(answerPlaybackHere)
  await page.setViewportSize({ width: 1280, height: 1200 })
  await page.goto('/privacy?search_query=guitar+lesson')
  const known = await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/preview-harness.tsx'
    const module = await import(harness) as { mountPreviews: () => void, ROW_PARAMS: string, CARD_PARAMS: string, MOVING: string }
    module.mountPreviews()
    return { rowParams: module.ROW_PARAMS, cardParams: module.CARD_PARAMS, moving: module.MOVING }
  })
  const harness = page.locator('[data-preview-harness]')
  const cards = harness.locator('[data-previews="cards"] article')
  const [home, moving, still] = [cards.nth(0), cards.nth(1), cards.nth(2)]
  const row = harness.locator('article.result')
  const opened = () => page.evaluate(() =>
    (window as unknown as Asked).asked.filter(({ method }) => method === 'openPlayback').map(({ args }) => [args[0], args[2]]))

  await expect(row.locator('a.thumb')).toBeVisible({ timeout: 60_000 })
  await row.locator('a.thumb').hover()
  await expect(row.locator('video')).toHaveCount(1)
  await expect.poll(opened, { timeout: 120_000 }).toEqual([['search-0', known.rowParams]])
  await page.mouse.move(0, 0)
  await expect(row.locator('video')).toHaveCount(0)

  await home.locator('a.thumb').hover()
  await expect(home.locator('video')).toHaveCount(1)
  await expect.poll(opened, { timeout: 60_000 }).toEqual([['search-0', known.rowParams], ['home-0', known.cardParams]])
  await page.mouse.move(0, 0)

  await expect(moving.locator('.badge')).toHaveCount(1)
  await moving.locator('a.thumb').hover()
  await expect(moving.locator('img.moving')).toHaveAttribute('src', known.moving)
  await expect(moving.locator('.badge')).toHaveCount(0)
  // past the preview's 700 ms dwell, when a player would have been asked for
  await page.waitForTimeout(1_500)
  await expect(moving.locator('video')).toHaveCount(0)
  await page.mouse.move(0, 0)
  await expect(moving.locator('img.moving')).toHaveCount(0)
  await expect(moving.locator('.badge')).toHaveCount(1)

  await still.locator('a.thumb').hover()
  await page.waitForTimeout(1_500)
  await expect(still.locator('video')).toHaveCount(0)
  await expect(still.locator('img.moving')).toHaveCount(0)
  expect(await opened(), 'a card without params asked for a playback').toHaveLength(2)
})

// the harness's videos are made up: their details are never answered, so the watch page cannot close the player as unavailable
const holdWatchDetails = () => {
  if (window.top !== window) return
  const post = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'postMessage')!.value as (this: MessagePort, message: unknown, ...rest: unknown[]) => void
  MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown, ...rest: unknown[]) {
    if ((message as { method?: string } | null)?.method === 'watch') return
    return post.call(this, message, ...rest)
  } as typeof MessagePort.prototype.postMessage
}

test('a click on a row or card with inline params opens its video with them, and a reload or a shared link without', async ({ page }) => {
  test.setTimeout(240_000)
  await hideFknNotice(page)
  await page.addInitScript(answerPlaybackHere)
  await page.addInitScript(holdWatchDetails)
  await page.setViewportSize({ width: 1280, height: 1200 })
  await page.goto('/privacy?search_query=guitar+lesson')
  const known = await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/preview-harness.tsx'
    const module = await import(harness) as { mountPreviews: () => void, ROW_PARAMS: string, CARD_PARAMS: string }
    module.mountPreviews()
    return { rowParams: module.ROW_PARAMS, cardParams: module.CARD_PARAMS }
  })
  const harness = page.locator('[data-preview-harness]')
  const home = harness.locator('[data-previews="cards"] article').nth(0)
  const row = harness.locator('article.result')
  // every open the player asks for, its retries included; the links are followed by keyboard, so no preview opens
  const opened = (videoId: string) => page.evaluate((videoId) =>
    (window as unknown as Asked).asked
      .filter(({ method, args }) => method === 'openPlayback' && args[0] === videoId)
      .map(({ args }) => args[2] ?? null), videoId)

  await expect(row.locator('h2.title a')).toBeVisible({ timeout: 60_000 })
  await row.locator('h2.title a').press('Enter')
  await expect(page).toHaveURL(/\/watch\?v=search-0$/)
  await expect.poll(() => opened('search-0'), { timeout: 60_000 }).not.toEqual([])
  expect(new Set(await opened('search-0'))).toEqual(new Set([known.rowParams]))

  await home.locator('h3.title a').press('Enter')
  await expect(page).toHaveURL(/\/watch\?v=home-0$/)
  await expect.poll(() => opened('home-0'), { timeout: 60_000 }).not.toEqual([])
  expect(new Set(await opened('home-0'))).toEqual(new Set([known.cardParams]))

  await page.reload()
  await expect.poll(() => opened('home-0'), { timeout: 90_000 }).not.toEqual([])
  expect(new Set(await opened('home-0'))).toEqual(new Set([null]))

  await page.goto('/watch?v=search-0')
  await expect.poll(() => opened('search-0'), { timeout: 90_000 }).not.toEqual([])
  expect(new Set(await opened('search-0'))).toEqual(new Set([null]))
})

test('a live row or card opens its preview with its inline params', async ({ page }) => {
  test.setTimeout(240_000)
  await hideFknNotice(page)
  await page.addInitScript(answerPlaybackHere)
  await page.setViewportSize({ width: 1280, height: 1200 })
  await page.goto('/privacy?search_query=lofi')
  const params = await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/preview-harness.tsx'
    const module = await import(harness) as { mountPreviews: (live: boolean) => void, LIVE_PARAMS: string }
    module.mountPreviews(true)
    return module.LIVE_PARAMS
  })
  const harness = page.locator('[data-preview-harness]')
  const card = harness.locator('[data-previews="cards"] article')
  const row = harness.locator('article.result')
  const opened = () => page.evaluate(() =>
    (window as unknown as Asked).asked.filter(({ method }) => method === 'openPlayback').map(({ args }) => [args[0], args[2]]))

  await expect(row.locator('.badge.live')).toBeVisible({ timeout: 60_000 })
  await row.locator('a.thumb').hover()
  await expect(row.locator('video')).toHaveCount(1)
  await expect.poll(opened, { timeout: 120_000 }).toEqual([['live-0', params]])
  await page.mouse.move(0, 0)
  await expect(row.locator('video')).toHaveCount(0)

  await expect(card.locator('.badge.live')).toBeVisible()
  await card.locator('a.thumb').hover()
  await expect(card.locator('video')).toHaveCount(1)
  await expect.poll(opened, { timeout: 60_000 }).toEqual([['live-0', params], ['live-1', params]])
})

for (const tab of ['HOME', 'VIDEOS'] as const) {
  test(`a channel's ${tab === 'HOME' ? 'Home row' : 'Videos tab'} plays its moving thumbnail on hover and opens no preview`, async ({ page }) => {
    test.setTimeout(240_000)
    await hideFknNotice(page)
    await page.addInitScript(answerPlaybackHere)
    await page.goto('/privacy')
    const moving = await page.evaluate(async (tab) => {
      const harness = '/tests/browser/fixtures/preview-harness.tsx'
      const module = await import(harness) as { mountChannel: (tab: 'HOME' | 'VIDEOS') => void, MOVING: string }
      module.mountChannel(tab)
      return module.MOVING
    }, tab)
    const card = page.locator('[data-preview-harness] article').filter({ has: page.locator('a.thumb[href="/watch?v=moving-0"]') })
    await expect(card.locator('a.thumb')).toBeVisible({ timeout: 60_000 })
    const railTrack = page.locator('[data-preview-harness] .track')
    if (tab === 'HOME') {
      const restOverflow = await railTrack.evaluate((el) => el.scrollHeight - el.clientHeight)
      expect(restOverflow, 'channel Home rail has vertical scroll overflow at rest').toBe(0)
    }
    await card.locator('a.thumb').hover()
    if (tab === 'HOME') {
      const hoverOverflow = await railTrack.evaluate((el) => el.scrollHeight - el.clientHeight)
      expect(hoverOverflow, 'channel Home rail has vertical scroll overflow on hover').toBe(0)
      await expect.poll(() => card.evaluate((el) => getComputedStyle(el, '::before').backgroundColor))
        .not.toBe('rgba(0, 0, 0, 0)')
    }
    await expect(card.locator('img.moving')).toHaveAttribute('src', moving)
    await page.waitForTimeout(1_500)
    await expect(card.locator('video')).toHaveCount(0)
    expect(await page.evaluate(() => (window as unknown as Asked).asked.filter(({ method }) => method === 'openPlayback'))).toEqual([])
  })
}

test('subscriptions cards open hover previews with params when present and even when params are absent', async ({ page }) => {
  test.setTimeout(240_000)
  await hideFknNotice(page)
  await page.addInitScript(answerPlaybackHere)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/privacy')
  const cardParams = await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/preview-harness.tsx'
    const module = await import(harness) as { mountSubscriptions: () => void, CARD_PARAMS: string }
    module.mountSubscriptions()
    return module.CARD_PARAMS
  })
  const cards = page.locator('[data-preview-harness] article')
  const [withParams, withoutParams] = [cards.nth(0), cards.nth(1)]
  const opened = () => page.evaluate(() =>
    (window as unknown as Asked).asked
      .filter(({ method }) => method === 'openPlayback')
      .map(({ args }) => [args[0], args[2] ?? null]))

  await expect(withParams.locator('a.thumb')).toBeVisible({ timeout: 60_000 })
  await withParams.locator('a.thumb').hover()
  await expect(withParams.locator('video')).toHaveCount(1)
  await expect.poll(opened, { timeout: 60_000 }).toEqual([['sub-params-0', cardParams]])
  await page.mouse.move(0, 0)
  await expect(withParams.locator('video')).toHaveCount(0)

  await withoutParams.locator('a.thumb').hover()
  await expect(withoutParams.locator('video')).toHaveCount(1)
  await expect.poll(opened, { timeout: 60_000 }).toEqual([['sub-params-0', cardParams], ['sub-no-params-0', null]])
})

test('home cards open hover previews even without params, and fall back to animatedThumbnail when playback fails', async ({ page }) => {
  test.setTimeout(240_000)
  await hideFknNotice(page)
  await page.addInitScript(answerPlaybackHere)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/privacy')
  const known = await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/preview-harness.tsx'
    const module = await import(harness) as { mountHome: () => void, CARD_PARAMS: string, MOVING: string }
    module.mountHome()
    return { cardParams: module.CARD_PARAMS, moving: module.MOVING }
  })
  const cards = page.locator('[data-preview-harness] article')
  const [withParams, withoutParams] = [cards.nth(0), cards.nth(1)]
  const opened = () => page.evaluate(() =>
    (window as unknown as Asked).asked
      .filter(({ method }) => method === 'openPlayback')
      .map(({ args }) => [args[0], args[2] ?? null]))

  await expect(withParams.locator('a.thumb')).toBeVisible({ timeout: 60_000 })
  await withParams.locator('a.thumb').hover()
  await expect(withParams.locator('video')).toHaveCount(1)
  await expect.poll(opened, { timeout: 60_000 }).toEqual([['home-params-0', known.cardParams]])
  await page.mouse.move(0, 0)
  await expect(withParams.locator('video')).toHaveCount(0)

  await withoutParams.locator('a.thumb').hover()
  await expect.poll(opened, { timeout: 60_000 }).toEqual([['home-params-0', known.cardParams], ['home-no-params-0', null]])
  // answerPlaybackHere fails openPlayback, so the card with animatedThumbnail falls back cleanly over the unpainted preview box
  await expect(withoutParams.locator('img.moving')).toHaveAttribute('src', known.moving)
  await expect(withoutParams.locator('.badge')).toHaveCount(0)
})

test('hovering a video card paints a stationary rounded backdrop without scaling or horizontal overflow', async ({ page }) => {
  test.setTimeout(240_000)
  await hideFknNotice(page)
  await page.addInitScript(answerPlaybackHere)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/privacy')
  await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/preview-harness.tsx'
    const module = await import(harness) as { mountSubscriptions: () => void }
    module.mountSubscriptions()
  })

  const card = page.locator('[data-preview-harness] article').first()
  const thumb = card.locator('a.thumb')
  await expect(thumb).toBeVisible({ timeout: 60_000 })

  const backdropColor = () => card.evaluate((el) => getComputedStyle(el, '::before').backgroundColor)
  expect(await backdropColor()).toBe('rgba(0, 0, 0, 0)')

  const beforeBox = (await thumb.boundingBox())!
  await card.locator('.details').hover()
  await expect.poll(backdropColor).not.toBe('rgba(0, 0, 0, 0)')
  const afterBox = (await thumb.boundingBox())!
  expect(afterBox.x).toBeCloseTo(beforeBox.x, 1)
  expect(afterBox.y).toBeCloseTo(beforeBox.y, 1)
  expect(afterBox.width).toBeCloseTo(beforeBox.width, 1)
  expect(afterBox.height).toBeCloseTo(beforeBox.height, 1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0)

  await page.mouse.move(0, 0)
  await expect.poll(backdropColor).toBe('rgba(0, 0, 0, 0)')

  await page.setViewportSize({ width: 360, height: 800 })
  await card.locator('.details').hover()
  await expect.poll(backdropColor).not.toBe('rgba(0, 0, 0, 0)')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0)
})

test('hovering or focusing a Shorts tile paints a stationary rounded backdrop without shifting layout or highlighting skeletons', async ({ page }) => {
  test.setTimeout(240_000)
  await hideFknNotice(page)
  await page.addInitScript(answerPlaybackHere)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/privacy')
  await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/preview-harness.tsx'
    const module = await import(harness) as { mountShorts: () => void }
    module.mountShorts()
  })

  const gridTile = page.locator('[data-previews="shorts-grid"] article.tile').first()
  const gridThumb = gridTile.locator('a.thumb')
  const shelfTile = page.locator('[data-previews="shorts-shelf"] article.tile').first()
  const skeleton = page.locator('[data-previews="shorts-skeletons"] .tile').first()
  const railTrack = page.locator('[data-previews="shorts-shelf"] .track')
  await expect(gridThumb).toBeVisible({ timeout: 60_000 })

  const beforeOf = (loc: Locator) => loc.evaluate((el) => getComputedStyle(el, '::before').backgroundColor)
  expect(await beforeOf(gridTile)).toBe('rgba(0, 0, 0, 0)')
  expect(await beforeOf(shelfTile)).toBe('rgba(0, 0, 0, 0)')

  const beforeBox = (await gridThumb.boundingBox())!
  await gridTile.locator('.details').hover()
  await expect.poll(() => beforeOf(gridTile)).not.toBe('rgba(0, 0, 0, 0)')
  const afterBox = (await gridThumb.boundingBox())!
  expect(afterBox.x).toBeCloseTo(beforeBox.x, 1)
  expect(afterBox.y).toBeCloseTo(beforeBox.y, 1)
  expect(afterBox.width).toBeCloseTo(beforeBox.width, 1)
  expect(afterBox.height).toBeCloseTo(beforeBox.height, 1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0)

  await page.mouse.move(0, 0)
  await expect.poll(() => beforeOf(gridTile)).toBe('rgba(0, 0, 0, 0)')

  // Shelf tile sits inside <Rail>, which must align flush with .shelf-title, keep padded hover headroom without clipping, and snap with left scroll padding.
  const shelfHeadBox = (await page.locator('[data-previews="shorts-shelf"] .shelf-head').boundingBox())!
  const firstTileBox = (await shelfTile.boundingBox())!
  expect(Math.abs(firstTileBox.x - shelfHeadBox.x)).toBeLessThanOrEqual(2)

  await shelfTile.locator('.details').hover()
  await expect.poll(() => beforeOf(shelfTile)).not.toBe('rgba(0, 0, 0, 0)')
  const shelfInset = await shelfTile.evaluate((el) => {
    const cs = getComputedStyle(el, '::before')
    return {
      top: Number.parseFloat(cs.top),
      right: Number.parseFloat(cs.right),
      bottom: Number.parseFloat(cs.bottom),
      left: Number.parseFloat(cs.left),
    }
  })
  expect(shelfInset.top).toBeLessThanOrEqual(-6)
  expect(shelfInset.right).toBeLessThanOrEqual(-6)
  expect(shelfInset.bottom).toBeLessThanOrEqual(-6)
  expect(shelfInset.left).toBeLessThanOrEqual(-6)
  expect(await railTrack.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0)

  // Skeleton tiles reuse shortsTileStyle with aria-hidden="true" and must stay transparent even after transition duration.
  await skeleton.hover()
  await page.waitForTimeout(300)
  expect(await beforeOf(skeleton)).toBe('rgba(0, 0, 0, 0)')

  // Keyboard focus inside the tile activates the backdrop via :focus-visible.
  await page.mouse.move(0, 0)
  await expect.poll(() => beforeOf(gridTile)).toBe('rgba(0, 0, 0, 0)')
  await gridTile.locator('.title a').focus()
  await expect.poll(() => beforeOf(gridTile)).not.toBe('rgba(0, 0, 0, 0)')

  const scrollPaddingLeft = await railTrack.evaluate((el) => Number.parseFloat(getComputedStyle(el).scrollPaddingLeft))
  expect(scrollPaddingLeft).toBeGreaterThanOrEqual(10)
  const rightArrow = page.locator('[data-previews="shorts-shelf"]').getByRole('button', { name: 'More shorts' })
  await rightArrow.click()
  await expect.poll(() => railTrack.evaluate((el) => el.scrollLeft)).toBeGreaterThan(50)
  const snappedClearance = await railTrack.evaluate((el) => {
    const trackRect = el.getBoundingClientRect()
    const visibleTile = [...el.querySelectorAll<HTMLElement>('article.tile')]
      .find((tile) => tile.getBoundingClientRect().left >= trackRect.left)
    return visibleTile ? visibleTile.getBoundingClientRect().left - trackRect.left : -1
  })
  expect(snappedClearance).toBeGreaterThanOrEqual(8)

  await page.setViewportSize({ width: 360, height: 800 })
  await gridTile.locator('.details').hover()
  await expect.poll(() => beforeOf(gridTile)).not.toBe('rgba(0, 0, 0, 0)')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0)
})

test('Shorts tiles open hover previews, fall back to animatedThumbnail, and preserve /shorts/ state on click', async ({ page }) => {
  test.setTimeout(240_000)
  await hideFknNotice(page)
  await page.addInitScript(answerPlaybackHere)
  await page.setViewportSize({ width: 1280, height: 1000 })
  await page.goto('/privacy')
  const known = await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/preview-harness.tsx'
    const module = await import(harness) as { mountShorts: () => void, CARD_PARAMS: string, MOVING: string }
    module.mountShorts()
    return { cardParams: module.CARD_PARAMS, moving: module.MOVING }
  })

  const gridTiles = page.locator('[data-previews="shorts-grid"] article.tile')
  const [withParams, withMoving, plainShort] = [gridTiles.nth(0), gridTiles.nth(1), gridTiles.nth(2)]
  const carouselShort = page.locator('[data-previews="carousel-short"] article')
  const opened = () => page.evaluate(() =>
    (window as unknown as Asked).asked
      .filter(({ method }) => method === 'openPlayback')
      .map(({ args }) => [args[0], args[2] ?? null]))

  await expect(withParams.locator('a.thumb')).toBeVisible({ timeout: 60_000 })

  // Plain Short without inline params still asks HoverPreview for playback, and unmounts on pointer leave.
  await plainShort.locator('a.thumb').hover()
  await expect(plainShort.locator('video')).toHaveCount(1)
  await expect.poll(opened, { timeout: 60_000 }).toEqual([['short-plain-0', null]])
  await page.mouse.move(0, 0)
  await expect(plainShort.locator('video')).toHaveCount(0)

  // Short with animatedThumbnail falls back cleanly when openPlayback rejects.
  await withMoving.locator('a.thumb').hover()
  await expect.poll(opened, { timeout: 60_000 }).toEqual([['short-plain-0', null], ['short-moving-0', null]])
  await expect(withMoving.locator('img.moving')).toHaveAttribute('src', known.moving)
  await page.mouse.move(0, 0)
  await expect(withMoving.locator('img.moving')).toHaveCount(0)

  // Carousel Short also mounts HoverPreview and navigates to /shorts/<id> without ?t=.
  await carouselShort.locator('a.thumb').hover()
  await expect(carouselShort.locator('video')).toHaveCount(1)
  await expect.poll(opened, { timeout: 60_000 }).toEqual([
    ['short-plain-0', null],
    ['short-moving-0', null],
    ['carousel-short-0', known.cardParams],
  ])
  await carouselShort.locator('video').evaluate((el) => {
    Object.defineProperty(el, 'currentTime', { value: 15, configurable: true })
  })
  await carouselShort.locator('a.thumb').click()
  await expect(page).toHaveURL(/\/shorts\/carousel-short-0$/)

  // Remount cleanly and check Short tile click with sequence preserved and no ?t= query parameter.
  await page.goto('/privacy')
  await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/preview-harness.tsx'
    const module = await import(harness) as { mountShorts: () => void }
    module.mountShorts()
  })
  const tile = page.locator('[data-previews="shorts-grid"] article.tile').first()
  await expect(tile.locator('a.thumb')).toBeVisible({ timeout: 60_000 })
  await tile.locator('a.thumb').hover()
  await expect(tile.locator('video')).toHaveCount(1)
  await expect.poll(opened, { timeout: 60_000 }).toContainEqual(['short-params-0', known.cardParams])
  await tile.locator('video').evaluate((el) => {
    Object.defineProperty(el, 'currentTime', { value: 15, configurable: true })
  })
  await tile.locator('a.thumb').click()
  await expect(page).toHaveURL(/\/shorts\/short-params-0$/)
  expect(await page.evaluate(() => (history.state as { sequence?: string } | null)?.sequence)).toBe('shorts-seq-1')
})

const parseRgba = (value: string) => {
  const match = value.match(/rgba?\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\s*\)/)
  if (!match) return undefined
  return { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]), a: match[4] === undefined ? 1 : Number(match[4]) }
}

test('video and Shorts cards adapt hover backdrop tint to their thumbnails in dark, light, focus, and reduced-motion modes', async ({ page }) => {
  test.setTimeout(240_000)
  await hideFknNotice(page)
  await page.addInitScript(answerPlaybackHere)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 1280, height: 1000 })
  await page.goto('/privacy')
  await page.evaluate(async () => {
    document.documentElement.removeAttribute('data-theme')
    const harness = '/tests/browser/fixtures/preview-harness.tsx'
    const module = await import(harness) as { mountHoverTints: () => void }
    module.mountHoverTints()
  })

  const blueCard = page.locator('[data-previews="tinted-cards"] article').nth(0)
  const orangeCard = page.locator('[data-previews="tinted-cards"] article').nth(1)
  const grayCard = page.locator('[data-previews="tinted-cards"] article').nth(2)
  const crimsonCard = page.locator('[data-previews="tinted-cards"] article').nth(3)
  const emeraldShort = page.locator('[data-previews="tinted-shorts"] article.tile').nth(0)
  const violetShort = page.locator('[data-previews="tinted-shorts"] article.tile').nth(1)
  const searchCardVideo = page.locator('[data-previews="tinted-search-card"] article').first()
  await expect(blueCard.locator('a.thumb')).toBeVisible({ timeout: 60_000 })

  // Lazy sampling check: before any hover or focus, no card should precompute or attach --card-hover-bg.
  await page.waitForTimeout(200)
  const inlineTintsAtRest = await page.locator('[data-preview-harness] article').evaluateAll((els) =>
    els.map((el) => (el as HTMLElement).style.getPropertyValue('--card-hover-bg')))
  expect(inlineTintsAtRest.every((v) => v === '')).toBe(true)

  const beforeBg = (loc: Locator) => loc.evaluate((el) => getComputedStyle(el, '::before').backgroundColor)
  const hoverTint = async (loc: Locator, predicate?: (c: NonNullable<ReturnType<typeof parseRgba>>) => boolean) => {
    await loc.locator('.details').hover()
    await expect.poll(async () => {
      const parsed = parseRgba(await beforeBg(loc))
      if (!parsed || parsed.a === 0) return false
      return predicate ? predicate(parsed) : true
    }).toBe(true)
    // Wait briefly so the 150ms background-color transition settles before comparing exact values.
    await page.waitForTimeout(200)
    const raw = await beforeBg(loc)
    return { raw, rgba: parseRgba(raw)! }
  }

  // Dark mode: blue card leans blue (b > r), orange card leans warm (r > b), gray falls back to flat --bg-hover.
  const darkBlue = await hoverTint(blueCard, (c) => c.b > c.r && c.a >= 0.2)
  expect(darkBlue.rgba.b).toBeGreaterThan(darkBlue.rgba.r)
  const darkOrange = await hoverTint(orangeCard, (c) => c.r > c.b && c.a >= 0.2)
  expect(darkOrange.rgba.r).toBeGreaterThan(darkOrange.rgba.b)
  expect(darkBlue.raw).not.toBe(darkOrange.raw)

  const darkGray = await hoverTint(grayCard, (c) => Math.abs(c.a - 0.1) < 0.01)
  expect(darkGray.raw).toBe('rgba(255, 255, 255, 0.1)')

  // Shorts tiles also adapt: emerald leans green, violet leans violet/blue.
  const darkEmerald = await hoverTint(emeraldShort, (c) => c.g > c.r && c.g > c.b && c.a >= 0.2)
  expect(darkEmerald.rgba.g).toBeGreaterThan(darkEmerald.rgba.r)
  expect(darkEmerald.rgba.g).toBeGreaterThan(darkEmerald.rgba.b)
  const darkViolet = await hoverTint(violetShort, (c) => c.b > c.g && c.a >= 0.2)
  expect(darkViolet.rgba.b).toBeGreaterThan(darkViolet.rgba.g)
  expect(darkEmerald.raw).not.toBe(darkViolet.raw)

  // Keyboard focus (:focus-visible) on an unhovered crimson card triggers sampling and activates its tint.
  await page.mouse.move(0, 0)
  await expect.poll(() => beforeBg(crimsonCard)).toBe('rgba(0, 0, 0, 0)')
  await expect.poll(() => crimsonCard.evaluate((el) => (el as HTMLElement).style.getPropertyValue('--card-hover-bg'))).toBe('')
  await crimsonCard.locator('a.thumb').focus()
  await page.keyboard.press('Tab')
  await expect.poll(async () => {
    const c = parseRgba(await beforeBg(crimsonCard))
    return c ? c.r > c.b && c.a >= 0.2 : false
  }).toBe(true)

  // Light mode uses lighter alpha tint while SearchCard keeps its dark-pinned 0.22 alpha.
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'))
  const lightBlue = await hoverTint(blueCard, (c) => c.b > c.r && c.a > 0.11 && c.a < 0.15)
  const lightOrange = await hoverTint(orangeCard, (c) => c.r > c.b && c.a > 0.11 && c.a < 0.15)
  expect(lightBlue.rgba.b).toBeGreaterThan(lightBlue.rgba.r)
  expect(lightOrange.rgba.r).toBeGreaterThan(lightOrange.rgba.b)
  expect(lightBlue.rgba.a).toBeLessThan(darkBlue.rgba.a)

  const searchCardTint = await hoverTint(searchCardVideo, (c) => c.b > c.r && c.a >= 0.2)
  expect(searchCardTint.rgba.a).toBeGreaterThanOrEqual(0.2)

  // prefers-reduced-motion keeps tinting active with zero transition duration.
  await page.evaluate(() => document.documentElement.removeAttribute('data-theme'))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await blueCard.locator('.details').hover()
  const reduced = await blueCard.evaluate((el) => {
    const cs = getComputedStyle(el, '::before')
    return { bg: cs.backgroundColor, transitionDuration: cs.transitionDuration }
  })
  const reducedRgba = parseRgba(reduced.bg)!
  expect(reducedRgba.b).toBeGreaterThan(reducedRgba.r)
  expect(reduced.transitionDuration).toBe('0s')
})

test('keeps custom icon and emoji seek handles visible and uncropped inside video and Shorts preview cards', async ({ page }) => {
  test.setTimeout(120_000)
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({ seekHandle: { kind: 'icon', value: 'Ghost' } }))
  })
  await page.setViewportSize({ width: 1280, height: 1000 })
  await page.goto('/privacy')
  await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/preview-harness.tsx'
    const module = await import(harness) as { mountHoverSeekHandle: () => void }
    module.mountHoverSeekHandle()
  })

  const videoCard = page.locator('[data-previews="seek-video"] article')
  const shortTile = page.locator('[data-previews="seek-short"] article.tile')
  const shelfTile = page.locator('[data-previews="seek-short-shelf"] article.tile')
  await expect(videoCard.locator('.thumb-wrap .scrubber .knob[data-seek-handle="icon"] svg')).toBeVisible({ timeout: 60_000 })
  await expect(shortTile.locator('.thumb-wrap .scrubber .knob[data-seek-handle="icon"] svg')).toBeVisible({ timeout: 60_000 })
  await expect(shelfTile.locator('.thumb-wrap .scrubber .knob[data-seek-handle="icon"] svg')).toBeVisible({ timeout: 60_000 })

  for (const card of [videoCard, shortTile, shelfTile]) {
    const layout = await card.locator('.thumb-wrap .scrubber').evaluate((scrubber) => {
      const track = scrubber.querySelector('.track')!
      const csTrack = getComputedStyle(track)
      return {
        scrubberZ: Number(getComputedStyle(scrubber).zIndex) || 0,
        overflowX: csTrack.overflowX,
        overflowY: csTrack.overflowY,
      }
    })
    expect(layout.scrubberZ).toBeGreaterThanOrEqual(2)
    expect(layout.overflowX).toBe('visible')
    expect(layout.overflowY).toBe('visible')
  }

  const assertInsideThumb = async (card: Locator, expectedKind: 'icon' | 'emoji') => {
    const thumb = card.locator('a.thumb')
    await thumb.scrollIntoViewIfNeeded()
    const scrubber = card.locator('.thumb-wrap .scrubber')
    const knob = scrubber.locator(`.knob[data-seek-handle="${expectedKind}"]`)

    for (const ratio of [0, 0.35, 1]) {
      await page.evaluate((pos) => {
        (window as unknown as { __previewSeekHarness: { setPosition: (ratio: number) => void } }).__previewSeekHarness.setPosition(pos)
      }, ratio)

      await page.mouse.move(0, 0)
      await page.waitForTimeout(160)
      await expect.poll(() => knob.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
      const [restThumb, restKnob] = [await thumb.boundingBox(), await knob.boundingBox()]
      expect(restThumb).toBeTruthy()
      expect(restKnob).toBeTruthy()
      expect(restKnob!.width).toBeGreaterThanOrEqual(12)
      expect(restKnob!.height).toBeGreaterThanOrEqual(12)
      expect(restKnob!.x).toBeGreaterThanOrEqual(restThumb!.x)
      expect(restKnob!.x + restKnob!.width).toBeLessThanOrEqual(restThumb!.x + restThumb!.width)
      expect(restKnob!.y).toBeGreaterThanOrEqual(restThumb!.y)
      expect(restKnob!.y + restKnob!.height).toBeLessThanOrEqual(restThumb!.y + restThumb!.height)

      const bar = (await scrubber.boundingBox())!
      await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height - 2)
      await page.waitForTimeout(160)
      await expect.poll(() => knob.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
      const [hoverThumb, hoverKnob] = [await thumb.boundingBox(), await knob.boundingBox()]
      expect(hoverKnob).toBeTruthy()
      expect(hoverKnob!.width).toBeGreaterThanOrEqual(12)
      expect(hoverKnob!.height).toBeGreaterThanOrEqual(12)
      expect(hoverKnob!.x).toBeGreaterThanOrEqual(hoverThumb!.x)
      expect(hoverKnob!.x + hoverKnob!.width).toBeLessThanOrEqual(hoverThumb!.x + hoverThumb!.width)
      expect(hoverKnob!.y).toBeGreaterThanOrEqual(hoverThumb!.y)
      expect(hoverKnob!.y + hoverKnob!.height).toBeLessThanOrEqual(hoverThumb!.y + hoverThumb!.height)
    }
    await page.mouse.move(0, 0)
  }

  await assertInsideThumb(videoCard, 'icon')
  await assertInsideThumb(shortTile, 'icon')
  await assertInsideThumb(shelfTile, 'icon')

  await page.evaluate(() => {
    (window as unknown as { __previewSeekHarness: { setSeekHandle: (handle: { kind: string, value?: string }) => void } }).__previewSeekHarness.setSeekHandle({ kind: 'emoji', value: '🚀' })
  })
  await expect(videoCard.locator('.thumb-wrap .scrubber .knob[data-seek-handle="emoji"]')).toContainText('🚀')
  await expect(shortTile.locator('.thumb-wrap .scrubber .knob[data-seek-handle="emoji"]')).toContainText('🚀')
  await expect(shelfTile.locator('.thumb-wrap .scrubber .knob[data-seek-handle="emoji"]')).toContainText('🚀')

  await assertInsideThumb(videoCard, 'emoji')
  await assertInsideThumb(shortTile, 'emoji')
  await assertInsideThumb(shelfTile, 'emoji')

  // Default dot remains hidden at rest and appears inside the thumbnail when hovering the scrubber bar.
  await page.evaluate(() => {
    (window as unknown as { __previewSeekHarness: { setSeekHandle: (handle: { kind: string }) => void } }).__previewSeekHarness.setSeekHandle({ kind: 'default' })
  })
  for (const card of [videoCard, shelfTile]) {
    const thumb = card.locator('a.thumb')
    await thumb.scrollIntoViewIfNeeded()
    const scrubber = card.locator('.thumb-wrap .scrubber')
    const defaultKnob = scrubber.locator('.knob[data-seek-handle="default"]')
    await expect(defaultKnob).toBeAttached()
    await page.mouse.move(0, 0)
    await expect.poll(() => defaultKnob.evaluate((el) => getComputedStyle(el).opacity)).toBe('0')
    const bar = (await scrubber.boundingBox())!
    await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height - 2)
    await expect.poll(() => defaultKnob.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
    const [thumbBox, knobBox] = [await thumb.boundingBox(), await defaultKnob.boundingBox()]
    expect(thumbBox).toBeTruthy()
    expect(knobBox).toBeTruthy()
    expect(knobBox!.y).toBeGreaterThanOrEqual(thumbBox!.y)
    expect(knobBox!.y + knobBox!.height).toBeLessThanOrEqual(thumbBox!.y + thumbBox!.height)
  }
})

test('makes hover preview video non-interactive so card link handles clicks while bottom scrubber stays interactive (APP-1112)', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/results?search_query=mock')

  const row = page.locator('article.result').first()
  const thumb = row.locator('a.thumb')
  await expect(thumb).toBeVisible({ timeout: 30_000 })
  await thumb.hover()

  const preview = row.locator('[data-painted]')
  await expect(preview).toBeVisible({ timeout: 20_000 })
  const surfaceLink = preview.locator('a.preview-surface-link')
  const video = preview.locator('video')
  const scrubber = preview.locator('.scrubber')
  await expect(surfaceLink).toBeVisible()
  await expect(scrubber).toBeVisible()

  const thumbBox = (await row.locator('.thumb-wrap').boundingBox())!
  const cx = Math.round(thumbBox.x + thumbBox.width / 2)
  const cy = Math.round(thumbBox.y + thumbBox.height / 2)

  const hitCheck = await page.evaluate(({ x, y }) => {
    const stack = document.elementsFromPoint(x, y)
    const videoEl = document.querySelector('article.result [data-painted] video') as HTMLVideoElement | null
    const rootEl = document.querySelector('article.result [data-painted]') as HTMLElement | null
    const linkEl = document.querySelector('article.result [data-painted] a.preview-surface-link') as HTMLAnchorElement | null
    const imgEl = document.querySelector('article.result [data-painted] img.preview-surface-img') as HTMLImageElement | null
    const scrubberEl = document.querySelector('article.result [data-painted] .scrubber') as HTMLElement | null
    const top = stack[0] as HTMLElement | undefined
    const topLink = top?.closest('a.preview-surface-link') as HTMLAnchorElement | null
    return {
      topTag: top?.tagName ?? null,
      topClass: top?.className ?? null,
      topLinkClass: topLink?.className ?? null,
      topHref: topLink?.getAttribute('href') ?? null,
      imgHasSrc: Boolean(imgEl && (imgEl.currentSrc || imgEl.getAttribute('src'))),
      containsVideo: stack.some(el => el.tagName === 'VIDEO'),
      rootPointerEvents: rootEl ? getComputedStyle(rootEl).pointerEvents : null,
      videoPointerEvents: videoEl ? getComputedStyle(videoEl).pointerEvents : null,
      linkPointerEvents: linkEl ? getComputedStyle(linkEl).pointerEvents : null,
      imgPointerEvents: imgEl ? getComputedStyle(imgEl).pointerEvents : null,
      scrubberPointerEvents: scrubberEl ? getComputedStyle(scrubberEl).pointerEvents : null,
      disablePiP: videoEl?.disablePictureInPicture ?? false,
      disableRemote: videoEl?.disableRemotePlayback ?? false,
    }
  }, { x: cx, y: cy })

  expect(hitCheck.topTag).toBe('IMG')
  expect(hitCheck.topClass).toContain('preview-surface-img')
  expect(hitCheck.topLinkClass).toContain('preview-surface-link')
  expect(hitCheck.topHref).toBe('/watch?v=dockvid0001')
  expect(hitCheck.imgHasSrc).toBe(true)
  expect(hitCheck.containsVideo).toBe(false)
  expect(hitCheck.rootPointerEvents).toBe('none')
  expect(hitCheck.videoPointerEvents).toBe('none')
  expect(hitCheck.linkPointerEvents).toBe('auto')
  expect(hitCheck.imgPointerEvents).toBe('auto')
  expect(hitCheck.scrubberPointerEvents).toBe('auto')
  expect(hitCheck.disablePiP).toBe(true)
  expect(hitCheck.disableRemote).toBe(true)

  const videoInert = await video.evaluate(el => (el as HTMLVideoElement).inert)
  expect(videoInert).toBe(true)

  const barBox = (await scrubber.boundingBox())!
  expect(barBox.height).toBeLessThanOrEqual(20)

  // Right-click target over center, upper-left, and just above the bottom scrubber hits IMG.preview-surface-img inside the link (preventing Firefox video-overlay piercing), never <video> or .scrubber.
  const samplePoints = [
    { x: cx, y: cy },
    { x: Math.round(thumbBox.x + thumbBox.width * 0.25), y: Math.round(thumbBox.y + thumbBox.height * 0.25) },
    { x: cx, y: Math.round(thumbBox.y + thumbBox.height - 22) },
  ]
  for (const point of samplePoints) {
    const contextTarget = await page.evaluate(({ x, y }) => {
      let seenTag: string | null = null
      let seenClass: string | null = null
      let seenHref: string | null = null
      let hasValidSrc = false
      document.addEventListener('contextmenu', (e) => {
        e.preventDefault()
        const t = e.target as HTMLElement | null
        seenTag = t?.tagName ?? null
        seenClass = t?.className ?? null
        seenHref = t?.closest('a.preview-surface-link')?.getAttribute('href') ?? null
        hasValidSrc = t instanceof HTMLImageElement && Boolean(t.currentSrc || t.getAttribute('src'))
      }, { once: true })
      const stack = document.elementsFromPoint(x, y)
      const top = stack[0]
      top?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: x, clientY: y }))
      return { seenTag, seenClass, seenHref, hasValidSrc, containsVideo: stack.some(el => el.tagName === 'VIDEO') }
    }, point)
    expect(contextTarget).toEqual({
      seenTag: 'IMG',
      seenClass: 'preview-surface-img',
      seenHref: '/watch?v=dockvid0001',
      hasValidSrc: true,
      containsVideo: false,
    })
  }

  // Bottom scrubber stays interactive above the surface link and seeks cleanly.
  await page.mouse.click(barBox.x + barBox.width * 0.5, barBox.y + barBox.height - 2)
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(60)

  // Clicking the playing preview surface above the scrubber navigates to the video via the link.
  await page.mouse.click(cx, cy)
  await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
})

test('keeps playing preview <video> non-interactive across Home VideoCard, ShortsTile, and ChannelHome FeaturedVideo (APP-1112)', async ({ page }) => {
  test.setTimeout(120_000)
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.setViewportSize({ width: 1280, height: 960 })
  await page.goto('/privacy')

  const harness = page.locator('[data-preview-a11y-harness]')
  await expect(async () => {
    if (await harness.count() === 0) {
      await page.evaluate(async (path) => {
        const mod = await import(path) as { mountPreviewA11yHarness: () => void }
        mod.mountPreviewA11yHarness()
      }, '/tests/browser/fixtures/preview-a11y-harness.tsx')
    }
    await expect(harness.locator('[data-surface="video-card"]')).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })

  const surfaces = [
    { section: '[data-surface="video-card"]', thumbSelector: '.thumb-wrap a.thumb', wrapSelector: '.thumb-wrap', expectedHref: '/watch?v=a11ycard001' },
    { section: '[data-surface="shorts-tile"]', thumbSelector: '.thumb-wrap a.thumb', wrapSelector: '.thumb-wrap', expectedHref: /^\/shorts\/a11yshort01/ },
    { section: '[data-surface="channel-featured"]', thumbSelector: '.featured-thumb-wrap a.featured-thumb', wrapSelector: '.featured-thumb-wrap', expectedHref: '/watch?v=a11yfeat001' },
  ] as const

  for (const surface of surfaces) {
    const root = harness.locator(surface.section)
    const wrap = root.locator(surface.wrapSelector)
    await root.locator(surface.thumbSelector).hover()
    const preview = wrap.locator('[data-painted]')
    await expect(preview).toBeVisible({ timeout: 20_000 })
    const video = preview.locator('video')
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0)

    const wrapBox = (await wrap.boundingBox())!
    const scrubber = preview.locator('.scrubber')
    await expect(scrubber).toBeVisible()
    const scrubberBox = (await scrubber.boundingBox())!
    expect(scrubberBox.height).toBeLessThanOrEqual(20)

    const hit = await page.evaluate(({ x, y }) => {
      const stack = document.elementsFromPoint(x, y)
      const videoEl = stack.find(el => el.tagName === 'VIDEO') ?? null
      const top = stack[0] as HTMLElement | undefined
      const topLink = top?.closest('a.preview-surface-link') as HTMLAnchorElement | null
      return {
        topTag: top?.tagName ?? null,
        topClass: top?.className ?? null,
        topLinkClass: topLink?.className ?? null,
        topHref: topLink?.getAttribute('href') ?? null,
        hasValidSrc: top instanceof HTMLImageElement && Boolean(top.currentSrc || top.getAttribute('src')),
        hasVideoInStack: Boolean(videoEl),
      }
    }, { x: Math.round(wrapBox.x + wrapBox.width / 2), y: Math.round(wrapBox.y + wrapBox.height / 2) })

    expect(hit.topTag).toBe('IMG')
    expect(hit.topClass).toContain('preview-surface-img')
    expect(hit.topLinkClass).toContain('preview-surface-link')
    if (typeof surface.expectedHref === 'string') expect(hit.topHref).toBe(surface.expectedHref)
    else expect(hit.topHref).toMatch(surface.expectedHref)
    expect(hit.hasValidSrc).toBe(true)
    expect(hit.hasVideoInStack).toBe(false)
    expect(await video.evaluate(el => (el as HTMLVideoElement).inert)).toBe(true)

    await page.mouse.move(0, 0)
    await expect(preview).toHaveCount(0)
  }
})
