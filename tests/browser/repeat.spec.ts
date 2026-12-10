import type { Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const setupWatch = async (page: Page, settingsPatch?: Record<string, unknown>, viewport = { width: 1280, height: 800 }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  if (settingsPatch) {
    await page.addInitScript((patch) => {
      localStorage.setItem('yt-client:settings', JSON.stringify(patch))
    }, settingsPatch)
  }
  await page.setViewportSize(viewport)
  await page.goto('/watch?v=dockvid0001')
  const player = page.locator('[data-player-root]')
  const video = player.locator('video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(
    () => video.evaluate(el => (el as HTMLVideoElement).currentTime),
    { timeout: 30_000 },
  ).toBeGreaterThan(0)
  return { player, video }
}

const triggerVideoEnd = async (page: Page) => {
  await page.evaluate(() => {
    const video = document.querySelector('video') as (HTMLVideoElement & {
      __mockEnded?: boolean
      __repeatEndPatched?: boolean
    }) | null
    if (!video) throw new Error('video missing')
    video.__mockEnded = true
    Object.defineProperty(video, 'ended', {
      configurable: true,
      get: () => Boolean(video.__mockEnded),
    })
    if (!video.__repeatEndPatched) {
      video.__repeatEndPatched = true
      video.addEventListener('play', () => {
        video.__mockEnded = false
      })
      video.addEventListener('seeking', () => {
        if (video.currentTime < video.duration) video.__mockEnded = false
      })
    }
    video.pause()
    video.currentTime = video.duration
    video.dispatchEvent(new Event('ended'))
  })
}

test('simple repeat toggles seamlessly, restarts on end, and restarts an already ended video', async ({ page }) => {
  const { player, video } = await setupWatch(page)
  await player.hover()

  const repeatButton = player.getByRole('button', { name: 'Repeat', exact: true })
  await expect(repeatButton).toBeVisible()
  await expect(repeatButton).toHaveAttribute('aria-pressed', 'false')

  // One click enables simple repeat with native loop enabled
  await repeatButton.click()
  await expect(repeatButton).toHaveAttribute('aria-pressed', 'true')
  await expect(repeatButton).toHaveAttribute('title', 'Repeat: On')
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).loop)).toBe(true)

  // Ending playback restarts from 0:00 and stays playing
  await video.evaluate(el => {
    ;(el as HTMLVideoElement).currentTime = 42
  })
  await triggerVideoEnd(page)
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeLessThan(5)
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)

  // Clicking again turns repeat off and stops restarting when ended
  await repeatButton.click()
  await expect(repeatButton).toHaveAttribute('aria-pressed', 'false')
  await expect(repeatButton).toHaveAttribute('title', 'Repeat')
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).loop)).toBe(false)

  await triggerVideoEnd(page)
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(true)
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeCloseTo(180, 1)

  // Turning repeat on while already ended restarts playback right away
  await repeatButton.click()
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeLessThan(5)
})

