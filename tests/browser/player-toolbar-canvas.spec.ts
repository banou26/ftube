import type { Locator, Page } from '@playwright/test'

import { PLAYER_BAR_CONTROL_META } from '../../src/player/control-layout'
import { expect, test } from './test'

test.use({ viewport: { width: 1280, height: 900 } })

const openCanvas = async (page: Page) => {
  await page.goto('/settings?section=customization&tab=player')
  await page.getByRole('button', { name: 'Edit player layout', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Customize player' })
  await expect(dialog.getByRole('group', { name: 'Player control palette' })).toBeVisible()
  return dialog
}

const tile = (dialog: Locator, id: string) => dialog.locator(`[data-palette-control="${id}"]`)
const placed = (dialog: Locator, id: string) => dialog.locator(`[data-placed-control="${id}"]`)
const zone = (dialog: Locator, side: string) => dialog.locator(`[data-toolbar-zone="${side}"]`)
const action = (dialog: Locator, name: string) => dialog.getByRole('button', { name, exact: true })
const order = (dialog: Locator, side: string) => zone(dialog, side).locator('[data-placed-control]').evaluateAll(
  buttons => buttons.map(button => button.getAttribute('data-placed-control')),
)

const dragOver = async (page: Page, from: Locator, to: Locator, x = 0.5) => {
  await from.hover()
  const target = (await to.boundingBox())!
  await page.mouse.down()
  await page.mouse.move(target.x + target.width * x, target.y + target.height / 2, { steps: 10 })
}

test('all palette controls clear the preview in a 720p desktop window', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  const dialog = await openCanvas(page)
  const controls = dialog.locator('[data-palette-control]')
  await expect(controls).toHaveCount(Object.keys(PLAYER_BAR_CONTROL_META).length)
  await page.evaluate(() => document.fonts.ready)
  const preview = await dialog.locator('.player').boundingBox()
  const covered = await controls.evaluateAll((buttons, top) => buttons
    .filter(button => button.getBoundingClientRect().bottom > top)
    .map(button => button.getAttribute('data-palette-control')), preview!.y)
  expect(covered).toEqual([])
  await expect(tile(dialog, 'title')).toBeInViewport({ ratio: 1 })
})

test('moves, inserts, reorders and removes controls by dragging, then saves the resulting bar', async ({ page }) => {
  const dialog = await openCanvas(page)
  const palette = dialog.getByRole('group', { name: 'Player control palette' })
  await expect(palette.getByRole('button')).toHaveCount(Object.keys(PLAYER_BAR_CONTROL_META).length)
  await expect(tile(dialog, 'quality')).toHaveCount(1)
  await expect(tile(dialog, 'quality')).toHaveAttribute('data-placed', 'right')
  await expect(tile(dialog, 'play')).toHaveAttribute('data-placed', 'left')
  await expect(placed(dialog, 'back10')).toHaveCount(0)

  await dragOver(page, placed(dialog, 'play'), zone(dialog, 'center'))
  await expect(zone(dialog, 'center')).toHaveAttribute('data-drop', '0')
  await page.mouse.up()
  await expect(tile(dialog, 'play')).toHaveAttribute('data-placed', 'center')
  await expect(placed(dialog, 'play')).toHaveCount(1)

  await dragOver(page, tile(dialog, 'back10'), placed(dialog, 'play'), 0.2)
  await expect(placed(dialog, 'play')).toHaveAttribute('data-edge', 'before')
  await page.mouse.up()
  expect(await order(dialog, 'center')).toEqual(['back10', 'play'])

  await dragOver(page, placed(dialog, 'back10'), placed(dialog, 'play'), 0.8)
  await expect(placed(dialog, 'play')).toHaveAttribute('data-edge', 'after')
  await page.mouse.up()
  expect(await order(dialog, 'center')).toEqual(['play', 'back10'])

  await dragOver(page, placed(dialog, 'back10'), palette)
  await expect(palette).toHaveAttribute('data-remove', '')
  await page.mouse.up()
  await expect(placed(dialog, 'back10')).toHaveCount(0)
  await expect(tile(dialog, 'back10')).toBeVisible()
  await expect(dialog.getByRole('group', { name: / placement$/ })).toHaveCount(0)

  await action(dialog, 'Save').click()
  await expect(dialog).toHaveCount(0)
  const saved = await openCanvas(page)
  expect(await order(saved, 'center')).toEqual(['play'])
  await expect(placed(saved, 'play')).toHaveCount(1)
  await expect(placed(saved, 'back10')).toHaveCount(0)
})

test('a saved custom layout gains Quality only when placed and saved', async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== top || localStorage.getItem('yt-client:settings')) return
    localStorage.setItem('yt-client:settings', JSON.stringify({
      playerBarLayout: { left: ['next', 'play'], right: ['settings', 'captions'], hidden: ['theater'] },
    }))
  })
  const dialog = await openCanvas(page)
  const quality = tile(dialog, 'quality')
  await expect(quality).toHaveAccessibleName('Quality, available')
  await quality.click()
  await action(dialog, 'Add to center').click()
  await expect(placed(dialog, 'quality')).toHaveCount(1)
  await action(dialog, 'Cancel').click()
  await expect(dialog).toHaveCount(0)
  await openCanvas(page)
  await expect(placed(dialog, 'quality')).toHaveCount(0)
  await dragOver(page, quality, zone(dialog, 'center'))
  await page.mouse.up()
  await expect(quality).toHaveAttribute('data-placed', 'center')
  await action(dialog, 'Save').click()
  await expect(dialog).toHaveCount(0)
  await openCanvas(page)
  expect(await order(dialog, 'center')).toEqual(['quality'])
  expect((await order(dialog, 'right')).slice(0, 2)).toEqual(['settings', 'captions'])
  await expect(placed(dialog, 'theater')).toHaveCount(0)
})

