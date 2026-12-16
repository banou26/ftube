import type { Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, test } from './test'

const settings = '/settings?section=addons'
const watch = '/watch?v=dockvid0001'
const ranges = [
  { category: 'intro', actionType: 'skip', segment: [10, 25] },
  { category: 'sponsor', actionType: 'skip', segment: [45, 60] },
  { category: 'outro', actionType: 'skip', segment: [60, 64] },
  { category: 'interaction', actionType: 'skip', segment: [75, 90] },
  { category: 'filler', actionType: 'skip', segment: [105, 125] },
]
const install = async (page: Page) => {
  await installMockPlayback(page)
  const requests: URL[] = []
  await page.route('https://sponsor.ajay.app/api/skipSegments/**', route => {
    requests.push(new URL(route.request().url()))
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: [
        { videoID: 'other', segments: [{ category: 'intro', actionType: 'skip', segment: [0, 160] }] },
        { videoID: 'dockvid0001', segments: ranges },
      ],
    })
  })
  return requests
}

test('category settings persist and the player previews each enabled color without changing legacy sponsor values', async ({ page }) => {
  await install(page)
  await page.goto(settings)
  const group = page.locator('[data-setting-target="sponsor-segments"]')
  await group.locator('summary').click()
  await expect(group.getByRole('combobox')).toHaveCount(9)
  const select = (name: string) => group.getByRole('combobox', { name })
  await expect(select('Sponsor action')).toHaveValue('auto')
  await expect(select('Filler action')).toHaveValue('ignore')
  const markerColor = group.getByLabel('Intro marker color')
  await markerColor.fill('#234567')
  await select('Intro action').selectOption('prompt')
  await select('Interaction reminder action').selectOption('timeline')
  await page.goto('/settings?section=player')
  const preview = page.locator('[data-preview-segment="intro"]')
  await expect(preview).toHaveCSS('background-color', 'rgb(35, 69, 103)')
  await expect(page.locator('[data-preview-sponsor-marker]')).toHaveCSS('background-color', 'rgb(0, 212, 0)')
  await page.goto(settings)
  await group.locator('summary').click()
  await group.getByLabel('Sponsor marker color').fill('#ca6517')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings')!).sponsorColor)).toBe('#ca6517')
  await page.reload()
  await group.locator('summary').click()
  await expect(select('Intro action')).toHaveValue('prompt')
  await expect(markerColor).toHaveValue('#234567')
  await group.getByRole('button', { name: 'Reset intro segment' }).click()
  await expect(select('Intro action')).toHaveValue('ignore')
  await expect(markerColor).toHaveValue('#00ffff')
  await expect(select('Interaction reminder action')).toHaveValue('timeline')
  await expect(group.getByLabel('Sponsor marker color')).toHaveValue('#ca6517')
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 850 })
    expect(await group.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  }
})

test('auto skip, a manual prompt, timeline only and ignore coexist on one video', async ({ page }) => {
  const requested = await install(page)
  await page.addInitScript(() => {
    if (window === top) localStorage.setItem('yt-client:settings', JSON.stringify({
      sponsorRules: {
        intro: { action: 'prompt', color: '#aa5522' },
        interaction: { action: 'timeline', color: '#cc44ff' },
      },
    }))
  })
  await page.goto(watch)
  const root = page.locator('[data-player-root]')
  const video = root.locator('video')
  const seek = async (time: number) => video.evaluate((node, t) => {
    const v = node as HTMLVideoElement
    v.pause()
    v.currentTime = t
  }, time)
  const time = () => video.evaluate(node => (node as HTMLVideoElement).currentTime)
  const control = root.locator('.sponsor-skip')
  await expect.poll(time).toBeGreaterThan(0)
  await expect(root.locator('[data-segment-category]')).toHaveCount(3)
  const url = requested[0]!
  expect(url.pathname).toMatch(/^\/api\/skipSegments\/[0-9a-f]{4}$/)
  expect(url.href).not.toContain('dockvid0001')
  expect(JSON.parse(url.searchParams.get('categories')!)).toEqual(['sponsor', 'interaction', 'intro'])
  const intro = root.locator('[data-segment-category="intro"]')
  await expect(intro).toHaveCSS('background-color', 'rgb(170, 85, 34)')
  await expect(root.locator('[data-segment-category="filler"]')).toHaveCount(0)
  await seek(12)
  await expect(control).toHaveText('Skip intro')
  expect(await time()).toBe(12)
  await control.click()
  await expect(control).toHaveText('Undo')
  expect(await time()).toBe(25)
  await control.click()
  await expect.poll(time).toBeLessThan(20)
  await expect(control).toHaveCount(0)
  await seek(44.9)
  await video.evaluate(node => (node as HTMLVideoElement).play())
  await expect.poll(time).toBeGreaterThanOrEqual(60)
  await expect(control).toHaveText('Undo')
  await seek(74.9)
  await video.evaluate(node => (node as HTMLVideoElement).play())
  await expect.poll(time).toBeGreaterThan(75)
  expect(await time()).toBeLessThan(90)
  await expect(control).toHaveCount(0)
  await seek(80)
  const marker = root.locator('[data-segment-category="interaction"]')
  await expect(marker).toHaveCSS('background-color', 'rgb(204, 68, 255)')
  const box = (await marker.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await expect(root.locator('.preview-segment')).toHaveText('Interaction reminder')
  const rail = (await root.locator('.rail').boundingBox())!
  await page.mouse.move(rail.x + rail.width * 0.6, box.y + box.height / 2)
  await expect(root.locator('.preview-segment')).toHaveCount(0)
})

test('ignoring all categories makes no SponsorBlock lookup and shows no controls', async ({ page }) => {
  const requests = await install(page)
  await page.addInitScript(() => {
    if (window === top) localStorage.setItem('yt-client:settings', JSON.stringify({ sponsorRules: { sponsor: { action: 'ignore' } } }))
  })
  await page.goto(watch)
  const root = page.locator('[data-player-root]')
  await expect.poll(() => root.locator('video').evaluate(v => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(0.75)
  await expect(root.locator('[data-segment-category], .sponsor-skip')).toHaveCount(0)
  expect(requests).toHaveLength(0)
})

test('a short prompt immediately after an automatic skip remains usable beside Undo', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 820 })
  await install(page)
  await page.addInitScript(() => {
    if (window === top) localStorage.setItem('yt-client:settings', JSON.stringify({ sponsorRules: { outro: { action: 'prompt' } } }))
  })
  await page.goto(watch)
  const root = page.locator('[data-player-root]')
  const video = root.locator('video')
  await expect(root.locator('[data-segment-category="outro"]')).toHaveCount(1)
  await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(0)
  await video.evaluate(v => { (v as HTMLVideoElement).currentTime = 44.9 })
  const prompt = root.getByRole('button', { name: 'Skip outro' })
  await expect(prompt).toBeVisible()
  await video.evaluate(v => (v as HTMLVideoElement).pause())
  await expect(root.getByRole('button', { name: 'Undo' })).toBeVisible()
  await prompt.click()
  await expect(video).toHaveJSProperty('currentTime', 64)
  await expect(prompt).toHaveCount(0)
})
