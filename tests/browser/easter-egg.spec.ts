import type { Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const installHomeMock = () => {
  if (window.top !== window) return
  const post = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'postMessage')!.value as (
    this: MessagePort,
    message: unknown,
    ...rest: unknown[]
  ) => void
  MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown, ...rest: unknown[]) {
    const req = message as { id?: number, method?: string } | null
    if (req?.method === 'home') {
      setTimeout(() => {
        this.dispatchEvent(new MessageEvent('message', {
          data: { id: req.id, result: { items: [], shorts: [], chips: [], cursor: undefined } },
        }))
      }, 0)
      return
    }
    return post.call(this, message, ...rest)
  } as typeof MessagePort.prototype.postMessage
}

const setupOfflineStage = async (page: Page) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await installMockPlayback(page)
  await page.addInitScript(installHomeMock)
}

test('ten version clicks open the easter egg stage with dancing logo, darude sandstorm search override, and zero speedrun chrome', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await setupOfflineStage(page)
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))

  await page.goto('/')
  const searchInput = page.getByRole('combobox', { name: 'Search', exact: true })
  await searchInput.fill('lofi beats')

  const versionBtn = page.getByRole('navigation', { name: 'Guide', exact: true }).locator('[data-app-version]')
  await expect(versionBtn).toBeVisible()

  for (let i = 1; i <= 9; i++) {
    await versionBtn.click()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.locator('[data-easter-egg-stage]')).toHaveCount(0)
  }

  await versionBtn.click()
  await expect(page).toHaveURL(/\/easter-egg$/)
  const stage = page.locator('[data-easter-egg-stage="true"]')
  await expect(stage).toBeVisible()
  await expect(stage.locator('.unit')).toHaveCount(6)
  await expect(stage.locator('canvas.ee-fx')).toBeVisible()

  await expect(searchInput).toHaveValue('darude sandstorm')
  await expect(searchInput).toHaveAttribute('readonly', '')
  const logoBody = page.getByRole('link', { name: 'FTube home', exact: true }).locator('.logo-body')
  await expect.poll(() => logoBody.evaluate(el => el.classList.contains('ee-dancing'))).toBe(true)

  const bodyText = await stage.innerText()
  expect(bodyText).not.toMatch(/Any%|leaderboard|personal best|view splits|run it back|in on it/i)

  await stage.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(searchInput).toHaveValue('lofi beats')
  await expect(searchInput).not.toHaveAttribute('readonly', '')
  await expect(logoBody).not.toHaveClass(/ee-dancing/)
  expect(pageErrors).toEqual([])
})

test('keyboard activation of version opens /easter-egg and Escape restores normal header state', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => {
    if (window.top !== window) return
    localStorage.setItem('yt-client:settings', JSON.stringify({ keyboardNavigation: true }))
  })
  await setupOfflineStage(page)

  await page.goto('/privacy')
  await expect(page.locator('.search-shortcut')).toBeVisible()
  const versionBtn = page.getByRole('navigation', { name: 'Guide', exact: true }).locator('[data-app-version]')
  await versionBtn.focus()
  for (let i = 0; i < 10; i++) await page.keyboard.press('Enter')

  await expect(page).toHaveURL(/\/easter-egg$/)
  await expect(page.locator('[data-easter-egg-stage="true"]')).toBeVisible()
  await expect(page.locator('.search-shortcut')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/privacy$/)
  await expect(page.getByRole('combobox', { name: 'Search', exact: true })).toHaveValue('')
  await expect(page.locator('.search-shortcut')).toBeVisible()
})