test('custom repeat validates timestamps, marks the seek bar, restarts from the configured timestamp, and syncs with the Player menu Loop item', async ({ page }) => {
  const { player, video } = await setupWatch(page)
  await player.hover()

  const optionsBtn = player.getByRole('button', { name: 'Repeat options', exact: true })
  await optionsBtn.click()
  const menu = player.getByRole('dialog', { name: 'Repeat', exact: true })
  await expect(menu).toBeVisible()

  const input = menu.getByRole('textbox', { name: 'Start at', exact: true })
  const submit = menu.getByRole('button', { name: 'Set custom repeat start', exact: true })

  // Invalid format and timestamps at/past duration show an alert error without closing
  await input.fill('not-a-time')
  await submit.click()
  await expect(menu.getByRole('alert')).toBeVisible()

  await input.fill('3:00')
  await submit.click()
  await expect(menu.getByRole('alert')).toHaveText('Enter a time before 3:00.')

  // Setting 0:45 via Space on Set configures custom repeat without toggling playback, draws the start marker, disables native <video loop>, and restarts at 45s
  await input.fill('0:45')
  await submit.focus()
  await page.keyboard.press('Space')
  await expect(menu).toHaveCount(0)
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)
  await expect(player.locator('[data-repeat-chip]')).toHaveText('0:45')
  await expect(player.locator('[data-repeat-start-marker]')).toBeVisible()
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).loop)).toBe(false)

  await video.evaluate(el => {
    ;(el as HTMLVideoElement).currentTime = 179
  })
  await triggerVideoEnd(page)
  await expect.poll(async () => {
    return video.evaluate(el => ({
      t: (el as HTMLVideoElement).currentTime,
      paused: (el as HTMLVideoElement).paused,
    }))
  }).toEqual(expect.objectContaining({ paused: false }))
  const restartedAt = await video.evaluate(el => (el as HTMLVideoElement).currentTime)
  expect(restartedAt).toBeGreaterThanOrEqual(45)
  expect(restartedAt).toBeLessThan(50)

  // Repeat from current captures the current playhead timestamp
  await video.evaluate(el => {
    ;(el as HTMLVideoElement).currentTime = 62
  })
  await optionsBtn.click()
  await player.getByRole('dialog', { name: 'Repeat', exact: true }).getByRole('menuitem', { name: /^Repeat from current/ }).click()
  await expect(player.locator('[data-repeat-chip]')).toHaveText('1:02')

  await triggerVideoEnd(page)
  const restartedFromCurrent = await video.evaluate(el => (el as HTMLVideoElement).currentTime)
  expect(restartedFromCurrent).toBeGreaterThanOrEqual(62)
  expect(restartedFromCurrent).toBeLessThan(67)

  // Right-click Player menu stays synced with active repeat and can clear it
  const box = (await player.boundingBox())!
  await page.mouse.click(Math.round(box.x + box.width * 0.5), Math.round(box.y + box.height * 0.3), { button: 'right' })
  const contextMenu = page.getByRole('menu', { name: 'Player menu', exact: true })
  await expect(contextMenu.getByRole('menuitemcheckbox', { name: 'Loop', exact: true })).toHaveAttribute('aria-checked', 'true')
  await contextMenu.getByRole('menuitemcheckbox', { name: 'Loop', exact: true }).click()

  await expect(player.locator('[data-repeat-chip]')).toHaveCount(0)
  await expect(player.locator('[data-repeat-start-marker]')).toHaveCount(0)
})

test('customization settings govern primary Repeat click behavior, marker visibility, and gear menu submenu', async ({ page }) => {
  await page.goto('/settings?section=customization&tab=player')
  const section = page.getByRole('region', { name: 'Player customization' })
  await expect(section).toBeVisible()

  // Settings search navigates directly to and focuses the marker checkbox input
  const search = page.getByRole('combobox', { name: 'Search settings', exact: true })
  await search.fill('Show repeat start marker')
  await page.getByRole('option', { name: /Show repeat start marker on seek bar/ }).click()
  await expect(section.locator('[data-setting-target="show-repeat-start-marker"]')).toBeFocused()

  await section.getByRole('button', { name: 'Repeat from current time', exact: true }).click()
  await section.getByRole('checkbox', { name: 'Show repeat start marker on seek bar', exact: true }).uncheck()
  const gearDetails = section.locator('[data-setting-target="player-menu-items"]')
  await gearDetails.getByRole('checkbox', { name: 'Show Repeat in settings menu' }).check()

  const { player, video } = await setupWatch(page)
  await player.hover()
  await video.evaluate(el => {
    ;(el as HTMLVideoElement).currentTime = 35
  })

  // One click immediately starts repeating from the current timestamp with marker suppressed per setting
  const primaryBtn = player.getByRole('button', { name: 'Repeat', exact: true })
  await expect(primaryBtn).toHaveAttribute('title', 'Repeat from current time')
  await primaryBtn.click()
  await expect(player.locator('[data-repeat-chip]')).toHaveText('0:35')
  await expect(player.locator('[data-repeat-start-marker]')).toHaveCount(0)

  // Gear menu exposes Repeat submenu when enabled in settings
  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  const settingsMenu = player.getByRole('menu', { name: 'Player settings', exact: true })
  await settingsMenu.getByRole('menuitem', { name: /^Repeat/ }).click()
  const repeatSubmenu = player.getByRole('dialog', { name: 'Repeat', exact: true })
  await expect(repeatSubmenu).toBeVisible()
  await repeatSubmenu.getByRole('menuitem', { name: 'Off', exact: true }).click()
  await expect(player.locator('[data-repeat-chip]')).toHaveCount(0)

  // Choose mode hides the split chevron and opens the Repeat popover directly from the main button
  await page.evaluate(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({
      ...(JSON.parse(localStorage.getItem('yt-client:settings') || '{}')),
      repeatBarAction: 'menu',
      showRepeatStartMarker: true,
    }))
  })
  await page.reload()
  await expect(player.locator('video')).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => player.locator('video').evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0)
  await player.hover()
  await expect(player.locator('[data-repeat-customize]')).toHaveCount(0)
  await player.getByRole('button', { name: 'Repeat options', exact: true }).click()
  await expect(player.getByRole('dialog', { name: 'Repeat', exact: true })).toBeVisible()
})

