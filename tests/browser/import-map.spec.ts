import { existsSync, readFileSync } from 'node:fs'

import { BUILD, startBuildServer } from './built-server'
import { expect, test } from './test'

/* Runs against the built app (`npm run build` first), since Vite's build.chunkImportMap only applies to production
   builds and never runs under the dev server. */

let origin = ''
let closeServer: (() => Promise<void>) | undefined

test.beforeAll(async () => {
  const started = await startBuildServer()
  origin = started.origin
  closeServer = started.close
})

test.afterAll(() => closeServer?.())

test('production build boots with the import map and navigates to lazy routes without errors', async ({ page }) => {
  const pageErrors: string[] = []
  const consoleErrors: string[] = []
  const assetResponses: { path: string, status: number }[] = []

  page.on('pageerror', error => pageErrors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('response', response => {
    const url = new URL(response.url())
    if (url.origin === origin && url.pathname.startsWith('/assets/')) {
      assetResponses.push({ path: url.pathname, status: response.status() })
    }
  })

  await page.goto(`${origin}/`)
  await expect(page.getByRole('combobox', { name: 'Search' })).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 60_000 })
  await page.evaluate(() => Object.assign(window, { sameDocument: true }))

  const importMapRaw = await page.locator('script[type="importmap"]').textContent()
  expect(importMapRaw).toBeTruthy()
  const imports = (JSON.parse(importMapRaw!) as { imports?: Record<string, string> }).imports ?? {}
  const remappedKeys = new Set(Object.entries(imports).filter(([key, target]) => key !== target).map(([key]) => key))
  expect(remappedKeys.size).toBeGreaterThan(20)

  // the app's list of its pages is in one of the files that the page starts with
  const started = await page.locator('script[type="module"][src^="/assets/"], link[rel="modulepreload"][href^="/assets/"]')
    .evaluateAll(files => files.map(file => file.getAttribute('src') ?? file.getAttribute('href')!))
  expect(started).toContainEqual(expect.stringMatching(/^\/assets\/app-/))
  const startCode = started.map(file => readFileSync(`${BUILD}${file.slice(1)}`, 'utf8')).join('\n')

  const routes = [
    { path: '/privacy', chunk: 'privacy', heading: 'Privacy' },
    { path: '/settings', chunk: 'settings', heading: 'Settings' },
    { path: '/party', chunk: 'party', heading: 'Watch together' },
  ] as const

  const routeMappings = routes.map(({ chunk }) => {
    const entry = Object.entries(imports).find(([, target]) => new RegExp(`^/assets/${chunk}-[\\w-]{8}\\.js$`).test(target))
    expect(entry, `missing import map entry for ${chunk}`).toBeDefined()
    const [stableKey, hashedTarget] = entry!
    expect(stableKey).not.toBe(hashedTarget)
    // the stable key does not exist on disk, so importing it can only succeed through the browser's import map
    expect(existsSync(`${BUILD}${stableKey.slice(1)}`)).toBe(false)
    expect(existsSync(`${BUILD}${hashedTarget.slice(1)}`)).toBe(true)
    expect(startCode).toContain(`./${stableKey.slice('/assets/'.length)}`)
    return { stableKey, hashedTarget }
  })

  for (const { path, heading } of routes) {
    await page.evaluate((nextPath) => {
      history.pushState(null, '', nextPath)
      dispatchEvent(new PopStateEvent('popstate'))
    }, path)
    await expect(page.getByRole('heading', { name: heading, level: 1, exact: true })).toBeVisible({ timeout: 30_000 })
    expect(await page.evaluate(() => 'sameDocument' in window), 'the page reloaded').toBe(true)
  }

  const loadedPaths = new Set(assetResponses.filter(({ status }) => status === 200).map(({ path }) => path))
  for (const { hashedTarget } of routeMappings) {
    expect(loadedPaths.has(hashedTarget), `${hashedTarget} was not fetched with HTTP 200`).toBe(true)
  }
  expect(assetResponses.filter(({ path }) => remappedKeys.has(path))).toEqual([])
  expect(assetResponses.filter(({ status }) => status !== 200)).toEqual([])
  expect(pageErrors).toEqual([])
  expect(consoleErrors).toEqual([])
})

