import type { Page } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

/** The width of the still each card loads. */
const loadCards = async (page: Page) => {
  await hideFknNotice(page)
  const loaded: Record<string, number[]> = {}
  await page.route('**/still-*.png', (route) => {
    const [, name, width] = /still-(.+)-(\d+)\.png$/.exec(new URL(route.request().url()).pathname)!
    ;(loaded[name!] ??= []).push(Number(width))
    return route.fulfill({ contentType: 'image/png', body: PIXEL })
  })
  await page.setViewportSize({ width: 1280, height: 1600 })
  await page.goto('/privacy')
  await page.evaluate(async (path) => {
    const { mountThumbnailSizeHarness } = await import(path) as typeof import('./fixtures/thumbnail-size-harness')
    mountThumbnailSizeHarness()
  }, '/tests/browser/fixtures/thumbnail-size-harness.tsx')
  const frames = page.locator('#thumbnail-size-harness .thumb')
  await expect(frames).toHaveCount(4)
  await expect.poll(() => Object.keys(loaded).length).toBe(4)
  // the browser sizes a measured picture as 300 by 150 px unless its slot says otherwise
  for (const frame of await frames.all()) {
    const [slot, still] = [await frame.boundingBox(), await frame.locator('img').first().boundingBox()]
    expect([Math.round(still!.width), Math.round(still!.height)]).toEqual([Math.round(slot!.width), Math.round(slot!.height)])
  }
  return loaded
}

test('a card loads the still that fits its slot, and a Short cropped into a tall frame the large one', async ({ page }) => {
  expect(await loadCards(page)).toEqual({ shelf: [360], grid: [720], 'list-short': [720], tile: [720] })
})

test.describe('on a screen with two pixels per point', () => {
  test.use({ deviceScaleFactor: 2 })

  test('every card in these slots needs the large still', async ({ page }) => {
    expect(await loadCards(page)).toEqual({ shelf: [720], grid: [720], 'list-short': [720], tile: [720] })
  })
})
