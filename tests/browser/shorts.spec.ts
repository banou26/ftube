import type { Locator, Page } from '@playwright/test'

import { NOT_IN_FTUBE, PLAYBACK_REFUSED } from '../../src/frame/protocol'
import { installKeptPlayback } from './kept-playback'
import { installEngineHook } from './mock-engine'
import { keepFknAway } from './mock-playback'
import { setupShortsRoutes } from './mock-shorts'
import { expect, extensionArrives, plainTest, startCaptionsOff, test } from './test'
import { checkPlayback } from './watchdog-playback'

// the refusal yt-client was given for the Short aOAe17zPggA on 2026-11-10
const REFUSAL = `${PLAYBACK_REFUSED}${JSON.stringify({ title: 'Video unavailable', description: 'The uploader has not made this video available in your country', final: true })}`

// a Short with a long life and a title, which stays up as youtube.com's feed changes
const NAMED_SHORT = 'y2Vqj-59Hqc'

type Refused = { refusedShort?: string }
type OpenPlaybackLog = { openPlaybackCalls?: string[] }

// records every openPlayback videoId sent from the app to the engine
const trackOpenPlayback = (page: Page) => installEngineHook(page, () => {
  const state = window as unknown as OpenPlaybackLog
  state.openPlaybackCalls = []
  return {
    call: ({ method, args, next }) => {
      if (method === 'openPlayback') state.openPlaybackCalls!.push(String(args[0]))
      return next(...args)
    },
  }
})

// answers the first video's openPlayback, and every later ask for it, with the refusal instead of asking the frame
const refuseFirstShort = (page: Page, reply: string) => installEngineHook(page, (refusalReply) => {
  const state = window as unknown as Refused
  return {
    call: ({ method, args, next }) => {
      if (method !== 'openPlayback') return next(...args)
      state.refusedShort ??= String(args[0])
      if (args[0] !== state.refusedShort) return next(...args)
      return Promise.reject(new Error(refusalReply))
    },
  }
}, reply)

const shownShort = (page: Page) => new URL(page.url()).pathname.replace('/shorts/', '')

const playing = (slide: Locator) =>
  expect.poll(() => slide.locator('video').evaluate(video => {
    const element = video as HTMLVideoElement
    return element.paused ? 0 : element.currentTime
  }, undefined, { timeout: 1_000 }).catch(() => 0), { timeout: 120_000, message: 'the Short did not play' }).toBeGreaterThan(0.3)

const center = async (locator: Locator) => {
  const box = (await locator.boundingBox())!
  return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }
}

test('at phone width each Short\'s buttons sit on it, and Comments opens a sheet', async ({ page }) => {
  await setupShortsRoutes(page)
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => method === 'comments'
      ? { items: [{ id: 'comment-1', author: { id: 'UCviewer', name: 'Viewer' }, text: 'A comment', runs: [{ text: 'A comment' }], replyCount: 0, replies: [] }] }
      : next(...args),
  }))
  await page.setViewportSize({ width: 412, height: 860 })
  await page.goto('/shorts?play=1')
  const slides = page.locator('[data-short-id]')
  await expect(slides.nth(1)).toBeAttached({ timeout: 30_000 })

  for (const index of [0, 1]) {
    const slide = slides.nth(index)
    const id = (await slide.getAttribute('data-short-id'))!
    await slide.evaluate(element => element.scrollIntoView())
    await expect.poll(() => shownShort(page)).toBe(id)
    const stage = (await slide.locator('.stage').boundingBox())!
    for (const name of ['Like', 'Dislike', 'Comments']) {
      const { x, y } = await center(slide.getByRole('button', { name, exact: true }))
      expect(x, `${name} of Short ${index + 1} is off its video`).toBeGreaterThan(stage.x)
      expect(x).toBeLessThan(stage.x + stage.width)
      expect(y, `${name} of Short ${index + 1} is off its video`).toBeGreaterThan(stage.y)
      expect(y).toBeLessThan(stage.y + stage.height)
      const owner = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest('[data-short-id]')?.getAttribute('data-short-id'), [x, y])
      expect(owner, `a tap on ${name} of Short ${index + 1} reaches another Short`).toBe(id)
    }
  }

  const slide = slides.nth(1)
  const { x, y } = await center(slide.getByRole('button', { name: 'Comments' }))
  await page.mouse.click(x, y)
  const sheet = slide.getByRole('complementary', { name: 'Comments' })
  await expect(sheet).toBeVisible()
  await expect(sheet.getByText('A comment', { exact: true })).toBeVisible()
  const box = (await sheet.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(412)
  const middle = await center(sheet)
  expect(await page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x!, y!)?.closest('aside')), [middle.x, middle.y])).toBe(true)

  // a wheel over the backdrop leaves the Short in place, and a tap there closes the sheet, as on youtube.com
  await page.mouse.move(206, Math.round(box.y / 2))
  await page.mouse.wheel(0, 600)
  await page.waitForTimeout(1_000)
  expect(shownShort(page)).toBe(await slide.getAttribute('data-short-id'))
  await page.mouse.click(206, Math.round(box.y / 2))
  await expect(sheet).toBeHidden()
  expect(shownShort(page)).toBe(await slide.getAttribute('data-short-id'))
})

