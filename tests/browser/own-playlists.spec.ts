import type { Locator, Page } from '@playwright/test'

import { onAccount, signInToFkn } from './fixtures/fkn-account'
import { calls, openFixture } from './fixtures/playlist-page'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const PLAYLISTS = 'yt-client:playlists'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const rows = (page: Page) => page.locator('main .rows .row')
const titles = (page: Page) => rows(page).locator('.title').allTextContents()

/** Says that these are what was saved before, here or in another tab: a playlist for each name, and Watch later for its own. */
const saved = async (page: Page, lists: Record<string, { id: string, title: string }[]>) => {
  if (!page.url().endsWith('/privacy')) await page.goto('/privacy')
  await page.evaluate(([key, lists]) => {
    const own = Object.entries(lists).map(([title, videos]) => ({ id: title === 'Watch later' ? 'WL' : `ftube-${title}`, title, videos }))
    localStorage.setItem(key, JSON.stringify({
      deleted: {},
      lists: own.filter(({ id }) => id !== 'WL').map(({ id, title }) => ({ id, title, updatedAt: Date.now() })),
      entries: own.flatMap(list => list.videos.map(({ id, title }, place) => ({ id: `${list.id} ${id}`, title, place, updatedAt: Date.now() }))),
    }))
  }, [PLAYLISTS, lists] as const)
}

const BREAD = [{ id: 'aaaaaaaaaaa', title: 'Rye' }, { id: 'bbbbbbbbbbb', title: 'Wheat' }, { id: 'ccccccccccc', title: 'Oats' }]

test.beforeEach(async ({ page }) => {
  await hideFknNotice(page)
  await page.setViewportSize({ width: 1440, height: 900 })
})

test('signed out, a video goes to Watch later and to a new playlist from its menu (APP-2013)', async ({ page }) => {
  await installMockPlayback(page)
  await page.goto('/watch?v=dockvid0001')
  const menu = button(page, 'More actions for Second Preview Video').first()
  await menu.click({ timeout: 60_000 })
  await page.getByRole('menuitem', { name: 'Save to Watch later' }).click()
  await expect(page.getByText('Saved to Watch later', { exact: true })).toBeVisible()
  await menu.click()
  await page.getByRole('menuitem', { name: 'Save to playlist' }).click()
  const dialog = page.getByRole('dialog', { name: 'Save to playlist' })
  await dialog.getByRole('button', { name: 'Create new playlist' }).click()
  const create = page.getByRole('dialog', { name: 'New playlist' })
  // who may see a playlist is YouTube's to ask
  await expect(create.getByRole('combobox')).toHaveCount(0)
  await create.getByRole('textbox', { name: 'Name' }).fill('Bread')
  await create.getByRole('button', { name: 'Create' }).click()
  await expect(dialog.getByRole('checkbox', { name: /^Bread/ })).toBeChecked()

  await page.goto('/feed/playlists')
  const main = page.locator('main')
  await expect(main.getByRole('link', { name: 'View playlist Bread' })).toHaveAttribute('href', /list=ftube-/, { timeout: 30_000 })
  const later = main.getByRole('link', { name: 'View playlist Watch later' })
  await expect(later).toHaveAttribute('href', '/playlist?list=WL')
  await expect(later).toHaveAccessibleDescription('1 video')
  await expect(main.getByRole('link', { name: 'View playlist Liked videos' })).toHaveCount(0)
  await page.goto('/feed/you')
  await expect(main.getByRole('link', { name: 'View playlist Bread' })).toBeVisible({ timeout: 30_000 })
  await expect(main.getByRole('region', { name: 'Watch later' }).getByRole('article', { name: 'Second Preview Video' })).toBeVisible()
})

test('the button under a video keeps it for later (APP-2013)', async ({ page }) => {
  await installMockPlayback(page)
  await page.goto('/watch?v=dockvid0001')
  const later = page.locator('main button.watch-later')
  await later.click({ timeout: 60_000 })
  await expect(later).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(later).toHaveAttribute('aria-pressed', 'true', { timeout: 60_000 })
  await page.goto('/playlist?list=WL')
  await expect.poll(() => titles(page), { timeout: 30_000 }).toEqual(['First Search Video'])
  // no other list has it, and nobody else has this one
  await expect(button(page, 'Rename playlist')).toHaveCount(0)
  await expect(button(page, 'Share')).toHaveCount(0)
})

