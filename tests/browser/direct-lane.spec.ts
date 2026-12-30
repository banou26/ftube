import type { Page, Request } from '@playwright/test'

import { chromium, firefox } from '@playwright/test'

import { extensionBuild } from './extension-build'
import { extensionChromiumOptions } from './extension-launch'
import { installGeneratedStream } from './generated-stream'
import { installEngineHook } from './mock-engine'
import { dismissFknNotice, expect, plainTest, startCaptionsOff, test } from './test'

const turnOff = (page: Page) => page.addInitScript(() => localStorage.setItem('yt-client:step:direct', '0'))

type Seen = { url: string, method: string, fromEngine: boolean, headers: Record<string, string> }

// what is posted to InnerTube leaves from the engine's hidden frame, and captions from the page
const sentByEngine = (page: Page, request: Request) =>
  (request.method() === 'POST' ? request.frame().parentFrame() : request.frame()) === page.mainFrame()

// every request the browser sends itself under a www.youtube.com path from the in-process engine; the catalog lane's
// requests leave from the relay or the extension, so none of them is seen here
const watchYoutube = (page: Page, path = '/youtubei/v1/') => {
  const direct: Promise<Seen>[] = []
  page.on('request', (request: Request) => {
    const url = request.url()
    if (!url.startsWith(`https://www.youtube.com${path}`)) return
    direct.push(request.allHeaders().then((headers) => ({ url, method: request.method(), fromEngine: sentByEngine(page, request), headers })))
  })
  return { direct: () => Promise.all(direct) }
}

const homeSettled = (page: Page) => expect(page.locator('a[href^="/watch"]').first()).toBeVisible({ timeout: 90_000 })

const searchShown = async (page: Page) => {
  await expect(page.locator('a[href^="/watch"]').first()).toBeVisible({ timeout: 90_000 })
  expect(await page.locator('a[href^="/watch"]').count()).toBeGreaterThanOrEqual(5)
}

const expectSimple = (request: Seen) => {
  expect(request.method).toBe('POST')
  expect(request.fromEngine).toBe(true)
  expect(request.headers['content-type']).toBe('text/plain;charset=UTF-8')
  for (const name of ['x-origin', 'x-goog-visitor-id', 'x-youtube-client-name', 'x-youtube-client-version', 'cookie', 'authorization']) {
    expect(request.headers, `${request.url} carried ${name}`).not.toHaveProperty(name)
  }
}

test('signed out, home and a search send InnerTube from the engine frame by default', async ({ page }) => {
  test.setTimeout(240_000)
  const innertube = watchYoutube(page)

  await page.goto('/')
  await homeSettled(page)
  await expect(page.locator('html')).toHaveAttribute('data-yt-direct', 'on')

  await page.goto('/results?search_query=blender')
  await searchShown(page)
  await expect(page.locator('html')).toHaveAttribute('data-yt-direct', 'on')

  const direct = await innertube.direct()
  expect(direct.map(({ url }) => new URL(url).pathname)).toEqual(expect.arrayContaining(['/youtubei/v1/browse', '/youtubei/v1/search']))
  for (const request of direct) expectSimple(request)
})

const checkCaptionPlayback = async (page: Page, fromYouTube: boolean) => {
  await startCaptionsOff(page)
  const innertube = watchYoutube(page)
  const captions = watchYoutube(page, '/api/timedtext')
  await page.goto(fromYouTube ? '/watch?v=UF8uR6Z6KLc' : '/watch?v=dockvid0001')
  const currentTime = () => page.locator('video').evaluate(element => (element as HTMLVideoElement).currentTime)
  await expect.poll(currentTime, { timeout: 120_000 }).toBeGreaterThan(1)
  if (fromYouTube) {
    await expect(page.locator('html')).toHaveAttribute('data-yt-direct', 'on')
    expect((await innertube.direct()).length).toBeGreaterThan(0)
  }

  // A slow track lookup can pause direct requests between the CC press and the cue GET.
  // Keep this browser on the direct path for both. The fallback test below uses normal storage.
  await page.evaluate(() => {
    Storage.prototype.getItem = new Proxy(Reflect.get(Storage.prototype, 'getItem'), {
      apply(read, storage, args) {
        if (storage === localStorage && args[0] === 'yt-client:direct-skip-until') return null
        return Reflect.apply(read, storage, args)
      },
    })
  })
  await page.getByRole('button', { name: 'Turn on captions', exact: true }).click()
  await expect.poll(() => page.locator('video').evaluate((element) =>
    [...(element as HTMLVideoElement).textTracks].find((track) => track.mode === 'showing')?.cues?.length ?? 0), { timeout: 60_000 })
    .toBeGreaterThan(0)

  const direct = await captions.direct()
  expect(direct.length).toBeGreaterThan(0)
  for (const request of direct) {
    expect(request.method).toBe('GET')
    expect(request.fromEngine).toBe(true)
    expect(new URL(request.url).searchParams.get('fmt')).toBe('json3')
    for (const name of ['cookie', 'authorization', 'content-type', 'x-goog-visitor-id']) {
      expect(request.headers, `${request.url} carried ${name}`).not.toHaveProperty(name)
    }
  }

  const cue = page.locator('[data-caption-cue]')
  if (!fromYouTube) await expect(cue).toHaveText('A train arrives')
  await page.locator('video').evaluate((element) => {
    (element as HTMLVideoElement).currentTime = 90
  })
  await expect.poll(currentTime, { timeout: 60_000 }).toBeGreaterThan(92)
  if (!fromYouTube) await expect(cue).toHaveText('The platform is clear')
}

