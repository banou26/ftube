import type { Page } from '@playwright/test'
import type { AudioLayoutState } from '../../src/player/audio-layout'

import { expect, test } from './test'

const harness = '/tests/browser/fixtures/player-customization-harness.tsx'
const layouts = [{ channels: 2, label: 'Stereo' }, { channels: 6, label: '6 channels' }]

const mount = async (page: Page, audioLayout: AudioLayoutState) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  await page.evaluate(async ([path, audioLayout]) => {
    const { mountPlayerCustomizationHarness } = await import(path) as typeof import('./fixtures/player-customization-harness')
    mountPlayerCustomizationHarness({ audioLayout })
  }, [harness, audioLayout] as const)
}

const openMoreOptions = async (page: Page) => {
  const player = page.locator('[data-player-customization-harness]')
  await player.getByRole('button', { name: 'Settings', exact: true }).click()
  const root = player.getByRole('menu', { name: 'Player settings' })
  await root.getByRole('menuitem', { name: 'More options', exact: true }).click()
  const more = player.getByRole('menu', { name: 'More options' })
  await expect(more).toBeVisible()
  return more
}

test('Audio Channel checks the active layout, returns to More options and follows audio availability', async ({ page }) => {
  // On a cold Vite cache, discovering the worker dependencies late used to replace this page mid-selection.
  const documents: string[] = []
  page.on('request', request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents.push(request.url())
  })
  await mount(page, { channels: 2, layouts })
  const more = await openMoreOptions(page)
  const row = more.getByRole('menuitem', { name: /^Audio Channel/ })
  await expect(row).toContainText('Stereo')
  await row.click()
  const menu = page.getByRole('menu', { name: 'Audio Channel' })
  const stereo = menu.getByRole('menuitem', { name: 'Stereo', exact: true })
  const six = menu.getByRole('menuitem', { name: '6 channels', exact: true })
  await expect(stereo.locator('svg')).toHaveCount(1)
  await expect(six.locator('svg')).toHaveCount(0)
  await menu.getByRole('button', { name: 'Back' }).click()
  await expect(more).toBeVisible()
  await row.click()
  await six.click()
  await expect(menu).toHaveCount(0)
  await openMoreOptions(page)
  await expect(row).toContainText('6 channels')
  const stable = more.getByRole('menuitemcheckbox', { name: /^Stable Volume/ })
  const track = more.getByRole('menuitem', { name: /^Audio track/ })
  await expect(stable).toHaveAttribute('aria-checked', 'false')
  await expect(track).toContainText('English')
  await row.click()
  await expect(stereo.locator('svg')).toHaveCount(0)
  await expect(six.locator('svg')).toHaveCount(1)
  await menu.getByRole('button', { name: 'Back' }).click()
  await stable.click()
  await expect(row).toHaveCount(0)
  await stable.click()
  await expect(row).toContainText('6 channels')
  await track.click()
  await page.getByRole('menu', { name: 'Audio track' }).getByRole('menuitem', { name: /^Japanese/ }).click()
  await openMoreOptions(page)
  await expect(track).toContainText('Japanese')
  await expect(row).toHaveCount(0)
  expect(documents.map(url => new URL(url).pathname)).toEqual(['/privacy'])
})

for (const [name, state] of [
  ['one layout', { channels: 2, layouts: layouts.slice(0, 1) }],
  ['an unavailable current layout', { channels: 8, layouts }],
] as const) {
  test(`hides Audio Channel for ${name}`, async ({ page }) => {
    await mount(page, state)
    const more = await openMoreOptions(page)
    await expect(more.getByRole('menuitem', { name: /^Audio Channel/ })).toHaveCount(0)
    await expect(more.getByRole('menuitem', { name: /^Audio track/ })).toBeVisible()
  })
}
