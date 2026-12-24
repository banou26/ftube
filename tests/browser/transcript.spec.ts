import type { Locator, Page } from '@playwright/test'
import type { SourceTranscript, SourceWatchMeta } from '../../src/sources/types'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, test } from './test'

/* The transcript of a made-up video with six chapters, and of the live source's dQw4w9WgXcQ, which has none. Of
   YouTube's own chapters and search only that they are there is checked, on g6Die8gVFn0. */

const player = (page: Page) => page.locator('[data-player-root]')
const video = (page: Page) => player(page).locator('video')
const currentTime = (page: Page) => video(page).evaluate(element => (element as HTMLVideoElement).currentTime)

// The fifth chapter starts at a fraction, and the last two before their first lines. One line in ten has the word to
// search for.
const CHAPTERS = [0, 30, 50, 70, 98.544, 150]

const installTranscript = async (page: Page, secondsPerLine: number) => {
  await installMockPlayback(page)
  await installEngineHook(page, ({ starts, step }) => {
    const chapters = starts.map((startSeconds, index) => ({ title: `Part ${index + 1}`, startSeconds }))
    const lines = Array.from({ length: Math.floor(180 / step) }, (_, index) => ({
      startSeconds: index * step,
      timestamp: `${Math.floor(index * step / 60)}:${String(index * step % 60).padStart(2, '0')}`,
      text: `Made-up line ${index + 1}${index % 10 ? '' : ' in amber'}`,
    })).filter(({ startSeconds }) => !(startSeconds >= 98 && startSeconds < 102) && !(startSeconds >= 150 && startSeconds < 154))
    const sections = chapters.map(({ title, startSeconds }, index) => ({
      title: `Chapter ${index + 1}: ${title}`,
      startSeconds,
      lines: lines.filter(line => line.startSeconds >= startSeconds && line.startSeconds < (starts[index + 1] ?? 180)),
    }))
    return {
      call: async ({ method, args, next }): Promise<unknown> => {
        if (method === 'watch') return { ...await next(...args) as SourceWatchMeta, chapters, transcriptPanel: { panelId: 'panel', params: 'params' } }
        if (method === 'transcript') return { sections, searchToken: 'token' } satisfies SourceTranscript
        if (method !== 'transcriptSearch') return next(...args)
        const found = lines.filter(line => line.text.includes(args[1] as string))
        return { sections: found.length ? [{ lines: found }] : [] } satisfies SourceTranscript
      },
    }
  }, { starts: CHAPTERS, step: secondsPerLine })
}

const openTranscript = async (page: Page, id = 'dockvid0001') => {
  await page.goto(`/watch?v=${id}`)
  await expect.poll(() => currentTime(page).catch(() => 0), { timeout: 120_000, message: 'playback did not start' }).toBeGreaterThan(0.5)
  const box = page.locator('main div:has(> .snippet)')
  // on the counts, clear of the links further down
  await box.click({ position: { x: 20, y: 10 } })
  const section = box.locator('section[aria-label="Transcript"]')
  await expect(section.getByRole('heading', { name: 'Transcript' })).toBeVisible()
  await section.getByRole('button', { name: 'Show transcript' }).click()
}

const seek = (page: Page, to: number, play: boolean) => video(page).evaluate((element, [at, playing]) => {
  const media = element as HTMLVideoElement
  media.currentTime = at as number
  if (playing) void media.play()
  else media.pause()
}, [to, play] as const)

const seconds = (time: string) => time.split(':').reduce((total, part) => total * 60 + Number(part), 0)

// the line highlighted, the one youtube.com would highlight at the same moment inside a chapter, and how far down the
// list it sits
const following = (panel: Locator) => panel.locator('.transcript-lines').evaluate((list) => {
  const time = Math.floor(document.querySelector<HTMLVideoElement>('[data-player-root] video')!.currentTime)
  const lines = [...list.querySelectorAll('.transcript-line')]
  const starts = lines.map(line => line.querySelector('.transcript-time')!.textContent!.split(':').reduce((total, part) => total * 60 + Number(part), 0))
  const active = lines.findIndex(line => line.getAttribute('aria-current') === 'true')
  const box = list.getBoundingClientRect()
  const row = lines[active]?.getBoundingClientRect()
  return { active, playing: starts.findLastIndex(start => start <= time), offset: row ? (row.top - box.top) / box.height : undefined }
})