test('a Short YouTube refuses is passed over for the next one', async ({ page }) => {
  await setupShortsRoutes(page)
  await refuseFirstShort(page, REFUSAL)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/shorts?play=1')
  await expect.poll(() => page.evaluate(() => (window as unknown as Refused).refusedShort), { timeout: 30_000 }).toBe('shortvid001')

  await expect(page.locator('[data-short-id="shortvid001"]')).toHaveCount(0)
  await expect.poll(() => shownShort(page)).toBe('shortvid002')
  await playing(page.locator('[data-short-id="shortvid002"]'))
  await expect(page.getByText('Video unavailable')).toHaveCount(0)
})

test('in a browser where none can start the first Short says so and stays, and plays on Retry once it can', async ({ page }) => {
  await setupShortsRoutes(page)
  const letThrough = await keepFknAway(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/shorts?play=1')
  const slide = page.locator('[data-short-id="shortvid001"]')
  await expect(slide.locator('.status')).toHaveText('This video can\'t start in this browserRetry')
  const [words, buttons] = await Promise.all([slide.locator('.status').boundingBox(), slide.locator('.rail').boundingBox()])
  expect(words!.x + words!.width, 'the words run under the buttons').toBeLessThanOrEqual(buttons!.x)
  expect(shownShort(page)).toBe('shortvid001')
  await letThrough()
  await slide.getByRole('button', { name: 'Retry' }).click()
  await playing(slide)
  await expect(slide.locator('.status')).toHaveCount(0)
})

test('a private Short never offers the YouTube player', async ({ page }) => {
  await setupShortsRoutes(page)
  await refuseFirstShort(page, PLAYBACK_REFUSED + JSON.stringify({
    status: 'LOGIN_REQUIRED', title: 'Private video', signIn: true, final: true,
  }))
  await page.goto('/shorts/shortvid001')
  const slide = page.locator('[data-short-id="shortvid001"]')
  await expect(slide.locator('.status')).toHaveText('Private video', { timeout: 20_000 })
  await expect(slide.getByRole('button', { name: 'Play with YouTube' })).toHaveCount(0)
})

test('a Short that is gone has no buttons, and one that only does not play here has them', async ({ page }) => {
  await setupShortsRoutes(page)
  await refuseFirstShort(page, REFUSAL)
  await installEngineHook(page, () => ({
    call: async ({ method, args, next }) => method === 'watch' && sessionStorage.getItem('gone')
      ? { ...await next(...args) as object, title: undefined, channel: undefined }
      : next(...args),
  }))
  await page.goto('/shorts/shortvid001')
  const slide = page.locator('[data-short-id="shortvid001"]')
  const offers = slide.getByRole('button', { name: /^(Like|Dislike|Follow|Subscribe|Share|More)/ })
  await expect(slide.locator('.status')).toHaveText('Video unavailable')
  await expect(offers.first()).toBeVisible()
  await page.evaluate(() => { sessionStorage.setItem('gone', '1') })
  await page.reload()
  await expect(slide.locator('.status')).toHaveText('Video unavailable')
  await expect(offers).toHaveCount(0)
})

test('a refused Short the address names says so in the middle, off its title', async ({ page }) => {
  test.setTimeout(240_000)
  await refuseFirstShort(page, REFUSAL)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`/shorts/${NAMED_SHORT}`)
  const slide = page.locator(`[data-short-id="${NAMED_SHORT}"]`)
  const status = slide.locator('.status')
  await expect(status).toHaveText('Video unavailable', { timeout: 120_000 })
  await expect(slide.locator('.views')).toBeVisible({ timeout: 60_000 })
  const [line, title] = await Promise.all([status.boundingBox(), slide.locator('.short-title').boundingBox()])
  expect(line!.y + line!.height, 'the refusal runs into the title').toBeLessThanOrEqual(title!.y)
  expect(shownShort(page)).toBe(NAMED_SHORT)
})

