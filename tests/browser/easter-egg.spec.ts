import type { Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const THUMB = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#1e293b"/></svg>',
)}`

const installHomeMock = (options: { withCards: boolean, thumbUrl: string }) => {
  if (window.top !== window) return
  const makeHomeVideo = (idx: number) => ({
    kind: 'video',
    id: `homevid000${idx}`,
    title: `Home Card Video ${idx}`,
    inlinePlayerParams: undefined,
    description: `Description ${idx}`,
    descriptionSnippet: undefined,
    snippetRuns: undefined,
    thumbnail: options.thumbUrl,
    thumbnailSrcset: undefined,
    animatedThumbnail: undefined,
    durationSeconds: 180 + idx * 15,
    isMusic: false,
    viewCount: '120K',
    publishedText: '2d ago',
    isLive: false,
    isUpcoming: false,
    isShort: false,
    progressPercent: undefined,
    badges: [],
    channel: {
      id: `UChome000${idx}`,
      name: `Channel ${idx}`,
      avatar: options.thumbUrl,
      isVerified: true,
      isVerifiedArtist: false,
    },
    chapters: [],
    chaptersTitle: undefined,
    byline: [],
    collaborators: [],
  })

  const items = options.withCards ? [1, 2, 3, 4, 5, 6].map(makeHomeVideo) : []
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
          data: { id: req.id, result: { items, shorts: [], chips: [], cursor: undefined } },
        }))
      }, 0)
      return
    }
    return post.call(this, message, ...rest)
  } as typeof MessagePort.prototype.postMessage
}

const setupOfflineStage = async (page: Page, withCards = true) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await installMockPlayback(page)
  await page.addInitScript(installHomeMock, { withCards, thumbUrl: THUMB })
}

test('ten version clicks open in-page card turrets without redirecting, keep alignment on guide collapse, dance the search bar, and bounce bullets with ambient flash', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await setupOfflineStage(page, true)
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))

  await page.goto('/')
  const homeCards = page.locator('[data-kb-card="true"]')
  await expect(homeCards).toHaveCount(6)

  const searchInput = page.getByRole('combobox', { name: 'Search', exact: true })
  await searchInput.fill('lofi beats')

  const versionBtn = page.getByRole('navigation', { name: 'Guide', exact: true }).locator('[data-app-version]')
  await expect(versionBtn).toBeVisible()

  for (let i = 1; i <= 9; i++) {
    await versionBtn.click()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.locator('[data-easter-egg-overlay]')).toHaveCount(0)
  }

  await versionBtn.click()
  await expect(page).toHaveURL(/\/$/)

  const overlay = page.locator('[data-easter-egg-overlay="true"]')
  await expect(overlay).toBeVisible()
  await expect(overlay).toHaveAttribute('data-easter-egg-target-count', '4')
  await expect(overlay.locator('[data-easter-egg-fallback-tray]')).toHaveCount(0)

  const dock = overlay.locator('[data-easter-egg-dock="true"]')
  await expect(dock).toBeVisible()
  await expect(dock).toHaveAttribute('data-dock-expanded', 'false')
  const collapsedDockBox = await dock.boundingBox()
  expect(collapsedDockBox).not.toBeNull()
  expect(collapsedDockBox!.height).toBeLessThan(110)

  await expect(searchInput).toHaveValue('darude sandstorm')
  await expect(searchInput).toHaveAttribute('readonly', '')
  const searchBox = page.locator('.search-box')
  await expect(searchBox).toHaveClass(/ee-search-dancing/)
  const logoBody = page.getByRole('link', { name: 'FTube home', exact: true }).locator('.logo-body')
  await expect.poll(() => logoBody.evaluate(el => el.classList.contains('ee-dancing'))).toBe(true)

  const bodyText = await dock.innerText()
  expect(bodyText).not.toMatch(/Any%|leaderboard|personal best|view splits|run it back|in on it/i)

  // Wait for bullets to bounce off screen edges and trigger brief ambient flash.
  await expect.poll(
    () => overlay.evaluate(el => Number(el.getAttribute('data-ambient-flash-count') ?? '0')),
    { timeout: 10_000 },
  ).toBeGreaterThan(0)

  // Verify live turret alignment BEFORE and AFTER collapsing the left guide menu.
  const firstThumbBefore = await homeCards.first().locator('.thumb').boundingBox()
  expect(firstThumbBefore).not.toBeNull()
  await page.getByRole('button', { name: 'Guide', exact: true }).click()

  await expect.poll(async () => {
    const thumb = await homeCards.first().locator('.thumb').boundingBox()
    return thumb?.x ?? firstThumbBefore!.x
  }).toBeLessThan(firstThumbBefore!.x - 50)

  await expect.poll(async () => {
    const [cardRects, centersJson] = await Promise.all([
      homeCards.evaluateAll(cards => cards
        .map((card) => {
          const anchor = (card.querySelector('.thumb, .thumb-wrap') ?? card) as HTMLElement
          const prevTransform = anchor.style.transform
          anchor.style.transform = ''
          const r = anchor.getBoundingClientRect()
          anchor.style.transform = prevTransform
          return r
        })
        .filter(r => r.width >= 48 && r.height >= 36 && r.bottom > 48 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth)
        .slice(0, 6)
        .map(r => ({ cx: r.left + r.width / 2, cy: r.top + r.height / 2 }))),
      overlay.getAttribute('data-easter-egg-target-centers'),
    ])
    const centers = JSON.parse(centersJson ?? '[]') as { x: number, y: number }[]
    if (centers.length < 4 || centers.length !== cardRects.length) return 999
    return Math.max(...centers.map((c, idx) => Math.hypot(c.x - cardRects[idx]!.cx, c.y - cardRects[idx]!.cy)))
  }).toBeLessThanOrEqual(2)

  // Dock can expand to reveal the video monitor and collapse cleanly again.
  await dock.getByRole('button', { name: 'Expand player', exact: true }).click()
  await expect(dock).toHaveAttribute('data-dock-expanded', 'true')
  await dock.getByRole('button', { name: 'Collapse player', exact: true }).click()
  await expect(dock).toHaveAttribute('data-dock-expanded', 'false')

  await dock.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(overlay).toHaveCount(0)
  await expect(page).toHaveURL(/\/$/)
  await expect(searchInput).toHaveValue('lofi beats')
  await expect(searchInput).not.toHaveAttribute('readonly', '')
  await expect(searchBox).not.toHaveClass(/ee-search-dancing/)
  await expect(logoBody).not.toHaveClass(/ee-dancing/)
  expect(pageErrors).toEqual([])
})

test('keyboard activation of version on cardless page opens fallback tray overlay and Escape restores header state', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => {
    if (window.top !== window) return
    localStorage.setItem('yt-client:settings', JSON.stringify({ keyboardNavigation: true }))
  })
  await setupOfflineStage(page, false)

  await page.goto('/privacy')
  await expect(page.locator('.search-shortcut')).toBeVisible()
  const versionBtn = page.getByRole('navigation', { name: 'Guide', exact: true }).locator('[data-app-version]')
  await versionBtn.focus()
  for (let i = 0; i < 10; i++) await page.keyboard.press('Enter')

  await expect(page).toHaveURL(/\/privacy$/)
  const overlay = page.locator('[data-easter-egg-overlay="true"]')
  await expect(overlay).toBeVisible()
  await expect(overlay.locator('[data-easter-egg-fallback-tray="true"] .ee-fallback-card')).toHaveCount(6)
  await expect(page.locator('.search-shortcut')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(overlay).toHaveCount(0)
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
  await setupOfflineStage(page, false)

  await page.goto('/easter-egg?clip=jvIKbEMdtXI')
  const overlay = page.locator('[data-easter-egg-overlay="true"]')
  const dockVideo = overlay.locator('[data-easter-egg-dock="true"] video')
  await expect(dockVideo).toBeAttached()
  await expect.poll(() => dockVideo.evaluate(el => (el as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(1)

  await dockVideo.evaluate((el) => {
    const video = el as HTMLVideoElement
    video.pause()
    video.currentTime = 1.5
  })
  const sky = overlay.locator('[data-easter-egg-transcript="true"]')
  await expect(sky).toContainText("okay sir let's go lead the way")

  await dockVideo.evaluate((el) => {
    ;(el as HTMLVideoElement).currentTime = 10.5
  })
  await expect(sky).toContainText('sir anyone see')
  await expect(sky).not.toContainText("okay sir let's go lead the way")

  await overlay.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page).toHaveURL(/\/$/)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}').timedComments)).toBe(false)
})

test('Call of Duty 4 clip shows 1:50 duration cap and finishes playback at 110s with Replay', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await setupOfflineStage(page, false)

  await page.goto('/easter-egg?clip=9-4IFUak_U0')
  const overlay = page.locator('[data-easter-egg-overlay="true"]')
  const dock = overlay.locator('[data-easter-egg-dock="true"]')
  const dockVideo = dock.locator('video')
  await expect(dockVideo).toBeAttached()
  await expect(dock).toContainText('/ 1:50')
  await expect.poll(() => dockVideo.evaluate(el => (el as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(1)

  await dockVideo.evaluate((el) => {
    ;(el as HTMLVideoElement).currentTime = 110.2
  })
  await expect(dock.getByRole('status')).toHaveText('Playback finished.')
  await expect(dock.getByRole('button', { name: 'Replay', exact: true })).toBeVisible()

  await dock.getByRole('button', { name: 'Replay', exact: true }).click()
  await expect(dock.getByRole('status')).toHaveCount(0)
  await expect(dock.locator('.ee-dock-row').getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await expect.poll(() => dockVideo.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeLessThan(10)
  await expect.poll(() => dockVideo.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)
})

test('respects prefers-reduced-motion while keeping static Over-screen transcript centered', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await setupOfflineStage(page, false)

  await page.goto('/easter-egg?clip=jvIKbEMdtXI')
  const overlay = page.locator('[data-easter-egg-overlay="true"]')
  const dockVideo = overlay.locator('[data-easter-egg-dock="true"] video')
  await expect(dockVideo).toBeAttached()
  await expect.poll(() => dockVideo.evaluate(el => (el as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(1)
  await dockVideo.evaluate((el) => {
    ;(el as HTMLVideoElement).currentTime = 1.5
  })

  await expect(overlay.locator('[data-easter-egg-ambient="true"]')).toBeHidden()
  await expect(overlay).toHaveAttribute('data-ambient-flash-active', 'false')
  await expect(page.getByRole('link', { name: 'FTube home', exact: true }).locator('.logo-body')).not.toHaveClass(/ee-dancing/)
  await expect(overlay.locator('[data-easter-egg-transcript="true"]')).toContainText("okay sir let's go lead the way")
})

test('entering from Watch drawer pauses Watch playback without navigating away and resumes on Close', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await setupOfflineStage(page, true)
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))

  await page.goto('/watch?v=dockvid0001')
  const watchVideo = page.locator('.player-slot video')
  await expect.poll(() => watchVideo.evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 20_000 }).toBeGreaterThan(0.5)

  await page.getByRole('button', { name: 'Guide', exact: true }).click()
  const versionBtn = page.getByRole('dialog', { name: 'Guide', exact: true }).locator('[data-app-version]')
  for (let i = 0; i < 10; i++) await versionBtn.click()

  await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
  const overlay = page.locator('[data-easter-egg-overlay="true"]')
  await expect(overlay).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Miniplayer', exact: true })).toHaveCount(0)

  await overlay.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(overlay).toHaveCount(0)
  await expect(page).toHaveURL(/\/watch\?v=dockvid0001/)
  await expect(page.locator('.player-slot video')).toBeVisible()
  expect(pageErrors).toEqual([])
})
