import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'

import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'

import { installEngineHook } from './mock-engine'
import { expect, test } from './test'

const OSRA_BUILD = resolve(import.meta.dirname, '../../node_modules/osra/build')

const startHostServer = async (html: string) => {
  const server = createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname)
    if (pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      response.end(html)
      return
    }
    if (pathname.startsWith('/osra/') && !pathname.includes('..')) {
      const full = join(OSRA_BUILD, pathname.slice('/osra/'.length))
      if (full.startsWith(OSRA_BUILD) && existsSync(full) && statSync(full).isFile()) {
        response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' })
        response.end(readFileSync(full))
        return
      }
    }
    response.writeHead(404, { 'content-type': 'text/plain' })
    response.end('Not found')
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://localhost:${port}/`,
    close: () => new Promise<void>(done => server.close(() => done())),
  }
}

const THUMB = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#1e293b"/></svg>',
)}`

const SHAKA_PACKAGE_MOCK_JS = `
export const startShakaPlayback = async (options) => {
  const video = options.video
  video.dataset.preferHighQuality = String(options.preferHighQuality === true)
  await new Promise((resolve) => setTimeout(resolve, 60))
  if (options.signal?.aborted) throw options.signal.reason

  const durations = { embedvid1: 30, prevvid0002: 45 }
  const duration = durations[options.videoId] || 30
  let paused = options.autoPlay === false
  let ended = false
  let currentTime = options.startTime || 0

  Object.defineProperty(video, 'duration', { configurable: true, get: () => duration })
  Object.defineProperty(video, 'readyState', { configurable: true, get: () => 4 })
  Object.defineProperty(video, 'paused', { configurable: true, get: () => paused })
  Object.defineProperty(video, 'ended', { configurable: true, get: () => ended })
  Object.defineProperty(video, 'videoHeight', { configurable: true, get: () => 720 })
  Object.defineProperty(video, 'currentTime', {
    configurable: true,
    get: () => currentTime,
    set: (value) => {
      const next = Number(value)
      currentTime = Number.isFinite(next) ? Math.max(0, Math.min(duration, next)) : 0
      if (currentTime < duration) ended = false
      video.dispatchEvent(new Event('seeking'))
      video.dispatchEvent(new Event('seeked'))
      video.dispatchEvent(new Event('timeupdate'))
    },
  })
  Object.defineProperty(video, 'buffered', {
    configurable: true,
    get: () => ({ length: 1, start: () => 0, end: () => duration }),
  })
  video.play = async () => {
    if (!paused) return
    paused = false
    video.dispatchEvent(new Event('play'))
    video.dispatchEvent(new Event('playing'))
  }
  video.pause = () => {
    if (paused) return
    paused = true
    video.dispatchEvent(new Event('pause'))
  }

  const timer = setInterval(() => {
    if (!paused && !ended) {
      currentTime = Math.min(duration, currentTime + 0.25)
      video.dispatchEvent(new Event('timeupdate'))
    }
  }, 80)

  return {
    player: {
      isLive: () => false,
      seekRange: () => ({ start: 0, end: duration }),
      getVariantTracks: () => [{ active: true, width: 1280, height: 720, frameRate: 30 }],
      getBufferedInfo: () => ({ total: [{ start: 0, end: duration }] }),
      configure: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      destroy: async () => {},
    },
    heights: [1080, 720, 480],
    storyboards: [],
    isLive: false,
    audioTracks: [],
    audioTrackId: undefined,
    hasDrc: () => false,
    captionTracks: [],
    translationLanguages: [],
    play: () => video.play(),
    selectQuality: async () => {},
    selectAudio: async () => {},
    selectCaption: async () => {},
    destroy: async () => clearInterval(timer),
  }
}
`

const installOfflinePackageEnv = async (page: Page) => {
  await page.route('**/src/player/shaka.ts*', route =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: SHAKA_PACKAGE_MOCK_JS }))
  await page.route('https://fkn.app/**', route =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }))
  await page.route('https://i.ytimg.com/**', route =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#111827"/></svg>' }))
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => {
      switch (method) {
        case 'session':
          return { signedIn: false, accounts: [] }
        case 'watch': {
          const videoId = typeof args[0] === 'string' ? args[0] : 'embedvid1'
          return {
            id: videoId,
            unavailableText: null,
            isLive: false,
            hasChatReplay: false,
            concurrentViewers: null,
            title: `Package Title: ${videoId}`,
            isMembersOnly: false,
            commentsHidden: true,
            viewCountText: '10,000 views',
            publishedDateText: 'Nov 28, 2026',
            shortViewCountText: '10K views',
            relativeDateText: '1d ago',
            hashtags: [],
            likeCount: 100,
            likeCountText: '100',
            commentCountText: '0',
            description: 'Mock package video',
            descriptionRuns: [],
            likeStatus: 'INDIFFERENT',
            channel: {
              id: 'UC_SAME_CHANNEL',
              name: 'Embed Channel',
              avatar: THUMB,
              handle: '@embedchannel',
              subscriberCountText: '100K',
              isSubscribed: false,
              notificationLevel: 'NONE',
              isVerified: true,
              isVerifiedArtist: false,
            },
            byline: null,
            collaborators: null,
            relatedCursor: null,
            relatedChips: [],
            autoplayId: null,
            chapters: [],
            heatmap: [],
            transcriptPanel: null,
            music: null,
            channelCard: null,
            cardTeasers: [],
            related: [],
            playlist: null,
          }
        }
        case 'openPlayback':
          return { id: `session-${typeof args[0] === 'string' ? args[0] : 'v'}` }
        case 'endScreen':
          return []
        case 'askRefusal':
          return undefined
        case 'closePlayback':
        case 'prefetchPlayback':
        case 'warmPlayback':
          return null
        default:
          return next(...args)
      }
    },
  }), undefined, { allowSubframes: true })
}

test('packages.mount ftube-embed@1 protocol boots mounted playback, serves commands/events, and returns to standby on close', async ({ page, baseURL }) => {
  await installOfflinePackageEnv(page)
  const devUrl = new URL(baseURL ?? 'http://localhost:4561')
  const frameOrigin = `${devUrl.protocol}//ftube.sdbx.localhost${devUrl.port ? `:${devUrl.port}` : ''}`
  const host = await startHostServer(`<!doctype html>
<html>
<body style="margin:0;background:transparent;">
  <script type="module">
    import { expose } from '/osra/index.js';
    window.__pkgEvents = [];
    const frameOrigin = ${JSON.stringify(frameOrigin)};
    const iframe = document.createElement('iframe');
    iframe.id = 'ftube-pkg';
    iframe.width = '640';
    iframe.height = '360';
    iframe.style.border = '0';

    window.__connectPackage = async () => {
      const channel = new MessageChannel();
      channel.port1.start();
      iframe.contentWindow.postMessage(
        {
          type: 'fkn-packages-port',
          from: 'https://stub.fkn.app',
          protocol: 'ftube-embed@1',
          uri: 'npm:@banou/ftube',
          name: '@banou/ftube',
          version: '0.0.78',
        },
        frameOrigin,
        [channel.port2],
      );
      window.__ftubeRemote = await expose(
        {
          initial: {
            videoId: 'embedvid1',
            preferHighQuality: true,
            chromeless: true,
            fit: 'cover',
            autoplay: true,
            mute: true,
            loop: true,
            playlist: ['embedvid1'],
          },
          onReady: () => { window.__pkgEvents.push({ type: 'ready' }); },
          onStateChange: (state) => { window.__pkgEvents.push({ type: 'state', state }); },
          onError: (code) => { window.__pkgEvents.push({ type: 'error', code }); },
          onInfo: (info) => { window.__pkgEvents.push({ type: 'info', info }); },
        },
        {
          transport: {
            receive: channel.port1,
            emit: (msg, transfer) => channel.port1.postMessage(msg, transfer ?? []),
          },
          key: 'fkn-packages-connection',
        },
      );
    };

    window.addEventListener('message', (event) => {
      if (event.source !== iframe.contentWindow || event.origin !== frameOrigin) return;
      if (event.data?.type !== 'fkn-packages-ready') return;
      window.__pkgEvents.push({ type: 'fkn-packages-ready' });
    });

    window.__frameOrigin = frameOrigin;
    iframe.src = frameOrigin + '/';
    document.body.appendChild(iframe);
  </script>
</body>
</html>`)

  try {
    await page.goto(host.url)
    const frame = page.frameLocator('#ftube-pkg')

    await expect.poll(() => page.evaluate(() =>
      (window as unknown as { __pkgEvents: { type: string }[] }).__pkgEvents.filter(e => e.type === 'fkn-packages-ready').length,
    ), { timeout: 20_000 }).toBe(1)

    // Before connecting a port, mounted *.sdbx.localhost boot sits in transparent standby with no app chrome.
    await expect(frame.locator('[data-embed-standby="true"]')).toBeAttached({ timeout: 10_000 })
    await expect(frame.locator('header, nav')).toHaveCount(0)

    await page.evaluate(() => (window as unknown as { __connectPackage: () => Promise<void> }).__connectPackage())

    await expect.poll(() => page.evaluate(() =>
      (window as unknown as { __pkgEvents: { type: string }[] }).__pkgEvents.filter(e => e.type === 'ready').length,
    ), { timeout: 20_000 }).toBe(1)

    await expect(frame.locator('[data-embed-root="true"]')).toHaveAttribute('data-embed-chromeless', 'true')
    await expect(frame.locator('[data-embed-root="true"]')).toHaveAttribute('data-embed-video-id', 'embedvid1')
    await expect(frame.locator('header, nav')).toHaveCount(0)

    const video = frame.locator('video')
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 10_000 }).toBeGreaterThan(0.2)
    await expect(video).toHaveAttribute('data-prefer-high-quality', 'true')

    await page.evaluate(async () => {
      const remote = (window as unknown as {
        __ftubeRemote: {
          pauseVideo: () => Promise<void>
          unMute: () => Promise<void>
          setVolume: (v: number) => Promise<void>
        }
      }).__ftubeRemote
      await remote.pauseVideo()
      await remote.unMute()
      await remote.setVolume(55)
    })
    await expect(frame.locator('[data-embed-root="true"]')).toHaveAttribute('data-embed-state', '2', { timeout: 10_000 })

    const info = await page.evaluate(async () => {
      const remote = (window as unknown as { __ftubeRemote: { getInfo: () => Promise<{ muted: boolean, volume: number, videoData?: { video_id?: string } } | null> } }).__ftubeRemote
      return await remote.getInfo()
    })
    expect(info?.muted).toBe(false)
    expect(info?.volume).toBe(55)
    expect(info?.videoData?.video_id).toBe('embedvid1')

    // Switch video in place and send same-tick commands (H2): commands must queue onto the new player rather than old video.
    await page.evaluate(async () => {
      const remote = (window as unknown as {
        __ftubeRemote: {
          open: (opts: unknown) => Promise<void>
          seekTo: (seconds: number) => Promise<void>
          mute: () => Promise<void>
        }
      }).__ftubeRemote
      await Promise.all([
        remote.open({ videoId: 'prevvid0002', chromeless: true, fit: 'cover', autoplay: true, mute: false }),
        remote.seekTo(12),
        remote.mute(),
      ])
    })
    await expect(frame.locator('[data-embed-root="true"]')).toHaveAttribute('data-embed-video-id', 'prevvid0002', { timeout: 10_000 })
    await expect.poll(() => page.evaluate(() =>
      (window as unknown as { __pkgEvents: { type: string }[] }).__pkgEvents.filter(e => e.type === 'ready').length,
    ), { timeout: 10_000 }).toBe(2)
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 10_000 }).toBeGreaterThanOrEqual(12)
    await expect(video).toHaveAttribute('data-prefer-high-quality', 'false')
    const nextInfo = await page.evaluate(async () => {
      const remote = (window as unknown as { __ftubeRemote: { getInfo: () => Promise<{ muted: boolean, videoData?: { video_id?: string } } | null> } }).__ftubeRemote
      return await remote.getInfo()
    })
    expect(nextInfo?.muted).toBe(true)
    expect(nextInfo?.videoData?.video_id).toBe('prevvid0002')

    // Closing the package connection pauses playback and returns FTube to transparent standby.
    await page.evaluate(() => {
      const w = window as unknown as { __frameOrigin: string }
      const iframe = document.getElementById('ftube-pkg') as HTMLIFrameElement
      iframe.contentWindow?.postMessage({ type: 'fkn-packages-close' }, w.__frameOrigin)
    })
    await expect(frame.locator('[data-embed-standby="true"]')).toBeAttached({ timeout: 10_000 })
  } finally {
    await host.close()
  }
})

