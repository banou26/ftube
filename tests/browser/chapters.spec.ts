import type { Page } from '@playwright/test'

import { still } from './mock-channel'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, test } from './test'

/* Six chapters over the three minutes of the made-up video, named as youtube.com named those of g6Die8gVFn0 on
   2026-11-10. */

const CHAPTERS = [
  { title: 'Hardware and performance', time: '0:00', start: 0 },
  { title: 'Pricing and restrictions', time: '0:37', start: 37 },
  { title: 'The 60Hz display debate', time: '1:20', start: 80 },
  { title: 'Water resistance and audio', time: '1:46', start: 106 },
  { title: 'Usage and impressions', time: '2:14', start: 134 },
  { title: 'Accessories and conclusion', time: '2:42', start: 162 },
]
// in the third chapter
const PAUSED_AT = 92

const player = (page: Page) => page.locator('[data-player-root]')
const video = (page: Page) => player(page).locator('video')
const currentTime = (page: Page) => video(page).evaluate(element => (element as HTMLVideoElement).currentTime)
const fullscreen = (page: Page) => page.evaluate(() => document.fullscreenElement?.hasAttribute('data-player-root') ?? false)
const videoWidth = async (page: Page) => (await video(page).boundingBox())?.width

const openVideo = async (page: Page) => {
  await installMockPlayback(page)
  await installEngineHook(page, (chapters) => ({
    call: async ({ method, args, next }) => {
      const answer = await next(...args)
      if (method !== 'watch') return answer
      const description = 'A line of the description.\n'.repeat(40)
      return { ...answer as object, chapters, transcriptPanel: { panelId: 'transcript', params: 'demo' }, description, descriptionRuns: [{ text: description }] }
    },
  }), CHAPTERS.map(({ title, start }) => ({ title, startSeconds: start, thumbnail: still(320, 180) })))
  await page.goto('/watch?v=dockvid0001')
  await expect(player(page).locator('.rail .part')).toHaveCount(CHAPTERS.length, { timeout: 60_000 })
}

const openPaused = async (page: Page) => {
  await openVideo(page)
  await expect.poll(() => currentTime(page), { message: 'playback did not start' }).toBeGreaterThan(0)
  await video(page).evaluate((element, to) => {
    const media = element as HTMLVideoElement
    media.pause()
    media.currentTime = to
  }, PAUSED_AT)
  await expect.poll(() => currentTime(page)).toBe(PAUSED_AT)
}

// the pointer over the player wakes its controls
const wake = async (page: Page) => {
  const box = (await player(page).boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3)
}

const parts = (page: Page) => player(page).locator('.rail .part').evaluateAll(elements => elements.map((element) => {
  const box = element.getBoundingClientRect()
  return { left: box.left, right: box.right, top: box.top, height: box.height, width: box.width }
}))