test('mobile bar hides inactive Repeat to avoid overlap and exposes Repeat in Settings bottom sheet', async ({ page }) => {
  const { player, video } = await setupWatch(page, undefined, { width: 390, height: 844 })

  // Inactive bar Repeat hides on <= 600px so the phone bar does not overflow or clip
  await expect(player.locator('[data-control-id="repeat"]')).toBeHidden()
  const barMetrics = await player.evaluate((root) => {
    const edge = root.getBoundingClientRect()
    const bar = root.querySelector('.bar')!
    const left = bar.querySelector('.left')!.getBoundingClientRect()
    const right = bar.querySelector('.right')!.getBoundingClientRect()
    const time = bar.querySelector('.time')!
    return {
      overflow: bar.scrollWidth - bar.clientWidth,
      overlap: left.right > right.left + 0.5,
      clipped: time.scrollWidth - time.clientWidth > 1,
      outside: [...bar.querySelectorAll('button, .group')]
        .map(el => el.getBoundingClientRect())
        .filter(b => b.width > 0)
        .filter(b => b.left < edge.left - 0.5 || b.right > edge.right + 0.5).length,
    }
  })
  expect(barMetrics).toEqual({ overflow: 0, overlap: false, clipped: false, outside: 0 })

  // Mobile Settings bottom sheet still exposes Repeat automatically on phones
  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  const settingsSheet = page.getByRole('menu', { name: 'Player settings', exact: true })
  await expect(settingsSheet).toBeVisible()
  await settingsSheet.getByRole('menuitem', { name: /^Repeat/ }).click()

  const repeatSheet = page.getByRole('dialog', { name: 'Repeat', exact: true })
  await expect(repeatSheet).toBeVisible()
  const input = repeatSheet.getByRole('textbox', { name: 'Start at', exact: true })
  await input.fill('0:20')
  await repeatSheet.getByRole('button', { name: 'Set custom repeat start', exact: true }).click()

  // Active custom repeat button stays compact (chip hidden under <= 600px) with seek marker visible and restarts at 20s
  await expect(player.locator('[data-control-id="repeat"]')).toBeVisible()
  await expect(player.locator('[data-repeat-chip]')).toBeHidden()
  await expect(player.locator('[data-repeat-start-marker]')).toBeVisible()

  await video.evaluate(el => {
    ;(el as HTMLVideoElement).currentTime = 179
  })
  await triggerVideoEnd(page)
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)
  const restarted = await video.evaluate(el => (el as HTMLVideoElement).currentTime)
  expect(restarted).toBeGreaterThanOrEqual(20)
  expect(restarted).toBeLessThan(25)

  // At 620px (mobile sheet threshold <= 640px, above 600px hide cutoff), Repeat options opens [data-player-repeat-sheet="true"]
  await page.setViewportSize({ width: 620, height: 800 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await player.hover()
  await player.getByRole('button', { name: 'Repeat options', exact: true }).click()
  const mobileRepeatSheet = page.locator('[data-player-repeat-sheet="true"]')
  await expect(mobileRepeatSheet).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.style.overflow)).toBe('hidden')
  await page.keyboard.press('Escape')
  await expect(mobileRepeatSheet).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => document.documentElement.style.overflow)).toBe('')
})

