import type { Page } from '@playwright/test'
import type { PlaylistFixture } from './fixtures/playlist-engine'

import { calls, openFixture } from './fixtures/playlist-page'
import { RELAY_INVITE } from './relay-room'
import { expect, test } from './test'

const selected = (page: Page) => page.getByRole('group', { name: 'Playlist selection' })
const master = (page: Page) => selected(page).getByRole('checkbox', { name: 'Select all shown videos' })
const row = (page: Page, index: number) => page.getByRole('checkbox', { name: new RegExp(`^Select ${index}\\. `) })
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true }).last().click()
const confirm = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click()

test('selection follows the shown slots across order and layout changes and clears on a new filter', async ({ page }) => {
  const main = await openFixture(page)
  await row(page, 2).press('Space')
  await expect(master(page)).toHaveJSProperty('indeterminate', true)
  await master(page).press('Space')
  await expect(selected(page)).toContainText('5 selected')
  await expect(master(page)).toBeChecked()
  await main.getByRole('button', { name: 'Grid view' }).click()
  await main.getByRole('combobox', { name: 'Playlist order' }).selectOption('reverse')
  await expect(main.locator('.rows.grid input:checked')).toHaveCount(5)
  await main.getByRole('searchbox', { name: 'Search this playlist' }).fill('the river')
  await expect(main.locator('.row input:checked')).toHaveCount(0)
  await master(page).check()
  await expect(selected(page)).toContainText('2 selected')
  await main.getByRole('button', { name: 'Clear filters' }).click()
  await expect(main.locator('.row input:checked')).toHaveCount(0)
  await expect(master(page)).not.toBeChecked()
})

test('selecting loaded entries never silently selects the next page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 })
  await openFixture(page, '/playlist?list=PL-paged')
  await master(page).check()
  await expect(selected(page)).toContainText('24 selected')
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect(row(page, 26)).not.toBeChecked()
  await expect(master(page)).toHaveJSProperty('indeterminate', true)
  await expect(selected(page)).toContainText('24 selected')
})

test('removing and undoing two copies addresses their own slots, in source order, after confirmation', async ({ page }) => {
  const main = await openFixture(page)
  await row(page, 4).check()
  await row(page, 1).check()
  const remove = selected(page).getByRole('button', { name: 'Remove from playlist' })
  // Use the keyboard so the trigger owns focus on browsers that do not focus a button on pointer down.
  await remove.press('Enter')
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(remove).toBeFocused()
  expect((await calls(page)).removes).toEqual([])
  await remove.click()
  await confirm(page)
  await expect(main.locator('.rows .row')).toHaveCount(3)
  await expect(page.getByText('Removed 2 videos from playlist', { exact: true })).toBeVisible()
  expect((await calls(page)).removes).toEqual([{ list: 'PL-demo', slots: ['s1', 's4'] }])
  await undo(page)
  await expect(page.getByText('Restored 2 videos to playlist', { exact: true })).toBeVisible()
  await expect(main.locator('.row [data-kb-card-primary]')).toHaveText(['The river', 'City', 'River short', 'The river', 'River'])
  expect((await calls(page)).moves).toEqual([
    { list: 'PL-demo', slot: 'added-1', after: undefined },
    { list: 'PL-demo', slot: 'added-2', after: 's3' },
  ])
})

test('waits for the viewer before taking an order choice that a remount would discard', async ({ page }) => {
  const main = await openFixture(page, '/playlist?list=PL-demo', { holdSession: true })
  const order = main.getByRole('combobox', { name: 'Playlist order' })
  await expect(main.locator('.row')).toHaveCount(5)
  await expect(order).toHaveCount(0)
  await page.evaluate(() => document.dispatchEvent(new Event('viewer-ready')))
  await order.selectOption('reverse')
  await expect(main.locator('.row [data-kb-card-primary]').first()).toHaveText('River')
  await expect(master(page)).toBeVisible()
  await expect(order).toHaveValue('reverse')
})