test('a Short that YouTube refuses for where FKN\'s server is leads to YouTube, and to the extension, with which it plays at once', async ({ page }) => {
  await setupShortsRoutes(page)
  await installEngineHook(page, reply => ({
    call: ({ method, args, next }) => method === 'openPlayback' && args[0] === 'shortvid001' && !document.documentElement.dataset.fknExtension
      ? Promise.reject(new Error(reply))
      : next(...args),
  }), PLAYBACK_REFUSED + JSON.stringify({ status: 'UNPLAYABLE', title: NOT_IN_FTUBE, final: true }))
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/shorts/shortvid001')
  const slide = page.locator('[data-short-id="shortvid001"]')
  const status = slide.locator('.status')
  await expect(status).toHaveText('YouTube doesn\'t play this video in FTubeWatch on YouTubeGet the extension')
  await expect(status.getByRole('link')).toHaveAttribute('href', 'https://www.youtube.com/shorts/shortvid001')
  await expect(status.getByRole('link')).toHaveCSS('text-shadow', 'none')
  const [words, buttons] = await Promise.all([status.boundingBox(), slide.locator('.rail').boundingBox()])
  expect(words!.x + words!.width, 'the words run under the buttons').toBeLessThanOrEqual(buttons!.x)

  await status.getByRole('button', { name: 'Get the extension' }).click()
  await expect(page.frameLocator('iframe[title="FKN"]').getByText('Play this video in FTube')).toBeAttached({ timeout: 30_000 })
  await extensionArrives(page)
  await playing(slide)
  await expect(status).toHaveCount(0)
})

test('the next Short preloads while paused and plays immediately on ArrowDown, without a click or reopening playback', async ({ page }) => {
  await setupShortsRoutes(page)
  // Use Shaka and native buffering on both slides, with the same generated media.
  await page.unroute('**/src/player/shaka.ts*')
  await installKeptPlayback(page)
  await trackOpenPlayback(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/shorts?play=1')
  await expect(page).toHaveURL(/\/shorts\/[\w-]{11}$/, { timeout: 120_000 })
  await expect.poll(() => page.locator(`[data-short-id="${shownShort(page)}"] video`).evaluate(video => {
    const element = video as HTMLVideoElement
    return !element.paused && element.currentTime > 0.3
  }, undefined, { timeout: 1_000 }).catch(() => false), { timeout: 120_000 }).toBe(true)

  const firstId = shownShort(page)
  const first = page.locator(`[data-short-id="${firstId}"]`)
  const nextId = (await page.locator(`[data-short-id="${firstId}"] + [data-short-id]`).getAttribute('data-short-id'))!
  const next = page.locator(`[data-short-id="${nextId}"]`)

  // Short #2 preloads in the background while paused, with metadata populated and no loading/paused chrome
  await expect.poll(() => next.locator('video').evaluate(video => {
    const element = video as HTMLVideoElement
    return {
      readyState: element.readyState,
      buffered: element.buffered.length,
      paused: element.paused,
      currentTime: element.currentTime,
    }
  }, undefined, { timeout: 1_000 }).catch(() => ({ readyState: 0, buffered: 0, paused: false, currentTime: 0 })), { timeout: 90_000 }).toMatchObject({
    paused: true,
    currentTime: 0,
  })
  await expect.poll(() => next.locator('video').evaluate(video => {
    const element = video as HTMLVideoElement
    return element.readyState >= 2 && element.buffered.length > 0 && element.paused
  }, undefined, { timeout: 1_000 }).catch(() => false), { timeout: 90_000 }).toBe(true)
  await expect(next.locator('.byline .name')).toBeVisible({ timeout: 30_000 })
  await expect(next.locator('.views')).toBeVisible({ timeout: 30_000 })
  await expect(next.locator('.spinner')).toHaveCount(0)
  await expect(next.locator('.paused-glyph')).toHaveCount(0)

  const callsBeforeSwitch = await page.evaluate(() => (window as unknown as OpenPlaybackLog).openPlaybackCalls ?? [])
  expect(callsBeforeSwitch.filter(id => id === nextId)).toHaveLength(1)

  const pressedAt = Date.now()
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => shownShort(page), { timeout: 10_000 }).toBe(nextId)
  const activeAt = Date.now()
  await expect.poll(() => next.locator('video').evaluate(video => {
    const element = video as HTMLVideoElement
    return !element.paused && element.currentTime > 0.1
  }, undefined, { timeout: 1_000 }).catch(() => false), { timeout: 10_000 }).toBe(true)
  const totalElapsedMs = Date.now() - pressedAt
  const afterActiveMs = Date.now() - activeAt
  console.log(`preload switch latency: ${totalElapsedMs}ms from ArrowDown (${afterActiveMs}ms after slide active)`)
  expect(totalElapsedMs).toBeLessThan(3_000)

  // transitioning from preload to active keeps the same SABR session
  const callsAfterDown = await page.evaluate(() => (window as unknown as OpenPlaybackLog).openPlaybackCalls ?? [])
  expect(callsAfterDown.filter(id => id === nextId)).toHaveLength(1)

  // ArrowUp returns to Short #1 and pauses Short #2 cleanly while keeping it warm
  await page.keyboard.press('ArrowUp')
  await expect.poll(() => shownShort(page), { timeout: 10_000 }).toBe(firstId)
  await expect.poll(() => next.locator('video').evaluate(video => (video as HTMLVideoElement).paused)).toBe(true)
  await playing(first)
  const callsAfterUp = await page.evaluate(() => (window as unknown as OpenPlaybackLog).openPlaybackCalls ?? [])
  expect(callsAfterUp.filter(id => id === nextId)).toHaveLength(1)
})