test('CS Gun Sounds Song projects Over-screen transcript lines even when timedComments setting is false and preserves setting', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => {
    if (window.top !== window) return
    localStorage.setItem('yt-client:settings', JSON.stringify({ timedComments: false }))
  })
  await setupOfflineStage(page)

  await page.goto('/easter-egg?clip=jvIKbEMdtXI')
  const stage = page.locator('[data-easter-egg-stage="true"]')
  const monitorVideo = stage.locator('.monitor-screen video')
  await expect(monitorVideo).toBeVisible()
  await expect.poll(() => monitorVideo.evaluate(el => (el as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(1)

  await monitorVideo.evaluate((el) => {
    const video = el as HTMLVideoElement
    video.pause()
    video.currentTime = 1.5
  })
  const sky = stage.locator('[data-easter-egg-transcript="true"]')
  await expect(sky).toContainText("okay sir let's go lead the way")

  await monitorVideo.evaluate((el) => {
    ;(el as HTMLVideoElement).currentTime = 10.5
  })
  await expect(sky).toContainText('sir anyone see')
  await expect(sky).not.toContainText("okay sir let's go lead the way")

  await stage.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page).toHaveURL(/\/$/)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}').timedComments)).toBe(false)
})

test('Call of Duty 4 clip shows 1:50 duration cap and finishes playback at 110s with Replay', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await setupOfflineStage(page)

  await page.goto('/easter-egg?clip=9-4IFUak_U0')
  const stage = page.locator('[data-easter-egg-stage="true"]')
  const monitorVideo = stage.locator('.monitor-screen video')
  await expect(monitorVideo).toBeVisible()
  await expect(stage.locator('.timecode')).toContainText('/ 1:50')
  await expect.poll(() => monitorVideo.evaluate(el => (el as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(1)

  await monitorVideo.evaluate((el) => {
    ;(el as HTMLVideoElement).currentTime = 110.2
  })
  await expect(stage.getByRole('status')).toHaveText('Playback finished.')
  await expect(stage.getByRole('button', { name: 'Replay', exact: true })).toBeVisible()

  await stage.locator('.monitor-screen').getByRole('button', { name: 'Play', exact: true }).click()
  await expect(stage.getByRole('status')).toHaveCount(0)
  await expect(stage.locator('button.primary')).toHaveText('Pause')
  await expect.poll(() => monitorVideo.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeLessThan(10)
  await expect.poll(() => monitorVideo.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)
})

test('respects prefers-reduced-motion while keeping static Over-screen transcript centered', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await setupOfflineStage(page)

  await page.goto('/easter-egg?clip=jvIKbEMdtXI')
  const stage = page.locator('[data-easter-egg-stage="true"]')
  const monitorVideo = stage.locator('.monitor-screen video')
  await expect(monitorVideo).toBeVisible()
  await expect.poll(() => monitorVideo.evaluate(el => (el as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(1)
  await monitorVideo.evaluate((el) => {
    ;(el as HTMLVideoElement).currentTime = 1.5
  })

  await expect(stage.locator('.ee-wash')).toBeHidden()
  await expect(stage.locator('canvas.ee-fx')).toBeHidden()
  await expect(page.getByRole('link', { name: 'FTube home', exact: true }).locator('.logo-body')).not.toHaveClass(/ee-dancing/)
  await expect(stage.locator('[data-easter-egg-transcript="true"]')).toContainText("okay sir let's go lead the way")
})

test('entering from Watch hides the miniplayer during the stage and keeps Watch playback intact on Close', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await setupOfflineStage(page)
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))

  await page.goto('/watch?v=dockvid0001')
  const watchVideo = page.locator('.player-slot video')
  await expect.poll(() => watchVideo.evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 20_000 }).toBeGreaterThan(0.5)

  await page.getByRole('button', { name: 'Guide', exact: true }).click()
  const versionBtn = page.getByRole('dialog', { name: 'Guide', exact: true }).locator('[data-app-version]')
  for (let i = 0; i < 10; i++) await versionBtn.click()

  await expect(page).toHaveURL(/\/easter-egg$/)
  await expect(page.getByRole('complementary', { name: 'Miniplayer', exact: true })).toHaveCount(0)

  await page.locator('[data-easter-egg-stage="true"]').getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
  await expect(page.locator('.player-slot video')).toBeVisible()
  expect(pageErrors).toEqual([])
})
