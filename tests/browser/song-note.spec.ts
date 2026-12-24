import type { Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { answerSong, installMockSong, searchSong, stoppedSongs } from './mock-song'
import { expect, hideFknNotice, test } from './test'

const video = (page: Page) => page.locator('[data-player-root] video')
const paused = (page: Page) => video(page).evaluate(element => (element as HTMLVideoElement).paused)

const watch = async (page: Page, viewport = { width: 1280, height: 800 }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installMockSong(page)
  await page.setViewportSize(viewport)
  await page.goto('/watch?v=dockvid0001')
  await expect.poll(() => video(page).evaluate(element => (element as HTMLVideoElement).currentTime), { timeout: 30_000 }).toBeGreaterThan(0)
  const surface = page.locator('[data-player-surface]')
  /** The controls fade once the pointer rests. */
  const wake = async () => {
    const box = (await surface.boundingBox())!
    await page.mouse.move(box.x + 200, box.y + 200)
    await page.mouse.move(box.x + 240, box.y + 220)
  }
  return {
    surface,
    wake,
    note: page.getByRole('button', { name: 'Identify song', exact: true }),
    panel: page.getByRole('dialog', { name: 'Identify song' }),
  }
}

test('the music note names the song playing, and leaves the video playing', async ({ page }) => {
  const { surface, wake, note, panel } = await watch(page)
  await wake()
  await expect(note).toBeVisible()
  const [box, corner] = [(await note.boundingBox())!, (await surface.boundingBox())!]
  expect([corner.x + corner.width - box.x - box.width, box.y - corner.y, box.width, box.height]).toEqual([12, 8, 36, 36])

  await note.click()
  await expect(panel.getByRole('status')).toHaveText('Listening...')
  await searchSong(page)
  await expect(panel.getByRole('status')).toHaveText('Searching...')
  await answerSong(page, { title: 'Never Gonna Give You Up', artist: 'Rick Astley', url: 'https://www.shazam.com/track/1' })
  await expect(panel.getByRole('status').getByRole('paragraph')).toHaveText(['Never Gonna Give You Up', 'Rick Astley'])
  await expect(panel.getByRole('link', { name: 'Search', exact: true }))
    .toHaveAttribute('href', '/results?search_query=Rick+Astley+Never+Gonna+Give+You+Up')
  await expect(panel.getByRole('link', { name: 'Shazam', exact: true })).toHaveAttribute('href', 'https://www.shazam.com/track/1')

  // a press on the video closes the panel only, and the song shows again without listening
  await surface.click({ position: { x: 240, y: 220 } })
  await expect(panel).toHaveCount(0)
  expect(await paused(page)).toBe(false)
  await note.click()
  await expect(panel).toContainText('Rick Astley')
  expect(await stoppedSongs(page)).toEqual([false])

  // closing stops the listening
  await panel.getByRole('button', { name: 'Listen again', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Listening...')
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  expect(await stoppedSongs(page)).toEqual([false, true])
})

test('the panel shows in full screen, tells a miss, and closes when Magni is not added', async ({ page }) => {
  const { wake, note, panel } = await watch(page)
  await wake()
  await page.keyboard.press('f')
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true)
  await wake()
  await note.click()
  await answerSong(page, 'none')
  await expect(panel.getByRole('status')).toHaveText('No song found')
  await expect(panel).toBeInViewport({ ratio: 1 })
  expect(await panel.evaluate(element => document.fullscreenElement!.contains(element))).toBe(true)

  await panel.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Listening...')
  await answerSong(page, 'cancelled')
  await expect(panel).toHaveCount(0)
  expect(await paused(page)).toBe(false)
  expect(await page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true)

  // FKN asks about Magni outside full screen, and the answer comes after it
  await wake()
  await note.click()
  await page.evaluate(() => document.exitFullscreen())
  await searchSong(page)
  await answerSong(page, { title: 'Never Gonna Give You Up', artist: 'Rick Astley' })
  await expect(panel).toContainText('Rick Astley')
  await expect(panel).toBeInViewport({ ratio: 1 })
})

test('a double click with the panel open goes full screen and leaves the video playing, and a right click opens FTube\'s menu', async ({ page }) => {
  const { surface, wake, note, panel } = await watch(page)
  await wake()
  await note.click()
  await surface.click({ button: 'right', position: { x: 240, y: 220 } })
  await expect(panel).toHaveCount(0)
  await expect(page.getByRole('menu').getByRole('menuitemcheckbox', { name: 'Loop' })).toBeVisible()
  await page.keyboard.press('Escape')

  await wake()
  await note.click()
  await surface.dblclick({ position: { x: 240, y: 220 } })
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true)
  expect(await paused(page)).toBe(false)
})

test('the panel works from the keyboard, and Space on its buttons leaves the video alone', async ({ page }) => {
  const { wake, note, panel } = await watch(page)
  await wake()
  await note.focus()
  await page.keyboard.press('Enter')
  await expect(panel.getByRole('status')).toBeFocused()
  await answerSong(page, 'none')
  const again = panel.getByRole('button', { name: 'Try again', exact: true })
  await expect(again).toBeVisible()
  await again.focus()
  await page.keyboard.press('Space')
  await expect(panel.getByRole('status')).toHaveText('Listening...')
  await expect(panel.getByRole('status')).toBeFocused()
  expect(await stoppedSongs(page)).toEqual([false, false])
  expect(await paused(page)).toBe(false)
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(note).toBeFocused()
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true })

  test('the small player still pauses after a tap on the video closed the panel', async ({ page }) => {
    test.setTimeout(180_000)
    const { surface, note, panel } = await watch(page, { width: 412, height: 915 })
    // a tap shows the controls, but hides those that the start still shows
    await expect(async () => {
      if (!await note.isVisible()) await surface.tap({ position: { x: 100, y: 100 } })
      await note.tap({ timeout: 2_000 })
    }).toPass({ timeout: 30_000 })
    await expect(panel).toBeVisible()
    await surface.tap({ position: { x: 100, y: 100 } })
    await expect(panel).toHaveCount(0)
    await page.getByRole('link', { name: 'Home', exact: true }).first().tap()
    await expect(page).toHaveURL(/\/$/)
    await page.getByRole('button', { name: /^Pause/ }).last().tap()
    await expect.poll(() => paused(page)).toBe(true)
  })
})
