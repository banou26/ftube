import type { Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { ALLOWED, installMockSocial } from './mock-social'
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
  await expect(page.locator('.bar .right [data-control-id="identifySong"]')).toHaveAccessibleName('Identify song')
  await expect(page.locator('[data-song-note]')).toHaveCount(1)

  await note.click()
  await expect(panel.getByRole('status')).toHaveText('Listening...')
  const anchor = (await note.boundingBox())!
  const box = (await panel.boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(anchor.y)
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

for (const sharing of [false, true]) test(`Identify song leaves the clock and neighboring buttons clear with Repeat active${sharing ? ' while sharing' : ''}`, async ({ page }) => {
  if (sharing) await installMockSocial(page, ALLOWED)
  const { wake, note } = await watch(page)
  await wake()
  const player = page.locator('[data-player-root]')
  if (sharing) await expect(player.locator('[data-live-activity-broadcasting]')).toBeVisible({ timeout: 15_000 })
  await player.getByRole('button', { name: 'Repeat', exact: true }).click()
  await expect(player.locator('.repeat-toggle')).toHaveAttribute('aria-pressed', 'true')
  await expect(note).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const problems = await player.evaluate(async root => {
    const bar = root.querySelector('.bar')!
    const clock = bar.querySelector('.time')!
    const issues: number[] = []
    for (const width of [280, 320, 360, 375, 390, 412, 441, 520, 521, 600, 601, 640, 701, 760, 821, 940, 941]) {
      root.style.setProperty('width', width + 'px', 'important')
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      clock.firstChild!.textContent = '1:05:44'
      clock.lastChild!.textContent = '11:01:40'
      const barBox = bar.getBoundingClientRect()
      const boxes = [...bar.querySelectorAll('button, .time, [data-live-activity-broadcasting]')].map(el => el.getBoundingClientRect()).filter(box => box.width)
      if (width >= 375 && !bar.querySelector('.pip')?.getBoundingClientRect().width) issues.push(width)
      if (Math.abs(barBox.width - width) > 1 || clock.scrollWidth > clock.clientWidth + 1
        || boxes.some((b, i) => b.left < barBox.left - 0.5 || b.right > barBox.right + 0.5 || boxes.slice(0, i).some(
          a => a.right > b.left + 0.5 && a.left < b.right - 0.5 && a.bottom > b.top + 0.5 && a.top < b.bottom - 0.5,
        ))) issues.push(width)
    }
    return issues
  })
  expect(problems).toEqual([])
})

test('Identify song keeps captions above the controls while listening after idle', async ({ page }) => {
  const { wake, note, surface, panel } = await watch(page)
  await video(page).evaluate((v: HTMLVideoElement) => {
    const track = v.addTextTrack('captions', 'English', 'en')
    track.mode = 'showing'
    Object.defineProperty(track, 'activeCues', { get: () => [{ text: 'Playing' }] })
    v.textTracks.dispatchEvent(new Event('change'))
  })
  await wake()
  await note.click()
  await expect(panel.getByRole('status')).toHaveText('Listening...')
  await expect(surface).toHaveClass(/\bidle\b/, { timeout: 10_000 })
  const cue = page.locator('[data-caption-cue]')
  await expect(cue).toBeVisible()
  await expect(page.locator('[data-caption-overlay]')).toHaveClass(/controls-visible/)
  expect(await cue.evaluate(el => el.getBoundingClientRect().bottom <= document.querySelector('.bar')!.getBoundingClientRect().top)).toBe(true)
})

test('expanding volume beside Identify song and live sharing leaves a long clock readable', async ({ page }) => {
  await installMockSocial(page, ALLOWED)
  const { wake } = await watch(page)
  const player = page.locator('[data-player-root]')
  await expect(player.locator('[data-live-activity-broadcasting]')).toBeVisible({ timeout: 15_000 })
  await wake()
  await player.locator('.volume').hover()
  await player.locator('.volume button').focus()
  await expect(player.locator('.volume-slider')).toHaveCSS('width', '52px')
  const clipped = await player.evaluate(async root => {
    const clock = root.querySelector('.time')!
    const issues: number[] = []
    for (const width of [761, 790, 820, 821, 860, 861, 940, 941, 1000, 1001]) {
      root.style.setProperty('width', width + 'px', 'important')
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      clock.firstChild!.textContent = '1:05:44'
      clock.lastChild!.textContent = '11:01:40'
      if (root.querySelector('.volume-slider')!.clientWidth !== 52 || clock.scrollWidth > clock.clientWidth + 1) issues.push(width)
    }
    return issues
  })
  expect(clipped).toEqual([])
})

test('hiding Identify song keeps the Volume slider and Repeat time at their original widths', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({
    theater: true, playerBarLayout: { hidden: ['identifySong'] },
  })))
  const { wake } = await watch(page, { width: 900, height: 800 })
  const player = page.locator('[data-player-root]')
  await video(page).evaluate((el: HTMLVideoElement) => el.pause())
  await wake()
  await expect(player.locator('[data-song-note]')).toHaveCount(0)
  await player.getByRole('button', { name: 'Repeat options' }).click()
  await player.getByRole('textbox', { name: 'Start at' }).fill('1:05')
  await player.getByRole('button', { name: 'Set custom repeat start' }).click()
  await expect(player.locator('[data-repeat-chip]')).toBeVisible()
  await page.setViewportSize({ width: 728, height: 800 })
  await player.locator('.volume').hover()
  await expect(player.locator('.volume-slider')).toHaveCSS('width', '52px')
})

