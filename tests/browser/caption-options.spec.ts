import type { Page } from '@playwright/test'

import { cueReader, holdOnCue } from './cues'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, startCaptionsOff, test } from './test'

// the Subtitles menu's Auto-translate and Options against the live source: `dQw4w9WgXcQ` publishes an authored English
// track and 156 Auto-translate languages

const VIDEO = '/watch?v=dQw4w9WgXcQ'

const startPlayback = async (page: Page, url = VIDEO) => {
  await page.goto(url)
  await page.waitForFunction(() => performance.getEntriesByName('yt:first-frame', 'mark').length > 0, null, { timeout: 120_000 })
}

test.beforeEach(({ page }) => startCaptionsOff(page))

const rows = (page: Page) => page.getByRole('menu').getByRole('menuitem')

const openSubtitles = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('menuitem', { name: /^Subtitles/ }).click()
}

const shownTrack = (page: Page) => page.locator('video').evaluate((element) => {
  const track = [...(element as HTMLVideoElement).textTracks].find(candidate => candidate.mode === 'showing')
  return track && { label: track.label, language: track.language, cues: [...track.cues ?? []].map(cue => (cue as VTTCue).text) }
})

// Direct and fallback reads can race, particularly when the saved language opens
// during startup. Route either through the same fixture and count distinct URLs.
const answerTranslations = async (page: Page, status: number, body: string) => {
  const asked = new Set<string>()
  await installEngineHook(page, () => ({
    extFetch: async (input, options, signal, next) => {
      const url = new URL(input)
      if (url.origin !== 'https://www.youtube.com' || url.pathname !== '/api/timedtext' || !url.searchParams.has('tlang')) {
        return next(input, options, signal)
      }
      const response = await fetch(input, { signal, credentials: 'omit' })
      return { status: response.status, statusText: response.statusText, body: response.body, headers: {} }
    },
  }))
  await page.route(url => url.origin === 'https://www.youtube.com' && url.pathname === '/api/timedtext' && url.searchParams.has('tlang'), async route => {
    asked.add(route.request().url())
    await route.fulfill({ status, body, headers: { 'access-control-allow-origin': '*' } })
  })
  return asked
}

const FRENCH = 'Bonjour à bord'
const french = JSON.stringify({ events: [{ tStartMs: 0, dDurationMs: 600_000, segs: [{ utf8: FRENCH }] }] })

const subtitlesRow = (page: Page) => page.getByRole('menuitem', { name: /^Subtitles/ })

const pickEnglish = async (page: Page) => {
  await openSubtitles(page)
  await page.getByRole('menuitem', { name: 'English', exact: true }).click()
  await expect.poll(async () => (await shownTrack(page))?.cues.length ?? 0, { timeout: 60_000 }).toBeGreaterThan(0)
}

const pickFrench = async (page: Page) => {
  await openSubtitles(page)
  await page.getByRole('menuitem', { name: 'Auto-translate' }).click()
  await page.getByRole('menuitem', { name: 'French', exact: true }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
}

const remembered = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}').captionsLanguage)

test('the Subtitles list offers Auto-translate for a track on screen, and a pick asks YouTube for the translated track, turns the captions into the language, and is remembered', async ({ page, baseURL }) => {
  test.setTimeout(300_000)
  const url = `${baseURL}${VIDEO}`
  const asked = await answerTranslations(page, 200, french)
  await startPlayback(page, url)
  await page.locator('video').evaluate(video => (video as HTMLVideoElement).pause())

  await test.step('the list, as on youtube.com', async () => {
    // with captions off it offers no Auto-translate
    await openSubtitles(page)
    await expect(rows(page).first()).toHaveText('Off')
    await expect(rows(page).last()).toHaveText('Options')
    await expect(page.getByRole('menuitem', { name: 'Auto-translate' })).toHaveCount(0)
    await page.getByRole('menuitem', { name: 'English', exact: true }).click()
    await expect.poll(async () => (await shownTrack(page))?.cues.length ?? 0, { timeout: 60_000 }).toBeGreaterThan(0)

    // with a track on screen it is the row before Options, and its first row goes back
    await openSubtitles(page)
    await expect(rows(page).nth(-2)).toHaveText('Auto-translate')
    await page.getByRole('menuitem', { name: 'Auto-translate' }).click()
    await expect(rows(page).nth(1)).toHaveText('Abkhazian')
    await expect(rows(page).last()).toHaveText('Zulu')
    expect(await rows(page).count()).toBeGreaterThan(100)
    await rows(page).first().click()
    await expect(rows(page).nth(-2)).toHaveText('Auto-translate')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
  })

  await pickFrench(page)
  await expect.poll(async () => (await shownTrack(page))?.label, { timeout: 60_000 }).toBe('English >> French')
  expect(await shownTrack(page)).toMatchObject({ language: 'fr', cues: [FRENCH] })
  expect(asked.size).toBe(1)
  const params = new URL([...asked][0]!).searchParams
  expect([params.get('lang'), params.get('tlang'), params.get('fmt')]).toStrictEqual(['en', 'fr', 'json3'])
  expect(params.get('signature')).toBeTruthy()

  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(subtitlesRow(page)).toHaveText('SubtitlesEnglish >> French')
  await subtitlesRow(page).click()
  await expect(rows(page).nth(-3)).toHaveText('Auto-translate')
  await expect(rows(page).nth(-2)).toHaveText('English >> French')
  await page.getByRole('menuitem', { name: 'Auto-translate' }).click()
  await expect(page.getByRole('menuitem', { name: 'French', exact: true }).locator('svg')).toHaveCount(1)
  await page.keyboard.press('Escape')

  // youtube.com remembers the language it translated into, and the next video opens translated into it
  expect(await remembered(page)).toBe('fr')
  asked.clear()
  await startPlayback(page, url)
  await expect.poll(async () => (await shownTrack(page))?.label, { timeout: 60_000 }).toBe('English >> French')
  expect(await shownTrack(page)).toMatchObject({ language: 'fr', cues: [FRENCH] })
  expect(asked.size).toBe(1)
})