const atTenth = (state: { offset?: number }) => state.offset !== undefined && state.offset > 0.05 && state.offset < 0.15

test('opens from the description beside the player, follows the line playing, and a line or a heading seeks to its start', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await installTranscript(page, 2)
  await openTranscript(page)
  await expect.poll(() => page.evaluate(() => scrollY), { message: 'the page goes back up to the player' }).toBe(0)

  // youtube.com heads the list of a video with chapters "In this video", with a chip for each list
  const panel = page.locator('main aside section[aria-label="Transcript"]')
  await expect(panel.getByRole('heading', { name: 'In this video' })).toBeVisible()
  await expect(panel.getByRole('tab', { name: 'Transcript' })).toHaveAttribute('aria-selected', 'true')
  await expect(panel.getByRole('tab', { name: 'Chapters' })).toHaveAttribute('aria-selected', 'false')
  await expect(panel.locator('.transcript-chapter').first()).toHaveText(/^Chapter 1: /)
  expect(await panel.locator('.transcript-line').count()).toBeGreaterThan(50)

  await seek(page, 60, true)
  let state = await following(panel)
  await expect.poll(async () => {
    state = await following(panel)
    return state.active >= 0 && state.active === state.playing && atTenth(state)
  }, { timeout: 30_000, message: 'the line playing is highlighted, a tenth of the way down the list' }).toBe(true)
  const first = state.active
  await expect.poll(async () => {
    state = await following(panel)
    return state.active > first && state.active === state.playing && atTenth(state)
  }, { timeout: 60_000, message: 'the next line takes over as the video plays, and the list follows it' }).toBe(true)

  // the highlight is the line started last, neither behind the video nor ahead of it: half a second into a line, into
  // the next, then half a second before that one starts, each a different line from the one before, within a tick or
  // two of the seek
  const lines = panel.locator('.transcript-line')
  const starts = (await lines.locator('.transcript-time').allTextContents()).map(seconds)
  const gap = (index: number) => starts[index + 1]! - starts[index]!
  const line = starts.findIndex((_, index) => index >= state.active + 3 && gap(index) >= 2 && gap(index + 1) >= 2)
  for (const [at, playing] of [[starts[line]! + 0.5, line], [starts[line + 1]! + 0.5, line + 1], [starts[line + 1]! - 0.5, line]] as const) {
    await seek(page, at, false)
    await expect(lines.nth(playing), `the line playing at ${at} s`).toHaveAttribute('aria-current', 'true', { timeout: 1_000 })
  }

  const target = lines.nth(state.active + 3)
  const start = seconds((await target.locator('.transcript-time').textContent())!)
  await target.click()
  await expect.poll(() => currentTime(page)).toBeCloseTo(start, 0)
  await expect(target).toHaveAttribute('aria-current', 'true')
  // as on youtube.com, a line leaves a paused video paused
  expect(await video(page).evaluate(element => (element as HTMLVideoElement).paused)).toBe(true)

  // the displayed clock drops the fraction, but a paused seek still lands at the precise boundary of the chapter list
  const fifth = panel.getByRole('button', { name: /^Chapter 5: / })
  await fifth.click()
  await expect.poll(() => currentTime(page)).toBeCloseTo(98.544, 2)
  expect(await video(page).evaluate(element => (element as HTMLVideoElement).paused)).toBe(true)
  // the list looks where the video is four times a second, and its heading stays marked
  await page.waitForTimeout(600)
  await expect(fifth).toHaveAttribute('aria-current', 'true')
  await panel.getByRole('button', { name: /^Chapter 6: / }).click()
  await expect.poll(() => currentTime(page)).toBe(150)
  await expect(panel.getByRole('button', { name: /^Chapter 6: / })).toHaveAttribute('aria-current', 'true')
  await expect(panel.locator('.transcript-line[aria-current="true"]')).toHaveCount(0)

  await panel.getByRole('tab', { name: 'Chapters' }).click()
  const chapters = page.locator('main aside section[aria-label="Chapters"]')
  await expect(chapters.getByRole('heading', { name: 'In this video' })).toBeVisible()
  await expect(chapters.locator('.chapter-row')).toHaveCount(6)
  await chapters.getByRole('tab', { name: 'Transcript' }).click()
  await expect(panel).toBeVisible()
})

