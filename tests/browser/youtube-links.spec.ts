import type { Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, test } from './test'

type HostState = 'off' | 'enabled' | 'denied' | 'revoked' | 'unavailable'
type MockMode = 'unavailable' | 'ok' | 'granted' | 'partial' | 'denied' | 'dismissed' | 'changed'

const HOSTS = ['www.youtube.com', 'm.youtube.com'] as const
const DESTINATION = 'https://ftube.fkn.app'
const REASON = 'Open YouTube links in FTube'

type BridgeControl = {
  calls: { action: string, input?: unknown, userActivation?: boolean }[]
  setMode: (mode: MockMode) => void
  setOriginalStatus: (status: 'opening' | 'no-original' | 'gesture-required' | 'unavailable') => void
  setHosts: (map: Record<string, HostState>) => void
  emitChanged: () => void
  getState: () => Record<string, HostState>
}

const installUrlHandlerBridge = async (
  page: Page,
  initial: {
    abi?: number
    ops?: string
    hosts?: Partial<Record<typeof HOSTS[number], HostState>>
    mode?: MockMode
    originalStatus?: 'opening' | 'no-original' | 'gesture-required' | 'unavailable'
    destination?: string
  } = {},
) => {
  await page.addInitScript((config) => {
    const applyAttrs = () => {
      document.documentElement.dataset.fknExtension = 'true'
      document.documentElement.dataset.fknExtensionAbi = String(config.abi)
      if (config.ops !== undefined) document.documentElement.dataset.fknExtensionOps = config.ops
    }
    if (document.documentElement) applyAttrs()
    else {
      new MutationObserver((_, observer) => {
        if (!document.documentElement) return
        applyAttrs()
        observer.disconnect()
      }).observe(document, { childList: true })
    }

    const hostMap: Record<string, HostState> = {
      'www.youtube.com': 'off',
      'm.youtube.com': 'off',
      ...config.hosts,
    }
    const calls: BridgeControl['calls'] = []
    const subscribers = new Set<MessagePort>()
    let mode: MockMode = config.mode ?? 'granted'
    let originalStatus: 'opening' | 'no-original' | 'gesture-required' | 'unavailable' = config.originalStatus ?? 'no-original'
    // of every choice, until the page asks for another
    let destination = config.destination

    const snapshot = (hosts: readonly string[]) => hosts.map(host => ({
      host,
      state: hostMap[host] ?? 'off',
      ...(hostMap[host] === 'enabled' ? { destination } : {}),
    }))

    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source !== window || event.origin !== location.origin) return
      const data = event.data as { channel?: string, command?: { action: string, input?: { hosts?: string[], destination?: string } } } | null
      if (!data || data.channel !== 'fkn-url-handlers-v1' || event.ports.length !== 1) return
      const port = event.ports[0]!
      const command = data.command
      if (!command) return
      if (command.action === 'subscribe') {
        subscribers.add(port)
        port.onmessage = () => subscribers.delete(port)
        port.start()
        return
      }
      calls.push({
        action: command.action,
        input: command.input,
        userActivation: navigator.userActivation?.isActive ?? false,
      })
      const requested = command.input?.hosts ?? []
      if (command.action === 'get') {
        port.postMessage({ status: 'ok', hosts: snapshot(requested) })
        port.close()
        return
      }
      if (command.action === 'openOriginalOnce') {
        port.postMessage({ status: originalStatus })
        port.close()
        return
      }
      if (command.action === 'remove') {
        for (const host of requested) hostMap[host] = 'off'
        port.postMessage({ status: 'ok', hosts: snapshot(requested) })
        port.close()
        for (const sub of subscribers) sub.postMessage('changed')
        return
      }
      if (command.action === 'request') {
        if (mode === 'granted' || mode === 'partial') destination = command.input!.destination!
        if (mode === 'dismissed' || mode === 'changed' || mode === 'unavailable') {
          port.postMessage({ status: mode, hosts: [] })
          port.close()
          return
        }
        if (mode === 'denied') {
          for (const host of requested) if (hostMap[host] !== 'enabled') hostMap[host] = 'denied'
          port.postMessage({
            status: 'denied',
            hosts: requested.map(host => ({
              host,
              state: hostMap[host] ?? 'denied',
              decision: 'denied',
              ...(hostMap[host] === 'enabled' ? { destination } : {}),
            })),
          })
          port.close()
          return
        }
        if (mode === 'partial') {
          const allowed = requested.slice(0, 1)
          for (const host of requested) {
            if (allowed.includes(host)) hostMap[host] = 'enabled'
            else if (hostMap[host] !== 'enabled') hostMap[host] = 'denied'
          }
          port.postMessage({
            status: 'partial',
            hosts: requested.map(host => ({
              host,
              state: hostMap[host] ?? 'off',
              decision: allowed.includes(host) ? 'allowed' : 'denied',
              ...(hostMap[host] === 'enabled' ? { destination } : {}),
            })),
          })
          port.close()
          for (const sub of subscribers) sub.postMessage('changed')
          return
        }
        for (const host of requested) hostMap[host] = 'enabled'
        port.postMessage({
          status: 'granted',
          hosts: requested.map(host => ({
            host,
            state: 'enabled',
            decision: 'allowed',
            destination,
          })),
        })
        port.close()
        for (const sub of subscribers) sub.postMessage('changed')
      }
    })

    ;(window as unknown as { __urlHandlerBridge: BridgeControl }).__urlHandlerBridge = {
      calls,
      setMode: (next) => { mode = next },
      setOriginalStatus: (next) => { originalStatus = next },
      setHosts: (map) => { Object.assign(hostMap, map) },
      emitChanged: () => {
        for (const sub of subscribers) sub.postMessage('changed')
      },
      getState: () => ({ ...hostMap }),
    }
  }, {
    abi: initial.abi ?? 9,
    ops: initial.ops ?? 'urlHandlers',
    hosts: initial.hosts ?? {},
    mode: initial.mode ?? 'granted',
    originalStatus: initial.originalStatus ?? 'no-original',
    destination: initial.destination ?? DESTINATION,
  })
}

