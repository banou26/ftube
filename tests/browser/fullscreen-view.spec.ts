import type { Locator, Page } from '@playwright/test'
import type { SourceComment, SourceTranscript, SourceWatchMeta } from '../../src/sources/types'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, test } from './test'

/* youtube.com's full screen view, measured signed out on 2026-11-10: the title over the top, like, comments, share and
   save above the controls, and a grid of the first 12 related videos that the wheel, the arrow or v opens. A video
   picked in the grid plays without leaving full screen. */

const VIDEO_ID = 'dockvid0001'

const RELATED = Array.from({ length: 14 }, (_, index) => {
  const id = `related${String(index + 1).padStart(4, '0')}`
  return {
    kind: 'video' as const,
    id,
    title: `Related video ${index + 1}`,
    durationSeconds: 180,
    viewCount: '12K',
    publishedText: '1d ago',
    badges: [],
    channel: { id: `UC${id}`, name: `Creator ${index + 1}` },
  }
})

const COMMENT: SourceComment = {
  id: 'comment-1',
  text: 'A first comment',
  runs: [{ text: 'A first comment' }],
  publishedText: '1 hour ago',
  replyCount: 0,
  author: { id: 'UC-commenter', name: '@commenter' },
}

const TRANSCRIPT: SourceTranscript = {
  sections: [{ lines: [
    { startSeconds: 0, timestamp: '0:00', text: 'Hello again' },
    { startSeconds: 60, timestamp: '1:00', text: 'Here is the screen' },
  ] }],
}

// the first title is longer than the room any player leaves it
const CHAPTERS = [
  { title: 'Everything that this long introduction has to say about the new screen', startSeconds: 0 },
  { title: 'The screen', startSeconds: 60 },
]

/** Opens the made-up video with 14 related ones, a comment and whatever `meta` adds. */
const openVideo = async (page: Page, meta: Partial<SourceWatchMeta> = {}) => {
  await installMockPlayback(page)
  await installEngineHook(page, ({ related, comment, transcript, meta }) => ({
    call: async ({ method, args, next }) => {
      if (method === 'watch') {
        const base = await next(...args) as SourceWatchMeta
        const title = related.find(({ id }) => id === args[0])?.title ?? base.title
        return { ...base, title, related: related.filter(({ id }) => id !== args[0]), commentsHidden: false, commentCountText: '12', ...meta }
      }
      if (method === 'comments') return { items: [comment], countText: '12 Comments' }
      if (method === 'transcript') return transcript
      return next(...args)
    },
  }), { related: RELATED, comment: COMMENT, transcript: TRANSCRIPT, meta })
  await page.goto(`/watch?v=${VIDEO_ID}`)
  await expect.poll(
    () => page.locator('[data-player-root] video').evaluate(element => (element as HTMLVideoElement).currentTime),
    { timeout: 60_000, message: 'playback did not start' },
  ).toBeGreaterThan(1)
}

const playerIsFullscreen = (page: Page) =>
  page.evaluate(() => document.fullscreenElement?.hasAttribute('data-player-root') ?? false)

// a real key press, from the page rather than from a control, since requestFullscreen needs the user's gesture
const enterFullscreen = async (page: Page) => {
  await page.locator('main h1').click()
  await page.keyboard.press('f')
  await expect.poll(() => playerIsFullscreen(page)).toBe(true)
}