for (const width of [640, 768]) test(`Autoplay and More videos both respond in a ${width}px fullscreen player`, async ({ page }) => {
  if (width === 768) await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({
    playerBarLayout: {
      left: ['play', 'volume', 'time', 'chapter'],
      right: ['autoplay', 'repeat', 'identifySong', 'captions', 'quality', 'settings', 'miniplayer', 'pip', 'theater', 'fullscreen', 'next'],
    },
  })))
  const { note, wake } = await watch(page, { width, height: 432 })
  await page.keyboard.press('f')
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true)
  await wake()
  await expect(note).toBeVisible()
  const toggle = page.getByRole('switch', { name: 'Autoplay', exact: true })
  const more = page.getByRole('button', { name: 'More videos', exact: true })
  for (const control of [toggle, more]) {
    expect(await control.evaluate(el => {
      const box = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
    })).toBe(true)
  }
  const previous = await toggle.getAttribute('aria-checked')
  await toggle.click({ timeout: 4_000 })
  await expect(toggle).toHaveAttribute('aria-checked', String(previous !== 'true'))
  await more.click()
  await expect(page.getByRole('list', { name: 'More videos' })).toBeVisible()
})

test('Customize player moves, hides and restores Identify song on the watch bar', async ({ page }) => {
  const { wake, note, panel } = await watch(page)
  const player = page.locator('[data-player-root]')
  const editor = page.getByRole('dialog', { name: 'Customize player' })
  const edit = async () => {
    await wake()
    await player.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: 'Edit player layout' }).click()
    await expect(editor).toBeVisible()
  }
  const save = async () => {
    await editor.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(editor).toHaveCount(0)
  }
  const palette = editor.locator('[data-palette-control="identifySong"]')
  await edit()
  await expect(palette).toHaveAccessibleName('Identify song, right controls')
  await palette.press('Enter')
  await editor.getByRole('button', { name: 'Move to center' }).click()
  await save()
  await expect(player.locator('.bar .center [data-song-note]')).toBeVisible()
  await note.press('Space')
  await expect(panel.getByRole('status')).toHaveText('Listening...')
  await page.keyboard.press('Escape')
  await expect(note).toBeFocused()
  await edit()
  await palette.click()
  await editor.getByRole('button', { name: 'Remove from bar' }).click()
  await save()
  await page.reload()
  await expect.poll(() => video(page).evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0)
  await expect(player.locator('[data-song-note]')).toHaveCount(0)
  await edit()
  await expect(palette).toHaveAccessibleName('Identify song, available')
  await palette.click()
  await editor.getByRole('button', { name: 'Add to left' }).click()
  await save()
  await expect(player.locator('.bar .left [data-song-note]')).toBeVisible()
  await edit()
  await editor.getByRole('button', { name: 'Reset bar' }).click()
  await save()
  await expect(player.locator('.bar .right [data-song-note]')).toBeVisible()
  await expect(player.locator('[data-song-note]')).toHaveCount(1)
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
      if (await note.evaluate(el => getComputedStyle(el).pointerEvents === 'none')) await surface.tap({ position: { x: 100, y: 100 } })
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