const changeSites = (page: Page, hosts: Partial<Record<typeof HOSTS[number], HostState>>) =>
  page.evaluate(next => {
    const bridge = (window as unknown as { __urlHandlerBridge: BridgeControl }).__urlHandlerBridge
    bridge.setHosts(next)
    bridge.emitChanged()
  }, hosts)

const blockExternal = async (page: Page) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
}

test('stays off by default without prompting and explains context only after clicking Enable', async ({ page }) => {
  await blockExternal(page)
  await page.goto('/settings?section=extension')
  const row = page.locator('[data-setting-row="open-youtube-links"]')
  await expect(row).toBeVisible({ timeout: 20_000 })
  await expect(row.locator('[data-youtube-links-status]')).toHaveAttribute('data-youtube-links-status', 'off')
  await expect(page.locator('[data-youtube-links-feedback]')).toHaveCount(0)

  await row.getByRole('button', { name: 'Enable', exact: true }).click()
  const feedback = page.locator('[data-youtube-links-feedback]')
  await expect(feedback).toBeVisible()
  await expect(feedback).toContainText('ftube.fkn.app')
  await expect(feedback.getByRole('link', { name: 'Open ftube.fkn.app' })).toHaveAttribute(
    'href',
    'https://ftube.fkn.app/settings?section=extension&setting=open-youtube-links',
  )
})