plainTest('a watch page fetches captions directly, displays them, and plays after a long seek', { tag: '@youtube' }, async ({ page }) => {
  plainTest.setTimeout(240_000)
  await checkCaptionPlayback(page, true)
})

test('a generated video fetches JSON3 captions directly and plays past a 90 s seek', async ({ page }) => {
  await installGeneratedStream(page, { duration: 120, captions: true })
  await page.route('https://www.youtube.com/api/timedtext**', route => route.fulfill({
    headers: { 'access-control-allow-origin': '*' },
    json: { events: [
      { tStartMs: 0, dDurationMs: 60_000, segs: [{ utf8: 'A train arrives' }] },
      { tStartMs: 90_000, dDurationMs: 30_000, segs: [{ utf8: 'The platform is clear' }] },
    ] },
  }))
  // A generated session has no remote track URL. Use the engine's own request path and cue parser.
  await installEngineHook(page, ({ engine, captions }) => ({
    call: async ({ method, args, next }) => {
      if (method !== 'captionCues') return next(...args)
      if (args[0] !== 'generated' || args[1] !== '.en') throw new Error('Unexpected caption track')
      const { youtubeFetch } = await import(engine) as typeof import('../../src/frame/innertube')
      const { timedTextUrl, json3ToWebVtt } = await import(captions) as typeof import('../../src/frame/captions')
      const response = await youtubeFetch(timedTextUrl('https://www.youtube.com/api/timedtext?lang=en'))
      return json3ToWebVtt(await response.text())
    },
  }), { engine: '/src/frame/innertube.ts', captions: '/src/frame/captions.ts' })
  await checkCaptionPlayback(page, false)
})

// the other arms show the watch sees a direct request, so its empty list here means none was sent
test('with the direct step turned off, InnerTube takes the catalog lane and nothing leaves from the engine frame (control)', async ({ page }) => {
  test.setTimeout(240_000)
  await turnOff(page)
  const innertube = watchYoutube(page)
  await page.goto('/')
  await homeSettled(page)
  await page.goto('/results?search_query=blender')
  await searchShown(page)
  await expect(page.locator('html')).toHaveAttribute('data-yt-direct', 'off')
  expect(await innertube.direct()).toEqual([])
})

test('with direct requests failing, a search still shows through the catalog lane, which pauses the direct one', async ({ page }) => {
  test.setTimeout(240_000)
  const innertube = watchYoutube(page)
  await page.route('https://www.youtube.com/youtubei/**', (route) => route.abort('failed'))
  await page.goto('/results?search_query=blender')
  await searchShown(page)
  await expect(page.locator('html')).toHaveAttribute('data-yt-direct', 'skipped')
  expect((await innertube.direct()).length).toBeGreaterThan(0)
})

// Firefox refuses youtubei.js's preflighted shape, so this is the case the simple shape exists for
test('in Firefox, a search sends InnerTube from the engine frame', async ({ baseURL }) => {
  test.setTimeout(240_000)
  // the runner hands every browser type the config's launch options, so Chrome's executable and arguments are cleared
  const browser = await firefox.launch({
    headless: true,
    executablePath: undefined,
    args: [],
    firefoxUserPrefs: { 'media.volume_scale': '0.0' },
  })
  try {
    const page = await browser.newPage()
    await dismissFknNotice(page)
    const innertube = watchYoutube(page)
    await page.goto(`${baseURL}/results?search_query=blender`)
    await searchShown(page)
    await expect(page.locator('html')).toHaveAttribute('data-yt-direct', 'on')
    const direct = await innertube.direct()
    expect(direct.map(({ url }) => new URL(url).pathname)).toContain('/youtubei/v1/search')
    for (const request of direct) expectSimple(request)
    } finally {
    await browser.close()
  }
})

test.describe('with the FKN extension installed', () => {
  test('a search sends InnerTube from the engine frame and the rest through the extension', async ({ baseURL }) => {
    test.setTimeout(240_000)
    const build = extensionBuild(process.env)
    test.skip(build.skip !== undefined, `YT_EXTENSION_BUILD=skip: ${build.skip}`)
    const context = await chromium.launchPersistentContext('', {
      headless: true,
      ...extensionChromiumOptions(),
      // playwright's --disable-extensions default defeats the load, and --load-extension no longer works
      ignoreDefaultArgs: ['--disable-extensions'],
      args: ['--mute-audio', '--enable-unsafe-extension-debugging', '--autoplay-policy=no-user-gesture-required'],
      viewport: { width: 1440, height: 900 },
    })
    try {
      const session = await context.browser()!.newBrowserCDPSession()
      await session.send('Extensions.loadUnpacked' as 'Browser.getVersion', { path: build.path } as object)
      if (!context.serviceWorkers().length) await context.waitForEvent('serviceworker')

      const page = await context.newPage()
      await dismissFknNotice(page)
      const innertube = watchYoutube(page)
      const egress: string[] = []
      page.on('console', (message) => {
        if (message.text().includes('egress →')) egress.push(message.text())
      })
      await page.goto(`${baseURL}/results?search_query=blender`, { waitUntil: 'domcontentloaded' })
      await searchShown(page)
      await expect(page.locator('html')).toHaveAttribute('data-fkn-extension', 'true')
      await expect(page.locator('html')).toHaveAttribute('data-yt-direct', 'on')
      await expect.poll(() => egress.length, { timeout: 30_000 }).toBeGreaterThan(0)
      expect(egress.join(' ')).toContain('FKN extension')

      const direct = await innertube.direct()
      expect(direct.map(({ url }) => new URL(url).pathname)).toContain('/youtubei/v1/search')
      for (const request of direct) expectSimple(request)
        } finally {
      await context.close()
    }
  })
})