test('draws a part of the seek bar per chapter, 4 px apart, and names the chapter under the pointer', async ({ page }) => {
  await openPaused(page)
  const duration = await video(page).evaluate(element => (element as HTMLVideoElement).duration)
  const drawn = await parts(page)
  const room = drawn.reduce((total, part) => total + part.width, 0)
  for (const [index, part] of drawn.entries()) {
    const end = CHAPTERS[index + 1]?.start ?? duration
    expect(part.width / room, `chapter ${index + 1} takes its share of the bar`).toBeCloseTo((end - CHAPTERS[index]!.start) / duration, 2)
    if (index > 0) expect(part.left - drawn[index - 1]!.right, `the gap before chapter ${index + 1}`).toBeCloseTo(4, 0)
  }

  // 1:33, in the third chapter
  const third = drawn[2]!
  const x = third.left + third.width * ((93.5 - CHAPTERS[2]!.start) / (CHAPTERS[3]!.start - CHAPTERS[2]!.start))
  await page.mouse.move(x, third.top + third.height / 2)
  await expect(player(page).locator('.preview-time')).toHaveText(/^1:3[234]The 60Hz display debate$/)
  // the chapter under the pointer grows to 10 px, and the others to 6 px
  await expect.poll(async () => (await parts(page)).map(part => Math.round(part.height))).toEqual([6, 6, 10, 6, 6, 6])

  // youtube.com's miniplayer keeps the parts and names no chapter under its frame
  await page.evaluate(() => {
    history.pushState(null, '', '/settings')
    dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect(page.locator('.dock-title')).toBeVisible({ timeout: 30_000 })
  await wake(page)
  const docked = await parts(page)
  expect(docked).toHaveLength(CHAPTERS.length)
  expect(docked[1]!.left - docked[0]!.right).toBeCloseTo(4, 0)
  await page.mouse.move(docked[2]!.left + docked[2]!.width / 2, docked[2]!.top + docked[2]!.height / 2)
  await expect(player(page).locator('.preview-time')).toHaveText(/^\d+:\d\d$/, { useInnerText: true })
  await expect(player(page).locator('.preview-chapter')).toBeHidden()
})

test('opens the chapter list from the chapter title, on the chapter playing, and a row seeks to its chapter', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openPaused(page)
  await wake(page)
  const title = player(page).locator('.chapter')
  await expect(title).toHaveText(CHAPTERS[2]!.title)
  await title.click()

  const panel = page.locator('main aside section[aria-label="Chapters"]')
  await expect(panel).toBeVisible()
  // the player draws its own list only in full screen
  await expect(player(page).locator('.chapters-panel')).toHaveCount(0)
  const rows = panel.locator('.chapter-row')
  await expect(rows).toHaveCount(CHAPTERS.length)
  await expect(rows.nth(0)).toHaveText(`${CHAPTERS[0]!.title}${CHAPTERS[0]!.time}`)
  await expect(panel.locator('[aria-current="true"]')).toHaveText(`${CHAPTERS[2]!.title}${CHAPTERS[2]!.time}`)

  // The tab strip and chapter list together fit the player and scroll to the chapter in progress.
  const tabs = page.getByRole('tablist', { name: 'Watch panels' })
  const [frame, strip, list] = await Promise.all([player(page).boundingBox(), tabs.boundingBox(), panel.boundingBox()])
  expect(strip!.y).toBeCloseTo(frame!.y, 0)
  expect(list!.y).toBeCloseTo(strip!.y + strip!.height + 8, 0)
  expect(list!.y + list!.height).toBeCloseTo(frame!.y + frame!.height, 0)
  const scroll = await panel.locator('.chapter-rows').evaluate((items) => {
    const row = items.querySelector<HTMLElement>('[aria-current="true"]')!
    return { scrollTop: items.scrollTop, playing: row.offsetTop - Number.parseFloat(getComputedStyle(items).paddingTop), end: items.scrollHeight - items.clientHeight }
  })
  expect(scroll.end).toBeGreaterThan(0)
  expect(scroll.scrollTop).toBeCloseTo(Math.min(scroll.playing, scroll.end), 0)

  await rows.nth(3).click()
  await expect.poll(() => currentTime(page)).toBeGreaterThanOrEqual(CHAPTERS[3]!.start - 0.1)
  expect(await currentTime(page)).toBeLessThan(CHAPTERS[3]!.start + 5)
  await expect(panel.locator('[aria-current="true"]')).toHaveText(`${CHAPTERS[3]!.title}${CHAPTERS[3]!.time}`)

  await panel.getByRole('button', { name: 'Close' }).click()
  await expect(panel).toHaveCount(0)
})

test('opens the chapter list over the right of the player in full screen', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openPaused(page)
  await wake(page)
  await page.keyboard.press('f')
  await expect.poll(() => fullscreen(page)).toBe(true)
  await wake(page)
  await player(page).locator('.chapter').click()

  const panel = player(page).locator('section[aria-label="Chapters"]')
  await expect(panel).toBeVisible()
  const [box, frame] = await Promise.all([panel.boundingBox(), video(page).boundingBox()])
  // youtube.com's 320 px list, 16 px in from the top, right and bottom, with the video beside it
  expect(box).toEqual({ x: 944, y: 16, width: 320, height: 768 })
  expect(frame!.width).toBe(928)
  await panel.locator('.chapter-row').nth(4).click()
  await expect.poll(() => currentTime(page)).toBeGreaterThanOrEqual(CHAPTERS[4]!.start - 0.1)
  expect(await page.evaluate(() => document.fullscreenElement !== null)).toBe(true)

  // youtube.com closes the list on the way out of full screen, and does not open it beside the player
  await page.keyboard.press('f')
  await expect.poll(() => fullscreen(page)).toBe(false)
  await expect(page.locator('.chapters-panel')).toHaveCount(0)

  // and a list open beside the player closes on the way in
  await wake(page)
  await player(page).locator('.chapter').click()
  await expect(page.locator('main aside section[aria-label="Chapters"]')).toBeVisible()
  await page.keyboard.press('f')
  await expect.poll(() => fullscreen(page)).toBe(true)
  await expect.poll(() => videoWidth(page)).toBe(1280)
  await expect(page.locator('.chapters-panel')).toHaveCount(0)
})

test('Ctrl+Right and Ctrl+Left seek to the next and the previous chapter, as the shortcuts list says', async ({ page }) => {
  await openPaused(page)
  await page.keyboard.press('Control+ArrowRight')
  await expect.poll(() => currentTime(page)).toBe(CHAPTERS[3]!.start)
  // to the start of the chapter before, never back to the start of the one playing
  await page.keyboard.press('Control+ArrowLeft')
  await expect.poll(() => currentTime(page)).toBe(CHAPTERS[2]!.start)

  await page.keyboard.press('Shift+?')
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(dialog).toContainText('Seek to previous chapterCtrl+←')
  await expect(dialog).toContainText('Seek to next chapterCtrl+→')
})

