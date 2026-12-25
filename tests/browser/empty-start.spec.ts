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
  await page.evaluate(() => { dispatchEvent(new Event('online')) })
  await expect(page.getByRole('heading', { name: 'Watch history', level: 1 })).toBeVisible()
})