test('does not start package host or accept ftube-embed@1 ports inside framed /embed routes', async ({ page }) => {
  await installOfflinePackageEnv(page)
  await page.route('**/__test_embed_host__', route =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html>
<html>
<body>
  <script>
    window.__readyMessages = 0;
    window.addEventListener('message', (event) => {
      if (event.data?.type === 'fkn-packages-ready') window.__readyMessages += 1;
    });
    const iframe = document.createElement('iframe');
    iframe.id = 'std-embed';
    iframe.src = '/embed/embedvid1?autoplay=1&mute=1&ui=0';
    document.body.appendChild(iframe);
  </script>
</body>
</html>`,
    }))

  await page.goto('/__test_embed_host__')
  const frame = page.frameLocator('#std-embed')
  await expect(frame.locator('[data-embed-root="true"]')).toHaveAttribute('data-embed-video-id', 'embedvid1', { timeout: 20_000 })
  await expect.poll(() => frame.locator('video').evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 10_000 }).toBeGreaterThan(0.1)
  await page.evaluate(() => {
    const channel = new MessageChannel()
    const iframe = document.getElementById('std-embed') as HTMLIFrameElement
    iframe.contentWindow?.postMessage(
      {
        type: 'fkn-packages-port',
        from: 'https://evil.example',
        protocol: 'ftube-embed@1',
        uri: 'npm:@banou/ftube',
        name: '@banou/ftube',
        version: '0.0.78',
      },
      location.origin,
      [channel.port2],
    )
  })
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const readyMessages = await page.evaluate(() => (window as unknown as { __readyMessages: number }).__readyMessages)
  expect(readyMessages).toBe(0)
  await expect(frame.locator('[data-embed-standby="true"]')).toHaveCount(0)
  await expect(frame.locator('[data-embed-root="true"]')).toHaveAttribute('data-embed-video-id', 'embedvid1')
})