test('lists the chapters in the expanded description, where a card seeks and View all opens the list', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openVideo(page)
  const box = page.locator('main div:has(> .snippet)')
  // on the counts, clear of the links further down
  await box.click({ position: { x: 20, y: 10 } })
  const section = box.locator('section[aria-label="Chapters"]')
  await expect(section.getByRole('heading', { name: 'Chapters' })).toBeVisible()
  const cards = section.locator('.card')
  await expect(cards).toHaveCount(CHAPTERS.length)
  for (const [index, chapter] of CHAPTERS.entries()) await expect(cards.nth(index)).toHaveText(`${chapter.time}${chapter.title}`)
  await expect(section.locator('[aria-current="true"]')).toHaveText(`${CHAPTERS[0]!.time}${CHAPTERS[0]!.title}`)

  await cards.nth(1).scrollIntoViewIfNeeded()
  expect(await page.evaluate(() => scrollY), 'the cards need no scrolling').toBeGreaterThan(0)
  await cards.nth(1).click()
  await expect.poll(() => currentTime(page)).toBeGreaterThanOrEqual(CHAPTERS[1]!.start - 0.1)
  await expect(section.locator('[aria-current="true"]')).toHaveText(`${CHAPTERS[1]!.time}${CHAPTERS[1]!.title}`)
  await expect.poll(() => page.evaluate(() => scrollY), { message: 'the page goes back up to the player' }).toBe(0)

  await page.evaluate(() => document.querySelector('main section[aria-label="Chapters"]')!.scrollIntoView())
  await section.getByRole('button', { name: 'View all' }).click()
  await expect(page.locator('main aside section[aria-label="Chapters"]')).toBeVisible()
})

test('opens the chapter list under the player at 412 px, where the bar has no room for the chapter title, and closes it in full screen', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 860 })
  await openVideo(page)
  await expect(player(page).locator('.chapter')).toBeHidden()
  const box = page.locator('main div:has(> .snippet)')
  await box.click({ position: { x: 20, y: 10 } })
  await box.getByRole('button', { name: 'View all' }).click()
  const panel = page.locator('main .panel-slot section[aria-label="Chapters"]')
  await expect(panel).toBeVisible()
  const [frame, list, title] = await Promise.all([player(page).boundingBox(), panel.boundingBox(), page.locator('main h1.title').boundingBox()])
  expect(list!.y).toBeGreaterThan(frame!.y + frame!.height)
  expect(list!.y + list!.height).toBeLessThan(title!.y)

  await page.keyboard.press('f')
  await expect.poll(() => fullscreen(page)).toBe(true)
  await expect.poll(() => videoWidth(page)).toBe(412)
  await expect(page.locator('.chapters-panel')).toHaveCount(0)
})

test('YouTube still gives a video its chapters', { tag: '@youtube' }, async ({ page }) => {
  await page.goto('/watch?v=g6Die8gVFn0')
  await expect(player(page).locator('.rail .part').nth(1)).toBeAttached({ timeout: 60_000 })
})

test('a search row lists its chapters on one line, and opens on cards that start the video at each with its params', async ({ page }) => {
  await page.goto('/settings')
  const params = await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/chapters-harness.tsx'
    const { mountStrip, PARAMS } = await import(harness) as { mountStrip: () => void, PARAMS: string }
    mountStrip()
    return PARAMS
  })
  const strip = page.locator('[data-chapters-harness]')
  const head = strip.getByRole('button', { expanded: false })
  await expect(head).toHaveText('3 chapters Intro | Disassembly | Cartridge Replacement')
  await head.click()
  await expect(strip.getByRole('button', { expanded: true })).toHaveText('3 auto-generated chapters in this video')
  await expect(strip.locator('a.card')).toHaveCount(3)
  expect(await strip.locator('a.card').evaluateAll(cards => cards.map(card => card.getAttribute('href')))).toEqual([
    '/watch?v=C3zuzzDLLck',
    '/watch?v=C3zuzzDLLck&t=50s',
    '/watch?v=C3zuzzDLLck&t=140s',
  ])
  await strip.locator('a.card').nth(1).click()
  await expect(page).toHaveURL(/\/watch\?v=C3zuzzDLLck&t=50s$/)
  expect(await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/chapters-harness.tsx'
    const { openedWith } = await import(harness) as { openedWith: () => string | undefined }
    return openedWith()
  })).toBe(params)
})
