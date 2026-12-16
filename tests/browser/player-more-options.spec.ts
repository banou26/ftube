import type { Page } from '@playwright/test'

import { expect, test } from './test'

const mount = async (page: Page, width = 900) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  await page.evaluate(async ({ path, width }) => {
    const mod = await import(path) as typeof import('./fixtures/player-customization-harness')
    mod.mountPlayerCustomizationHarness({ width, playingHeight: 1080 })
  }, { path: '/tests/browser/fixtures/player-customization-harness.tsx', width })
  const player = page.locator('[data-player-customization-harness]')
  return {
    player,
    gear: player.getByRole('button', { name: 'Settings', exact: true }),
    root: page.getByRole('menu', { name: 'Player settings', exact: true }),
    more: page.getByRole('menu', { name: 'More options', exact: true }),
    openMore: page.getByRole('menuitem', { name: 'More options', exact: true }),
  }
}

test('stock menu exposes current values and keyboard Back steps through audio, More and the gear', async ({ page }) => {
  const { gear, player, root, openMore, more } = await mount(page)
  await gear.press('Enter')
  await expect(root.locator('[role^="menuitem"] .label')).toHaveText([
    'More options', 'Sleep timer', 'Subtitles', 'Playback speed', 'Quality',
  ])
  await expect(root.getByRole('link', { name: 'Customize' })).toHaveCount(0)
  await expect(root.getByRole('button', { name: 'Edit player layout' })).toBeVisible()
  await expect(root.getByRole('menuitem', { name: /^Sleep timer/ }).locator('.detail')).toHaveText('Off')
  await expect(root.getByRole('menuitem', { name: /^Subtitles/ }).locator('.detail')).toHaveText('Off')
  await expect(root.getByRole('menuitem', { name: /^Playback speed/ }).locator('.detail')).toHaveText('Normal')
  await expect(root.getByRole('menuitem', { name: /^Quality/ }).locator('.detail')).toHaveText('Auto (1080p)')
  await expect(openMore).toBeFocused()
  await openMore.press('ArrowRight')
  const back = more.getByRole('button', { name: 'Back', exact: true })
  await expect(back).toBeFocused()
  await expect(more.getByRole('menuitemcheckbox', { name: /^Stable Volume/ })).toBeVisible()
  await expect(more.getByRole('menuitemcheckbox', { name: /^Ambient mode/ })).toBeVisible()
  await expect(more.getByRole('menuitem', { name: /^Audio Channel/ })).toHaveCount(0)
  const audio = more.getByRole('menuitem', { name: /^Audio track/ })
  await audio.press('Enter')
  const tracks = player.getByRole('menu', { name: 'Audio track' })
  await expect(tracks.getByRole('button', { name: 'Back', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(audio).toBeFocused()
  await page.keyboard.press('Home')
  await expect(back).toBeFocused()
  await back.press('Enter')
  await expect(openMore).toBeFocused()
  const quality = root.getByRole('menuitem', { name: /^Quality/ })
  await quality.press('Enter')
  const picker = player.getByRole('menu', { name: 'Quality', exact: true })
  await picker.getByRole('menuitem', { name: /^Auto/ }).press('ArrowLeft')
  await expect(quality).toBeFocused()
  await openMore.press('Enter')
  await page.keyboard.press('Escape')
  await expect(gear).toBeFocused()
  await gear.press('Enter')
  await expect(root).toBeVisible()
  await expect(openMore).toBeFocused()
})

test('a named custom order stays flat and switching back restores stock grouping', async ({ page }) => {
  const { root, gear, openMore } = await mount(page)
  await page.evaluate(async ([settingsPath, profilesPath]) => {
    const settings = await import(settingsPath) as typeof import('../../src/settings')
    const profiles = await import(profilesPath) as typeof import('../../src/player/control-profiles')
    const draft = profiles.createPlayerProfile(settings.getSettings(), 'Travel')
    const { playerMenuOrder } = draft
    draft.playerMenuOrder = ['quality', ...playerMenuOrder.filter(id => id !== 'quality')]
    draft.playerMenuHidden.push('audioTrack', 'ambientMode')
    settings.updateSettings(draft)
  }, ['/src/settings.ts', '/src/player/control-profiles.ts'] as const)
  await gear.click()
  await expect(openMore).toHaveCount(0)
  await expect(root.locator('[role^="menuitem"] .label').nth(1)).toHaveText('Quality')
  await expect(root.getByRole('menuitemcheckbox', { name: /^Stable Volume/ })).toBeVisible()
  await expect(root.getByRole('menuitemcheckbox', { name: /^Ambient mode/ })).toHaveCount(0)
  await expect(root.getByRole('menuitem', { name: /^Audio track/ })).toHaveCount(0)
  await root.getByRole('menuitem', { name: /^Profile/ }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Default', exact: true }).click()
  await gear.click()
  await expect(openMore).toBeVisible()
})

test('hiding all secondary actions removes the extra step and leaves disabled primary choices in place', async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({
      playerMenuHidden: ['stickyOnScroll', 'frameGeneration', 'audioTrack', 'audioChannel', 'stableVolume',
        'ambientMode', 'annotations', 'timedComments', 'pip', 'repeat'],
    }))
  })
  await page.goto('/privacy')
  await page.evaluate(async path => {
    const mod = await import(path) as typeof import('./fixtures/quality-harness')
    mod.mountQualityHarness({ heights: [], initialVideoHeight: 0 })
  }, '/tests/browser/fixtures/quality-harness.tsx')
  const player = page.locator('[data-quality-harness]')
  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(player.getByRole('menuitem', { name: 'More options' })).toHaveCount(0)
  await expect(player.getByRole('menuitem', { name: /^Quality/ })).toBeDisabled()
  await expect(player.getByRole('menuitem', { name: /^Subtitles/ })).toBeDisabled()
  await expect(player.getByRole('menuitem', { name: /^Playback speed/ })).toBeEnabled()
})

test.describe('phone settings', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 790 } })

  test('the More sheet returns to the same enabled options and resets on close', async ({ page }) => {
    const { gear, root, more, openMore } = await mount(page, 390)
    await gear.tap()
    await openMore.tap()
    await expect(more).toHaveAttribute('data-player-settings-sheet', 'true')
    const ambient = more.getByRole('menuitemcheckbox', { name: /^Ambient mode/ })
    await ambient.tap()
    await expect(ambient).toHaveAttribute('aria-checked', 'false')
    await more.getByRole('button', { name: 'Back', exact: true }).tap()
    await expect(root).toBeVisible()
    await expect(openMore).toBeFocused()
    await openMore.tap()
    await expect(ambient).toHaveAttribute('aria-checked', 'false')
    await page.keyboard.press('Escape')
    await expect(gear).toBeFocused()
    await gear.tap()
    await expect(root).toBeVisible()
  })
})
