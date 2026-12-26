import { startBuildServer } from './built-server'
import { expect, test } from './test'

/* On the built app (`npm run build` first): only there does the page start with files of its own code. */

let origin = ''
let closeServer: (() => Promise<void>) | undefined

test.beforeAll(async () => {
  const started = await startBuildServer()
  origin = started.origin
  closeServer = started.close
})

test.afterAll(() => closeServer?.())

// one of the files that the app's first file imports
const FILE = /\/assets\/hooks-[\w-]+\.js$/

test('an older browser says what it needs even when the app cannot start', async ({ page }) => {
  await page.addInitScript(() => { Reflect.deleteProperty(Promise, 'withResolvers') })
  await page.goto(`${origin}/feed/history`)
  const message = page.getByRole('alert')
  await expect(message).toHaveText('FTube needs a newer browser.')
  await expect(message).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Reload' })).toHaveCount(0)
})

test('a page one of whose first files does not arrive loads again by itself', async ({ page }) => {
  let back = false
  await page.route(FILE, (route) => {
    // Chromium asks for it twice by itself, for the preload and for the import
    back ||= route.request().resourceType() === 'fetch'
    return back ? route.fallback() : route.abort('connectionreset')
  })
  await page.goto(`${origin}/feed/history`)
  await expect(page.getByRole('heading', { name: 'Watch history', level: 1 })).toBeVisible()
})

test('and says so where that fails too, with a button, and loads once the connection is back', async ({ page }) => {
  await page.route(FILE, route => route.abort('connectionreset'))
  await page.goto(`${origin}/feed/history`)
  await expect(page.getByRole('alert')).toHaveText("FTube didn't load.Reload")
  await Promise.all([page.waitForEvent('framenavigated'), page.getByRole('button', { name: 'Reload' }).click()])
  await expect(page.getByRole('alert')).toBeVisible()
  await page.unroute(FILE)
  await expect(page.getByRole('heading', { name: 'Watch history', level: 1 })).toBeVisible()
})

test('and loads by itself once a new version of FTube is all there', async ({ page }) => {
  let missing = true
  await page.route(FILE, route => missing ? route.fulfill({ status: 404, headers: { 'cache-control': 'no-store' } }) : route.fallback())
  await page.goto(`${origin}/feed/history`)
  await expect(page.getByRole('alert')).toHaveText("FTube didn't load.Reload")
  missing = false
  await expect(page.getByRole('heading', { name: 'Watch history', level: 1 })).toBeVisible()
})

test('but not where the browser keeps one of its files away', async ({ page }) => {
  await page.route(FILE, route => route.request().resourceType() === 'fetch' ? route.fallback() : route.abort('blockedbyclient'))
  await page.goto(`${origin}/feed/history`)
  await expect(page.getByRole('alert')).toBeVisible()
  let loads = 0
  page.on('framenavigated', () => { loads += 1 })
  await page.waitForTimeout(4_000)
  expect(loads).toBe(0)
})