/** A channel whose Home and Shorts tab, and a search whose one shelf, have ten made-up Shorts. The channel's go on in its own sequence. */
const answerWithShorts = (page: Page) => installEngineHook(page, () => {
  const shorts = (tag: string, count: number) => Array.from({ length: count }, (_, index) => ({
    id: tag.padEnd(9, '0') + String(index).padStart(2, '0'), title: `${tag} ${index}`, isShort: true, badges: [], shortsSequence: `seq-${tag}`,
  }))
  return {
    call: ({ method, args, next }) => {
      if (method === 'channel') {
        const tab = args[1] ?? 'HOME'
        const tiles = shorts('channel', 10)
        return {
          channel: { id: 'UCchannel', name: 'Channel One', handle: '@MKBHD' },
          videos: { items: tab === 'SHORTS' ? tiles : [], playlists: [] },
          availableTabs: ['HOME', 'SHORTS'], tab, sortOptions: [], sortMenu: false, filterOptions: [],
          home: tab === 'HOME'
            ? { shelves: [{ title: 'Shorts', videos: [], shorts: tiles, playlists: [], channels: [], games: [], posts: [] }] }
            : undefined,
        }
      }
      if (method === 'search') {
        return { results: [{ kind: 'shelf', title: 'Shorts', videos: [], shorts: shorts('search', 10) }], refinements: [] }
      }
      if (method === 'shorts') {
        return { items: [{ id: args[0] }, ...shorts(args[2] === 'seq-channel' ? 'channel' : 'other', 6).slice(2)] }
      }
      return next(...args)
    },
  }
})

