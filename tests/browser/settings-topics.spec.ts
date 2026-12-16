import { SETTINGS_SEARCH_ITEMS } from '../../src/routes/settings-search'
import { SETTINGS_SECTIONS } from '../../src/routes/settings-sections'
import { expect, hideFknNotice, test } from './test'

test.beforeEach(async ({ page }) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
})

test('old topic links open the new controls, including disclosures and the single player editor', async ({ page }) => {
  for (const [query, section, target] of [
    ['?group=comments', 'comments', 'default-comment-view'],
    ['?section=general&group=sharing', 'privacy', 'quick-share-button'],
    ['?section=customization&tab=emoji-picker&group=behavior', 'comments', 'emoji-show-search'],
    ['?section=playback&group=captions', 'subtitles', 'captions-enabled'],
    ['?section=playback&group=addons', 'addons', 'skip-sponsors'],
    ['?section=time-management', 'playback', 'sleep-timer-enabled'],
    ['?section=privacy&group=sync', 'account', 'settings-sync'],
    ['?section=customization&tab=player&group=menu', 'player', 'edit-player-layout'],
  ]) {
    await page.goto('/settings' + query)
    const main = page.getByRole('main')
    await expect(main).toHaveAttribute('data-settings-page', section!)
    await expect(main.locator(`[data-setting-target="${target}"]`)).toBeFocused()
  }
  await expect(page.locator('[data-menu-item-row], [data-bar-control-row]')).toHaveCount(0)
  await page.keyboard.press('Enter')
  const editor = page.getByRole('dialog', { name: 'Customize player' })
  await expect(editor.locator('[data-palette-control="play"]')).toBeVisible()
  await expect(editor.getByRole('button', { name: 'New page' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Edit player layout' })).toBeFocused()
})

test('the phone directory restores the selected category on Back and direct links have a way out', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/settings')
  const main = page.getByRole('main')
  const nav = main.getByRole('navigation', { name: 'Settings' })
  await expect(nav.getByRole('link')).toHaveCount(SETTINGS_SECTIONS.length)
  await expect(nav.locator('small').first()).toHaveCSS('display', 'block')
  await expect(main.locator('.settings-panel')).toHaveCount(0)
  const back = main.getByRole('link', { name: 'Back to Settings' })
  const visibleChoice = async (label: string) => {
    const link = nav.getByRole('link', { name: label, exact: true })
    await expect(link).toBeFocused()
    await expect.poll(() => link.evaluate(node => {
      const rect = node.getBoundingClientRect()
      const top = document.querySelector('header')!.getBoundingClientRect().bottom
      const bottom = document.querySelector('nav[aria-label="Phone navigation"]')!.getBoundingClientRect().top
      return Math.round(Math.min(rect.top - top, bottom - rect.bottom))
    }), { message: `${label} must stay between the two fixed bars` }).toBeGreaterThanOrEqual(0)
  }
  for (const { id, label } of SETTINGS_SECTIONS) {
    const link = nav.getByRole('link', { name: label, exact: true })
    await link.click()
    await expect(main).toHaveAttribute('data-settings-page', id)
    await expect(main.locator('#settings-section-heading')).toHaveText(label)
    await expect(main.locator('#settings-section-heading')).toBeInViewport()
    await expect(nav).toHaveCount(0)
    expect(await main.evaluate(node => document.documentElement.scrollWidth <= innerWidth && node.scrollWidth <= node.clientWidth), label).toBe(true)
    await back.click()
    await visibleChoice(label)
  }
  await nav.getByRole('link', { name: 'Privacy & sharing' }).click()
  await expect(main).toHaveAttribute('data-settings-page', 'privacy')
  await page.goBack()
  await visibleChoice('Privacy & sharing')
  await page.goto('/settings?section=addons')
  await back.click()
  await expect(main).toHaveAttribute('data-settings-page', 'directory')
  await visibleChoice('Add-ons')
})

test('every search destination has a control or a reachable parent in exactly one section', async ({ page }) => {
  await page.setViewportSize({ width: 1152, height: 720 })
  await page.goto('/settings')
  const main = page.getByRole('main')
  const nav = main.getByRole('navigation', { name: 'Settings' })
  const visited = new Map<string, string>()
  for (const { id, label } of SETTINGS_SECTIONS) {
    await nav.getByRole('link', { name: label, exact: true }).click()
    await expect(main).toHaveAttribute('data-settings-page', id)
    const controls = await main.locator('[data-setting-target]').evaluateAll(nodes => nodes.map(n => n.getAttribute('data-setting-target')!))
    for (const control of controls) {
      expect(visited.get(control), control + ' in ' + id).toBeUndefined()
      visited.set(control, id)
    }
    const items = SETTINGS_SEARCH_ITEMS.filter(entry => entry.section === id && !entry.condition)
    const missing = await main.evaluate((node, entries) => entries.filter(entry =>
      !node.querySelector(entry.targetSelector) && (!entry.fallbackSelector || !node.querySelector(entry.fallbackSelector)),
    ).map(entry => entry.id), items)
    expect(missing, label).toEqual([])
  }
  expect(visited.get('dearrow')).toBe('addons')
  expect(visited.get('reset-hidden-recommendations')).toBe('home')
  expect(visited.get('edit-player-layout')).toBe('player')
})

test('search opens nested controls or the parent switch without changing preferences', async ({ page }) => {
  await page.goto('/settings?section=addons')
  const main = page.getByRole('main')
  const search = main.getByRole('combobox', { name: 'Search settings' })
  const focusResult = async (query: string, selector: string) => {
    await search.fill(query)
    await search.press('Enter')
    await expect(main.locator(selector)).toBeFocused()
  }
  await main.getByRole('checkbox', { name: 'Skip sponsors' }).uncheck()
  await focusResult('Sponsor segment color', '[data-setting-target="skip-sponsors"]')
  await expect(main.getByRole('checkbox', { name: 'Skip sponsors' })).not.toBeChecked()
  await page.keyboard.press('Space')
  await focusResult('Sponsor segment color', '[data-segment-option="sponsor"] input')
  await focusResult('Maximum playback speed', '[data-setting-target="max-playback-speed"]')
  await page.reload()
  await expect(main.getByRole('combobox', { name: 'Maximum playback speed' })).toBeFocused()
  await focusResult('reorder gear', '[data-setting-target="edit-player-layout"]')
  await page.goBack()
  await expect(main.getByRole('combobox', { name: 'Maximum playback speed' })).toBeFocused()
  await search.fill('profile')
  await search.press('Escape')
  await expect(search).toBeFocused()
})