test('manages partial, granted, dismissed, changed, per-host, external revocation, and keeps grants out of localStorage', async ({ page }) => {
  await blockExternal(page)
  await installUrlHandlerBridge(page, { mode: 'partial' })
  await page.goto('/settings?section=extension')

  const row = page.locator('[data-setting-row="open-youtube-links"]')
  await expect(row.locator('[data-youtube-links-status]')).toHaveText('Off. Browser-only; not synced with FKN.', { timeout: 20_000 })

  // First click: partial enable (only www.youtube.com allowed)
  await row.getByRole('button', { name: 'Enable', exact: true }).click()
  await expect(row.locator('[data-youtube-links-status]')).toHaveAttribute('data-youtube-links-status', 'partial')
  await expect(row.locator('[data-youtube-links-status]')).toContainText('1 of 2 sites')
  await expect(page.locator('[data-youtube-link-host="www.youtube.com"]')).toHaveAttribute('data-youtube-link-state', 'enabled')
  await expect(page.locator('[data-youtube-link-host="m.youtube.com"]')).toHaveAttribute('data-youtube-link-state', 'denied')

  const firstCalls = await page.evaluate(() => (window as unknown as { __urlHandlerBridge: BridgeControl }).__urlHandlerBridge.calls)
  const req = firstCalls.find(c => c.action === 'request')!
  expect(req.userActivation).toBe(true)
  expect(req.input).toEqual({ hosts: [...HOSTS], destination: DESTINATION, reason: REASON })

  // Dismiss leaves prior choice intact
  await page.evaluate(() => (window as unknown as { __urlHandlerBridge: BridgeControl }).__urlHandlerBridge.setMode('dismissed'))
  await row.getByRole('button', { name: 'Enable all', exact: true }).click()
  await expect(page.locator('[data-youtube-links-feedback]')).toContainText('No changes made.')
  await expect(page.locator('[data-youtube-link-host="www.youtube.com"]')).toHaveAttribute('data-youtube-link-state', 'enabled')

  // Changed refreshes from extension state
  await page.evaluate(() => (window as unknown as { __urlHandlerBridge: BridgeControl }).__urlHandlerBridge.setMode('changed'))
  await row.getByRole('button', { name: 'Enable all', exact: true }).click()
  await expect(page.locator('[data-youtube-links-feedback]')).toContainText('Status refreshed.')

  // Enable all remaining hosts
  await page.evaluate(() => (window as unknown as { __urlHandlerBridge: BridgeControl }).__urlHandlerBridge.setMode('granted'))
  await row.getByRole('button', { name: 'Enable all', exact: true }).click()
  await expect(row.locator('[data-youtube-links-status]')).toHaveAttribute('data-youtube-links-status', 'enabled')
  await expect(row.locator('[data-youtube-links-status]')).toHaveText('Enabled. Browser-only.')

  if (process.env.SAVE_APP_1648_SHOTS === '1') {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.screenshot({ path: '/tmp/app-1648-settings-light.png', fullPage: false })
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark'
    })
    await page.screenshot({ path: '/tmp/app-1648-settings-dark.png', fullPage: false })
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light'
    })
  }

  await changeSites(page, { 'm.youtube.com': 'revoked' })
  await expect(page.locator('[data-youtube-link-host="m.youtube.com"]')).toHaveAttribute('data-youtube-link-state', 'revoked')
  await expect(row.locator('[data-youtube-links-status]')).toContainText('1 of 2 sites')

  // Per-host Enable and Turn off
  await page.getByRole('button', { name: 'Enable m.youtube.com', exact: true }).click()
  await expect(row.locator('[data-youtube-links-status]')).toHaveAttribute('data-youtube-links-status', 'enabled')
  await page.getByRole('button', { name: 'Turn off www.youtube.com', exact: true }).click()
  await expect(page.locator('[data-youtube-link-host="www.youtube.com"]')).toHaveAttribute('data-youtube-link-state', 'off')
  await expect(row.locator('[data-youtube-links-status]')).toContainText('1 of 2 sites')

  // Bulk Turn off, which also takes back the site that an earlier FTube asked for
  await row.getByRole('button', { name: 'Turn off', exact: true }).click()
  await expect(row.locator('[data-youtube-links-status]')).toHaveAttribute('data-youtube-links-status', 'off')
  const lastRemoval = await page.evaluate(() => (window as unknown as { __urlHandlerBridge: BridgeControl }).__urlHandlerBridge.calls.findLast(call => call.action === 'remove'))
  expect(lastRemoval!.input).toEqual({ hosts: ['youtube.com', ...HOSTS] })

  // Nothing persisted to FTube settings store
  const stored = await page.evaluate(() => localStorage.getItem('yt-client:settings') ?? '')
  expect(stored).not.toMatch(/urlhandler|linkhandler|openyoutube|youtube\.com/i)
})

