import type { Request } from '@playwright/test'

import { plainTest as test } from './test'

const ARMS = (process.env.ARMS ?? '').split(' ').filter(Boolean).map(pair => pair.split('='))
const ROUNDS = Number(process.env.ROUNDS ?? 4)
const VIDEOS = (process.env.VIDEOS ?? 'video=dQw4w9WgXcQ').split(' ').map(pair => pair.split('='))

for (let round = 0; round < ROUNDS; round += 1) {
  for (const [video, id] of VIDEOS) {
    for (const [arm, base] of round % 2 ? [...ARMS].reverse() : ARMS) {
      test(`${video} ${arm} ${round}`, async ({ page, context }) => {
        test.setTimeout(120_000)
        await page.setViewportSize({ width: 680, height: 400 })
        const start = Date.now()
        const done: { url: string, at: number, bytes: number, type: string, up: number }[] = []
        const pending: Promise<void>[] = []
        let asked = 0
        context.on('request', () => { asked += 1 })
        const finished = (request: Request) => {
          const at = Date.now() - start
          pending.push(request.sizes().then(({ responseBodySize, responseHeadersSize, requestBodySize, requestHeadersSize }) => {
            done.push({ url: request.url(), at, bytes: responseBodySize + responseHeadersSize, type: request.resourceType(), up: requestBodySize + requestHeadersSize })
          }).catch(() => {}))
        }
        context.on('requestfinished', finished)
        const sockets: { url: string, down: number, up: number, at: number }[] = []
        page.on('websocket', socket => {
          const entry = { url: socket.url().slice(0, 60), down: 0, up: 0, at: Date.now() - start }
          sockets.push(entry)
          socket.on('framereceived', ({ payload }) => { entry.down += payload.length })
          socket.on('framesent', ({ payload }) => { entry.up += payload.length })
        })
        const site = 'https://a-site.example/'
        await page.route(site, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><body style="margin:10px"><iframe width="640" height="360" style="border:0" src="${base}/embed/${id}" allow="autoplay"></iframe>` }))
        await page.goto(site, { waitUntil: 'commit' })
        const embed = page.frameLocator('iframe')
        const seen = async (selector: string, ms: number) => {
          try {
            await embed.locator(selector).first().waitFor({ timeout: ms })
            return Date.now() - start
          } catch { return undefined }
        }
        const picture = (async () => {
          try {
            await embed.locator('.embed-poster').first().waitFor({ timeout: 30_000 })
            await embed.locator('.embed-poster').first().evaluate(node => new Promise<void>(resolve => {
              const image = node as HTMLImageElement
              if (image.complete && image.naturalWidth > 120) resolve()
              else image.addEventListener('load', () => { if (image.naturalWidth > 120) resolve() })
            }))
            return Date.now() - start
          } catch { return undefined }
        })()
        const [pictureAt, wordsAt] = await Promise.all([picture, seen('[data-refusal]', video === 'video' ? 14_000 : 40_000)])
        await page.waitForTimeout(6_000)
        await Promise.all(pending)
        const before = done.filter(({ at }) => at <= (pictureAt ?? 0))
        const sum = (rows: typeof done) => rows.reduce((total, { bytes }) => total + bytes, 0)
        console.log('COST', JSON.stringify({ video, arm, round, pictureAt, wordsAt, asked, before: [before.length, sum(before)], all: [done.length, sum(done)], scripts: [done.filter(({ type }) => type === 'script').length, sum(done.filter(({ type }) => type === 'script'))], sockets: sockets.map(({ url, down, up }) => [url, down, up]) }))
        if (round === 0) for (const { url, at, bytes, type } of done.sort((a, b) => a.at - b.at)) console.log('ROW', video, arm, at, bytes, type, url.replace(/\?.*/, '?').slice(0, 130))
      })
    }
  }
}