test('embed route boots the in-process local engine and lazy embed chunk with zero 404 assets or console errors', async ({ page }) => {
  const pageErrors: string[] = []
  const consoleErrors: string[] = []
  const assetResponses: { path: string, status: number }[] = []

  page.on('pageerror', error => pageErrors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('response', response => {
    const url = new URL(response.url())
    if (url.origin === origin && url.pathname.startsWith('/assets/')) {
      assetResponses.push({ path: url.pathname, status: response.status() })
    }
  })

  await page.goto(`${origin}/embed/dQw4w9WgXcQ`)
  await expect(page.locator('.embed-frame')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 60_000 })

  const importMapRaw = await page.locator('script[type="importmap"]').textContent()
  expect(importMapRaw).toBeTruthy()
  const imports = (JSON.parse(importMapRaw!) as { imports?: Record<string, string> }).imports ?? {}
  const remappedKeys = new Set(Object.entries(imports).filter(([key, target]) => key !== target).map(([key]) => key))

  const loadedPaths = new Set(assetResponses.filter(({ status }) => status === 200).map(({ path }) => path))
  const embedTarget = Object.values(imports).find(target => /^\/assets\/embed-[\w-]{8}\.js$/.test(target))
  const frameTarget = Object.values(imports).find(target => /^\/assets\/frame-[\w-]{8}\.js$/.test(target))
  const localPreload = await page.locator('link[rel="modulepreload"][href^="/assets/local-"]').getAttribute('href')
  expect(embedTarget).toBeDefined()
  expect(frameTarget).toBeDefined()
  expect(localPreload).toMatch(/^\/assets\/local-[\w-]{8}\.js$/)
  expect(loadedPaths.has(localPreload!), `${localPreload} was not fetched with HTTP 200`).toBe(true)
  expect(loadedPaths.has(embedTarget!), `${embedTarget} was not fetched with HTTP 200`).toBe(true)
  expect(loadedPaths.has(frameTarget!), `${frameTarget} was not fetched with HTTP 200`).toBe(true)

  expect(assetResponses.filter(({ path }) => remappedKeys.has(path))).toEqual([])
  expect(assetResponses.filter(({ status }) => status !== 200)).toEqual([])
  expect(pageErrors).toEqual([])
  expect(consoleErrors).toEqual([])
})

test('an embed on another page starts with a tenth of the app\'s files, and has all it needs to play once somebody wants it (APP-2445)', async ({ page }) => {
  const problems: string[] = []
  const files: { path: string, status: number }[] = []
  page.on('pageerror', error => problems.push(error.message))
  page.on('console', message => { if (message.type() === 'error') problems.push(message.text()) })
  page.on('response', (response) => {
    const { origin: from, pathname: path } = new URL(response.url())
    if (from === origin && path.startsWith('/assets/')) files.push({ path, status: response.status() })
  })
  await page.route(`${origin}/host`, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><iframe src="/embed/dQw4w9WgXcQ" width="640" height="360"></iframe>' }))
  // no answer of YouTube's, for which an embed waits 4 s, so that no refusal of this machine starts the engine
  await page.route('https://www.youtube.com/**', () => {})
  await page.goto(`${origin}/host`, { waitUntil: 'commit' })
  const embed = page.frameLocator('iframe')
  await expect(embed.getByRole('button', { name: 'Play' })).toBeVisible()
  await page.waitForTimeout(1_000)
  expect(files.length).toBeLessThan(20)

  await page.locator('iframe').hover()
  await expect(embed.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 60_000 })
  const listed = await embed.locator('#route-preload').evaluate(list => (JSON.parse(list.textContent!) as { embed: string[] }).embed)
  await expect.poll(() => listed.filter(path => !files.some(file => file.path === path))).toEqual([])
  expect(files.filter(({ status }) => status !== 200)).toEqual([])
  expect(problems).toEqual([])
})
