#!/usr/bin/env node
// Generates the icon files in public/ from src/theme/app-icon.ts, and the store listing artwork from that and `build/`.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { chromium } from 'playwright'

import { buildAppIconSvg } from '../src/theme/app-icon.ts'
import { BRAND_BLACK, BRAND_YELLOW } from '../src/theme/palette.ts'
import { hideFrames } from '../tests/browser/hide-frames.ts'

const ROOT = resolve(import.meta.dirname, '..')
const BUILD_DIR = join(ROOT, 'build')
const STORE_DIR = join(ROOT, 'store')
const ICONS_DIR = join(ROOT, 'public/icons')
const CHROME = process.env.FTUBE_CHROME ?? '/etc/profiles/per-user/banou/bin/google-chrome'

/** The channels that somebody without an account follows in the picture of their Subscriptions. */
const FOLLOWS = [
  { id: 'UCz75RVbH8q2jdBJ4SnwuZZQ', name: 'Blender Studio' },
  { id: 'UCIBaDdAbGlFDeS33shmlD0A', name: 'European Space Agency, ESA' },
  { id: 'UCrHXK2A9JtiexqwHuWGeSMg', name: 'CERN' },
  { id: 'UCUHW94eEFW7hkUMVaZz4eDg', name: 'minutephysics' },
]

const onlyArg = (() => {
  const index = process.argv.indexOf('--only')
  return index === -1 ? undefined : process.argv[index + 1]
})()

const TYPES = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.mjs': 'text/javascript',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

const serveBuild = () =>
  new Promise((listening) => {
    const server = createServer((request, response) => {
      const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname)
      const rel = path.replace(/^\/+/, '')
      const candidates = rel ? [rel, `${rel}.html`] : ['index.html']
      const found = !path.includes('..')
        ? candidates.map((name) => join(BUILD_DIR, name)).find((file) => existsSync(file) && statSync(file).isFile())
        : undefined
      const isAsset = path.startsWith('/assets/')
      const target = found ?? (isAsset ? join(BUILD_DIR, 'assets/404.html') : join(BUILD_DIR, 'index.html'))
      response.writeHead(isAsset && !found ? 404 : 200, {
        'content-type': TYPES[extname(target)] ?? 'application/octet-stream',
        'cache-control': isAsset ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate',
      })
      response.end(readFileSync(target))
    })
    server.listen(0, 'localhost', () => {
      const { port } = server.address()
      listening({ server, origin: `http://localhost:${port}` })
    })
  })

const toWebp = (pngPath, webpPath, quality = 85) => {
  const { status, stderr } = spawnSync(
    'ffmpeg',
    ['-loglevel', 'error', '-y', '-i', pngPath, '-c:v', 'libwebp', '-quality', String(quality), '-pix_fmt', 'yuv420p', webpPath],
    { encoding: 'utf8' },
  )
  if (status !== 0) throw new Error(`ffmpeg failed on ${webpPath}: ${stderr}`)
}

const buildIco = (entries) => {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(entries.length, 4)

  const dir = Buffer.alloc(entries.length * 16)
  let offset = header.length + dir.length
  for (let i = 0; i < entries.length; i++) {
    const { size, data } = entries[i]
    const pos = i * 16
    dir.writeUInt8(size >= 256 ? 0 : size, pos)
    dir.writeUInt8(size >= 256 ? 0 : size, pos + 1)
    dir.writeUInt8(0, pos + 2)
    dir.writeUInt8(0, pos + 3)
    dir.writeUInt16LE(1, pos + 4)
    dir.writeUInt16LE(32, pos + 6)
    dir.writeUInt32LE(data.length, pos + 8)
    dir.writeUInt32LE(offset, pos + 12)
    offset += data.length
  }
  return Buffer.concat([header, dir, ...entries.map((entry) => entry.data)])
}

