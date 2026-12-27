import type { Page } from '@playwright/test'

import { installMockPartyRooms } from './mock-party-rooms'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const search = (page: Page) => page.getByRole('combobox', { name: 'Search' })

const paste = async (page: Page, text: string) => {
  await page.evaluate(text => navigator.clipboard.writeText(text), text)
  await search(page).press('ControlOrMeta+v')
}

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await hideFknNotice(page)
  await installMockPlayback(page)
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
  await paste(page, `https://fkn.app/app/npm:@banou/ftube/party#${'k'.repeat(43)}.npm:@banou/ftube/room-1`)
  await expect(page.getByRole('button', { name: /Hosting/ })).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { __mockPartyRoomJoins?: number }).__mockPartyRoomJoins)).toBe(1)
  await expect(page).toHaveURL(/\/privacy$/)
  await expect(search(page)).toHaveValue('')
})