test('Escape or releasing outside the bar cancels a drag, and Cancel discards a completed move', async ({ page }) => {
  const dialog = await openCanvas(page)
  const initial = await order(dialog, 'left')

  await dragOver(page, placed(dialog, 'next'), zone(dialog, 'center'))
  await expect(zone(dialog, 'center')).toHaveAttribute('data-drop', '0')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(dialog).toBeVisible()
  await expect(zone(dialog, 'center')).not.toHaveAttribute('data-drop', '0')
  expect(await order(dialog, 'left')).toEqual(initial)

  await dragOver(page, placed(dialog, 'next'), zone(dialog, 'center'))
  await page.mouse.move(4, 4)
  await page.mouse.up()
  await expect(dialog).toBeVisible()
  expect(await order(dialog, 'left')).toEqual(initial)

  await dragOver(page, placed(dialog, 'next'), zone(dialog, 'center'))
  await page.mouse.up()
  await expect(tile(dialog, 'next')).toHaveAttribute('data-placed', 'center')
  await action(dialog, 'Cancel').click()
  await expect(dialog).toHaveCount(0)
  expect(await order(await openCanvas(page), 'left')).toEqual(initial)
})

test('keyboard placement, reordering and removal keep focus on the edited control', async ({ page }) => {
  const dialog = await openCanvas(page)
  const speed = tile(dialog, 'speed')
  await speed.press('Enter')
  await expect(action(dialog, 'Add to left')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(speed).toBeFocused()
  await speed.press('Space')
  await action(dialog, 'Add to center').press('Enter')
  await expect(placed(dialog, 'speed')).toBeFocused()
  await placed(dialog, 'speed').press('Enter')
  await expect(action(dialog, 'Move earlier')).toBeDisabled()
  await expect(action(dialog, 'Move later')).toBeDisabled()
  await action(dialog, 'Move to left').press('Enter')
  await expect(placed(dialog, 'speed')).toBeFocused()
  await placed(dialog, 'speed').press('Enter')
  await action(dialog, 'Move earlier').press('Enter')
  expect((await order(dialog, 'left')).slice(-2)).toEqual(['speed', 'chapter'])
  await placed(dialog, 'speed').press('Enter')
  await action(dialog, 'Remove from bar').press('Enter')
  await expect(speed).toBeFocused()
  await expect(placed(dialog, 'speed')).toHaveCount(0)
  await speed.press('Enter')
  await action(dialog, 'Add to left').press('Enter')
  expect((await order(dialog, 'left')).slice(-2)).toEqual(['speed', 'chapter'])
})

test('holding a drag near the bottom edge reveals offscreen drop zones', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 490 })
  const dialog = await openCanvas(page)
  const play = tile(dialog, 'play')
  await play.hover()
  await expect(placed(dialog, 'fullscreen')).not.toBeInViewport()
  const edge = await play.evaluate(node => {
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      if (parent.scrollHeight <= parent.clientHeight || !/auto|scroll/.test(getComputedStyle(parent).overflowY)) continue
      const rect = parent.getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.bottom - 8 }
    }
    throw new Error('Expected a scrollable editor')
  })
  await page.mouse.down()
  await page.mouse.move(edge.x, edge.y, { steps: 5 })
  await expect(placed(dialog, 'fullscreen')).toBeInViewport({ ratio: 1 })
  const target = (await placed(dialog, 'fullscreen').boundingBox())!
  await page.mouse.move(target.x + 5, target.y + target.height / 2)
  await page.mouse.up()
  await expect(play).toHaveAttribute('data-placed', 'right')
  expect((await order(dialog, 'right')).slice(-2)).toEqual(['play', 'fullscreen'])
})