const brandArtHtml = ({ iconAt, cover = false }) => `<!doctype html>
<meta charset="utf-8">
<style>
  @font-face {
    font-family: 'Roboto';
    font-weight: 300 700;
    src: url('data:font/woff2;base64,${readFileSync(join(ROOT, 'src/fonts/roboto-latin.woff2'), 'base64')}');
  }
  body {
    display: grid;
    justify-items: center;
    align-content: start;
    gap: 40px;
    margin: 0;
    background: ${BRAND_BLACK};
    color: #ffffff;
    font: 700 92px/1 'Roboto';
    letter-spacing: -0.02em;
  }
  svg {
    width: 220px;
    margin-top: calc(${iconAt} - 110px);
  }
  div { text-align: center; }
  small {
    display: block;
    margin-top: 22px;
    color: color-mix(in srgb, ${BRAND_YELLOW} 48%, white);
    font: 500 40px/1.2 'Roboto';
    letter-spacing: normal;
  }
</style>
${buildAppIconSvg('default', undefined, 'dark')}
${cover ? '<div>FTube<small>YouTube, your way</small></div>' : ''}`

const generateIcons = async (browser) => {
  mkdirSync(ICONS_DIR, { recursive: true })
  const icon = buildAppIconSvg('default')
  const full = buildAppIconSvg('default', undefined, 'light', true)
  const png = async (svg, size) => {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 })
    await page.setContent(`<!doctype html><style>body{margin:0}svg{display:block}</style>${svg}`)
    const data = await page.screenshot({ omitBackground: true })
    await page.close()
    return data
  }

  writeFileSync(join(ROOT, 'public/favicon.svg'), icon)
  const tabIcons = []
  for (const size of [16, 32, 48]) tabIcons.push({ size, data: await png(icon, size) })
  writeFileSync(join(ROOT, 'public/favicon.ico'), buildIco(tabIcons))
  // Chrome compares the addresses in app.webmanifest and not the pictures, so an app that is already installed gets a new
  // look only under new names
  for (const [name, svg, size] of [
    ['ftube-192', icon, 192],
    ['ftube-512', icon, 512],
    ['ftube-maskable-512', full, 512],
    ['apple-touch-icon', full, 180],
  ]) writeFileSync(join(ICONS_DIR, `${name}.png`), await png(svg, size))
  console.log('generated public/favicon.svg, public/favicon.ico and public/icons/*.png')
}

const generateBrandArt = async (browser, work) => {
  mkdirSync(STORE_DIR, { recursive: true })
  for (const [name, width, height, html] of [
    ['background', 2560, 826, brandArtHtml({ iconAt: '38vh' })],
    ['cover', 600, 900, brandArtHtml({ iconAt: '39vh', cover: true })],
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    await page.setContent(html, { waitUntil: 'load' })
    const png = join(work, `${name}.png`)
    await page.screenshot({ path: png })
    await page.close()
    const out = join(STORE_DIR, `${name}.webp`)
    toWebp(png, out, 88)
    console.log(`store/${name}.webp (${statSync(out).size} bytes)`)
  }
}

const waitImagesLoaded = (page, count = 4) =>
  page.waitForFunction(
    (needed) => {
      const imgs = Array.from(document.querySelectorAll('img')).filter((img) => {
        const rect = img.getBoundingClientRect()
        return rect.width > 40 && rect.height > 40
      })
      const ready = imgs.filter((img) => img.complete && img.naturalWidth > 0)
      return ready.length >= needed
    },
    count,
    { timeout: 90_000 },
  )

const openAppPage = async (browser, origin, userAgent, device, path, follows) => {
  const context = await browser.newContext({ ...device, userAgent, locale: 'en-US' })
  await context.route('https://returnyoutubedislikeapi.com/**', (route) =>
    route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { likes: 48200, dislikes: 310 } }))
  await context.route('https://sponsor.ajay.app/**', (route) =>
    route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, json: [] }))
  const page = await context.newPage()
  await page.addInitScript(hideFrames, 'iframe[title="FKN"]')
  await page.addInitScript((follows) => {
    if (window === top) localStorage.setItem('yt-client:follows', JSON.stringify({ follows }))
  }, follows.map((channel) => ({ ...channel, updatedAt: 1 })))
  await page.goto(`${origin}${path}`)
  await page.waitForFunction(() => document.documentElement.dataset.engine === 'ready', null, { timeout: 90_000 })
  return { context, page }
}

