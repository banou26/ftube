import type { Locator, Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

declare global {
  interface Window {
    __canvas?: { reads: string[], videoFrames: number }
  }
}

/**
 * Every way for a page to get at the pixels of a canvas, and the frames of a video it draws. LibreWolf and Mullvad Browser
 * ask "Allow ... to use your HTML5 canvas image data?" when one happens at a press (2026-12-26).
 */
const watchCanvases = (page: Page) => page.addInitScript(() => {
  const seen = window.__canvas = { reads: [] as string[], videoFrames: 0 }
  const watch = (type: { prototype: object } | undefined, names: string[], onCall: (name: string, args: unknown[]) => void) => {
    for (const name of names) {
      const method = type && Object.getOwnPropertyDescriptor(type.prototype, name)?.value as ((...args: unknown[]) => unknown) | undefined
      if (!method) continue
      Object.defineProperty(type.prototype, name, {
        configurable: true,
        writable: true,
        value(...args: unknown[]) {
          onCall(name, args)
          return method.apply(this, args)
        },
      })
    }
  }
  const read = (name: string) => { seen.reads.push(name) }
  watch(window.CanvasRenderingContext2D, ['getImageData'], read)
  watch(window.OffscreenCanvasRenderingContext2D, ['getImageData'], read)
  watch(window.HTMLCanvasElement, ['toDataURL', 'toBlob'], read)
  watch(window.OffscreenCanvas, ['convertToBlob'], read)
  watch(window.WebGLRenderingContext, ['readPixels'], read)
  watch(window.WebGL2RenderingContext, ['readPixels'], read)
  watch(window.CanvasRenderingContext2D, ['drawImage'], (_, [picture]) => { if (picture instanceof HTMLVideoElement) seen.videoFrames += 1 })
})

const reads = (page: Page) => page.evaluate(() => window.__canvas!.reads)
const videoFrames = (page: Page) => page.evaluate(() => window.__canvas!.videoFrames)

const THUMBNAIL = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#2563eb"/></svg>')}`

test('a visit from the front page to a second video reads no canvas back, with the glow and the colors of the cards on', async ({ page }) => {
  test.setTimeout(180_000)
  await hideFknNotice(page)
  await watchCanvases(page)
  await installMockPlayback(page, { picture: '#e0a030' })
  await installEngineHook(page, thumbnail => ({
    call: ({ method, args, next }) => method === 'home'
      ? {
          items: [{ id: 'dockvid0001', title: 'First video', thumbnail, badges: [], channel: { id: 'UCyyyyyyyyyyyyyyyyyyyyyy', name: 'Channel One' } }],
          shorts: [], playlists: [], newsShelves: [], chips: [],
        }
      : next(...args),
  }), THUMBNAIL)
  await page.goto('/')

  /** Points at a card, opens its video, and has the glow follow it for a while. */
  const watch = async (card: Locator) => {
    await expect(card).toBeVisible({ timeout: 60_000 })
    await card.hover()
    await page.waitForTimeout(500)
    const [url, before] = [page.url(), await videoFrames(page)]
    await card.locator('h3 a').click()
    await expect(page).not.toHaveURL(url)
    await expect(page.locator('[data-ambient-glow]')).toHaveAttribute('data-active', 'true')
    await expect.poll(() => videoFrames(page)).toBeGreaterThan(before)
    await page.waitForTimeout(1_000)
    expect(await reads(page)).toEqual([])
  }
  await watch(page.getByRole('main').locator('article').first())
  await page.locator('.about > .collapsed').hover()
  await watch(page.locator('aside.secondary article').first())
})

test('Settings reads no canvas back for its previews of the glow', async ({ page }) => {
  await hideFknNotice(page)
  await watchCanvases(page)
  await page.goto('/settings?section=playback')
  const main = page.getByRole('main')
  await expect(main.locator('[data-ambient-preview="true"]')).toBeVisible({ timeout: 60_000 })
  await main.getByRole('combobox', { name: 'Filling mode', exact: true }).selectOption('average')
  await main.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Appearance', exact: true }).click()
  await page.locator('#custom-appearance').getByRole('tab', { name: 'Watch', exact: true }).click()
  await expect(page.locator('#custom-appearance canvas').first()).toBeAttached()
  expect(await reads(page)).toEqual([])
})

test('an app icon of one\'s own is read off a canvas only in a browser that installs the app', async ({ page, browserName }) => {
  await hideFknNotice(page)
  await watchCanvases(page)
  await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({ appIcon: 'dark' })))
  await page.goto('/privacy')
  const touchIcon = page.locator('link[rel="apple-touch-icon"]')
  const icons = () => page.evaluate(async () => {
    const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!.href
    const { icons } = await fetch(manifest).then(r => r.json()) as { icons: { type: string }[] }
    return icons.map(({ type }) => type)
  })
  if (browserName === 'chromium') {
    await expect.poll(icons).toEqual(['image/png', 'image/png', 'image/png', 'image/svg+xml'])
    await expect(touchIcon).toHaveAttribute('href', /^data:image\/png/)
    return
  }
  await page.waitForTimeout(500)
  expect(await icons()).toEqual(['image/svg+xml', 'image/svg+xml'])
  await expect(touchIcon).toHaveAttribute('href', /^data:image\/svg/)
  expect(await reads(page)).toEqual([])
})

test('an iPhone gets a picture of it for its Home Screen, where no drawing would show before iOS 26', async ({ page }) => {
  await hideFknNotice(page)
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({ appIcon: 'dark' }))
    Reflect.deleteProperty(window, 'onbeforeinstallprompt')
    Object.defineProperty(Navigator.prototype, 'standalone', { get: () => false })
  })
  await page.goto('/privacy')
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', /^data:image\/png/)
})
