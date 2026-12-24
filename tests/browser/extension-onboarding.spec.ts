import type { BrowserContext, Page } from '@playwright/test'

import { createHash } from 'node:crypto'
import { createServer } from 'node:https'
import { chromium } from '@playwright/test'

import { accountsListAnswer, BRAND_PAGE_ID, multiAccountsListAnswer, OTHER_PAGE_ID, twoGoogleAccounts } from '../unit/fixtures/accounts-list'
import { extensionBuild } from './extension-build'
import { answerExtensionPrompt, isExtensionPrompt } from './extension-consent'
import { extensionChromiumOptions } from './extension-launch'
import { swJsDataPayload, VISITOR_DATA } from './fixtures/youtube-session'
import { selfSigned } from './self-signed'
import { dismissFknNotice, expect, test } from './test'

const AUTH_SOURCE_KEY = 'yt-client:auth-source'
const AUTH_USER_KEY = 'yt-client:authuser'
const CHANNEL_KEY = 'yt-client:channel'
const SIGNED_IN_KEY = 'yt-client:signed-in'

type SeenRequest = {
  path: string
  authUser?: string
  pageId?: string
  sapisid?: string
  hashed: boolean
  hasLogin: boolean
}

const headerValue = (raw: string | string[] | undefined): string | undefined =>
  Array.isArray(raw) ? raw[0] : raw

const createYoutubeStandIn = async () => {
  const tls = selfSigned('www.youtube.com')
  const state: { mode: 'authed' | 'stale' } = { mode: 'authed' }
  const seen: SeenRequest[] = []

  const server = createServer(tls, (request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const url = new URL(request.url ?? '/', 'https://www.youtube.com')
      if (request.method === 'GET' && url.pathname === '/sw.js_data') {
        response.writeHead(200, { 'content-type': 'application/json' }).end(swJsDataPayload())
        return
      }
      if (request.method !== 'POST') {
        response.writeHead(404).end()
        return
      }
      if (url.pathname === '/youtubei/v1/config') {
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
          responseContext: { visitorData: VISITOR_DATA },
          globalConfig: {},
        }))
        return
      }
      if (url.pathname === '/youtubei/v1/account/accounts_list') {
        const jar = new Map(
          (request.headers.cookie ?? '')
            .split(/;\s*/)
            .filter(Boolean)
            .map((pair) => {
              const split = pair.indexOf('=')
              return split >= 0 ? [pair.slice(0, split), pair.slice(split + 1)] : [pair, '']
            }),
        )
        const sapisid = jar.get('SAPISID') ?? jar.get('__Secure-3PAPISID')
        const hasLogin = jar.has('LOGIN_INFO')
        const [, time, hash] = String(request.headers.authorization ?? '').match(/^SAPISIDHASH (\d+)_(\w+)$/) ?? []
        const hashed = Boolean(
          sapisid && time && hash
          && hash === createHash('sha1').update(`${time} ${sapisid} https://www.youtube.com`).digest('hex'),
        )
        const authUser = headerValue(request.headers['x-goog-authuser'])
        const pageId = headerValue(request.headers['x-goog-pageid'])
        seen.push({ path: url.pathname, authUser, pageId, sapisid, hashed, hasLogin })

        if (state.mode === 'stale' || !sapisid || !hasLogin) {
          response.writeHead(200, { 'content-type': 'application/json' }).end(
            JSON.stringify(accountsListAnswer([], { loggedOut: true })),
          )
          return
        }

        const selected = authUser === '1' && pageId === OTHER_PAGE_ID
          ? 'second-brand'
          : authUser === '1'
            ? 'second-own'
            : pageId === BRAND_PAGE_ID
              ? 'first-brand'
              : 'first-own'
        response.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify(multiAccountsListAnswer(twoGoogleAccounts(selected))),
        )
        return
      }
      if (url.pathname.startsWith('/youtubei/v1/')) {
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
          responseContext: { visitorData: VISITOR_DATA },
        }))
        return
      }
      response.writeHead(404).end()
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { server, port: (server.address() as { port: number }).port, spki: tls.spki, state, seen }
}

