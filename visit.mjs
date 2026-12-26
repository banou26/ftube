// A visitor who has never been at a site, signed out everywhere: one fresh browser, silent.
//   import { visitor, state, look, until, swipe, close } from '../visit.mjs'
//   const { page, context, version } = await visitor({ engine: 'chrome', phone: false, locale: 'en-US', dark: false, plain: false, launch: {}, context: {} })
// engine: 'chrome' (everywhere), 'firefox' and 'safari' (Playwright's WebKit; both on the Mac and at GitHub), 'edge' (Windows at GitHub). phone: true is a Pixel 7, or an iPhone 15 in 'safari'.
// plain: true is a Chrome that does not say it is automated, which YouTube plays past the first minute. Use it for whatever plays longer than 40 s, seeks far or is live.
// people: several visitors in one browser, each with a store of their own: visitor({ share: true }) again and again.
// profile: '/some/folder' keeps the store, so that the same person can come back later (one at a time, not with share).
// At GitHub (elsewhere.sh) the browser has a window, with the scrollbars people really see. On our own machines it has none.
import { createRequire } from 'node:module'
import { homedir, platform } from 'node:os'
const hub = !!process.env.GITHUB_ACTIONS, mac = platform() === 'darwin'
const from = hub ? new URL('./package.json', import.meta.url) : mac ? '/Users/banou/dev/ftube/package.json' : `${homedir()}/dev/aika/package.json`
const { chromium, firefox, webkit, devices } = createRequire(from)(hub || mac ? 'playwright' : 'playwright-core')
const { WAYLAND_DISPLAY, NIXOS_OZONE_WL, ...env } = process.env
const chrome = hub
  ? { args: ['--mute-audio'], channel: 'chrome', headless: false }
  : mac
    ? { args: ['--mute-audio'] }
    : { args: ['--mute-audio', '--ozone-platform=headless'], env, executablePath: '/etc/profiles/per-user/banou/bin/google-chrome-stable' }
const how = {
  chrome: [chromium, chrome], edge: [chromium, { ...chrome, channel: 'msedge' }],
  firefox: [firefox, { headless: !hub, firefoxUserPrefs: { 'media.volume_scale': '0.0' } }], safari: [webkit, { headless: !hub }],
}
const browsers = new Map()
export const visitor = async ({ engine = 'chrome', phone = false, locale = 'en-US', dark = false, share = false, plain = false, profile, launch = {}, context: extra = {} } = {}) => {
  const [type, base] = how[engine]
  const key = share ? `${engine}${plain}${locale}` : Symbol(engine)
  const { defaultBrowserType, ...device } = phone ? devices[engine === 'safari' ? 'iPhone 15' : 'Pixel 7'] : { viewport: { width: 1280, height: 800 } }
  if (engine === 'firefox') delete device.isMobile
  const options = {
    headless: true, ...base, ...launch, args: [...(base.args ?? []), ...(plain ? ['--disable-blink-features=AutomationControlled'] : []), ...(launch.args ?? [])],
    ...(plain ? { ignoreDefaultArgs: ['--enable-automation'] } : {}),
    ...(base.firefoxUserPrefs ? { firefoxUserPrefs: { ...base.firefoxUserPrefs, ...launch.firefoxUserPrefs } } : {}),
  }
  // Chrome gives `locale` to the page alone, and its workers go by the browser's own language. FTube asks for titles in one
  if (locale !== 'en-US' && /chrome|edge/.test(engine)) { options.args.push(`--lang=${locale}`); options.env = { ...(options.env ?? process.env), LANGUAGE: locale.replace('-', '_') } }
  const looks = { ...device, locale, colorScheme: dark ? 'dark' : 'light', ...extra }
  let browser, context
  if (profile) {
    context = await type.launchPersistentContext(profile, { ...options, ...looks })
    browser = context.browser()
    browsers.set(Symbol(profile), context)
  } else {
    if (!browsers.has(key)) browsers.set(key, await type.launch(options))
    browser = browsers.get(key)
    // a Chrome without a window names itself HeadlessChrome
    if (plain && !phone && !hub) looks.userAgent ??= `Mozilla/5.0 (${mac ? 'Macintosh; Intel Mac OS X 10_15_7' : 'X11; Linux x86_64'}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browser.version().split('.')[0]}.0.0.0 Safari/537.36`
    context = await browser.newContext(looks)
  }
  // Safari's engine has no switch for the sound, so there every play starts silent whatever the page sets. The others keep the page's own choice, and are silent all the same
  if (engine === 'safari') await context.addInitScript(() => {
    const muted = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted'), play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function (...given) { muted.set.call(this, true); return play.apply(this, given) }
  })
  return { page: profile && context.pages()[0] || await context.newPage(), context, browser, version: browser?.version() }
}
const sessions = new WeakMap()
/**
 * Asks the page something without a press. Playwright's `evaluate`, its locators and its screenshots each count as one in Chrome, for good: then a video may start with sound,
 * and a full screen may open, where a person's browser refuses both. In Firefox and Safari it is an ordinary `evaluate`.
 */
export const look = async (page, read, given) => {
  if (!sessions.has(page)) sessions.set(page, await page.context().newCDPSession(page).catch(() => null))
  const session = sessions.get(page)
  if (!session) return page.evaluate(read, given)
  const { result, exceptionDetails } = await session.send('Runtime.evaluate', { expression: `(${read})(${JSON.stringify(given)})`, returnByValue: true, awaitPromise: true, userGesture: false })
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
  return result.value
}
/** The video that fills most of the screen: its second, whether it stands, its height, what is loaded ahead. Not simply the widest: in a list of Shorts all are equally wide. */
export const state = page => look(page, () => {
  const seen = one => { const box = one.getBoundingClientRect(); return Math.max(0, Math.min(box.right, innerWidth) - Math.max(box.left, 0)) * Math.max(0, Math.min(box.bottom, innerHeight) - Math.max(box.top, 0)) }
  const video = [...document.querySelectorAll('video')].sort((a, b) => seen(b) - seen(a) || b.clientWidth - a.clientWidth)[0]
  if (!video) return {}
  let ahead = 0
  for (let i = 0; i < video.buffered.length; i++) if (video.buffered.start(i) <= video.currentTime + 0.1 && video.buffered.end(i) > video.currentTime) ahead = video.buffered.end(i) - video.currentTime
  return { t: video.currentTime, at: Date.now(), paused: video.paused, muted: video.muted, height: video.videoHeight, ready: video.readyState, ahead: +ahead.toFixed(1), id: new URLSearchParams(location.search).get('v') }
}).catch(() => ({}))
/** One finger over the screen, up by default (phone: true in Chrome). Chrome's own `Input.synthesizeScrollGesture` moves nothing there. */
export const swipe = async (page, from = 620, to = 160) => {
  const touch = await page.context().newCDPSession(page), at = y => [{ x: 200, y: Math.round(y) }]
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(from) })
  for (let step = 1; step <= 12; step++) { await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(from + (to - from) * step / 12) }); await page.waitForTimeout(18) }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await touch.detach()
}
/** Milliseconds until `check` is true, or undefined after `ms`. */
export const until = async (check, ms = 30000) => { const start = Date.now(); while (Date.now() - start < ms) { if (await check()) return Date.now() - start; await new Promise(done => setTimeout(done, 100)) } }
export const close = () => Promise.all([...browsers.values()].map(browser => browser.close().catch(() => {})))