test('a refused Auto-translate keeps the captions on screen and named, and a remembered one opens on its track', async ({ page, baseURL }) => {
  test.setTimeout(300_000)
  const url = `${baseURL}${VIDEO}`
  const asked = await answerTranslations(page, 429, 'Sorry...')
  await startPlayback(page, url)
  await page.locator('video').evaluate(video => (video as HTMLVideoElement).pause())
  await pickEnglish(page)
  const english = (await shownTrack(page))!
  await pickFrench(page)

  await expect(page.getByRole('status').getByText('Auto-translate is not available right now')).toBeVisible({ timeout: 30_000 })
  expect(asked.size).toBeGreaterThan(0)
  expect(await shownTrack(page)).toStrictEqual(english)
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(subtitlesRow(page)).toHaveText('SubtitlesEnglish')
  await page.keyboard.press('Escape')
  expect(await remembered(page)).toBe('en')

  await page.evaluate(() => localStorage.setItem('yt-client:settings', JSON.stringify({
    ...JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}'),
    captionsLanguage: 'fr',
  })))
  asked.clear()
  await startPlayback(page, url)
  await expect.poll(async () => (await shownTrack(page))?.label, { timeout: 60_000 }).toBe('English')
  await expect.poll(async () => (await shownTrack(page))?.cues.length ?? 0, { timeout: 60_000 }).toBeGreaterThan(0)
  expect(asked.size).toBeGreaterThan(0)
})

test('the Options panel restyles the captions, the look stays for the next visit, and Reset puts it back', async ({ page }) => {
  test.setTimeout(300_000)
  await startPlayback(page)
  await page.getByRole('button', { name: 'Turn on captions' }).click()
  await holdOnCue(page)
  const cue = await cueReader(page)
  await expect.poll(async () => (await cue())?.color, { timeout: 30_000 }).toBe('rgb(255, 255, 255)')
  expect(await cue()).toMatchObject({ size: 100, background: 'rgba(8, 8, 8, 0.75)', shadow: 'none' })
  expect((await cue())!.family).toContain('Roboto')

  await openSubtitles(page)
  await expect(rows(page).last()).toHaveText('Options')
  await page.getByRole('menuitem', { name: 'Options' }).click()
  await expect(rows(page)).toHaveText([
    'Options',
    'Font familyProportional Sans-Serif',
    'Font colorWhite',
    'Font size100%',
    'Background colorBlack',
    'Background opacity75%',
    'Character edge styleNone',
    'Font opacity100%',
    'Reset',
  ])
  const pick = async (row: string, choice: string) => {
    await page.getByRole('menuitem', { name: new RegExp(`^${row}`) }).click()
    await page.getByRole('menuitem', { name: choice, exact: true }).click()
    // as on youtube.com, the choices stay open, the pick checked, and the first row goes back
    await expect(page.getByRole('menuitem', { name: choice, exact: true }).locator('svg')).toHaveCount(1)
    await rows(page).first().click()
  }
  await pick('Font color', 'Yellow')
  await pick('Background opacity', '25%')
  await pick('Character edge style', 'Outline')
  await pick('Font family', 'Casual')
  await pick('Font size', '150%')
  await expect(rows(page).nth(1)).toHaveText('Font familyCasual')
  await page.keyboard.press('Escape')

  const styled = {
    color: 'rgb(255, 255, 0)',
    background: 'rgba(8, 8, 8, 0.25)',
    family: expect.stringMatching(/^(?:"Comic Sans MS"|Comic Sans MS), Impact, Handlee, fantasy$/),
    size: 125,
  }
  await expect.poll(async () => (await cue())?.color).toBe(styled.color)
  expect(await cue()).toMatchObject(styled)
  // youtube.com's outline follows the player's base caption size, never the size picked
  const { shadow, base } = (await cue())!
  expect(shadow.split(', rgb').length).toBe(5)
  expect(Number(shadow.match(/^rgb\(34, 34, 34\) 0px 0px ([\d.]+)px/)?.[1])).toBeCloseTo(Math.max(base / 16, 1), 1)

  await startPlayback(page)
  await page.getByRole('button', { name: 'Turn off captions' }).waitFor({ timeout: 30_000 })
  await holdOnCue(page)
  const next = await cueReader(page)
  await expect.poll(async () => (await next())?.color, { timeout: 30_000 }).toBe(styled.color)
  expect(await next()).toMatchObject(styled)

  await openSubtitles(page)
  await page.getByRole('menuitem', { name: 'Options' }).click()
  await page.getByRole('menuitem', { name: 'Reset' }).click()
  await expect(rows(page).nth(2)).toHaveText('Font colorWhite')
  await expect.poll(async () => (await next())?.color).toBe('rgb(255, 255, 255)')
  expect(await next()).toMatchObject({ size: 100, background: 'rgba(8, 8, 8, 0.75)', shadow: 'none' })
  expect((await next())!.family).toContain('Roboto')
})