// the view's controls fade with the player's after 2.5 s still, so the pointer wakes them before each press
const press = async (page: Page, control: Locator) => {
  await expect(async () => {
    await page.mouse.move(200, 300)
    await page.mouse.move(240, 320)
    await control.click({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
}

// the view hides by fading, which Playwright still counts as visible
const opacity = (locator: Locator) => locator.evaluate((element) => {
  let value = 1
  for (let node: Element | null = element; node; node = node.parentElement) value *= Number(getComputedStyle(node).opacity)
  return value
})

// the surface goes idle once the pointer has been still for 2.5 s with the video playing
const idle = (page: Page) => expect(page.locator('[data-player-surface]')).toHaveClass(/\bidle\b/, { timeout: 15_000 })

test('shows the title, opens a grid of the related videos, and plays one in full screen', async ({ page }) => {
  test.setTimeout(120_000)
  await openVideo(page)
  const title = (await page.locator('main h1').textContent())!.trim()

  await enterFullscreen(page)
  const player = page.locator('[data-player-root]')
  const heading = player.getByRole('heading', { name: title, exact: true })
  const share = player.getByRole('button', { name: 'Share' })
  await expect(heading).toBeVisible()
  await page.mouse.move(600, 300)
  await expect.poll(() => opacity(heading)).toBe(1)

  // the title and the actions hide with the controls, as youtube.com's do
  await idle(page)
  await expect.poll(() => opacity(heading)).toBe(0)
  expect(await opacity(share)).toBe(0)

  const grid = player.getByRole('list', { name: 'More videos' })
  await expect(grid).toHaveCount(0)
  // what @fkn/lib does while its notice or bar takes in the pointer: it scrolls the page under the player by the wheel
  await page.evaluate(() => addEventListener('wheel', (event: WheelEvent) => document.scrollingElement!.scrollBy(0, event.deltaY), { capture: true }))
  const initialVolume = await player.locator('video').evaluate(el => (el as HTMLVideoElement).volume)
  await page.mouse.move(640, 300)
  await page.mouse.wheel(0, 120)
  await expect(grid).toBeVisible()
  expect(await player.locator('video').evaluate(el => (el as HTMLVideoElement).volume)).toBe(initialVolume)
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
  // and stay hidden over the open grid, though the pointer is moving
  await page.mouse.move(600, 320)
  await expect.poll(() => opacity(heading)).toBe(0)
  expect(await opacity(share)).toBe(0)
  const shown = await grid.getByRole('link').evaluateAll(links =>
    links.map(link => new URL(link.getAttribute('href')!, location.href).searchParams.get('v')))
  expect(shown).toEqual(RELATED.slice(0, 12).map(({ id }) => id))

  // closed by its arrow and by a wheel back up, and opened again by the arrow in the controls and by v
  await player.getByRole('button', { name: 'Hide videos' }).click()
  await expect(grid).toHaveCount(0)
  await press(page, player.getByRole('button', { name: 'More videos' }))
  await expect(grid).toBeVisible()
  // Inertia wheel events right after closing the grid must not leak into player volume.
  const volBeforeClose = await player.locator('video').evaluate(el => (el as HTMLVideoElement).volume)
  await page.mouse.wheel(0, -120)
  await page.mouse.wheel(0, -120)
  await expect(grid).toHaveCount(0)
  await page.waitForTimeout(100)
  expect(await player.locator('video').evaluate(el => (el as HTMLVideoElement).volume)).toBe(volBeforeClose)
  const volumeGroupBox = (await player.locator('.group.volume').boundingBox())!
  await page.mouse.move(volumeGroupBox.x + volumeGroupBox.width / 2, volumeGroupBox.y + volumeGroupBox.height / 2)
  await page.mouse.wheel(0, 120)
  await expect.poll(() => player.locator('video').evaluate(el => (el as HTMLVideoElement).volume)).toBeLessThan(volBeforeClose)
  await expect(grid).toHaveCount(0)
  await page.keyboard.press('v')
  await expect(grid).toBeVisible()

  const first = grid.getByRole('link').first()
  const picked = new URL((await first.getAttribute('href'))!, 'http://localhost').searchParams.get('v')!
  const pickedTitle = (await first.locator('.fs-title').textContent())!.trim()
  await first.click()
  await expect(grid).toHaveCount(0)
  await expect(player.getByRole('heading', { name: pickedTitle, exact: true })).toBeVisible()
  await expect.poll(
    () => player.locator('video').evaluate(element => (element as HTMLVideoElement).currentTime),
    { timeout: 30_000, message: 'the picked video did not play' },
  ).toBeGreaterThan(1)
  expect(await playerIsFullscreen(page)).toBe(true)

  // the page under the player follows the video once full screen ends
  await page.keyboard.press('f')
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true)
  await expect.poll(() => new URL(page.url()).searchParams.get('v')).toBe(picked)
})

test('a message in full screen leaves the player’s buttons free', async ({ page }) => {
  await openVideo(page)
  await enterFullscreen(page)
  await page.evaluate(async (path) => {
    const { showToast } = await import(path) as typeof import('../../src/components/ui/toast')
    showToast('The host controls playback', { label: 'Stop following', onAction: () => {} }, { durationMs: Infinity })
  }, '/src/components/ui/toast.tsx')
  const player = page.locator('[data-player-root]')
  await expect(player.getByText('The host controls playback')).toBeVisible()
  for (const name of ['Pause', 'Next', 'Mute']) {
    await page.mouse.move(640, 300)
    await player.getByRole('button', { name: new RegExp(`^${name}`) }).first().click({ trial: true, timeout: 5_000 })
  }
})

test('its actions open what the watch page opens, signed out', async ({ page }) => {
  test.setTimeout(120_000)
  await openVideo(page)
  await enterFullscreen(page)
  const player = page.locator('[data-player-root]')

  // a settings menu keeps the title up and takes the action pill's place, as youtube.com's does
  await press(page, player.getByRole('button', { name: 'Settings' }))
  const settings = player.getByRole('menu', { name: 'Player settings' })
  await expect(settings).toBeVisible()
  await expect(player.getByRole('button', { name: 'Share' })).toBeHidden()
  await idle(page)
  expect(await opacity(player.locator('.fs-heading'))).toBe(1)
  // a wheel over it is the menu's, not the grid's
  await settings.hover()
  const wheeled = page.evaluate(() => new Promise<void>((resolve) => {
    addEventListener('wheel', () => requestAnimationFrame(() => requestAnimationFrame(() => resolve())), { once: true, capture: true })
  }))
  await page.mouse.wheel(0, 300)
  await wheeled
  await expect(settings).toBeVisible()
  await expect(player.getByRole('list', { name: 'More videos' })).toHaveCount(0)
  await press(page, player.getByRole('button', { name: 'Settings' }))
  await expect(settings).toHaveCount(0)

  await press(page, player.getByRole('button', { name: 'Share' }))
  const share = player.getByRole('dialog', { name: 'Share' })
  await expect(share).toBeVisible()
  await expect(share.getByRole('textbox', { name: 'Share link' })).toHaveValue(new RegExp(`/watch\\?v=${VIDEO_ID}$`))
  // its toast shows in full screen too, whether the clipboard took the link or not
  await share.getByRole('button', { name: 'Copy link', exact: true }).click()
  await expect(player.getByRole('status').filter({ hasText: /copied|copy/ })).toBeVisible()
  await share.getByRole('button', { name: 'Close' }).click()
  await expect(share).toHaveCount(0)

  // comments open beside the video, which narrows to make room
  await press(page, player.getByRole('button', { name: 'Comments', exact: true }))
  const comments = player.getByRole('complementary', { name: 'Comments' })
  await expect(comments).toBeVisible()
  const room = () => player.evaluate(root => root.getBoundingClientRect().width - root.querySelector('video')!.getBoundingClientRect().width)
  const panel = (await comments.boundingBox())!
  expect(await room()).toBeGreaterThanOrEqual(panel.width)
  await expect(comments.getByRole('heading', { name: /Comments/ })).toBeVisible()
  await expect(comments.getByText('A first comment')).toBeVisible()
  await comments.getByRole('button', { name: 'Close comments' }).click()
  await expect(comments).toHaveCount(0)
  await expect.poll(room).toBe(0)

  // like asks for the sign-in, as the watch page's does: a signed-out read says INDIFFERENT, as a signed-in one does
  await press(page, player.getByRole('button', { name: 'Like', exact: true }))
  const opened = page.context().waitForEvent('page', { timeout: 30_000 })
  await player.locator('.toast', { hasText: 'Liking needs a YouTube sign-in' }).getByRole('button', { name: 'Sign in' }).click()
  const popup = await opened
  await expect(popup).toHaveURL(/^https:\/\/fkn\.app\/attach-window\?/)
  await popup.close()
})

test('the chapters, the transcript and the comments take turns in one slot beside the video', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  // chapters and a transcript, so the chapter title's list carries a chip for each
  await openVideo(page, { chapters: CHAPTERS, transcriptPanel: { panelId: 'panel', params: 'params' } })
  await enterFullscreen(page)
  const player = page.locator('[data-player-root]')
  const chapters = player.locator('section[aria-label="Chapters"]')
  const transcript = player.locator('section[aria-label="Transcript"]')
  const comments = player.getByRole('complementary', { name: 'Comments' })
  const videoWidth = async () => (await player.locator('video').boundingBox())!.width
  // youtube.com's chapter title takes at most a quarter of the player's width
  const titleRoom = () => player.locator('.chapter').evaluate(element => getComputedStyle(element).maxWidth)

  // youtube.com's one 320 px slot, 16 px in from the edges, with the video narrowed beside it (measured 2026-11-10)
  const slot = { x: 944, y: 16, width: 320, height: 768 }
  expect(await titleRoom()).toBe('320px')
  await press(page, player.locator('.chapter'))
  await expect(chapters).toBeVisible()
  expect(await chapters.boundingBox()).toEqual(slot)
  expect(await videoWidth()).toBe(928)

  await press(page, player.getByRole('button', { name: 'Comments', exact: true }))
  await expect(comments).toBeVisible()
  await expect(chapters).toHaveCount(0)
  expect(await comments.boundingBox()).toEqual(slot)
  expect(await videoWidth()).toBe(928)
  expect(await titleRoom()).toBe('232px')
  // the grid's arrow stays, in the middle of the narrowed video, where youtube.com's is
  const more = player.getByRole('button', { name: 'More videos' })
  await expect(more).toBeVisible()
  expect(await more.boundingBox()).toEqual({ x: 444, y: 752, width: 40, height: 40 })
  // and the chapter title, which takes more room here than on youtube.com, gives way 8 px short of it
  const title = (await player.locator('.chapter').boundingBox())!
  expect(title.x + title.width).toBeLessThanOrEqual(436)

  await press(page, player.locator('.chapter'))
  await expect(chapters).toBeVisible()
  await expect(comments).toHaveCount(0)
  expect(await videoWidth()).toBe(928)

  // and the comments it replaced do not come back when it closes
  await chapters.getByRole('button', { name: 'Close' }).click()
  await expect(chapters).toHaveCount(0)
  await expect(comments).toHaveCount(0)
  expect(await videoWidth()).toBe(1280)

  // the transcript takes the same slot, and the comments replace it
  await press(page, player.locator('.chapter'))
  await chapters.getByRole('tab', { name: 'Transcript' }).click()
  await expect(transcript).toBeVisible()
  await expect(transcript.getByRole('heading', { name: 'In this video' })).toBeVisible()
  expect(await transcript.boundingBox()).toEqual(slot)

  await press(page, player.getByRole('button', { name: 'Comments', exact: true }))
  await expect(comments).toBeVisible()
  await expect(transcript).toHaveCount(0)
  expect(await comments.boundingBox()).toEqual(slot)
  expect(await videoWidth()).toBe(928)
})