test('a choice that still opens the old address shows as one to update, and a press renews it', async ({ page }) => {
  await blockExternal(page)
  await installUrlHandlerBridge(page, { hosts: { 'www.youtube.com': 'enabled' }, destination: 'https://youtube.fkn.app' })
  await page.goto('/settings?section=extension')
  const row = page.locator('[data-setting-row="open-youtube-links"]')
  const status = row.locator('[data-youtube-links-status]')
  await expect(status).toHaveText('YouTube links open youtube.fkn.app, the old address.', { timeout: 20_000 })
  await expect(page.locator('[data-youtube-link-host="www.youtube.com"]')).toHaveAttribute('data-youtube-link-state', 'old')
  await expect(row.getByRole('button', { name: 'Turn off', exact: true })).toBeVisible()

  await row.getByRole('button', { name: 'Update', exact: true }).click()
  await expect(page.locator('[data-youtube-link-host="www.youtube.com"]')).toHaveAttribute('data-youtube-link-state', 'enabled')
  await expect(status).toContainText('1 of 2 sites')
  const asked = await page.evaluate(() => (window as unknown as { __urlHandlerBridge: BridgeControl }).__urlHandlerBridge.calls.filter(call => call.action === 'request'))
  expect(asked).toEqual([{ action: 'request', input: { hosts: ['www.youtube.com'], destination: DESTINATION, reason: REASON }, userActivation: true }])
})

test('whoever a YouTube link brings over the old address can have their links open here with one press', async ({ page }) => {
  await blockExternal(page)
  await installUrlHandlerBridge(page, { hosts: { 'www.youtube.com': 'enabled' }, destination: 'https://youtube.fkn.app' })
  const update = page.getByRole('button', { name: 'Update', exact: true })
  await page.goto('/privacy', { referer: 'https://www.google.com/' })
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 60_000 })
  await expect(update).toHaveCount(0)

  await page.goto('/privacy', { referer: 'https://youtube.fkn.app/' })
  await expect(page.getByText('YouTube links open FTube\'s old address')).toBeVisible({ timeout: 60_000 })
  await update.click()
  await expect(page.getByText('YouTube links now open in FTube.')).toBeVisible()
  const asked = await page.evaluate(() => (window as unknown as { __urlHandlerBridge: BridgeControl }).__urlHandlerBridge.calls.filter(call => call.action === 'request'))
  expect(asked).toEqual([{ action: 'request', input: { hosts: ['www.youtube.com'], destination: DESTINATION, reason: REASON }, userActivation: true }])
})