test('subtitles can be dragged around the player, persist across reloads, and reset via Options -> Reset', async ({ page }) => {
  test.setTimeout(300_000)
  await startPlayback(page)
  await page.getByRole('button', { name: 'Turn on captions' }).click()
  await holdOnCue(page)

  const overlay = page.locator('[data-caption-overlay]')
  const captionWindow = page.locator('[data-caption-window]')
  await expect(captionWindow).toBeVisible({ timeout: 30_000 })

  const before = (await captionWindow.boundingBox())!
  const overlayBox = (await overlay.boundingBox())!
  const wasPaused = await page.locator('video').evaluate(video => (video as HTMLVideoElement).paused)

  const startX = before.x + before.width / 2
  const startY = before.y + before.height / 2
  const targetX = overlayBox.x + before.width / 2 + 4
  const targetY = overlayBox.y + before.height / 2 + 4

  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(targetX, targetY, { steps: 10 })
  await page.mouse.up()

  const afterDrag = (await captionWindow.boundingBox())!
  expect(afterDrag.y).toBeLessThan(before.y - 40)
  expect(afterDrag.x).toBeLessThan(before.x - 40)
  expect(await page.locator('video').evaluate(video => (video as HTMLVideoElement).paused)).toBe(wasPaused)

  const savedPosition = await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}').captionPosition)
  expect(savedPosition.x).toBeLessThan(0.25)
  expect(savedPosition.y).toBeLessThan(0.25)

  // A plain click on the caption window toggles playback without moving the caption box.
  const boxBeforeClick = (await captionWindow.boundingBox())!
  await page.mouse.click(boxBeforeClick.x + boxBeforeClick.width / 2, boxBeforeClick.y + boxBeforeClick.height / 2)
  expect(await page.locator('video').evaluate(video => (video as HTMLVideoElement).paused)).toBe(!wasPaused)
  await page.mouse.click(boxBeforeClick.x + boxBeforeClick.width / 2, boxBeforeClick.y + boxBeforeClick.height / 2)
  expect(await page.locator('video').evaluate(video => (video as HTMLVideoElement).paused)).toBe(wasPaused)
  const boxAfterClick = (await captionWindow.boundingBox())!
  expect(Math.abs(boxAfterClick.x - boxBeforeClick.x)).toBeLessThanOrEqual(2)
  expect(Math.abs(boxAfterClick.y - boxBeforeClick.y)).toBeLessThanOrEqual(2)

  // If the cue disappears mid-drag (gap between cues), releasing the pointer still commits and never leaves drag stuck.
  const gapDragStartX = boxAfterClick.x + boxAfterClick.width / 2
  const gapDragStartY = boxAfterClick.y + boxAfterClick.height / 2
  const gapDragEndX = overlayBox.x + overlayBox.width - boxAfterClick.width / 2 - 4
  const gapDragEndY = overlayBox.y + boxAfterClick.height / 2 + 4
  await page.mouse.move(gapDragStartX, gapDragStartY)
  await page.mouse.down()
  await page.mouse.move((gapDragStartX + gapDragEndX) / 2, gapDragStartY, { steps: 5 })
  await page.locator('video').evaluate((video) => {
    for (const track of (video as HTMLVideoElement).textTracks) {
      if (track.mode === 'showing') track.mode = 'hidden'
    }
  })
  await page.mouse.move(gapDragEndX, gapDragEndY, { steps: 5 })
  await page.mouse.up()
  await page.locator('video').evaluate((video) => {
    const track = [...(video as HTMLVideoElement).textTracks].find(candidate => candidate.mode === 'hidden')
    if (track) track.mode = 'showing'
  })
  await expect(captionWindow).toBeVisible({ timeout: 30_000 })
  const afterGapDrag = (await captionWindow.boundingBox())!
  expect(afterGapDrag.x).toBeGreaterThan(boxAfterClick.x + 40)
  // Moving the cursor back without holding a button must not drag the new cue.
  await page.mouse.move(gapDragStartX, gapDragStartY, { steps: 5 })
  const afterHover = (await captionWindow.boundingBox())!
  expect(Math.abs(afterHover.x - afterGapDrag.x)).toBeLessThanOrEqual(2)
  expect(Math.abs(afterHover.y - afterGapDrag.y)).toBeLessThanOrEqual(2)

  await startPlayback(page)
  await page.getByRole('button', { name: 'Turn off captions' }).waitFor({ timeout: 30_000 })
  await holdOnCue(page)
  await expect(captionWindow).toBeVisible({ timeout: 30_000 })
  const afterReload = (await captionWindow.boundingBox())!
  // it stands at the right edge, and until the seek is done it can hold another cue, with a width of its own
  expect(Math.abs(afterReload.x + afterReload.width - afterGapDrag.x - afterGapDrag.width)).toBeLessThan(20)
  expect(Math.abs(afterReload.y - afterGapDrag.y)).toBeLessThan(20)

  await openSubtitles(page)
  await page.getByRole('menuitem', { name: 'Options' }).click()
  await page.getByRole('menuitem', { name: 'Reset' }).click()
  await page.keyboard.press('Escape')

  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}').captionPosition)).toBeUndefined()
  const afterReset = (await captionWindow.boundingBox())!
  expect(afterReset.y).toBeGreaterThan(afterReload.y + 40)
})

