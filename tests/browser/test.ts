import type { BrowserContext, Page } from '@playwright/test'

import { test as base } from '@playwright/test'

import { hideFrames } from './hide-frames'

export { expect } from '@playwright/test'

const fknDismiss = (page: Page) =>
  page.frameLocator('iframe[title="FKN"]').getByRole('button', { name: 'Dismiss', exact: true })

// FKN shows this notice over the bottom corner once the day's free data is used. A dispatched click, never a pointer
// one: clicking into FKN's frame takes the focus off the page, so a box being typed in closes its suggestions and the
// spec's next key lands at the start of the box (measured 2026-11-10, the notice up about 1 s after the engine ready).
// It can be gone again by then, and without a limit the click would wait for the next one and hold up the test
export const dismissFknNotice = (page: Page) =>
  page.addLocatorHandler(fknDismiss(page), dismiss => dismiss.dispatchEvent('click', undefined, { timeout: 1_000 }).catch(() => {}))

/** Stop Playwright looking inside a broker frame whose navigation the test is deliberately holding. */
export const pauseFknNoticeDismissal = (page: Page) => page.removeLocatorHandler(fknDismiss(page))

// for a spec that holds the pointer on one card: the notice is hidden rather than dismissed, so nothing covers the card.
// Also for one that clicks near the top right after loading: FKN's bar covers 40 px there for a second as it arrives,
// and Chrome still hands the click that comes as it folds to FKN's frame (21 of 100 on the logo, measured 2026-12-22)
export const hideFknNotice = async (page: Page) => {
  await pauseFknNoticeDismissal(page)
  await page.addInitScript(hideFrames, 'iframe[title="FKN"]')
}

/**
 * Opens the page as a viewer who turned captions off, for a spec that turns them on itself: YouTube now and then
 * recommends captions on to an English browser too (dQw4w9WgXcQ, 1 visit in 12 on youtube.com, measured 2026-11-10),
 * and the player follows it. Only a page with no settings stored yet is seeded, so a reload keeps what the spec changed.
 */
export const startCaptionsOff = (page: Page) => page.addInitScript(() => {
  if (window !== top || localStorage.getItem('yt-client:settings')) return
  localStorage.setItem('yt-client:settings', JSON.stringify({ captionsEnabled: false, captionsChosen: true }))
})

// A slow request during startup can pause later direct reads for five minutes. Only the direct path reaches
// Playwright's request listener or route. Reset that pause just before an action that needs this path.
export const resumeDirectRequests = (page: Page) => page.evaluate(() => localStorage.removeItem('yt-client:direct-skip-until'))

/** As somebody whose latest video here was so many days ago: the extension is not offered on a first visit. */
export const visitedBefore = (page: Page, daysAgo = 3) => page.addInitScript((updatedAt) => {
  if (window !== top || localStorage.getItem('yt-client:history')) return
  localStorage.setItem('yt-client:history', JSON.stringify({ videos: [{ id: 'dockvid0001', title: 'Watched before', updatedAt }], deleted: {} }))
}, Date.now() - daysAgo * 86_400_000)

/**
 * As with FKN's extension in the browser, by the attribute its content script sets, which is what `isExtensionExposed()` of
 * `@fkn/lib` reads. An init script can run before the parser has made <html>.
 */
export const exposeExtension = (page: Page) => page.addInitScript(() => {
  const mark = () => { document.documentElement.dataset.fknExtension = 'true' }
  if (document.documentElement) return mark()
  new MutationObserver((_, observer) => {
    if (!document.documentElement) return
    mark()
    observer.disconnect()
  }).observe(document, { childList: true })
})

/** As FKN's extension arrives in a page that is open already, which it does in Firefox. */
export const extensionArrives = (page: Page) => page.evaluate(() => {
  document.documentElement.dataset.fknExtension = 'true'
  document.dispatchEvent(new CustomEvent('FKN_WEB_EXTENSION_MAIN_WORLD_CONTENT_SCRIPT_ENABLED_EVENT_KEY', { detail: { enabled: true } }))
})

export const openWatchTogether = async (page: Page) => {
  await page.getByRole('banner').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: /^Watch together$/i }).click()
}

export const pressSignIn = (page: Page) =>
  page.getByRole('banner').getByRole('button', { name: 'Sign in', exact: true }).click()

/**
 * Answers the watch page's third-party lookups with nothing, so no spec depends on their live data. Every fixture
 * context gets it; a spec that makes its own context calls it too. A page route still wins over these.
 */
export const answerLookups = async (context: BrowserContext) => {
  await context.route('https://returnyoutubedislikeapi.com/**', route =>
    route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { likes: 0, dislikes: 0 } }))
  await context.route('https://sponsor.ajay.app/**', route =>
    route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, json: [] }))
}

/**
 * A scrollbar takes no room, as on a phone. Playwright hides them all, but where a page keeps their room free, Chrome still
 * takes it away (10 of 390 px, measured 2026-12-26). Every fixture context gets it, as above.
 */
export const freeScrollbarRoom = (context: BrowserContext) => context.addInitScript(() => {
  const sheet = new CSSStyleSheet()
  sheet.replaceSync('html { scrollbar-gutter: auto !important }')
  document.adoptedStyleSheets.push(sheet)
})

export const test = base.extend({
  context: async ({ context }, use) => {
    await answerLookups(context)
    await freeScrollbarRoom(context)
    await use(context)
  },
  page: async ({ page }, use) => {
    await dismissFknNotice(page)
    await use(page)
  },
})

/**
 * `test` in a Chrome that does not announce automation, for specs that seek far or play live.
 *
 * Upstream treats an automated browser differently: with navigator.webdriver true every far seek walls, on
 * youtube.com's own previews as much as on ours (measured 2026-11-10), and every live answer is status 2, then 3, so
 * nothing plays past about 30 s (YTB-28). Headless Chrome's HeadlessChrome user agent does the same to live (measured
 * 2026-11-06, status 1 once the agent names plain Chrome).
 */
export const plainTest = test.extend<object, object>({
  userAgent: async ({ browser, browserName }, use) => {
    if (browserName !== 'chromium') return use(undefined)
    await use(`Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browser.version()} Safari/537.36`)
  },
  browser: [async ({ playwright, browserName, headless, launchOptions }, use) => {
    // Linux WebKit stops before opening a page if it receives Chromium flags.
    const options = browserName === 'chromium' ? {
      args: [...(launchOptions.args ?? []), '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-blink-features=AutomationControlled'],
      ignoreDefaultArgs: ['--enable-automation'],
    } : {}
    const browser = await playwright[browserName].launch({ ...launchOptions, headless, ...options })
    await use(browser)
    await browser.close()
  }, { scope: 'worker' }],
})