test('a channel Home\'s and a search\'s Shorts shelves draw youtube.com\'s 2:3 tiles', async ({ page }) => {
  await setupShortsRoutes(page)
  await answerWithShorts(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  const sizeOf = (thumb: Locator) => thumb.evaluate(link => {
    const box = link.getBoundingClientRect()
    return { width: Math.round(box.width), height: Math.round(box.height) }
  })

  // youtube.com's tiles on @MKBHD's Home shelf, measured signed out on 2026-11-10
  await page.goto('/@MKBHD')
  const shelfTile = page.locator('main a.thumb[href^="/shorts/"]').first()
  await expect(shelfTile).toBeVisible({ timeout: 30_000 })
  expect(await sizeOf(shelfTile)).toEqual({ width: 210, height: 315 })

  // 219x329 on the same day's "rick astley" search
  await page.goto('/results?search_query=rick+astley')
  const searchTile = page.locator('main a.thumb[href^="/shorts/"]').first()
  await expect(searchTile).toBeVisible({ timeout: 30_000 })
  const { width, height } = await sizeOf(searchTile)
  expect(height / width).toBeCloseTo(3 / 2, 2)
})

test('a Short opened from a channel\'s Shorts tab moves on through that channel\'s Shorts', async ({ page }) => {
  await setupShortsRoutes(page)
  await answerWithShorts(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/@MKBHD/shorts')
  await page.locator('main article a.thumb[href="/shorts/channel0001"]').click({ timeout: 30_000 })
  // youtube.com keeps the plain address, and reads the next Shorts off the sequence the tile carries
  await expect(page).toHaveURL('/shorts/channel0001')
  const later = page.locator('[data-short-id="channel0001"] ~ [data-short-id]')
  await expect.poll(() => later.evaluateAll(slides => slides.map(slide => (slide as HTMLElement).dataset.shortId)))
    .toEqual(['channel0002', 'channel0003', 'channel0004', 'channel0005'])

  await page.keyboard.press('ArrowDown')
  await expect.poll(() => shownShort(page)).toBe('channel0002')
})

test('YouTube still sends a channel\'s Shorts shelf, and that channel\'s next Shorts for a tile', { tag: '@youtube' }, async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/@MKBHD')
  await expect(page.locator('main a.thumb[href^="/shorts/"]').first()).toBeVisible({ timeout: 120_000 })

  await page.goto('/@MKBHD/shorts')
  const thumbs = page.locator('main article a.thumb[href^="/shorts/"]')
  await expect(thumbs.nth(1)).toBeVisible({ timeout: 120_000 })
  const ids = await thumbs.evaluateAll(links => links.map(link => link.getAttribute('href')!.slice('/shorts/'.length)))
  await thumbs.nth(1).click()
  const later = page.locator(`[data-short-id="${ids[1]}"] ~ [data-short-id]`)
  await expect(later.nth(3)).toBeAttached({ timeout: 120_000 })
  const next = await later.evaluateAll(slides => slides.map(slide => (slide as HTMLElement).dataset.shortId!))
  expect(next.filter(id => ids.includes(id)), `none of the Shorts after it, ${next.join(' ')}, is the channel's`).not.toEqual([])
})

plainTest('a Short plays', { tag: ['@youtube', '@watchdog'] }, async ({ page }) => {
  test.setTimeout(240_000)
  const slide = page.locator(`[data-short-id="${NAMED_SHORT}"]`)
  await checkPlayback(slide, async () => {
    await page.goto(`/shorts/${NAMED_SHORT}`)
    await playing(slide)
  })
})

test('Shorts fills full viewport height and renders play, volume bar, fullscreen and counts', async ({ page }) => {
  await setupShortsRoutes(page)
  await page.setViewportSize({ width: 1440, height: 1080 })
  await page.goto('/shorts/shortvid001')
  const slide = page.locator('[data-short-id="shortvid001"]')
  await expect(slide.locator('.views')).toBeVisible({ timeout: 30_000 })

  const stage = (await slide.locator('.stage').boundingBox())!
  // 1080 - 56 header - 24 vertical padding = 1000px (previously capped at 817px)
  expect(stage.height).toBeGreaterThanOrEqual(960)
  expect(stage.width / stage.height).toBeCloseTo(9 / 16, 2)
  // the picture reaches over its box, whose black would show as a line beside it
  const picture = (await slide.locator('video').boundingBox())!
  expect(picture.x).toBeLessThan(stage.x - 1)
  expect(picture.x + picture.width).toBeGreaterThan(stage.x + stage.width + 1)

  // Top-left play/pause + volume bar and top-right fullscreen
  await expect(slide.getByRole('button', { name: /^(Play|Pause)$/ })).toBeVisible()
  const muteBtn = slide.getByRole('button', { name: /^(Mute|Unmute)$/ })
  await expect(muteBtn).toBeVisible()
  await muteBtn.hover()
  const volumeSlider = slide.getByRole('slider', { name: 'Volume' })
  await expect(volumeSlider).toBeVisible()
  await expect(slide.getByRole('button', { name: 'Full screen' })).toBeVisible()
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light')
  await expect(slide.locator('.scrubber .fill')).toHaveCSS('background-color', 'rgb(255, 0, 51)')
  await expect(slide.getByRole('button', { name: /^(Subscribe|Follow)$/ })).toHaveCSS('background-color', 'rgb(255, 194, 26)')

  // Action rail shows numeric counts for likes and comments
  await expect(slide.getByRole('button', { name: 'Like', exact: true })).toContainText(/\d/)
  await expect(slide.getByRole('button', { name: 'Comments', exact: true })).toContainText(/\d/)
})

const overlaps = (
  a: { x: number, y: number, width: number, height: number },
  b: { x: number, y: number, width: number, height: number },
) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y

test('active Short sets document.title and updates when moving to the next Short', async ({ page }) => {
  await setupShortsRoutes(page)
  await page.goto('/shorts/shortvid001')
  await expect(page).toHaveTitle('Vertical Short One - FTube', { timeout: 30_000 })
  await expect(page.locator('[data-short-id="shortvid002"]')).toBeAttached()

  await page.keyboard.press('ArrowDown')
  await expect.poll(() => shownShort(page)).toBe('shortvid002')
  await expect(page).toHaveTitle('Vertical Short Two - FTube')
})

// Firefox has nothing that lifts the lines it draws itself, so they lay at the very foot there, under the title
test('a Short\'s subtitles stand over the name of its channel, drawn by the page', async ({ page }) => {
  await setupShortsRoutes(page)
  await page.goto('/shorts/shortvid001')
  const slide = page.locator('[data-short-id="shortvid001"]')
  await expect(slide.locator('.byline')).toBeVisible({ timeout: 30_000 })
  await playing(slide)
  await slide.locator('video').evaluate((video: HTMLVideoElement) => {
    const track = video.addTextTrack('subtitles', 'English', 'en')
    track.mode = 'showing'
    Object.defineProperty(track, 'activeCues', { get: () => [new VTTCue(0, 60, 'A line of subtitles')] })
    track.dispatchEvent(new Event('cuechange'))
  })
  const line = slide.locator('[data-caption-cue]')
  await expect(line).toHaveText('A line of subtitles')
  const [subtitle, channel, picture] = await Promise.all([line, slide.locator('.byline'), slide.locator('video')].map(async part => (await part.boundingBox())!))
  expect(subtitle!.y + subtitle!.height).toBeLessThan(channel!.y)
  expect(subtitle!.y).toBeGreaterThan(picture!.y + picture!.height / 2)
  // an iPhone's own full screen shows nothing of the page
  for (const [mode, drawn] of [['inline', 1], ['fullscreen', 0], ['inline', 1]] as const) {
    await slide.locator('video').evaluate((video, mode) => {
      Object.defineProperty(video, 'webkitPresentationMode', { configurable: true, value: mode })
      video.dispatchEvent(new Event('webkitpresentationmodechanged'))
    }, mode)
    await expect(line).toHaveCount(drawn)
    await expect(slide.locator('.custom-captions')).toHaveCount(drawn)
  }
})

test('captions toggle in Shorts top bar turns captions on and off with zero page errors', async ({ page }) => {
  const pageErrors: Error[] = []
  page.on('pageerror', error => pageErrors.push(error))
  await setupShortsRoutes(page)
  await startCaptionsOff(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/shorts/shortvid001')

  const slide = page.locator('[data-short-id="shortvid001"]')
  const video = slide.locator('video')
  const topBar = slide.locator('.top-bar')
  const ccOff = topBar.getByRole('button', { name: 'Turn on captions', exact: true })
  const ccOn = topBar.getByRole('button', { name: 'Turn off captions', exact: true })

  await expect(ccOff).toBeVisible({ timeout: 30_000 })
  await expect(ccOff).toHaveAttribute('aria-pressed', 'false')
  await expect(video).not.toHaveAttribute('data-caption-track')

  await ccOff.click()
  await expect(ccOn).toBeVisible()
  await expect(ccOn).toHaveAttribute('aria-pressed', 'true')

  const storedOn = await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}') as { captionsEnabled?: boolean, captionsChosen?: boolean })
  expect(storedOn).toMatchObject({ captionsEnabled: true, captionsChosen: true })

  await expect(video).toHaveAttribute('data-caption-track', 'en-cap')

  await page.keyboard.press('c')
  await expect(ccOff).toBeVisible()
  await expect(ccOff).toHaveAttribute('aria-pressed', 'false')

  const storedOff = await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}') as { captionsEnabled?: boolean, captionsChosen?: boolean })
  expect(storedOff).toMatchObject({ captionsEnabled: false, captionsChosen: true })

  await expect(video).not.toHaveAttribute('data-caption-track')

  expect(pageErrors).toStrictEqual([])
})

