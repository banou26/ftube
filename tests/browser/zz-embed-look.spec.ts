import type { Page } from '@playwright/test'

import { hideFknNotice, plainTest as test } from './test'

const { NAME = '', LIVE = '' } = process.env
const base = LIVE.replace(/\/$/, '')

const VIDEOS = {
  stream: 'PhI1EBqEcmc', premiere: 'RMViH75PhCI', far: 'c7K6RInG3Dw', film: 'YF0lpFHGO-M', free: 'NfKTserUv1Y', gone: 'aaaaaaaaaaa', ended: 'jfKfPfyJRdk', age: 'HtVdAasjOgU', members: 'CNbsMah32Ss', video: 'dQw4w9WgXcQ',
} as const
type Name = keyof typeof VIDEOS

const said = (target: Page | import('@playwright/test').Frame) => target.evaluate(() => {
  const player = document.querySelector('[data-player-root]')
  const box = (selector: string) => {
    const node = player?.querySelector(selector)
    if (!node) return undefined
    const { x, y, width, height } = node.getBoundingClientRect()
    return [x, y, width, height].map(Math.round).join(',')
  }
  return {
    refusal: player?.querySelector<HTMLElement>('[data-refusal]')?.innerText,
    slate: box('.refusal-slate'), play: box('[data-embed-play]'), brand: box('[data-control-id="embed-brand"]'), titleBar: player?.querySelector<HTMLElement>('[data-embed-title-bar]')?.innerText,
    spinner: box('.spinner'), clock: player?.querySelector<HTMLElement>('[data-control-id="time"]')?.innerText, poster: box('.poster, .embed-poster'), status: player?.querySelector<HTMLElement>('.playback-status, [data-embed-status]')?.innerText,
    overflow: document.documentElement.scrollWidth > innerWidth,
  }
})

const settled = async (target: Page | import('@playwright/test').Frame, selector: string, ms = 45_000) => {
  const start = Date.now()
  await target.locator(selector).first().waitFor({ timeout: ms }).catch(() => {})
  return Date.now() - start
}

const SIZES = [['wide', 1440, 900, 'light'], ['wide', 1440, 900, 'dark'], ['phone', 390, 844, 'light'], ['small', 320, 640, 'dark']] as const

for (const name of ['stream', 'premiere', 'film', 'free', 'video'] as Name[]) {
  for (const [size, width, height, scheme] of SIZES) {
    test(`watch ${name} ${size} ${scheme}`, async ({ page }) => {
      test.setTimeout(150_000)
      await hideFknNotice(page)
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ colorScheme: scheme })
      await page.goto(`${base}/watch?v=${VIDEOS[name]}`)
      const ms = await settled(page, name === 'video' ? '[data-player-root] video' : '[data-player-root] [data-refusal]', 60_000)
      if (name === 'video') {
        await page.waitForFunction(() => [...document.querySelectorAll('video')].some(video => video.currentTime > 2), undefined, { timeout: 60_000 }).catch(() => {})
        await page.locator('[data-player-root] video').hover().catch(() => {})
      }
      await page.waitForTimeout(3_000)
      console.log('SAID watch', NAME, name, size, scheme, ms, JSON.stringify(await said(page)))
      await page.screenshot({ path: `look/watch-${name}-${size}-${scheme}-${NAME}.png` })
    })
  }
}

const EMBEDS = [['mid', 640, 360], ['small', 320, 180], ['wide', 1280, 720]] as const
for (const name of ['stream', 'premiere', 'far', 'film', 'free', 'gone', 'ended', 'age', 'members', 'video'] as Name[]) {
  for (const [size, width, height] of EMBEDS) {
    if (size === 'wide' && !['stream', 'video', 'gone'].includes(name)) continue
    test(`embed ${name} ${size}`, async ({ page }) => {
      test.setTimeout(150_000)
      await page.setViewportSize({ width: width + 20, height: height + 20 })
      const site = base.startsWith('https') ? 'https://a-site.example/' : `${base}/__test_embed_host__`
      await page.route(site, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><body style="margin:10px;background:#fff"><script>
        window.heard = []
        addEventListener('message', event => { try { const said = JSON.parse(event.data); if (said.event === 'onError' || said.event === 'onStateChange') heard.push([said.event, said.info]) } catch {} })
        </script><iframe width="${width}" height="${height}" style="border:0;display:block" src="${base}/embed/${VIDEOS[name]}?enablejsapi=1" allow="autoplay" onload="const send = () => this.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1 }), '*'); send(); setTimeout(send, 3000)"></iframe>` }))
      await page.goto(site)
      const frame = page.frames().find(one => one.url().includes('/embed/'))!
      const first = await settled(frame, '[data-embed-play], [data-refusal]')
      const ms = first + await settled(frame, '[data-refusal]', name === 'video' || name === 'age' ? 12_000 : 45_000)
      await page.waitForTimeout(2_000)
      const heard = () => page.evaluate(() => JSON.stringify((window as unknown as { heard: unknown[] }).heard))
      console.log('SAID embed before', NAME, name, size, first, ms, JSON.stringify(await said(frame)), await heard())
      await page.screenshot({ path: `look/embed-${name}-${size}-before-${NAME}.png` })
      if (!['stream', 'premiere', 'video'].includes(name)) return
      await page.mouse.click(10 + width / 2, 10 + height / 2 - 20)
      await frame.waitForFunction(() => { const video = document.querySelector('video'); return document.querySelector('[data-refusal]') || (video && video.currentTime > 1.5) }, undefined, { timeout: 60_000 }).catch(() => {})
      await page.waitForTimeout(1_500)
      if (name === 'video') { await page.mouse.move(10 + width / 2, 10 + height / 2 + 10); await page.waitForTimeout(500) }
      console.log('SAID embed after', NAME, name, size, JSON.stringify(await said(frame)), await heard())
      await page.screenshot({ path: `look/embed-${name}-${size}-after-${NAME}.png` })
    })
  }
}
