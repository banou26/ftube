import type { Frame, Page } from '@playwright/test'

import { hideFknNotice, plainTest as test } from './test'

const base = process.env.LIVE!.replace(/\/$/, '')
const VIDEOS = (process.env.VIDEOS ?? '').split(' ').filter(Boolean)
const MINUTES = Number(process.env.MINUTES ?? 25)

const seen = (target: Page | Frame) => target.evaluate(() => {
  const player = document.querySelector('[data-player-root]')
  const video = player?.querySelector('video')
  const text = (selector: string) => player?.querySelector<HTMLElement>(selector)?.innerText.replace(/\s*\n\s*/g, ' | ')
  return {
    says: text('[data-refusal]'), play: Boolean(player?.querySelector('[data-embed-play]')), spinner: Boolean(player?.querySelector('.spinner')),
    status: text('.playback-status, [data-embed-status]'), plays: Boolean(video && !video.paused && video.currentTime > 0 && video.readyState > 2),
  }
})

test.describe.configure({ mode: 'parallel' })

for (const id of VIDEOS) {
  for (const place of (process.env.PLACES ?? 'watch,embed pressed,embed').split(',')) {
    test(`${id} ${place}`, async ({ page }) => {
      test.setTimeout((MINUTES + 4) * 60_000)
      let target: Page | Frame = page
      if (place === 'watch') {
        await hideFknNotice(page)
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto(`${base}/watch?v=${id}`)
      } else {
        await page.setViewportSize({ width: 660, height: 380 })
        await page.route('https://a-site.example/', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><body style="margin:10px"><iframe width="640" height="360" style="border:0;display:block" src="${base}/embed/${id}" allow="autoplay"></iframe>` }))
        await page.goto('https://a-site.example/')
        target = page.frames().find(frame => frame.url().includes('/embed/'))!
        await target.locator('[data-refusal]').first().waitFor({ timeout: 60_000 }).catch(() => {})
        if (place === 'embed pressed') await page.mouse.click(330, 190)
      }
      const start = Date.now()
      let last = ''
      let shots = 0
      let playing = 0
      while (Date.now() - start < MINUTES * 60_000 && playing < 3) {
        const now = await seen(target).catch(error => ({ error: String(error).slice(0, 80), plays: false }))
        const line = JSON.stringify(now)
        if (line !== last) {
          const chat = await target.evaluate(() => {
            const rows = [...document.querySelectorAll('[data-chat-id]')]
            const kept = rows.filter(row => row.hasAttribute('data-was-here')).length
            for (const row of rows) row.setAttribute('data-was-here', '')
            return `${rows.length} chat rows, ${kept} of them from the look before`
          }).catch(() => '')
          console.log('START', id, place, new Date().toISOString().slice(11, 19), line, chat)
          last = line
          if (shots < 14) await page.screenshot({ path: `look/start-${id}-${place.replace(' ', '-')}-${String(shots).padStart(2, '0')}.png` })
          shots += 1
        }
        playing = now.plays ? playing + 1 : 0
        if (place === 'embed' && 'play' in now && now.play && Date.now() - start > 60_000) break
        await page.waitForTimeout(5_000)
      }
      await page.screenshot({ path: `look/start-${id}-${place.replace(' ', '-')}-end.png` })
      console.log('END', id, place, new Date().toISOString().slice(11, 19), last)
    })
  }
}