test('stops following once the list is scrolled until Sync to video time, and searches as youtube.com does', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await installTranscript(page, 1)
  await openTranscript(page)
  const panel = page.locator('main aside section[aria-label="Transcript"]')
  await seek(page, 110, true)
  await expect.poll(async () => atTenth(await following(panel)), { timeout: 30_000 }).toBe(true)

  await panel.locator('.transcript-lines').hover()
  await page.mouse.wheel(0, -800)
  const sync = panel.getByRole('button', { name: 'Sync to video time' })
  await expect(sync).toBeVisible()
  // two more lines, so the list had a second to follow the first of them
  const { active } = await following(panel)
  await expect.poll(async () => (await following(panel)).active).toBeGreaterThan(active + 1)
  expect(atTenth(await following(panel)), 'the list stays where it was scrolled').toBe(false)
  await sync.click()
  await expect(sync).toBeHidden()
  await expect.poll(async () => atTenth(await following(panel)), { timeout: 10_000 }).toBe(true)

  const all = await panel.locator('.transcript-line').count()
  const search = panel.getByRole('textbox', { name: 'Search transcript' })
  await search.fill('amber')
  await search.press('Enter')
  await expect.poll(() => panel.locator('.transcript-line').count(), { timeout: 30_000 }).toBeLessThan(all)
  for (const line of await panel.locator('.transcript-line').allTextContents()) expect(line).toContain('amber')
  await search.fill('zzqqxxnothing')
  await search.press('Enter')
  await expect(panel.getByText('No results found.')).toBeVisible({ timeout: 30_000 })
  await panel.getByRole('button', { name: 'Clear' }).click()
  await expect(panel.locator('.transcript-line')).toHaveCount(all)
})

test('YouTube still gives a transcript by chapter, and searches it', { tag: '@youtube' }, async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  await openTranscript(page, 'g6Die8gVFn0')
  const panel = page.locator('main aside section[aria-label="Transcript"]')
  await expect(panel.locator('.transcript-chapter').first()).toHaveText(/^Chapter 1: /, { timeout: 30_000 })
  const all = await panel.locator('.transcript-line').count()
  const search = panel.getByRole('textbox', { name: 'Search transcript' })
  await search.fill('the')
  await search.press('Enter')
  await expect.poll(() => panel.locator('.transcript-line').count(), { timeout: 30_000 }).toBeLessThan(all)
  await expect(panel.locator('.transcript-line').first()).toContainText(/the/i)
})

test('opens under the player at 412 px, headed Transcript with no chips for a video without chapters', async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 412, height: 860 })
  await openTranscript(page, 'dQw4w9WgXcQ')
  const panel = page.locator('main .panel-slot section[aria-label="Transcript"]')
  await expect(panel.getByRole('heading', { name: 'Transcript' })).toBeVisible()
  await expect(panel.getByRole('tab')).toHaveCount(0)
  await expect(panel.locator('.transcript-chapter')).toHaveCount(0)
  await expect.poll(() => panel.locator('.transcript-line').count(), { timeout: 30_000 }).toBeGreaterThan(10)
  const [frame, list, title] = await Promise.all([player(page).boundingBox(), panel.boundingBox(), page.locator('main h1.title').boundingBox()])
  expect(list!.y).toBeGreaterThan(frame!.y + frame!.height)
  expect(list!.y + list!.height).toBeLessThan(title!.y)
  await panel.getByRole('button', { name: 'Close' }).click()
  await expect(panel).toHaveCount(0)
})