test('preserves YouTube routes, encoded query, duplicate params, lc, start, and fragment', async ({ page }) => {
  await blockExternal(page)

  // /watch keeps full query including duplicate t, lc, and hash
  await page.goto('/watch?v=dQw4w9WgXcQ&list=PL1&index=2&t=90&t=92&lc=UgxTest#chapter')
  await expect.poll(() => page.evaluate(() => location.pathname + location.search + location.hash))
    .toBe('/watch?v=dQw4w9WgXcQ&list=PL1&index=2&t=90&t=92&lc=UgxTest#chapter')

  // /v/:id and /live/:id preserve list, index, t, lc, and hash
  await page.goto('/v/dQw4w9WgXcQ?list=PL1&index=2&t=30&lc=Ugx1#chapter')
  await expect.poll(() => page.evaluate(() => location.pathname + location.search + location.hash))
    .toBe('/watch?v=dQw4w9WgXcQ&list=PL1&index=2&t=30&lc=Ugx1#chapter')

  await page.goto('/live/dQw4w9WgXcQ?t=30#live')
  await expect.poll(() => page.evaluate(() => location.pathname + location.search + location.hash))
    .toBe('/watch?v=dQw4w9WgXcQ&t=30#live')

  // /shorts/:id keeps query and fragment on mount
  await page.goto('/shorts/abc12345678?t=12&si=share#s')
  await expect.poll(() => page.evaluate(() => location.pathname + location.search + location.hash))
    .toBe('/shorts/abc12345678?t=12&si=share#s')

  // /results keeps encoded query, duplicate params, and fragment
  await page.goto('/results?search_query=lofi%20beats&sp=EgIQAQ%253D%253D&x=1&x=2#top')
  await expect.poll(() => page.evaluate(() => location.pathname + location.search + location.hash))
    .toBe('/results?search_query=lofi%20beats&sp=EgIQAQ%253D%253D&x=1&x=2#top')

  // /feed/library redirects to /feed/you
  await page.goto('/feed/library?x=1#lib')
  await expect.poll(() => page.evaluate(() => location.pathname + location.search + location.hash))
    .toBe('/feed/you?x=1#lib')
})

test('an unavailable video offers Home without Open original once', async ({ page }) => {
  await page.route('https://**', route => route.abort())
  await installUrlHandlerBridge(page)
  await installMockPlayback(page)
  const reason = 'This video is no longer available'
  await installEngineHook(page, unavailableText => ({
    call: async ({ method, args, next }) =>
      method === 'watch' ? { ...await next(...args) as object, unavailableText } : next(...args),
  }), reason)
  await page.goto('/watch?v=aaaaaaaaaaa')
  await expect(page.getByRole('heading', { name: reason })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('link', { name: 'GO TO HOME' })).toHaveAttribute('href', '/')
  await expect(page.getByRole('button', { name: 'Open original once' })).toHaveCount(0)
})

for (const path of ['/clip/UgkxGone', '/watch_videos?video_ids=dockvid0001,prevvid0002']) {
  test(`a missing playback page at ${path} has no Open original once on its 404`, async ({ page }) => {
    await page.route('https://**', route => route.abort())
    await installUrlHandlerBridge(page)
    if (path.startsWith('/clip/')) await installMockPlayback(page)
    await page.goto(path)
    await expect(page.getByRole('main').locator('p')).toHaveCount(2, { timeout: 20_000 })
    await expect(page.getByRole('button', { name: 'Open original once' })).toHaveCount(0)
  })
}

test('failed channel live pages offer Try again without Open original once', async ({ page }) => {
  await page.route('https://**', route => route.abort())
  await installUrlHandlerBridge(page)
  await page.route('**/src/routes/channel-live.tsx*', route => route.abort())
  for (const path of ['/@example/live', '/channel/UCexample/live', '/c/example/live', '/user/example/live']) {
    await page.goto(path)
    const alert = page.getByRole('alert')
    await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 30_000 })
    await expect(alert.getByRole('button', { name: 'Open original once' })).toHaveCount(0)
  }
})

test('a failed /hashtag/live page still offers Open original once', async ({ page }) => {
  await page.route('https://**', route => route.abort())
  await installUrlHandlerBridge(page)
  await page.route('**/src/routes/hashtag.tsx*', route => route.abort())
  await page.goto('/hashtag/live')
  const alert = page.getByRole('alert')
  await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 30_000 })
  await expect(alert.getByRole('button', { name: 'Open original once' })).toBeVisible()
})