const captureShots = async (browser, work) => {
  if (!existsSync(join(BUILD_DIR, 'index.html'))) {
    throw new Error('build/index.html is missing: run `npm run build` first')
  }
  mkdirSync(STORE_DIR, { recursive: true })
  const { server, origin } = await serveBuild()
  const userAgent = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browser.version()} Safari/537.36`
  const desktop = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 }
  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }

  const capture = async (name, device, path, ready, follows = []) => {
    if (onlyArg && onlyArg !== 'shots' && onlyArg !== name) return
    console.log(`capturing ${name} (${path})...`)
    const { context, page } = await openAppPage(browser, origin, userAgent, device, path, follows)
    await ready(page)
    await page.waitForTimeout(500)
    const png = join(work, `${name}.png`)
    await page.screenshot({ path: png })
    await context.close()
    const out = join(STORE_DIR, `${name}.webp`)
    toWebp(png, out, 84)
    console.log(`store/${name}.webp (${statSync(out).size} bytes)`)
  }

  try {
    await capture('watch', desktop, '/watch?v=aqz-KE-bpKQ', async (page) => {
      await page.locator('h1').first().waitFor({ timeout: 90_000 })
      await page.waitForFunction(
        () => {
          const video = document.querySelector('video')
          return Boolean(video && video.readyState >= 2 && video.videoWidth > 0 && video.currentTime > 1)
        },
        null,
        { timeout: 120_000 },
      )
      await page.locator('video').evaluate(async (video) => {
        if (Math.abs(video.currentTime - 25) > 1) {
          video.currentTime = 25
          await Promise.race([
            new Promise((done) => video.addEventListener('seeked', done, { once: true })),
            new Promise((done) => setTimeout(done, 15_000)),
          ])
        }
        video.pause()
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      })
      await waitImagesLoaded(page, 4)
    })
    await capture('search', desktop, '/results?search_query=blender+open+movies', async (page) => {
      await page.locator('article.result').first().waitFor({ timeout: 90_000 })
      await waitImagesLoaded(page, 4)
    })
    await capture('channel', desktop, '/@BlenderOfficial/videos', async (page) => {
      await page.locator('h1').first().waitFor({ timeout: 90_000 })
      await waitImagesLoaded(page, 6)
    })
    await capture('phone', phone, '/results?search_query=blender+open+movies', async (page) => {
      await page.locator('article.result').first().waitFor({ timeout: 90_000 })
      await waitImagesLoaded(page, 2)
    })
    // for README.md alone
    await capture('subscriptions', phone, '/feed/subscriptions', async (page) => {
      await waitImagesLoaded(page, 4)
      // streams and Shorts join after the videos
      await page.waitForTimeout(10_000)
      await page.locator('main article').first().evaluate((card) => scrollBy(0, card.getBoundingClientRect().top - 72))
      await waitImagesLoaded(page, 4)
    }, FOLLOWS)
  } finally {
    await new Promise((done) => server.close(done))
  }
}

const work = mkdtempSync(join(tmpdir(), 'ftube-art-'))
const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-blink-features=AutomationControlled'],
  ignoreDefaultArgs: ['--enable-automation'],
})

try {
  if (!onlyArg || onlyArg === 'icons') await generateIcons(browser)
  if (!onlyArg || onlyArg === 'art') await generateBrandArt(browser, work)
  if (onlyArg !== 'icons' && onlyArg !== 'art') await captureShots(browser, work)
} finally {
  await browser.close()
  rmSync(work, { recursive: true, force: true })
}