// rows wholly inside the open menu, which scrolls the rest
const menuFit = (page: Page) => page.evaluate(() => {
  const menu = document.querySelector('[role="menu"]')!.getBoundingClientRect()
  const video = document.querySelector('video')!.getBoundingClientRect()
  const rows = [...document.querySelectorAll('[role="menu"] [role^="menuitem"]')].map(row => row.getBoundingClientRect())
  return {
    height: Math.round(menu.height),
    rows: rows.filter(row => row.top >= menu.top - 1 && row.bottom <= menu.bottom + 1).length,
    inside: menu.top >= video.top && menu.bottom <= video.bottom,
    player: video.height,
  }
})

test('on compact viewports the anchored settings popup keeps youtube.com\'s height inside the player, and phones use a bottom sheet', async ({ page }) => {
  await installMockPlayback(page)
  await page.setViewportSize({ width: 650, height: 860 })
  await page.goto('/watch?v=dockvid0001')
  await expect.poll(() => page.locator('video').evaluate(video => (video as HTMLVideoElement).currentTime), { timeout: 30_000 }).toBeGreaterThan(0)
  await page.locator('video').evaluate(video => (video as HTMLVideoElement).pause())
  await page.getByRole('button', { name: 'Settings' }).click()
  const root = await menuFit(page)
  // youtube.com's 240 px player keeps a 140 px menu showing 2 rows (measured 2026-11-10)
  expect(root.height).toBeGreaterThanOrEqual(Math.round((root.player - 70) * 0.82) - 1)
  expect(root.inside).toBe(true)
  expect(root.rows).toBeGreaterThanOrEqual(2)
  await page.getByRole('menuitem', { name: /^Subtitles/ }).click()
  const subtitles = await menuFit(page)
  expect(subtitles.inside).toBe(true)
  expect(subtitles.rows).toBeGreaterThanOrEqual(2)

  // Phone widths (<= 640px) use the modal bottom sheet instead of cramping inside 16:9 height.
  await page.setViewportSize({ width: 412, height: 860 })
  const sheet = page.locator('[data-player-settings-sheet="true"]')
  await expect(sheet).toBeVisible()
  const mobileSubtitles = await menuFit(page)
  expect(mobileSubtitles.rows).toBeGreaterThanOrEqual(2)
})