const setYoutubeCookies = async (context: BrowserContext, account: 'a' | undefined) => {
  await context.clearCookies({ domain: '.youtube.com' })
  if (!account) return
  const cookie = { domain: '.youtube.com', path: '/', secure: true, sameSite: 'None' as const }
  await context.addCookies([
    { ...cookie, name: 'SAPISID', value: `sapisid-${account}` },
    { ...cookie, name: '__Secure-3PAPISID', value: `sapisid-${account}` },
    { ...cookie, name: 'LOGIN_INFO', value: `login-${account}`, httpOnly: true },
  ])
}

const launchWithExtension = async (buildPath: string, port: number, spki: string) => {
  const context = await chromium.launchPersistentContext('', {
    headless: true,
    ...extensionChromiumOptions(),
    // playwright's --disable-extensions default defeats the load, and --load-extension no longer works
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [
      '--mute-audio',
      '--enable-unsafe-extension-debugging',
      `--host-resolver-rules=MAP www.youtube.com 127.0.0.1:${port}`,
      `--ignore-certificate-errors-spki-list=${spki}`,
    ],
    viewport: { width: 1280, height: 900 },
  })
  const session = await context.browser()!.newBrowserCDPSession()
  await session.send('Extensions.loadUnpacked' as 'Browser.getVersion', { path: buildPath } as object)
  if (!context.serviceWorkers().length) await context.waitForEvent('serviceworker')
  return context
}

const readAuthStorage = (page: Page) =>
  page.evaluate(([signedInKey, authSourceKey, authUserKey, channelKey]) => ({
    signedIn: localStorage.getItem(signedInKey),
    authSource: localStorage.getItem(authSourceKey),
    authUser: localStorage.getItem(authUserKey),
    channel: localStorage.getItem(channelKey),
  }), [SIGNED_IN_KEY, AUTH_SOURCE_KEY, AUTH_USER_KEY, CHANNEL_KEY] as const)

const trackPageEvents = (page: Page) => {
  const tracker = { mainNavs: 0, promptSheets: 0, errors: [] as string[] }
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) tracker.mainNavs++
    else if (isExtensionPrompt(frame)) tracker.promptSheets++
  })
  page.on('frameattached', (frame) => {
    if (isExtensionPrompt(frame)) tracker.promptSheets++
  })
  page.on('pageerror', (error) => {
    // FKN-1932: @fkn/lib cloud.attachFrame teardown aborts unregisterSignal on a detached iframe, hitting an osra SecurityError.
    if (error.name === 'SecurityError' && /security policy/i.test(error.message) && /osra/.test(error.stack ?? '')) {
      return
    }
    tracker.errors.push(error.message)
  })
  return tracker
}

const waitForEngine = async (page: Page) => {
  await expect(page.locator('html')).toHaveAttribute('data-fkn-extension', 'true', { timeout: 30_000 })
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 90_000 })
}