test('a playlist of FTube\'s own is renamed, loses a video, and is deleted (APP-2013)', async ({ page }) => {
  await saved(page, { Bread: BREAD })
  await page.goto('/playlist?list=ftube-Bread')
  await expect.poll(() => titles(page), { timeout: 30_000 }).toEqual(['Rye', 'Wheat', 'Oats'])
  await expect(button(page, 'Share')).toHaveCount(0)

  await button(page, 'Rename playlist').click()
  const rename = page.getByRole('dialog', { name: 'Rename playlist' })
  await rename.getByRole('textbox', { name: 'Name' }).fill('Loaves')
  await rename.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('main').getByRole('heading', { name: 'Loaves' })).toBeVisible()

  await button(page, 'Remove Wheat from this playlist').click()
  await expect.poll(() => titles(page)).toEqual(['Rye', 'Oats'])
  await button(page, 'Undo').click()
  await expect.poll(() => titles(page)).toEqual(['Rye', 'Wheat', 'Oats'])

  await button(page, 'Delete playlist').click()
  await page.getByRole('dialog', { name: 'Delete playlist?' }).getByRole('button', { name: 'Delete' }).click()
  await expect(page).toHaveURL(/\/feed\/playlists$/)
  await expect(page.locator('main').getByText('Loaves')).toHaveCount(0)
})

test('every page with playlists shows what another tab changes in them (APP-2013)', async ({ page, context }) => {
  test.setTimeout(180_000)
  await installMockPlayback(page)
  const other = await context.newPage()
  await hideFknNotice(other)
  const main = page.locator('main')
  const card = (name: string) => main.getByRole('link', { name: `View playlist ${name}` })
  const shortcut = (name: string) => page.getByRole('navigation', { name: 'Guide' }).getByRole('link', { name, exact: true })
  const later = (saved: boolean) => main.locator(`button.watch-later[aria-pressed=${saved}]`)
  const pages: [path: string, before: Locator[], after: Locator[]][] = [
    ['/playlist?list=ftube-Bread', [rows(page).getByText('Rye')], [rows(page).getByText('Spelt')]],
    ['/feed/playlists', [card('Bread')], [card('Cake')]],
    ['/feed/you', [card('Bread')], [card('Cake'), main.getByRole('region', { name: 'Watch later' })]],
    ['/watch?v=dockvid0001', [later(false)], [later(true)]],
    ['/downloads', [shortcut('Bread')], [shortcut('Cake')]],
  ]
  for (const [path, before, after] of pages) {
    await saved(other, { Bread: BREAD })
    await page.goto(path)
    if (path === '/downloads') await button(page, 'Playlist shortcuts').click({ timeout: 60_000 })
    for (const locator of before) await expect(locator, path).toBeVisible({ timeout: 60_000 })
    for (const locator of after) await expect(locator, path).toHaveCount(0)
    await saved(other, {
      'Bread': [...BREAD, { id: 'ddddddddddd', title: 'Spelt' }],
      'Cake': [],
      'Watch later': [{ id: 'dockvid0001', title: 'First Search Video' }],
    })
    for (const locator of after) await expect(locator, path).toBeVisible()
  }
})

test('videos of a YouTube playlist are copied into one of FTube\'s own, each once and in their order (APP-2013)', async ({ page }) => {
  const main = await openFixture(page, '/privacy', { signedOut: true })
  await page.evaluate(key => localStorage.setItem(key, JSON.stringify({ deleted: {}, lists: [{ id: 'ftube-Bread', title: 'Bread', updatedAt: 1 }], entries: [] })), PLAYLISTS)
  await page.goto('/playlist?list=PL-demo')
  await main.getByRole('checkbox', { name: 'Select all shown videos' }).check()
  await main.getByRole('group', { name: 'Playlist selection' }).getByRole('button', { name: 'Add to playlist' }).click()
  await page.getByRole('dialog', { name: 'Add to playlist' }).getByRole('button', { name: 'Bread' }).click()
  await expect(page.getByText('Added 4 videos to Bread', { exact: true })).toBeVisible()
  await page.goto('/playlist?list=ftube-Bread')
  await expect.poll(() => titles(page), { timeout: 30_000 }).toEqual(['The river', 'City', 'River short', 'River'])
  expect((await calls(page)).adds).toEqual([])
})

test('a video saved a moment ago is on the FKN account before it signs out (APP-2013)', async ({ page }) => {
  const PLAYLISTS_FILE = 'playlists/v1/playlists.json.gz'
  await installMockPlayback(page)
  await signInToFkn(page, { [PLAYLISTS_FILE]: { file: 'one', lists: [], entries: [{ id: 'WL aaaaaaaaaaa', title: 'Bread', place: 1, updatedAt: 1 }], deleted: {} } })
  await page.goto('/playlist?list=WL')
  await expect.poll(() => titles(page), { timeout: 60_000 }).toEqual(['Bread'])
  await page.goto('/watch?v=dockvid0001')
  await page.locator('main button.watch-later').click({ timeout: 60_000 })
  await page.getByRole('banner').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Sign out of FKN' }).click()
  await expect(page.locator('main button.watch-later')).toHaveAttribute('aria-pressed', 'false', { timeout: 20_000 })
  const { entries } = await onAccount<{ entries: { id: string }[] }>(page, PLAYLISTS_FILE)
  expect(entries.map(({ id }) => id)).toEqual(['WL aaaaaaaaaaa', 'WL dockvid0001'])
})
