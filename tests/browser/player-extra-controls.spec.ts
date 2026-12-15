import type { Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, test } from './test'

const harness = '/tests/browser/fixtures/player-customization-harness.tsx'

const mount = async (page: Page, width: number, isLive = false) => {
  await page.setViewportSize({ width: Math.max(320, width), height: 900 })
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({
      playerBarLayout: {
        left: ['volume', 'divider', 'time', 'spacer', 'title'],
        center: ['back15', 'back10', 'play', 'forward10', 'forward15', 'speed'],
        right: ['fullscreen'],
        hidden: ['settings', 'chapter'],
      },
      playerMenuHidden: ['playbackSpeed'],
    }))
  })
  await page.goto('/privacy')
  await page.evaluate(async ({ path, width, isLive }) => {
    const mod = await import(path) as typeof import('./fixtures/player-customization-harness')
    mod.mountPlayerCustomizationHarness({ width, isLive })
  }, { path: harness, width, isLive })
  const player = page.locator('[data-player-customization-harness]')
  await expect(player.locator('.bar .center')).toBeVisible()
  return player
}

test('keeps playback controls centered between unequal groups and clamps jumps at both ends', async ({ page }) => {
  const player = await mount(page, 1200)
  const bar = player.locator('.bar')
  const center = bar.locator('.center')
  const parentBox = (await bar.boundingBox())!
  const centerBox = (await center.boundingBox())!
  expect(centerBox.x + centerBox.width / 2).toBeCloseTo(parentBox.x + parentBox.width / 2, 0)
  await expect(bar.locator('[data-control-id="divider"]')).toBeVisible()
  await expect(bar.locator('[data-control-id="spacer"]')).toBeVisible()
  const video = player.locator('video')
  await video.evaluate(element => { (element as HTMLVideoElement).currentTime = 24 })
  for (const [button, expected] of [
    ['Back 10 seconds', 14],
    ['Back 15 seconds', 0],
    ['Forward 15 seconds', 15],
    ['Forward 10 seconds', 25],
  ] as const) {
    await center.getByRole('button', { name: button }).click()
    await expect(video).toHaveJSProperty('currentTime', expected)
  }
  await video.evaluate(element => { (element as HTMLVideoElement).currentTime = 116 })
  await center.getByRole('button', { name: 'Forward 10 seconds' }).press('Enter')
  await expect(video).toHaveJSProperty('currentTime', 120)
})

test('opens the speed picker independently of both gear visibility settings and returns focus on Escape', async ({ page }) => {
  const player = await mount(page, 1100)
  const speed = player.getByRole('button', { name: 'Playback speed', exact: true })
  await expect(player.getByRole('button', { name: 'Settings', exact: true })).toHaveCount(0)
  await speed.press('Enter')
  const menu = player.getByRole('menu', { name: 'Playback speed' })
  await expect(menu).toBeVisible()
  await menu.getByRole('button', { name: '1.5', exact: true }).click()
  await expect(player.locator('video')).toHaveJSProperty('playbackRate', 1.5)
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(speed).toBeFocused()
})

test('a narrow player on a wide page fits centered transport controls, the rail and both popups', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 })
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({
      playerBarLayout: {
        left: ['volume', 'time', 'chapter'],
        center: ['back10', 'play', 'forward10'],
        right: ['captions', 'settings', 'miniplayer', 'pip', 'theater', 'fullscreen', 'speed'],
        hidden: ['next', 'autoplay', 'repeat'],
      },
    }))
  })
  await page.goto('/privacy')
  await page.evaluate(async path => {
    const mod = await import(path) as typeof import('./fixtures/player-customization-harness')
    mod.mountPlayerCustomizationHarness({ width: 320 })
  }, harness)
  const player = page.locator('[data-player-customization-harness]')
  await expect(player.locator('.bar .center')).toBeVisible()
  const frame = (await player.boundingBox())!
  const rail = (await player.locator('.scrubber').boundingBox())!
  expect.soft(rail.y).toBeGreaterThanOrEqual(frame.y)
  const centers = await player.locator('.center [data-control-id]').evaluateAll(items =>
    items.map(el => {
      const r = el.getBoundingClientRect()
      return r.y + r.height / 2
    }),
  )
  expect(centers).toHaveLength(3)
  expect.soft(Math.max(...centers) - Math.min(...centers)).toBeLessThan(1)
  for (const name of ['Settings', 'Playback speed']) {
    await player.getByRole('button', { name, exact: true }).click()
    const panel = player.getByRole('menu')
    await expect(panel).toBeVisible()
    const menu = (await panel.boundingBox())!
    expect.soft(menu.y).toBeGreaterThanOrEqual(frame.y)
    expect.soft(menu.y + menu.height).toBeLessThanOrEqual(frame.y + frame.height)
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
  }
})

test('keeps a crowded phone layout within the player and disables seeking without a live DVR range', async ({ page }) => {
  const player = await mount(page, 320, true)
  await expect(player.getByRole('button', { name: 'Back 10 seconds' })).toBeDisabled()
  const outside = await player.evaluate(root => {
    const frame = root.getBoundingClientRect()
    return Array.from(root.querySelectorAll<HTMLElement>('.bar [data-control-id]')).filter(item => {
      const box = item.getBoundingClientRect()
      return box.width && (box.left < frame.left - 1 || box.right > frame.right + 1 || box.top < frame.top - 1 || box.bottom > frame.bottom + 1)
    }).map(item => item.dataset.controlId)
  })
  expect(outside).toEqual([])
  await player.getByRole('button', { name: 'Playback speed', exact: true }).click()
  const sheet = page.getByRole('menu', { name: 'Playback speed' })
  await expect(sheet).toHaveAttribute('data-player-settings-sheet', 'true')
  await sheet.getByRole('button', { name: 'Close playback speed' }).click()
  await expect(sheet).toHaveCount(0)
})

test('a centered phone bar keeps the clip, title and seek rail usable after resizing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({
      playerBarLayout: {
        left: ['time', 'title'],
        center: ['back10', 'play', 'forward10'],
        right: ['speed', 'settings', 'fullscreen'],
        hidden: ['next', 'volume', 'chapter', 'autoplay', 'repeat', 'miniplayer', 'pip', 'theater'],
      },
    }))
  })
  await installMockPlayback(page)
  await page.goto('/watch?v=dockvid0001&start=12&end=35')
  const root = page.locator('[data-player-root]')
  const video = root.locator('video')
  await expect(root.locator('[data-control-id="title"]')).toHaveText('First Search Video')
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThanOrEqual(12)
  await video.evaluate(el => (el as HTMLVideoElement).pause())
  await root.getByRole('button', { name: 'Back 10 seconds' }).click({ timeout: 5_000 })
  await expect(video).toHaveJSProperty('currentTime', 12)
  for (const width of [390, 320, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    await expect.poll(() => root.evaluate(el => {
      const frame = el.getBoundingClientRect()
      const clip = el.querySelector('[data-clip-bar]')!.getBoundingClientRect()
      const seek = el.querySelector('.scrubber')!.getBoundingClientRect()
      return clip.top >= frame.top && clip.bottom <= seek.top
    }), { message: `Clip overlaps the controls at ${width}px` }).toBe(true)
  }
})