test('player bar keeps non-empty labels and fits across 1280, 728, 640, 620, 412, 400, 390, and 360 px with Repeat present or active', async ({ page }) => {
  const { player } = await setupWatch(page, { theater: true }, { width: 1280, height: 800 })
  await player.hover()

  const measureBar = async (width: number, height: number, hoverVolume = false) => {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect.poll(() => player.evaluate(root => Math.round(root.getBoundingClientRect().width))).toBe(width)
    if (hoverVolume) await player.locator('.volume').hover()
    else await player.hover()
    return player.evaluate((root) => {
      const edge = root.getBoundingClientRect()
      const bar = root.querySelector('.bar')!
      const time = bar.querySelector('.time')!
      const controls = root.querySelector('[aria-label="Seek"]')!.parentElement!
      const emptyLabels = [...controls.querySelectorAll('button, input, [role]')]
        .filter(el => !(el.getAttribute('aria-label') ?? '').trim())
        .length
      const durationNode = time.lastChild!
      const savedDuration = durationNode.textContent
      let metrics = { overflow: 0, outside: 0, clipped: false, overlap: false, emptyLabels }
      try {
        durationNode.textContent = '1:23:45'
        const left = bar.querySelector('.left')!.getBoundingClientRect()
        const right = bar.querySelector('.right')!.getBoundingClientRect()
        const outside = [...bar.querySelectorAll('button, .group')]
          .map(item => item.getBoundingClientRect())
          .filter(box => box.width > 0)
          .filter(box => box.left < edge.left - 0.5 || box.right > edge.right + 0.5 || box.bottom > edge.bottom + 0.5)
          .length
        metrics = {
          overflow: Math.max(0, bar.scrollWidth - bar.clientWidth),
          outside,
          clipped: time.scrollWidth - time.clientWidth > 1,
          overlap: left.right > right.left + 0.5,
          emptyLabels,
        }
      } finally {
        durationNode.textContent = savedDuration
      }
      return metrics
    })
  }

  // Inactive split Repeat + options chevron fit on desktop, 728px (hovered volume), and compact 640 / 620 / phone players
  for (const [width, height, hoverVolume] of [
    [1280, 800, false],
    [728, 800, true],
    [640, 800, false],
    [620, 800, false],
    [412, 860, false],
    [400, 800, false],
    [390, 844, false],
    [360, 740, false],
  ] as const) {
    expect(await measureBar(width, height, hoverVolume), `inactive repeat bar at ${width}x${height}`).toEqual({
      overflow: 0,
      outside: 0,
      clipped: false,
      overlap: false,
      emptyLabels: 0,
    })
  }

  // Active custom repeat (with chip on > 820px, icon-only on <= 820px) also fits cleanly at all widths
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect.poll(() => player.evaluate(root => Math.round(root.getBoundingClientRect().width))).toBe(1280)
  await player.hover()
  await player.getByRole('button', { name: 'Repeat options', exact: true }).click()
  const menu = player.getByRole('dialog', { name: 'Repeat', exact: true })
  await menu.getByRole('textbox', { name: 'Start at', exact: true }).fill('1:05')
  await menu.getByRole('button', { name: 'Set custom repeat start', exact: true }).click()
  await expect(player.locator('[data-repeat-chip]')).toHaveText('1:05')

  for (const [width, height, hoverVolume] of [
    [1280, 800, false],
    [728, 800, true],
    [640, 800, false],
    [620, 800, false],
    [412, 860, false],
    [400, 800, false],
    [390, 844, false],
    [360, 740, false],
  ] as const) {
    expect(await measureBar(width, height, hoverVolume), `active custom repeat bar at ${width}x${height}`).toEqual({
      overflow: 0,
      outside: 0,
      clipped: false,
      overlap: false,
      emptyLabels: 0,
    })
  }
})