test('copies slots to a chosen playlist in displayed order and saves duplicate reminders only once', async ({ page }) => {
  const main = await openFixture(page)
  await main.getByRole('combobox', { name: 'Playlist order' }).selectOption('reverse')
  await expect(main.locator('.row [data-kb-card-primary]')).toHaveText(['River', 'The river', 'River short', 'City', 'The river'])
  for (const index of [1, 3, 4, 5]) await row(page, index).check()
  await selected(page).getByRole('button', { name: 'Add to playlist' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Saved list 0' }).click()
  await expect(page.getByText('Added 4 videos to Saved list 0', { exact: true })).toBeVisible()
  await row(page, 1).check()
  await row(page, 4).check()
  await selected(page).getByRole('button', { name: 'Watch later' }).click()
  await expect(page.getByText('Added 1 video to Watch later', { exact: true })).toBeVisible()
  expect((await calls(page)).adds).toEqual([
    { list: 'PL-0', ids: ['river000005', 'river000001', 'short000003', 'river000001'] },
    { list: 'WL', ids: ['river000001'] },
  ])
})

test('read-only rows can join the playback queue without repeated videos or destructive controls', async ({ page }) => {
  await openFixture(page, '/playlist?list=PL-readonly')
  await master(page).check()
  await expect(selected(page).getByRole('button', { name: 'Remove from playlist' })).toHaveCount(0)
  await selected(page).getByRole('button', { name: 'Add to queue' }).click()
  const queued = () => page.evaluate(async path => {
    const { getQueue } = await import(path) as typeof import('../../src/player/queue')
    return getQueue().items.map(item => item.id)
  }, '/src/player/queue.ts')
  await expect.poll(queued).toEqual(['river000001', 'city0000002', 'short000003', 'river000005'])
  await undo(page)
  await expect.poll(queued).toEqual([])
  expect((await calls(page)).removes).toEqual([])
})

test('a guest of a party is offered no queue of its own', async ({ page }) => {
  await page.route('**/src/party/rooms-bridge.ts*', route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      const seat = id => ({ id, maxMessageBytes: 262144, permissions: {} })
      const sit = async () => ({
        id: 'room', invite: '${RELAY_INVITE}', owner: 'host', self: seat('guest'), closed: new Promise(() => {}),
        members: async () => ['host', 'guest'].map(seat), send: async () => {}, on: async () => () => {}, leave: async () => {},
      })
      export const loadPartyRooms = async () => ({ create: sit, join: sit })
    `,
  }))
  await openFixture(page, '/playlist?list=PL-readonly')
  await master(page).check()
  const queue = selected(page).getByRole('button', { name: 'Add to queue' })
  await expect(queue).toBeVisible()
  await page.evaluate(async ([path, invite]) => {
    const { party } = await import(path) as typeof import('../../src/party')
    await party.join(invite)
  }, ['/src/party/index.ts', RELAY_INVITE] as const)
  await expect(selected(page).getByRole('button', { name: 'Add to playlist' })).toBeVisible()
  await expect(queue).toHaveCount(0)
})

test('reports partial removals and restores confirmed changes without guessing a missing slot ID', async ({ page }) => {
  await openFixture(page, '/playlist?list=PL-demo', { failRemove: 's2', missingAddedSlot: true })
  for (const index of [1, 2, 3]) await row(page, index).check()
  await selected(page).getByRole('button', { name: 'Remove from playlist' }).click()
  await page.evaluate(() => {
    const { entries } = (window as unknown as { playlistFixture: PlaylistFixture }).playlistFixture
    entries['PL-demo']!.splice(2, 1)
  })
  await confirm(page)
  await expect(page.getByText('Removed 1 of 3 selected videos', { exact: true })).toBeVisible()
  expect((await calls(page)).removes).toEqual([{ list: 'PL-demo', slots: ['s1', 's2'] }])
  await undo(page)
  await expect(page.getByText(/Some positions could not be restored/)).toBeVisible()
  expect((await calls(page)).adds).toEqual([{ list: 'PL-demo', ids: ['river000001'] }])
  expect((await calls(page)).moves).toEqual([])
})

test('removing and undoing a video succeeds when hidden unavailable videos raise videoCountText above loaded rows', async ({ page }) => {
  const main = await openFixture(page, '/playlist?list=PL-demo', { hiddenUnavailable: 2 })
  await expect(main.locator('.coverage')).toContainText('5 loaded videos')
  await row(page, 1).check()
  await selected(page).getByRole('button', { name: 'Remove from playlist' }).click()
  await confirm(page)
  await expect(page.getByText('Removed 1 video from playlist', { exact: true })).toBeVisible()
  await expect(page.getByText('Could not confirm the playlist change')).toHaveCount(0)
  await expect(main.locator('.rows .row')).toHaveCount(4)
  await undo(page)
  await expect(main.locator('.rows .row')).toHaveCount(5)
})

test('switching the signed-in viewer between confirmation and mutation cancels the write', async ({ page }) => {
  await openFixture(page)
  await master(page).check()
  await selected(page).getByRole('button', { name: 'Remove from playlist' }).click()
  await page.evaluate(() => {
    const { viewer } = (window as unknown as { playlistFixture: PlaylistFixture }).playlistFixture
    viewer.handle = '@someoneelse'
  })
  await confirm(page)
  await expect(page.getByText('Could not verify the signed-in channel')).toBeVisible()
  await expect(master(page)).not.toBeChecked()
  expect((await calls(page)).removes).toEqual([])
})

test.describe('phone selection', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 760 } })

  test('touch selection exposes all actions without covering the row or widening the viewport', async ({ page }) => {
    await openFixture(page)
    await row(page, 1).tap()
    await expect(master(page)).toHaveJSProperty('indeterminate', true)
    await expect(selected(page).getByRole('button')).toHaveCount(5)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    await row(page, 4).tap()
    await expect(selected(page)).toContainText('2 selected')
    await selected(page).getByRole('button', { name: 'Clear selection' }).tap()
    await expect(row(page, 1)).not.toBeChecked()
  })
})