test('an ordinary 404 still offers Open original once while a video plays in the miniplayer', async ({ page }) => {
  await page.route('https://**', route => route.abort())
  await installUrlHandlerBridge(page)
  await installMockPlayback(page)
  await page.goto('/watch?v=dockvid0001')
  const video = page.locator('main video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(0)
  await page.evaluate(() => history.pushState(null, '', '/nope-page-xyz'))
  const mini = page.getByRole('complementary', { name: 'Miniplayer' })
  await expect(mini).toBeVisible({ timeout: 30_000 })
  await expect(mini.locator('video')).toHaveJSProperty('paused', false)
  await expect(page.getByRole('main').getByRole('button', { name: 'Open original once' })).toBeVisible()
})

test('a failed clip lookup offers Try again without Open original once', async ({ page }) => {
  await page.route('https://**', route => route.abort())
  await installUrlHandlerBridge(page)
  await installMockPlayback(page)
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => {
      if (method === 'clip') throw new Error('Cannot load clip')
      return next(...args)
    },
  }))
  await page.goto('/clip/UgkxFail')
  const alert = page.getByRole('alert')
  await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 20_000 })
  await expect(alert.getByRole('button', { name: 'Open original once' })).toHaveCount(0)
})

test('offers Open original once on 404 only when ABI 9 urlHandlers is supported without altering the two paragraphs', async ({ page }) => {
  await blockExternal(page)
  await page.goto('/nope-page-xyz')
  await expect(page.getByRole('main').locator('p')).toHaveCount(2, { timeout: 20_000 })
  await expect(page.getByRole('button', { name: 'Open original once' })).toHaveCount(0)

  await installUrlHandlerBridge(page, { originalStatus: 'no-original' })
  await page.goto('/nope-page-xyz')
  const main = page.getByRole('main')
  await expect(main.locator('p')).toHaveCount(2, { timeout: 20_000 })
  const recovery = main.getByRole('button', { name: 'Open original once' })
  await expect(recovery).toBeVisible()

  if (process.env.SAVE_APP_1648_SHOTS === '1') {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.screenshot({ path: '/tmp/app-1648-404-light.png', fullPage: false })
  }

  await recovery.click()
  await expect(recovery).toBeDisabled()
  await expect(main.locator('[data-open-original-once] [role="status"]')).toContainText('not opened from a redirected YouTube link')

  const calls = await page.evaluate(() => (window as unknown as { __urlHandlerBridge: BridgeControl }).__urlHandlerBridge.calls)
  const orig = calls.find(c => c.action === 'openOriginalOnce')!
  expect(orig.userActivation).toBe(true)
})

const headerOffer = (page: Page) => page.getByRole('banner').getByRole('button', { name: REASON, exact: true })
const requests = (page: Page) => page.evaluate(() =>
  (window as unknown as { __urlHandlerBridge: BridgeControl }).__urlHandlerBridge.calls.filter(call => call.action === 'request'))

test('the header offers YouTube links on an installed extension and waits for a press to ask', async ({ page }) => {
  await blockExternal(page)
  await installUrlHandlerBridge(page)
  await page.setViewportSize({ width: 1920, height: 900 })
  await page.goto('/settings?section=extension')
  const offer = headerOffer(page)
  await expect(offer).toBeVisible({ timeout: 20_000 })
  await expect(offer.locator('.label')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Faster with the FKN extension' })).toHaveCount(0)
  expect(await requests(page)).toEqual([])
  await offer.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('YouTube links now open in FTube.', { exact: true })).toBeVisible()
  await expect(page.locator('[data-youtube-links-status]')).toHaveAttribute('data-youtube-links-status', 'enabled')
  await expect(offer).toHaveCount(0)
  expect(await requests(page)).toEqual([{ action: 'request', input: { hosts: [...HOSTS], destination: DESTINATION, reason: REASON }, userActivation: true }])
})

test('a temporary extension error hides the offer only until the next successful read', async ({ page }) => {
  await blockExternal(page)
  await installUrlHandlerBridge(page)
  await page.goto('/privacy')
  const offer = headerOffer(page)
  await expect(offer).toBeVisible({ timeout: 20_000 })
  await changeSites(page, { 'www.youtube.com': 'unavailable' })
  await expect(offer).toHaveCount(0)
  await changeSites(page, { 'www.youtube.com': 'off' })
  await expect(offer).toBeVisible()
  await changeSites(page, { 'www.youtube.com': 'denied' })
  await expect(offer).toHaveCount(0)
  expect(await requests(page)).toEqual([])
})