test('custom repeat loops seamlessly before ended without flicker or clearing Social Rich Presence', async ({ page }) => {
  await page.route('**/src/social/live-activity-bridge.ts*', route => route.fulfill({
    status: 200,
    contentType: 'application/javascript',
    body: `
      const record = (method, payload) => {
        window.__mockSocialCalls = window.__mockSocialCalls || []
        window.__mockSocialCalls.push(payload === undefined ? { method } : { method, payload })
      }
      export const loadLiveActivitySocial = async () => ({
        liveActivity: async () => ({ state: 'allowed' }),
        allowLiveActivity: async () => ({ state: 'allowed' }),
        setActivity: async (activity) => { record('setActivity', activity); return { ok: true } },
        clearActivity: async () => { record('clearActivity'); return { ok: true } },
        stopLiveActivity: async () => ({ state: 'off' }),
      })
    `,
  }))

  const { player, video } = await setupWatch(page, { shareLiveActivity: true })
  await expect.poll(async () => page.evaluate(() =>
    ((window as unknown as { __mockSocialCalls?: { method: string }[] }).__mockSocialCalls ?? [])
      .filter(c => c.method === 'setActivity').length,
  ), { timeout: 15_000 }).toBeGreaterThan(0)

  await player.hover()
  await player.getByRole('button', { name: 'Repeat options', exact: true }).click()
  const dialog = player.getByRole('dialog', { name: 'Repeat', exact: true })
  await dialog.getByRole('textbox', { name: 'Start at', exact: true }).fill('0:45')
  await dialog.getByRole('button', { name: 'Set custom repeat start', exact: true }).click()

  // Advance close to EOF so natural playback crosses the preempt threshold without firing ended.
  const setsBeforeLoop = await page.evaluate(() =>
    ((window as unknown as { __mockSocialCalls?: { method: string }[] }).__mockSocialCalls ?? [])
      .filter(c => c.method === 'setActivity').length,
  )
  await video.evaluate((el) => {
    ;(el as HTMLVideoElement).currentTime = 179.6
  })

  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 15_000 }).toBeLessThan(50)
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 15_000 }).toBeGreaterThanOrEqual(45)

  const afterMetrics = await page.evaluate(() => {
    const v = document.querySelector('video') as HTMLVideoElement | null
    const calls = (window as unknown as { __mockSocialCalls?: { method: string }[] }).__mockSocialCalls ?? []
    return {
      paused: v?.paused ?? true,
      ended: v?.ended ?? true,
      sets: calls.filter(c => c.method === 'setActivity').length,
      clears: calls.filter(c => c.method === 'clearActivity').length,
    }
  })
  expect(afterMetrics.paused).toBe(false)
  expect(afterMetrics.ended).toBe(false)
  expect(afterMetrics.sets).toBeGreaterThan(setsBeforeLoop)
  expect(afterMetrics.clears).toBe(0)
})

test('desktop miniplayer still exposes Repeat in the gear menu while the compact bar hides it', async ({ page }) => {
  const { player } = await setupWatch(page, undefined, { width: 1280, height: 800 })
  await player.hover()
  await player.getByRole('button', { name: 'Miniplayer', exact: true }).click()

  const mini = page.getByRole('complementary', { name: 'Miniplayer', exact: true })
  await expect(mini).toBeVisible({ timeout: 30_000 })
  await expect(mini.locator('[data-control-id="repeat"]')).toBeHidden()

  await mini.hover()
  await mini.getByRole('button', { name: 'Settings', exact: true }).click()
  const settingsMenu = page.getByRole('menu', { name: 'Player settings', exact: true })
  await settingsMenu.getByRole('menuitem', { name: /^Repeat/ }).click()

  const repeatDialog = page.getByRole('dialog', { name: 'Repeat', exact: true })
  await expect(repeatDialog).toBeVisible()
  await repeatDialog.getByRole('textbox', { name: 'Start at', exact: true }).fill('0:25')
  await repeatDialog.getByRole('button', { name: 'Set custom repeat start', exact: true }).click()

  await expect(mini.locator('[data-control-id="repeat"]')).toBeVisible()
})
