import type { Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { ALLOWED, holdSocialAnswer, installMockSocial, NOTHING, readSocialCalls, type MockAccess } from './mock-social'
import { expect, hideFknNotice, test } from './test'

const prepare = async (page: Page, access: MockAccess = ALLOWED) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await installMockSocial(page, access)
}

const settingOf = (page: Page, id: string) => page.locator(`[data-setting-target="${id}"]`)
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}') as Record<string, unknown>)

const go = (page: Page, path: string) => page.evaluate((to) => {
  history.pushState(null, '', to)
  dispatchEvent(new PopStateEvent('popstate'))
}, path)

test('a setting saved in a tab opened earlier keeps what a later tab turned on, and shows it', async ({ context }) => {
  const earlier = await context.newPage()
  await prepare(earlier)
  await earlier.goto('/settings?section=playback')
  await expect(settingOf(earlier, 'autoplay')).toBeChecked()

  const later = await context.newPage()
  await prepare(later)
  await later.goto('/settings?section=privacy')
  await settingOf(later, 'quick-share-button').click()
  await expect(settingOf(later, 'quick-share-button')).toBeChecked()

  await settingOf(earlier, 'autoplay').click()
  await expect(settingOf(earlier, 'autoplay')).not.toBeChecked()
  expect(await saved(later)).toMatchObject({ quickShareButton: true, autoplay: false })
  await expect(settingOf(later, 'quick-share-button')).toBeChecked()

  await go(earlier, '/settings?section=privacy')
  await expect(settingOf(earlier, 'quick-share-button')).toBeChecked()
  await later.reload()
  await expect(settingOf(later, 'quick-share-button')).toBeChecked()
})

test('a video playing in one tab keeps its sound while that tab follows the other settings, until the player closes', async ({ context }) => {
  const watch = async () => {
    const page = await context.newPage()
    await prepare(page)
    await installMockPlayback(page)
    await page.goto('/watch?v=dockvid0001')
    const video = page.locator('[data-player-root] video')
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 30_000 }).toBeGreaterThan(0)
    return { page, muted: () => video.evaluate(el => (el as HTMLVideoElement).muted) }
  }
  const music = await watch()
  const other = await watch()
  const before = await music.muted()
  await other.page.keyboard.press('m')
  await expect.poll(other.muted).toBe(!before)
  const settings = await context.newPage()
  await prepare(settings)
  await settings.goto('/settings?section=appearance')
  await settingOf(settings, 'theme-mode').getByRole('button', { name: 'Dark', exact: true }).click()

  await expect.poll(() => music.page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')
  expect(await music.muted()).toBe(before)
  expect(await saved(settings)).toMatchObject({ muted: !before, theme: 'dark' })

  // the next video in that tab goes on with its sound
  const video = music.page.locator('[data-player-root] video')
  await video.evaluate(el => el.setAttribute('data-first', ''))
  await go(music.page, '/watch?v=dockvid0002')
  await expect(music.page.locator('[data-player-root] video:not([data-first])')).toBeVisible()
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0)
  expect(await music.muted()).toBe(before)

  // and once the player is closed, the tab has what the other one saved
  const muted = () => music.page.evaluate(async path =>
    (await import(path) as typeof import('../../src/settings')).getSettings().muted, '/src/settings.ts')
  expect(await muted()).toBe(before)
  await go(music.page, '/')
  await music.page.getByRole('button', { name: 'Close miniplayer' }).click()
  await expect.poll(muted).toBe(!before)
})

test('Settings opened straight from a video shows what another tab changed while it played', async ({ context }) => {
  const watching = await context.newPage()
  await prepare(watching)
  await installMockPlayback(watching)
  // its code is loaded, so the page is there at once, before the closing player lets go of its settings
  await watching.goto('/settings?section=playback')
  await settingOf(watching, 'logo-closes-miniplayer').click()
  const before = await settingOf(watching, 'stable-volume').isChecked()
  await go(watching, '/watch?v=dockvid0001')
  const video = watching.locator('[data-player-root] video')
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 30_000 }).toBeGreaterThan(0)

  const other = await context.newPage()
  await prepare(other)
  await other.goto('/settings?section=playback')
  await settingOf(other, 'stable-volume').click()
  await expect.poll(async () => (await saved(other)).stableVolume).toBe(!before)

  await go(watching, '/settings?section=playback')
  await expect(settingOf(watching, 'stable-volume')).toBeChecked({ checked: !before })
})

test('the switch for live activity waits for Social\'s first answer, and shows it', async ({ page }) => {
  await prepare(page, ALLOWED)
  const answer = await holdSocialAnswer(page)
  await page.goto('/settings?section=privacy')
  await expect(settingOf(page, 'share-live-activity')).toBeDisabled()
  await expect(settingOf(page, 'share-live-activity')).not.toBeChecked()
  await answer()
  await expect(settingOf(page, 'share-live-activity')).toBeChecked()
  await expect(settingOf(page, 'share-live-activity')).toBeEnabled()
  expect((await readSocialCalls(page)).map(call => call.method)).not.toContain('ask')
})

test('Undo of Restore all keeps a video that another tab hid meanwhile', async ({ context }) => {
  const hide = (page: Page, id: string) => page.evaluate(async ({ path, id }) => {
    (await import(path) as typeof import('../../src/components/dismissed-videos')).dismissVideo(id)
  }, { path: '/src/components/dismissed-videos.ts', id })
  const hidden = (page: Page) => page.evaluate(async path =>
    [...(await import(path) as typeof import('../../src/components/dismissed-videos')).getDismissed().videos].sort(), '/src/components/dismissed-videos.ts')
  const settings = await context.newPage()
  await prepare(settings)
  await settings.goto('/settings?section=home')
  const other = await context.newPage()
  await prepare(other)
  await other.goto('/privacy')
  await hide(settings, 'first')

  await settings.getByRole('button', { name: 'Reset hidden recommendations' }).click()
  expect(await hidden(settings)).toEqual([])
  await hide(other, 'second')
  await expect.poll(() => hidden(settings)).toEqual(['second'])
  await settings.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(() => hidden(other)).toEqual(['first', 'second'])
})
