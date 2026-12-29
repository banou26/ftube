import type { Page } from '@playwright/test'

import { ROOM_NAME } from '../party-state'
import { installEngineHook } from './mock-engine'
import { installMockPartyRooms, readPartyRoomJoins } from './mock-party-rooms'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const search = (page: Page) => page.getByRole('combobox', { name: 'Search' })
const invite = `https://fkn.app/app/npm:@banou/ftube/party?v=prevvid0002#${'k'.repeat(43)}.npm:@banou/ftube/${ROOM_NAME}`

const paste = async (page: Page, text: string) => {
  await page.evaluate(text => navigator.clipboard.writeText(text), text)
  await search(page).press('ControlOrMeta+v')
}

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await hideFknNotice(page)
  await installMockPlayback(page)
})

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' })
})

test('a YouTube link pasted into the empty search opens its video, and the keys are the player\'s (APP-2014)', async ({ page }) => {
  await page.goto('/privacy')
  await search(page).click()
  await paste(page, 'https://youtu.be/dockvid0001?si=who&t=30')
  await expect(page).toHaveURL(/\/watch\?v=dockvid0001&t=30$/)
  await expect(page.locator('main h1')).toHaveText('First Search Video', { timeout: 60_000 })
  await expect(search(page)).toHaveValue('')
  await expect(search(page)).not.toBeFocused()
})

test('a link among other words is searched for, and one that was typed opens with Enter (APP-2014)', async ({ page }) => {
  await page.goto('/privacy')
  await search(page).fill('who made ')
  await search(page).press('End')
  await paste(page, 'https://youtu.be/dockvid0001')
  await expect(search(page)).toHaveValue('who made https://youtu.be/dockvid0001')
  await expect(page).toHaveURL(/\/privacy$/)
  await search(page).fill('youtube.com/@veritasium/videos')
  await search(page).press('Enter')
  await expect(page).toHaveURL(/\/@veritasium\/videos$/)
  await expect(search(page)).toHaveValue('')
})

test('on a phone the search closes over the page that a link opens (APP-2014)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/privacy')
  await page.getByRole('banner').getByRole('button', { name: 'Search', exact: true }).last().click()
  await expect(search(page)).toBeFocused()
  await paste(page, 'https://www.youtube.com/playlist?list=WL')
  await expect(page).toHaveURL(/\/playlist\?list=WL$/)
  await expect(search(page)).toBeHidden()
})

test('the link of a party joins it from whatever page the person is on', async ({ page }) => {
  await installMockPartyRooms(page)
  await page.goto('/privacy')
  await search(page).click()
  await paste(page, invite)
  await expect(page.getByRole('button', { name: /Hosting/ })).toBeVisible()
  expect(await readPartyRoomJoins(page)).toBe(1)
  await expect(page).toHaveURL(/\/privacy$/)
  await expect(search(page)).toHaveValue('')
})

test('a cut-off FKN party link offers its video without joining or searching for the invite', async ({ page }) => {
  await installMockPartyRooms(page)
  await page.goto('/privacy')
  await search(page).click()
  await paste(page, invite.slice(0, -1))
  await expect(search(page)).toHaveValue('')
  await expect(page).toHaveURL(/\/party\?v=prevvid0002$/)
  await expect(page.getByText('This invite link is invalid.')).toBeVisible()
  expect(await readPartyRoomJoins(page)).toBe(0)
  await page.getByRole('link', { name: 'Watch it now' }).click()
  await expect(page).toHaveURL(/\/watch\?v=prevvid0002$/)
  await expect(page.locator('main h1')).toHaveText('Second Preview Video')
})

test('a party link entered into Search stays out of suggestions even if its last digit is missing', async ({ page }) => {
  await installMockPartyRooms(page)
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => {
      if (method !== 'searchSuggestions') return next(...args)
      document.documentElement.dataset.asked = args[0] === 'cats' ? 'cats' : 'other'
      return [{ query: 'cats playing' }]
    },
  }))
  await page.goto('/privacy')
  await search(page).fill('cats')
  const suggestions = page.getByRole('listbox')
  await expect(suggestions).toBeVisible()
  await search(page).fill(invite.slice(0, -1))
  await expect(suggestions).toBeHidden()
  await search(page).press('Enter')
  await expect(page.locator('html')).toHaveAttribute('data-asked', 'cats')
  await expect(page.getByText('This invite link is invalid.')).toBeVisible()
})

test('a package link with no room scope cannot join a room on this website', async ({ page }) => {
  await installMockPartyRooms(page)
  await page.goto('/privacy')
  await search(page).click()
  await paste(page, `https://fkn.app/app/npm:@banou/ftube/party#${'k'.repeat(43)}.${ROOM_NAME}`)
  await expect(page.getByText('That invite link is invalid.')).toBeVisible()
  expect(await readPartyRoomJoins(page)).toBe(0)
  await expect(search(page)).toHaveValue('')
  await expect(page).toHaveURL(/\/privacy$/)
})