test('at 390x844 phone width rail controls stay inside the stage and clear of metadata', async ({ page }) => {
  await setupShortsRoutes(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/shorts/shortvid001')

  const slide = page.locator('[data-short-id="shortvid001"]')
  await expect(slide.locator('.views')).toBeVisible({ timeout: 30_000 })
  await expect(slide.locator('.rail-channel')).toBeVisible()

  const stage = (await slide.locator('.stage').boundingBox())!
  const byline = (await slide.locator('.byline').boundingBox())!
  const shortTitle = (await slide.locator('.short-title').boundingBox())!

  const railItems = slide.locator('.rail > .rail-button, .rail > .rail-channel, .rail button.rail-button')
  const count = await railItems.count()
  expect(count).toBe(6)

  for (let i = 0; i < count; i++) {
    const box = (await railItems.nth(i).boundingBox())!
    expect(box.x, `rail item ${i} extends left of stage`).toBeGreaterThanOrEqual(stage.x)
    expect(box.x + box.width, `rail item ${i} extends right of stage`).toBeLessThanOrEqual(stage.x + stage.width + 0.5)
    expect(box.y, `rail item ${i} extends above stage`).toBeGreaterThanOrEqual(stage.y)
    expect(box.y + box.height, `rail item ${i} extends below stage`).toBeLessThanOrEqual(stage.y + stage.height + 0.5)
    expect(overlaps(box, byline), `rail item ${i} overlaps .byline`).toBe(false)
    expect(overlaps(box, shortTitle), `rail item ${i} overlaps .short-title`).toBe(false)
  }

  const moreBox = (await slide.getByRole('button', { name: 'More actions', exact: true }).boundingBox())!
  const channelBox = (await slide.locator('.rail-channel').boundingBox())!
  expect(channelBox.y - (moreBox.y + moreBox.height), 'More actions crowds .rail-channel').toBeGreaterThanOrEqual(8)
})

const PILLS = [
  { text: 'AI' },
  { text: 'Male and Female Differences in Memory | Dr. Larry Cahill', url: '/watch?v=unrelated99' },
  { text: 'Never Gonna Give You Up (Pianoforte) · Rick Astley', isSound: true },
]

test('a Short\'s pills come after the rest of it, on one line, and what is attached opens', async ({ page }) => {
  await setupShortsRoutes(page)
  await installEngineHook(page, (pills) => {
    const state = window as unknown as { sendPills?: () => void }
    const sent = new Promise<void>(resolve => { state.sendPills = resolve })
    return {
      call: async ({ method, args, next }) => {
        if (method !== 'shortOverlay') return next(...args)
        await sent
        if (args[0] !== 'shortvid001') throw new Error('Request to https://www.youtube.com/youtubei/v1/reel/reel_item_watch failed with status 500')
        return { pills }
      },
    }
  }, PILLS)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/shorts/shortvid001')
  const slide = page.locator('[data-short-id="shortvid001"]')
  const pills = slide.locator('.pill')
  await expect(slide.locator('.views')).toBeVisible({ timeout: 30_000 })
  await playing(slide)
  const sizes = () => slide.locator('.byline .name, .short-title').evaluateAll(texts => texts.map(text => [text.clientWidth, text.clientHeight]))
  const before = await sizes()
  await page.evaluate(() => (window as unknown as { sendPills: () => void }).sendPills())
  await expect(pills).toHaveText(PILLS.map(({ text }) => text))
  expect(await sizes(), 'the pills take room from the channel or the title').toEqual(before)

  for (const [width, height] of [[320, 568], [390, 844], [1280, 900]] as const) {
    await page.setViewportSize({ width, height })
    // all of it at one moment: the page still moves for a while at its new width
    const wrong = await slide.evaluate(node => {
      const box = (selector: string) => node.querySelector(selector)!.getBoundingClientRect()
      const row = [...node.querySelectorAll('.pill')].map(pill => pill.getBoundingClientRect())
      const lift = Number.parseFloat(getComputedStyle(node.querySelector('video')!).getPropertyValue('--caption-lift')) * 10
      return {
        'not on one line': row.some(pill => pill.top !== row[0]!.top || Math.round(pill.height) !== 24),
        'the last pill is cut off': row.at(-1)!.right > Math.min(box('.stage').right, box('.rail').left),
        'captions run into the channel': lift < box('.stage').bottom - box('.byline').top,
      }
    })
    expect(wrong, `at ${width}`).toEqual({ 'not on one line': false, 'the last pill is cut off': false, 'captions run into the channel': false })
  }

  const attached = slide.locator('.pills').getByRole('link')
  await expect(attached).toHaveCount(1)
  await expect(attached).toHaveAccessibleName(PILLS[1]!.text)
  await attached.click()
  await expect(page).toHaveURL('/watch?v=unrelated99')

  await page.goBack()
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => shownShort(page)).toBe('shortvid002')
  const failed = page.locator('[data-short-id="shortvid002"]')
  await playing(failed)
  await expect(failed.locator('.short-title')).toHaveText('Vertical Short Two')
  await expect(failed.locator('.pill')).toHaveCount(0)
})