test('pausing the last site keeps the link tip hidden across tabs and reloads', async ({ page, context }) => {
  await blockExternal(page)
  await installUrlHandlerBridge(page, { abi: 10 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/settings?section=extension')
  const status = page.locator('[data-youtube-links-status]')
  const playerTip = page.getByRole('banner').getByRole('button', { name: 'Customize your player' })
  await expect(headerOffer(page)).toBeVisible({ timeout: 20_000 })

  // This tab never saw the approval itself. The other tab saw both sites before the pause.
  const other = await context.newPage()
  await blockExternal(other)
  await installUrlHandlerBridge(other, { abi: 10, hosts: { 'www.youtube.com': 'enabled', 'm.youtube.com': 'enabled' } })
  await other.goto('/settings?section=extension')
  const otherStatus = other.locator('[data-youtube-links-status]')
  await expect(otherStatus).toHaveAttribute('data-youtube-links-status', 'enabled', { timeout: 20_000 })
  await expect(playerTip).toBeVisible()
  await changeSites(other, { 'www.youtube.com': 'off' })
  await expect(otherStatus).toHaveAttribute('data-youtube-links-status', 'partial')
  await expect(other.locator('[data-youtube-link-host="www.youtube.com"]')).toHaveAttribute('data-youtube-link-state', 'off')
  await expect(other.locator('[data-youtube-link-host="m.youtube.com"]')).toHaveAttribute('data-youtube-link-state', 'enabled')
  await changeSites(other, { 'm.youtube.com': 'off' })
  await expect(otherStatus).toHaveAttribute('data-youtube-links-status', 'off')
  await expect(headerOffer(other)).toHaveCount(0)
  expect(await requests(other)).toEqual([])
  await other.close()

  await page.reload()
  await expect(status).toHaveAttribute('data-youtube-links-status', 'off')
  await expect(playerTip).toBeVisible()
  await expect(headerOffer(page)).toHaveCount(0)
  await changeSites(page, { 'm.youtube.com': 'enabled' })
  await expect(status).toHaveAttribute('data-youtube-links-status', 'partial')
  await changeSites(page, { 'm.youtube.com': 'revoked' })
  await expect(status).toHaveAttribute('data-youtube-links-status', 'off')
  await expect(headerOffer(page)).toHaveCount(0)
  expect(await requests(page)).toEqual([])
  await page.getByRole('button', { name: 'Enable', exact: true }).click()
  await expect(status).toHaveAttribute('data-youtube-links-status', 'enabled')
  expect(await requests(page)).toHaveLength(1)
})

test.describe('the link shortcut on a touch screen', () => {
  test.use({ hasTouch: true, viewport: { width: 800, height: 1100 } })

  test('allows a retry after a failed request and leaves a dismissed choice alone', async ({ page }) => {
    await blockExternal(page)
    await installUrlHandlerBridge(page, { mode: 'unavailable' })
    await page.clock.install()
    await page.goto('/privacy')
    const offer = headerOffer(page)
    await offer.tap({ timeout: 30_000 })
    await expect(page.getByText('The FKN extension did not answer. Try again.')).toBeVisible()
    await page.evaluate(() => (window as unknown as { __urlHandlerBridge: BridgeControl }).__urlHandlerBridge.setMode('dismissed'))
    await offer.tap()
    await expect(page.getByText('No changes made.')).toBeVisible()
    await expect(offer).toHaveCount(0)
    await expect(page.getByRole('banner').getByRole('button', { name: 'Customize your player' })).toBeVisible()
    for (let i = 0; i < 4; i++) {
      await page.clock.fastForward(16_000)
      await expect(offer).toHaveCount(0)
    }
    expect(await requests(page)).toHaveLength(2)
  })
})