const openAccountMenu = async (page: Page) => {
  const menu = page.getByRole('menu', { name: 'Account' })
  await expect(async () => {
    if (await menu.count() === 0) {
      await page.getByRole('button', { name: 'Account menu' }).click({ timeout: 5_000 })
    }
    await expect(menu).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
  return menu
}

test.describe('extension onboarding and browser-session sign-in', () => {
  test('handles first sign-in, silent reload/new-tab restore, account switch, cookie expiry, stale cookies, sign out, and denial', async ({ baseURL }) => {
    test.setTimeout(300_000)
    const build = extensionBuild(process.env)
    test.skip(build.skip !== undefined || !build.path, `YT_EXTENSION_BUILD=skip: ${build.skip ?? 'missing path'}`)
    const buildPath = build.path!

    const youtube = await createYoutubeStandIn()
    const elsewhere: string[] = []
    let context: BrowserContext | undefined
    let denyContext: BrowserContext | undefined

    try {
      context = await launchWithExtension(buildPath, youtube.port, youtube.spki)
      context.on('request', (request) => {
        const url = new URL(request.url())
        if (url.host !== 'www.youtube.com' && url.origin !== baseURL) {
          elsewhere.push(`${request.url()} ${JSON.stringify(request.headers())} ${request.postData() ?? ''}`)
        }
      })

      await setYoutubeCookies(context, 'a')
      const page = await context.newPage()
      await dismissFknNotice(page)
      const events = trackPageEvents(page)

      await test.step('1. first visit with YouTube cookies stays signed out with no prompt sheet', async () => {
        await page.goto(`${baseURL}/privacy`, { waitUntil: 'domcontentloaded' })
        await expect(page.locator('html')).toHaveAttribute('data-fkn-extension', 'true', { timeout: 30_000 })
        await waitForEngine(page)
        await expect(page.locator('html')).toHaveAttribute('data-yt-signed-in', 'false')
        await expect(page.locator('header button.sign-in')).toBeVisible()
        await expect(page.getByRole('button', { name: 'Faster with the FKN extension' })).toHaveCount(0)
        expect(events.promptSheets).toBe(0)
        expect(await readAuthStorage(page)).toEqual({ signedIn: null, authSource: null, authUser: null, channel: null })
      })

      await test.step('2. clicking Sign in grants permission once, verifies session, reloads, and stays silent', async () => {
        const navBefore = events.mainNavs
        await page.locator('header button.sign-in').click()
        await answerExtensionPrompt(page, 'signIn', 'allow')

        await expect.poll(() => events.mainNavs, { timeout: 60_000 }).toBeGreaterThan(navBefore)
        await waitForEngine(page)
        await expect(page.locator('html')).toHaveAttribute('data-yt-signed-in', 'true', { timeout: 30_000 })
        await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible({ timeout: 30_000 })
        expect(page.frames().filter(isExtensionPrompt)).toEqual([])
        expect(await readAuthStorage(page)).toEqual({ signedIn: '1', authSource: 'browser', authUser: null, channel: null })
        expect(youtube.seen.some((call) => call.sapisid === 'sapisid-a' && call.hashed && call.hasLogin)).toBe(true)
      })

      await test.step('3. subsequent reload and new tab auto-sign-in silently with zero sheets', async () => {
        const sheetsBefore = events.promptSheets
        await page.reload({ waitUntil: 'domcontentloaded' })
        await waitForEngine(page)
        await expect(page.locator('html')).toHaveAttribute('data-yt-signed-in', 'true')
        await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible({ timeout: 30_000 })
        expect(events.promptSheets).toBe(sheetsBefore)

        const secondTab = await context!.newPage()
        await dismissFknNotice(secondTab)
        const secondEvents = trackPageEvents(secondTab)
        await secondTab.goto(`${baseURL}/privacy`, { waitUntil: 'domcontentloaded' })
        await waitForEngine(secondTab)
        await expect(secondTab.locator('html')).toHaveAttribute('data-yt-signed-in', 'true')
        await expect(secondTab.getByRole('button', { name: 'Account menu' })).toBeVisible({ timeout: 30_000 })
        expect(secondEvents.promptSheets).toBe(0)
        expect(secondEvents.errors).toEqual([])
        await secondTab.close()
        await page.bringToFront()
      })

      await test.step('4. switching Google account and brand channel persists across reload with zero sheets', async () => {
        const sheetsBefore = events.promptSheets
        const seenBefore = youtube.seen.length

        const menu = await openAccountMenu(page)
        await expect(menu.locator('.account .email')).toHaveText('first@example.com', { timeout: 20_000 })
        const navBeforeSecond = events.mainNavs
        await menu.locator('button.row', { has: page.locator('.channel-handle', { hasText: /^@second$/ }) }).click({ timeout: 15_000 })

        await expect.poll(() => events.mainNavs, { timeout: 60_000 }).toBeGreaterThan(navBeforeSecond)
        await waitForEngine(page)
        await expect(page.locator('html')).toHaveAttribute('data-yt-signed-in', 'true')
        await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible({ timeout: 30_000 })
        expect(await readAuthStorage(page)).toEqual({ signedIn: '1', authSource: 'browser', authUser: '1', channel: null })
        expect(events.promptSheets).toBe(sheetsBefore)
        await expect.poll(() => youtube.seen.slice(seenBefore).some((call) => call.authUser === '1' && !call.pageId), { timeout: 20_000 }).toBe(true)

        const seenBeforeBrand = youtube.seen.length
        const secondMenu = await openAccountMenu(page)
        await expect(secondMenu.locator('.account .handle')).toHaveText('@second', { timeout: 20_000 })
        const navBeforeBrand = events.mainNavs
        await secondMenu.locator('button.row', { has: page.locator('.channel-handle', { hasText: /^@second-brand$/ }) }).click({ timeout: 15_000 })

        await expect.poll(() => events.mainNavs, { timeout: 60_000 }).toBeGreaterThan(navBeforeBrand)
        await waitForEngine(page)
        await expect(page.locator('html')).toHaveAttribute('data-yt-signed-in', 'true')
        expect(await readAuthStorage(page)).toEqual({ signedIn: '1', authSource: 'browser', authUser: '1', channel: OTHER_PAGE_ID })
        expect(events.promptSheets).toBe(sheetsBefore)
        await expect.poll(
          () => youtube.seen.slice(seenBeforeBrand).some((call) => call.authUser === '1' && call.pageId === OTHER_PAGE_ID),
          { timeout: 20_000 },
        ).toBe(true)
      })

      await test.step('a slow browser restore keeps the account and brand with no second permission sheet', async () => {
        const sheetsBefore = events.promptSheets
        const selected = { signedIn: '1', authSource: 'browser', authUser: '1', channel: OTHER_PAGE_ID }
        await setYoutubeCookies(context!, undefined)
        await page.goto(`${baseURL}/privacy`, { waitUntil: 'domcontentloaded' })
        await waitForEngine(page)
        await expect(page.locator('html')).toHaveAttribute('data-yt-signed-in', 'false')
        await expect(page.locator('header button.sign-in')).toBeVisible()
        expect(await readAuthStorage(page)).toEqual(selected)
        const navs = events.mainNavs
        const seenBefore = youtube.seen.length
        await setYoutubeCookies(context!, 'a')
        await expect.poll(() => events.mainNavs, { timeout: 20_000 }).toBe(navs + 1)
        await waitForEngine(page)
        await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible({ timeout: 30_000 })
        expect(await readAuthStorage(page)).toEqual(selected)
        expect(youtube.seen.slice(seenBefore).some(call =>
          call.hashed && call.hasLogin && call.authUser === '1' && call.pageId === OTHER_PAGE_ID,
        )).toBe(true)
        expect(events.promptSheets).toBe(sheetsBefore)
        expect(events.mainNavs).toBe(navs + 1)
      })

      await test.step('5. clearing browser YouTube cookies cleanly signs out on reload with zero sheets', async () => {
        const sheetsBefore = events.promptSheets
        // only the last of the three checks may sign out: it keeps its place after the others, without its 10 s of nothing
        await page.addInitScript(() => {
          if (window !== top) return
          const later = window.setTimeout.bind(window)
          window.setTimeout = ((run: TimerHandler, delay?: number, ...args: unknown[]) =>
            later(run, delay === 13_000 ? 3_500 : delay, ...args)) as typeof window.setTimeout
        })
        await setYoutubeCookies(context!, undefined)
        await page.goto(`${baseURL}/privacy`, { waitUntil: 'domcontentloaded' })
        await waitForEngine(page)
        await expect(page.locator('html')).toHaveAttribute('data-yt-signed-in', 'false')
        await expect(page.locator('header button.sign-in')).toBeVisible()
        await expect.poll(() => readAuthStorage(page), { timeout: 20_000 }).toEqual({
          signedIn: null, authSource: null, authUser: null, channel: null,
        })
        expect(events.promptSheets).toBe(sheetsBefore)
      })

      await test.step('6. stale browser cookies fail closed without persisting signed-in state', async () => {
        youtube.state.mode = 'stale'
        await setYoutubeCookies(context!, 'a')
        const seenBefore = youtube.seen.length
        await page.evaluate(() => { window.open = () => null })
        await page.locator('header button.sign-in').click()

        await expect(page.locator('.toast', { hasText: 'This browser is not signed in to YouTube.' })).toBeVisible({ timeout: 20_000 })
        expect(youtube.seen.length).toBeGreaterThan(seenBefore)
        expect(await readAuthStorage(page)).toEqual({ signedIn: null, authSource: null, authUser: null, channel: null })
        await expect(page.locator('header button.sign-in')).toBeVisible()
      })

      await test.step('7. Sign out leaves browser cookies intact, and Sign in reconnects without a prompt sheet', async () => {
        youtube.state.mode = 'authed'
        await page.reload({ waitUntil: 'domcontentloaded' })
        await waitForEngine(page)
        const sheetsBefore = events.promptSheets
        const navBeforeSignIn = events.mainNavs

        await page.locator('header button.sign-in').click()
        await expect.poll(() => events.mainNavs, { timeout: 60_000 }).toBeGreaterThan(navBeforeSignIn)
        await waitForEngine(page)
        await expect(page.locator('html')).toHaveAttribute('data-yt-signed-in', 'true')
        expect(events.promptSheets).toBe(sheetsBefore)

        const signOutMenu = await openAccountMenu(page)
        const navBeforeSignOut = events.mainNavs
        await signOutMenu.getByRole('menuitem', { name: 'Sign out' }).click({ timeout: 15_000 })
        await expect.poll(() => events.mainNavs, { timeout: 60_000 }).toBeGreaterThan(navBeforeSignOut)
        await waitForEngine(page)
        await expect(page.locator('html')).toHaveAttribute('data-yt-signed-in', 'false')
        await expect(page.locator('header button.sign-in')).toBeVisible()
        expect(await readAuthStorage(page)).toEqual({ signedIn: null, authSource: null, authUser: null, channel: null })

        const cookies = await context!.cookies('https://www.youtube.com')
        expect(cookies.some((cookie) => cookie.name === 'SAPISID' && cookie.value === 'sapisid-a')).toBe(true)
        expect(cookies.some((cookie) => cookie.name === 'LOGIN_INFO' && cookie.value === 'login-a')).toBe(true)

        const navBeforeReconnect = events.mainNavs
        await page.locator('header button.sign-in').click()
        await expect.poll(() => events.mainNavs, { timeout: 60_000 }).toBeGreaterThan(navBeforeReconnect)
        await waitForEngine(page)
        await expect(page.locator('html')).toHaveAttribute('data-yt-signed-in', 'true')
        expect(events.promptSheets).toBe(sheetsBefore)
        expect(events.errors).toEqual([])
      })

      await context.close()
      context = undefined

      await test.step('8. declining browser YouTube access stays signed out and offers cloud fallback', async () => {
        denyContext = await launchWithExtension(buildPath, youtube.port, youtube.spki)
        await setYoutubeCookies(denyContext, 'a')
        const denyPage = await denyContext.newPage()
        await dismissFknNotice(denyPage)
        const denyEvents = trackPageEvents(denyPage)

        await denyPage.goto(`${baseURL}/privacy`, { waitUntil: 'domcontentloaded' })
        await expect(denyPage.locator('html')).toHaveAttribute('data-fkn-extension', 'true', { timeout: 30_000 })
        await waitForEngine(denyPage)

        const seenBefore = youtube.seen.length
        await denyPage.locator('header button.sign-in').click({ timeout: 15_000 })
        await answerExtensionPrompt(denyPage, 'signIn', 'deny')

        const toast = denyPage.locator('.toast', { hasText: 'Browser YouTube access was declined.' })
        await expect(toast).toBeVisible({ timeout: 20_000 })
        await expect(toast.getByRole('button', { name: 'Sign in with FKN' })).toBeVisible()
        expect(youtube.seen).toHaveLength(seenBefore)
        expect(await readAuthStorage(denyPage)).toEqual({ signedIn: null, authSource: null, authUser: null, channel: null })
        await expect(denyPage.locator('header button.sign-in')).toBeVisible()
        expect(denyEvents.errors).toEqual([])
      })

      const secrets = ['sapisid-a', 'login-a', 'SAPISIDHASH']
      expect(elsewhere.filter((entry) => secrets.some((secret) => entry.includes(secret)))).toEqual([])
    } finally {
      await denyContext?.close()
      await context?.close()
      youtube.server.close()
    }
  })

  test('exits fullscreen before opening the extension permission sheet from fullscreen Like', async ({ baseURL }) => {
    test.setTimeout(180_000)
    const build = extensionBuild(process.env)
    test.skip(build.skip !== undefined || !build.path, `YT_EXTENSION_BUILD=skip: ${build.skip ?? 'missing path'}`)
    const buildPath = build.path!

    const youtube = await createYoutubeStandIn()
    let context: BrowserContext | undefined
    try {
      context = await launchWithExtension(buildPath, youtube.port, youtube.spki)
      await setYoutubeCookies(context, 'a')
      const page = await context.newPage()
      await dismissFknNotice(page)
      const events = trackPageEvents(page)

      await page.goto(`${baseURL}/privacy`, { waitUntil: 'domcontentloaded' })
      await expect(page.locator('html')).toHaveAttribute('data-fkn-extension', 'true', { timeout: 30_000 })
      await waitForEngine(page)

      await page.evaluate(async (path) => {
        const mod = await import(path) as {
          mountFullscreenViewHarness: () => void
        }
        mod.mountFullscreenViewHarness()
        const button = document.createElement('button')
        button.type = 'button'
        button.textContent = 'Enter fullscreen harness'
        button.style.cssText = 'position:fixed;top:0;left:0;z-index:99999'
        button.onclick = () => {
          const target = document.querySelector('[data-fullscreen-view-harness]')
          void target?.requestFullscreen()
        }
        document.body.appendChild(button)
      }, '/tests/browser/fixtures/fullscreen-view-harness.tsx')

      await page.getByRole('button', { name: 'Enter fullscreen harness' }).click()
      await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement?.hasAttribute('data-fullscreen-view-harness')))).toBe(true)
      await page.evaluate(() => {
        for (const button of document.querySelectorAll('button')) {
          if (button.textContent === 'Enter fullscreen harness') button.remove()
        }
      })

      const navBefore = events.mainNavs
      await page.locator('.fs-actions').getByRole('button', { name: 'Like', exact: true }).click()

      await expect.poll(() => page.evaluate(() => document.fullscreenElement === null), { timeout: 10_000 }).toBe(true)
      await answerExtensionPrompt(page, 'signIn', 'allow')

      await expect.poll(() => events.mainNavs, { timeout: 60_000 }).toBeGreaterThan(navBefore)
      await waitForEngine(page)
      await expect(page.locator('html')).toHaveAttribute('data-yt-signed-in', 'true', { timeout: 30_000 })
      expect(await readAuthStorage(page)).toEqual({ signedIn: '1', authSource: 'browser', authUser: null, channel: null })
      expect(events.errors).toEqual([])
    } finally {
      await context?.close()
      youtube.server.close()
    }
  })
})