const openDescription = async (slide: Locator) => {
  await slide.getByRole('button', { name: 'More options', exact: true }).click()
  await slide.page().getByRole('menuitem', { name: 'Description', exact: true }).click()
  return slide.getByRole('dialog', { name: 'Description', exact: true })
}

test('a Short\'s description says how it was made in YouTube\'s words', async ({ page }) => {
  await setupShortsRoutes(page)
  await installEngineHook(page, (howThisWasMade) => ({
    call: ({ method, args, next }) => method === 'shortOverlay' ? { pills: [], howThisWasMade } : next(...args),
  }), {
    title: 'How this was made',
    header: 'Made with AI',
    body: 'Sounds or visuals were altered or fully generated. Learn more',
    bodyRuns: [
      { text: 'Sounds or visuals were altered or fully generated. ' },
      { text: 'Learn more', url: 'https://support.google.com/youtube/answer/15447836?hl=en' },
    ],
  })
  await page.goto('/shorts/shortvid001')
  const description = await openDescription(page.locator('[data-short-id="shortvid001"]'))
  await expect(description.getByRole('heading', { name: 'How this was made', exact: true })).toBeVisible()
  await expect(description.getByText('Made with AI', { exact: true })).toBeVisible()
  const more = description.getByRole('link', { name: 'Learn more', exact: true })
  await expect(more).toHaveAttribute('href', 'https://support.google.com/youtube/answer/15447836?hl=en')
  await expect(more, 'the panel is dark on a light page too').toHaveCSS('color', 'rgb(62, 166, 255)')
})

