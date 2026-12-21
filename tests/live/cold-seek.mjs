/**
 * Compare fresh, signed-out starts using the unpacked FKN Chromium extension.
 * YT_EXTENSION_BUILD=/absolute/path/to/build node tests/live/cold-seek.mjs
 * CHROMIUM_BIN can pin the browser. Exit 2 means playback was unavailable,
 * exit 1 means a failed check, and only advancing video at all three targets passes.
 */
import { chromium } from '@playwright/test'

import { extensionBuild } from '../browser/extension-build.ts'
import { extensionChromiumOptions } from '../browser/extension-launch.ts'

const build = extensionBuild(process.env)
if (!build.path) throw new Error('The cold seek comparison needs the FKN extension')
const base = new URL(process.env.ORIGIN ?? 'https://youtube.fkn.app')

// YouTube refuses far jumps to a browser that says it is automated, so start one like a viewer's, as plainTest does
const options = extensionChromiumOptions()
const probe = await chromium.launch({ ...options, args: ['--mute-audio'] })
const userAgent = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${probe.version()} Safari/537.36`
await probe.close()

const visit = async (seconds) => {
  const context = await chromium.launchPersistentContext('', {
    headless: true,
    ...options,
    ignoreDefaultArgs: ['--disable-extensions', '--enable-automation'],
    args: [
      '--mute-audio', '--enable-unsafe-extension-debugging', '--autoplay-policy=no-user-gesture-required',
      '--disable-blink-features=AutomationControlled',
    ],
    userAgent,
    viewport: { width: 1440, height: 900 },
  })
  try {
    const session = await context.browser().newBrowserCDPSession()
    await session.send('Extensions.loadUnpacked', { path: build.path })
    if (!context.serviceWorkers().length) await context.waitForEvent('serviceworker', { timeout: 20_000 })
    const page = await context.newPage()
    let segmentErrors = 0
    page.on('console', message => {
      if (message.type() === 'error' && message.text().startsWith('yt-client: requestSegment failed')) segmentErrors++
    })
    const url = new URL('/watch?v=01HtjRF8I7E', base)
    if (seconds) url.searchParams.set('t', String(seconds))
    const deadline = Date.now() + 120_000
    await page.goto(url.href, { waitUntil: 'domcontentloaded' })
    let first
    let state
    let outcome = 'timeout'
    while (Date.now() < deadline) {
      state = await page.evaluate(() => {
        const video = document.querySelector('[data-player-root] video')
        const mark = name => Math.round(performance.getEntriesByName('yt:' + name, 'mark')[0]?.startTime) || null
        return {
          extension: document.documentElement.dataset.fknExtension === 'true',
          signedOut: !!document.querySelector('header button.sign-in:not([aria-label])'),
          ready: mark('engine-ready'), attached: mark('player-attached'), frame: mark('first-frame'),
          unavailable: !!document.querySelector('.playback-retry, [data-refusal]'),
          playing: !!video && !video.paused && !video.seeking && video.readyState >= 2 && video.videoWidth > 0,
          time: video?.currentTime, frames: video?.getVideoPlaybackQuality().totalVideoFrames,
        }
      })
      if (state.unavailable) {
        outcome = 'unavailable'
        break
      }
      if (state.attached && state.frame && state.playing) {
        first ??= state
        if (Math.abs(first.time - seconds) > 5) {
          outcome = 'wrong-position'
          break
        }
        if (state.time > first.time + 0.7 && state.frames > first.frames && state.signedOut) {
          outcome = 'playing'
          break
        }
      }
      await page.waitForTimeout(200)
    }
    if (!state?.extension || !state.signedOut) outcome = 'unconfirmed-environment'
    console.log(JSON.stringify({ seconds, outcome, segmentErrors, firstTime: first?.time, ...state }))
    return outcome
  } finally {
    await context.close()
  }
}

for (const seconds of [1800, 0, 1800]) {
  const outcome = await visit(seconds)
  if (outcome !== 'playing' && process.exitCode !== 1) process.exitCode = outcome === 'unavailable' ? 2 : 1
}
