import type { Locator, Page } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

const button = (root: Locator | Page, name: string) => root.getByRole('button', { name, exact: true })
const actions = (page: Page) => page.getByRole('group', { name: 'Fullscreen actions', exact: true })
const edit = async (page: Page) => {
  await button(page, 'Edit player layout').click()
  const dialog = page.getByRole('dialog', { name: 'Customize player' })
  await button(dialog, 'Fullscreen actions').click()
  await expect(actions(page)).toBeVisible()
  return dialog
}
const row = (page: Page, id: string) => actions(page).locator(`[data-action-row="${id}"]`)
const order = (pill: Locator) => pill.locator('button.fs-action').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')))

test.beforeEach(async ({ page }) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
})

test('the same action layout drives fullscreen and theater, keeping hidden buttons out of the keyboard order', async ({ page }) => {
  await page.goto('/settings?section=player')
  const dialog = await edit(page)
  await button(dialog, 'Hide Dislike').click()
  await button(dialog, 'Move Save earlier').click()
  await button(dialog, 'Save').click()
  await page.goto('/privacy')
  await page.evaluate(async () => {
    const path = '/tests/browser/fixtures/fullscreen-view-harness.tsx'
    const mod = await import(path) as typeof import('./fixtures/fullscreen-view-harness')
    mod.mountFullscreenViewHarness()
  })
  const full = page.locator('[data-fullscreen-view-harness] .fs-actions')
  await expect.poll(() => order(full)).toEqual(['Like', 'Suggestions', 'Comments', 'Save', 'Share'])
  await button(full, 'Share').click()
  await expect(page.getByRole('dialog', { name: 'Share' })).toBeVisible()
  await page.reload()
  await page.evaluate(async () => {
    const path = '/tests/browser/fixtures/fullscreen-view-harness.tsx'
    const mod = await import(path) as typeof import('./fixtures/fullscreen-view-harness')
    mod.mountFullscreenTheaterHarness({ enabled: true })
  })
  const theater = page.locator('[data-fullscreen-theater-harness] .fs-actions')
  await expect.poll(() => order(theater)).toEqual(['Like', 'Comments', 'Save', 'Share'])
  await button(theater, 'Comments').click()
  await expect(page.getByRole('complementary', { name: 'Comments' })).toBeVisible()
  await page.evaluate(async () => {
    const path = '/src/settings.ts'
    const { getSettings, updateSettings } = await import(path) as typeof import('../../src/settings')
    const layout = getSettings().fullscreenActionLayout
    updateSettings({ fullscreenActionLayout: { ...layout, hidden: [...layout.hidden, 'comments'] } })
  })
  await expect(page.getByRole('complementary', { name: 'Comments' })).toHaveCount(0)
  await expect.poll(() => order(theater)).toEqual(['Like', 'Save', 'Share'])
})

const standard = ['like', 'dislike', 'suggestions', 'comments', 'share', 'save']
const preview = (root: Locator) => root.locator('[data-preview-action]').evaluateAll(items => items.map(el => el.getAttribute('data-preview-action')))

test('dragging, keyboard moves and cancelling apply only to the current draft', async ({ page }) => {
  await page.goto('/settings?section=player')
  const sample = page.locator('.player-preview')
  const dialog = await edit(page)
  await expect.poll(() => preview(dialog)).toEqual(standard)
  const save = button(dialog, 'Save')
  const grip = row(page, 'save').locator('.action-grip')
  const first = row(page, 'like')
  await grip.hover()
  await page.mouse.down()
  await first.hover()
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(save).toBeDisabled()
  await grip.dragTo(first)
  await expect.poll(() => preview(dialog)).toEqual(['save', ...standard.slice(0, -1)])
  await button(dialog, 'Move Save later').press('Enter')
  await expect(button(dialog, 'Move Save later')).toBeFocused()
  await button(dialog, 'Move Save earlier').press('Enter')
  await expect(button(dialog, 'Move Save later')).toBeFocused()
  await button(dialog, 'Hide Like').press('Alt+ArrowUp')
  await expect.poll(() => preview(dialog)).toEqual(['like', 'save', 'dislike', 'suggestions', 'comments', 'share'])
  await button(dialog, 'Hide Like').click()
  await expect(button(dialog, 'Show Like')).toBeFocused()
  await button(dialog, 'Show Like').press('Enter')
  await expect(button(dialog, 'Hide Like')).toBeFocused()
  await button(dialog, 'Settings menu').click()
  await button(dialog, 'Fullscreen actions').click()
  await expect.poll(() => preview(sample)).toEqual(standard)
  await expect.poll(() => preview(dialog)).toEqual(['like', 'save', 'dislike', 'suggestions', 'comments', 'share'])
  await button(dialog, 'Cancel').click()
  await edit(page)
  await expect.poll(() => preview(dialog)).toEqual(standard)
  await expect(save).toBeDisabled()
})