test('a Short that several channels made names them all, and keeps still while one is chosen', async ({ page }) => {
  await setupShortsRoutes(page)
  await installEngineHook(page, () => ({
    call: async ({ method, args, next }) => method === 'watch'
      ? {
          ...await next(...args) as object,
          byline: [{ text: 'Linus Tech Tips', isVerified: true }, { text: 'and 4 more' }],
          collaborators: [
            { id: 'UCXuqSBlHAE6Xw-yeJA0Tunw', name: 'Linus Tech Tips', handle: '@LinusTechTips', isVerified: true },
            { id: 'UCBJycsmduvYEL83R_U4JriQ', name: 'Marques Brownlee', handle: '@mkbhd', isVerified: true },
          ],
        }
      : next(...args),
  }))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/shorts/shortvid001')
  const slide = page.locator('[data-short-id="shortvid001"]')
  const names = slide.getByRole('button', { name: 'Linus Tech Tips Verified and 4 more', exact: true })
  await expect(names).toBeVisible({ timeout: 30_000 })
  await expect(names).toHaveCSS('color', 'rgb(255, 255, 255)')
  await expect(slide.getByRole('button', { name: 'Collaboration channels', exact: true })).toBeVisible()
  await page.setViewportSize({ width: 320, height: 568 })
  await expect(names).toBeVisible()
  expect(await names.locator('.name-text').evaluate(text => [text.scrollWidth - text.clientWidth, text.scrollHeight - text.clientHeight].filter(cut => cut > 1)), 'the names are cut off').toEqual([])

  await slide.getByRole('button', { name: /^(Follow|Subscribe)$/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Collaborators' })
  await expect(dialog.getByRole('link')).toHaveCount(2)
  await expect(dialog.getByRole('button', { name: /^(Follow|Subscribe)$/ })).toHaveCount(2)
  await page.keyboard.press('ArrowDown')
  await page.waitForTimeout(500)
  expect(shownShort(page)).toBe('shortvid001')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => shownShort(page)).toBe('shortvid002')
})

test('hidden likes are N/A in the description, no comments are 0, and comments turned off have no button', async ({ page }) => {
  await setupShortsRoutes(page)
  await installEngineHook(page, () => ({
    call: async ({ method, args, next }) => {
      if (method !== 'watch') return next(...args)
      const watch = { ...await next(...args) as object, commentCountText: undefined }
      return args[0] === 'shortvid002' ? { ...watch, commentsOff: true } : { ...watch, likeCountText: 'Like' }
    },
  }))
  await page.goto('/shorts/shortvid001')
  const slide = page.locator('[data-short-id="shortvid001"]')
  await expect(slide.getByRole('button', { name: 'Comments', exact: true })).toHaveText('0', { timeout: 30_000 })
  await expect(slide.getByRole('button', { name: 'Like', exact: true })).toHaveText('Like')
  await expect(await openDescription(slide)).toContainText(/N\/A\s*Likes/)
  await page.keyboard.press('Escape')
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => shownShort(page)).toBe('shortvid002')
  const off = page.locator('[data-short-id="shortvid002"]')
  await expect(off.getByRole('button', { name: 'Like', exact: true })).toHaveText('4.2K')
  await expect(off.getByRole('button', { name: 'Comments', exact: true })).toHaveCount(0)
})

// Rick Astley's own Short of the piano version, with its music video attached
test('YouTube still sends what a Short has attached, and its song', { tag: '@youtube' }, async ({ page }) => {
  await page.goto('/shorts/TIRgIY2nwOk')
  const pills = page.locator('[data-short-id="TIRgIY2nwOk"] .pill')
  await expect(pills).toHaveText(['Watch Music Video', 'Never Gonna Give You Up (Pianoforte) · Rick Astley'], { timeout: 60_000 })
  await expect(pills.first()).toHaveAttribute('href', '/watch?v=rTga41r3a4s')
})
