import type { Page } from '@playwright/test'

import { installQualityPlayback } from './quality-playback'
import { expect, test } from './test'

const open = async (page: Page, query: string, options?: Parameters<typeof installQualityPlayback>[1]) => {
  await installQualityPlayback(page, options)
  await page.goto('/embed/dockvid0001?autoplay=1&mute=1&ui=0&enablejsapi=1' + query)
  const video = page.locator('video')
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(0)
  return video
}

for (const [scenario, options] of [
  ['with fast transfers', {}],
  ['when HD also fits the initial bandwidth guess', { bitrate: 950_000 }],
  ['after a zero-size embed becomes visible', { hidden: true }],
  ['when the audio arrives after the picture', { lateAudio: true }],
] as const) {
  test(`sharper Auto shows HD over a buffered opening ${scenario}`, async ({ page }) => {
    const video = await open(page, '&preferHighQuality=1', options)
    if ('hidden' in options) {
      await expect(video).toHaveJSProperty('clientHeight', 0)
      await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.buffered.end(0))).toBeGreaterThan(15)
      await expect(video).toHaveJSProperty('videoHeight', 144)
      await page.evaluate(() => document.documentElement.classList.add('shown'))
    }
    await expect(video).toHaveJSProperty('videoHeight', 720, { timeout: 6_000 })
    await expect(video).toHaveAttribute('data-hd-at', /.+/)
    const at = Number(await video.getAttribute('data-hd-at'))
    expect(at).toBeLessThan(6)
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(at + 0.5)
    await expect(page.locator('html')).not.toHaveAttribute('data-stalled', 'yes')
  })
}

for (const [condition, query, ms] of [
  ['ordinary embed', '', 12],
  ['slow connection', '&preferHighQuality=1', 180],
  ['cached transfers only', '&preferHighQuality=1', 0],
  ['Data Saver', '&preferHighQuality=1', 12],
  ['manual quality', '&preferHighQuality=1&quality=144', 12],
] as const) {
  test(`the buffered opening stays at 144p with ${condition}`, async ({ page }) => {
    if (condition === 'Data Saver') {
      await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } }))
    }
    const video = await open(page, query, { elapsedMs: ms })
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.buffered.end(0))).toBeGreaterThan(15)
    await expect(video).toHaveJSProperty('videoHeight', 144)
    await expect(page.locator('html')).not.toHaveAttribute('data-hd-requested', 'yes')
    if (condition === 'manual quality') {
      const choose = (quality: string) => page.evaluate(value => {
        window.postMessage({ event: 'command', func: 'setPlaybackQuality', args: [value] }, location.origin)
      }, quality)
      await choose('auto')
      await expect(video).toHaveJSProperty('videoHeight', 720, { timeout: 6_000 })
      await choose('tiny')
      await expect(video).toHaveJSProperty('videoHeight', 144, { timeout: 6_000 })
    }
  })
}