test.describe('phone toolbar', () => {
  test.use({ viewport: { width: 320, height: 720 }, hasTouch: true })

  test('tap actions place controls on a wrapped bar without horizontal clipping', async ({ page }) => {
    const dialog = await openCanvas(page)
    await tile(dialog, 'forward15').tap()
    await action(dialog, 'Add to right').tap()
    await expect(tile(dialog, 'forward15')).toHaveAttribute('data-placed', 'right')
    await placed(dialog, 'forward15').tap()
    await action(dialog, 'Move to center').tap()
    await expect(tile(dialog, 'forward15')).toHaveAttribute('data-placed', 'center')
    expect(await order(dialog, 'center')).toEqual(['forward15'])
    expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
    const controls = dialog.locator('[data-palette-control], [data-placed-control], [data-toolbar-zone]')
    expect(await controls.evaluateAll(items => items.every(item => {
      const rect = item.getBoundingClientRect()
      return rect.left >= 0 && rect.right <= window.innerWidth && rect.width >= 30
    }))).toBe(true)
  })
})

test('dragging a gear item copies it to the bar and preserves its menu position and visibility', async ({ page }) => {
  const dialog = await openCanvas(page)
  const menu = dialog.getByRole('region', { name: 'Settings menu editor' })
  await action(menu, 'Open More options').click()
  const interpolate = action(menu, 'Arrange Interpolate to 60 fps')
  const before = await menu.locator('[data-menu-row]').allTextContents()
  await dragOver(page, interpolate, zone(dialog, 'center'))
  await expect(zone(dialog, 'center')).toHaveAttribute('data-drop', '0')
  await page.mouse.up()
  await expect(placed(dialog, 'frameGeneration')).toBeVisible()
  expect(await order(dialog, 'center')).toEqual(['frameGeneration'])
  await dragOver(page, interpolate, placed(dialog, 'play'), .2)
  await page.mouse.up()
  expect((await order(dialog, 'left'))[0]).toBe('frameGeneration')
  await expect(placed(dialog, 'frameGeneration')).toHaveCount(1)
  await interpolate.click()
  await action(menu, 'Remove from player bar').click()
  await expect(placed(dialog, 'frameGeneration')).toHaveCount(0)
  await action(menu, 'Add to player bar').click()
  expect(await menu.locator('[data-menu-row]').allTextContents()).toEqual(before)
  const hidden = menu.locator('[data-menu-hidden-item="annotations"]')
  await dragOver(page, hidden, zone(dialog, 'center'))
  await page.mouse.up()
  expect(await order(dialog, 'center')).toEqual(['annotations'])
  await expect(hidden).toBeVisible()
  await action(dialog, 'Save').click()
  await page.reload()
  await expect(page.locator('[data-preview-control="frameGeneration"]')).toHaveCount(1)
  await expect(page.locator('[data-preview-control="annotations"]')).toHaveCount(1)
})

test('a short phone has room to select the first row and switch between edits without losing the draft', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const dialog = await openCanvas(page)
  const first = tile(dialog, 'play')
  const preview = dialog.locator('.player')
  const end = await first.evaluate(node => node.getBoundingClientRect().bottom)
  expect((await preview.boundingBox())!.y).toBeGreaterThan(end)
  await expect(action(dialog, 'Toolbar')).toHaveAttribute('aria-pressed', 'true')
  await action(dialog, 'Settings menu').click()
  await expect(preview).toHaveCount(0)
  await action(dialog, 'Sleep timer').click()
  await action(dialog, 'Add to player bar').click()
  await action(dialog, 'Fullscreen actions').click()
  await action(dialog, 'Hide Comments').click()
  await action(dialog, 'Toolbar').click()
  await expect(placed(dialog, 'sleepTimer')).toBeVisible()
  await action(dialog, 'Save').click()
  await page.reload()
  await expect(page.locator('[data-preview-control="sleepTimer"]')).toBeVisible()
  await expect(page.locator('[data-preview-action="comments"]')).toHaveCount(0)
})