test('action edits follow the selected profile and reset independently of the bar', async ({ page }) => {
  await page.goto('/settings?section=player')
  const dialog = await edit(page)
  await button(dialog, 'New profile').click()
  await dialog.getByRole('textbox', { name: 'New profile' }).fill('Living room')
  await button(dialog, 'Create').click()
  await button(dialog, 'Hide Share').click()
  await dialog.locator('[data-palette-control="frameGeneration"]').click()
  await button(dialog, 'Add to center').click()
  const profile = dialog.getByRole('combobox', { name: 'Player profile' })
  await profile.selectOption({ label: 'Default' })
  await expect.poll(() => preview(dialog)).toEqual(standard)
  await profile.selectOption({ label: 'Living room' })
  await expect.poll(() => preview(dialog)).toEqual(standard.filter(id => id !== 'share'))
  await button(dialog, 'Save').click()
  await page.reload()
  await edit(page)
  await expect(button(dialog, 'Show Share')).toBeVisible()
  await button(dialog, 'Reset actions').click()
  await expect.poll(() => preview(dialog)).toEqual(standard)
  await expect(dialog.locator('[data-placed-control="frameGeneration"]')).toBeVisible()
  await button(dialog, 'Save').click()
  await button(page, 'Undo').click()
  await expect.poll(() => preview(page.locator('.player-preview'))).toEqual(standard.filter(id => id !== 'share'))
})

test.describe('phone fullscreen actions', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 640 } })

  test('the narrow editor can hide, recover and save a row by touch without horizontal scrolling', async ({ page }) => {
    await page.goto('/settings?section=player')
    const dialog = await edit(page)
    const group = actions(page)
    await expect(group.getByRole('checkbox')).toBeInViewport()
    expect(await dialog.locator('.editor-body').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await button(group, 'Move Like later').tap()
    await expect.poll(() => preview(dialog)).toEqual(['dislike', 'like', ...standard.slice(2)])
    for (const name of ['Dislike', 'Like', 'Chat and suggestions', 'Comments', 'Share', 'Save']) {
      await button(group, 'Hide ' + name).tap()
    }
    await expect(group.getByRole('checkbox')).not.toBeChecked()
    await expect(group.locator('[data-preview-actions]')).toHaveCount(0)
    await button(group, 'Show Save').tap()
    await expect.poll(() => preview(dialog)).toEqual(['save'])
    await button(dialog, 'Save').tap()
    await page.reload()
    await expect.poll(() => preview(page.locator('.player-preview'))).toEqual(['save'])
  })
})

test('switching player sections on a phone keeps the section controls in place', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/settings?section=player')
  await button(page, 'Edit player layout').click()
  const dialog = page.getByRole('dialog', { name: 'Customize player' })
  const toolbar = button(dialog, 'Toolbar')
  const top = (await toolbar.boundingBox())!.y
  for (const section of ['Settings menu', 'Fullscreen actions', 'Toolbar']) {
    await button(dialog, section).click()
    expect((await toolbar.boundingBox())!.y).toBeCloseTo(top, 0)
  }
})

test('fullscreen actions and More videos keep separate hit targets on narrow screens', async ({ page }) => {
  await page.goto('/privacy')
  await page.evaluate(async () => {
    const path = '/tests/browser/fixtures/fullscreen-view-harness.tsx'
    const { mountFullscreenViewHarness } = await import(path) as typeof import('./fixtures/fullscreen-view-harness')
    mountFullscreenViewHarness()
  })
  const root = page.locator('[data-fullscreen-view-harness]')
  await expect(root.locator('.fs-actions')).toBeVisible()
  const collisions = await root.evaluate(node => {
    const surface = node.querySelector<HTMLElement>('[data-player-surface]')!
    surface.style.container = 'player / inline-size'
    surface.style.setProperty('--player-controls-clearance', '102px')
    const problems = []
    for (const width of [320, 360, 390, 440, 540, 600, 620, 621, 720, 960]) {
      node.style.width = width + 'px'
      const bounds = node.getBoundingClientRect()
      const actions = node.querySelector('.fs-actions')!.getBoundingClientRect()
      const more = node.querySelector('.fs-more')!.getBoundingClientRect()
      const buttons = [...node.querySelectorAll('.fs-action')].map(el => el.getBoundingClientRect())
      if (more.left < bounds.left || more.right > actions.left || actions.right > bounds.right
        || buttons.some(b => b.width < 32 || b.right > bounds.right || b.left < actions.left)) problems.push(width)
    }
    return problems
  })
  expect(collisions).toEqual([])
})
