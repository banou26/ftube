import type { Page } from '@playwright/test'
import type { GuideSubscriptionFixture } from './fixtures/guide-harness'

import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/guide-harness.tsx'

const CHANNELS: GuideSubscriptionFixture[] = [
  { id: 'UC01', name: 'Plain Alpha' },
  { id: 'UC02', name: 'New Beta', hasNewContent: true },
  { id: 'UC03', name: 'Live Gamma', isLive: true },
  { id: 'UC04', name: 'Plain Delta' },
  { id: 'UC05', name: 'New Epsilon', hasNewContent: true },
  { id: 'UC06', name: 'Live Zeta', isLive: true },
  { id: 'UC07', name: 'Plain Eta' },
  { id: 'UC08', name: 'Plain Theta' },
  { id: 'UC09', name: 'Plain Iota' },
  { id: 'UC10', name: 'Plain Kappa' },
]

const mountSubscriptions = async (page: Page) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  const host = page.locator('[data-guide-harness="subscriptions"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path, list]) => {
        const mod = await import(path) as typeof import('./fixtures/guide-harness')
        mod.mountGuideWithSubscriptions(list)
      }, [HARNESS, CHANNELS] as const)
    }
    await expect(host.getByRole('link', { name: /Live Gamma/ })).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })
  return host
}

test('keeps a bounded, sorted list of shortcuts behind a separate disclosure with All subscriptions first', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const host = await mountSubscriptions(page)

  const subsSection = host.locator('.section').filter({
    has: page.locator('a[href="/feed/subscriptions"]'),
  })
  const subsLinks = subsSection.locator('a[href^="/channel/"]')
  await expect(subsLinks).toHaveCount(7)

  const initialNames = await subsLinks.locator('.channel-name').allTextContents()
  expect(initialNames).toEqual([
    'Live Gamma',
    'Live Zeta',
    'New Beta',
    'New Epsilon',
    'Plain Alpha',
    'Plain Delta',
    'Plain Eta',
  ])

  const liveRow = host.locator('a[href="/channel/UC03/live"]')
  await expect(liveRow.locator('.sub-live-icon')).toBeVisible()
  await expect(liveRow.getByRole('img', { name: 'Live' })).toBeVisible()
  await expect(liveRow.locator('.sub-new-dot')).toHaveCount(0)
  await expect(host.locator('a[href="/channel/UC06/live"]')).toBeVisible()

  const freshRow = host.locator('a[href="/channel/UC02"]')
  await expect(freshRow.locator('.sub-new-dot')).toBeVisible()
  await expect(freshRow.getByRole('img', { name: 'New content' })).toBeVisible()
  await expect(freshRow.locator('.sub-live-icon')).toHaveCount(0)

  const plainRow = host.locator('a[href="/channel/UC01"]')
  await expect(plainRow.locator('.sub-live-icon')).toHaveCount(0)
  await expect(plainRow.locator('.sub-new-dot')).toHaveCount(0)

  const toggle = subsSection.getByRole('button', { name: 'Subscription shortcuts' })
  const directory = subsSection.getByRole('link', { name: 'All subscriptions', exact: true })
  await expect(directory).toHaveAttribute('href', '/feed/channels')
  await expect(subsSection.locator('a').nth(1)).toHaveAttribute('href', '/feed/channels')
  const next = subsSection.getByRole('button', { name: 'Next guide subscriptions page' })
  await next.press('Enter')
  await expect(next).toBeFocused()
  await expect(next).toHaveAttribute('aria-disabled', 'true')
  await expect(subsLinks.locator('.channel-name')).toHaveText(['Plain Theta', 'Plain Iota', 'Plain Kappa'])
  await subsSection.getByRole('button', { name: 'Previous guide subscriptions page' }).click()
  await expect(subsLinks).toHaveCount(7)
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await toggle.press('Space')
  await expect(toggle).toBeFocused()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(liveRow).toBeHidden()
  await expect(directory).toBeVisible()
  await expect(page).toHaveURL('/privacy')
  await toggle.press('Enter')
  await expect(liveRow).toBeVisible()
  await subsSection.getByRole('link', { name: 'Subscriptions', exact: true }).click()
  await expect(page).toHaveURL('/feed/subscriptions')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
})

test('counts only loaded uploads on flagged channels, keeps live and unknown signals, and clears on visit', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const host = await mountSubscriptions(page)
  const beta = host.locator('a[href="/channel/UC02"]')
  const epsilon = host.locator('a[href="/channel/UC05"]')
  await page.evaluate(async path => {
    const mod = await import(path) as typeof import('./fixtures/guide-harness')
    mod.showLoadedUploads(['UC01', 'UC03', 'UC02', 'UC02'])
  }, HARNESS)
  await expect(beta.getByRole('img', { name: 'New content, 2 loaded uploads in Subscriptions' })).toHaveText('2')
  await expect(epsilon.getByRole('img', { name: 'New content' })).toBeVisible()
  await expect(host.locator('a[href="/channel/UC03/live"]').getByRole('img', { name: 'Live' })).toBeVisible()
  await expect(host.locator('a[href="/channel/UC01"] .sub-new-count')).toHaveCount(0)
  await page.evaluate(async path => {
    const mod = await import(path) as typeof import('./fixtures/guide-harness')
    mod.showLoadedUploads(Array.from({ length: 110 }, () => 'UC02'))
  }, HARNESS)
  await expect(beta.getByRole('img', { name: /110 loaded uploads/ })).toHaveText('99+')
  await beta.click()
  await expect(beta.getByRole('img', { name: /New content/ })).toHaveCount(0)
  await expect(epsilon.getByRole('img', { name: 'New content' })).toBeVisible()
})

test('discards counts on an empty feed and never attributes another account’s uploads to the viewer', async ({ page }) => {
  const host = await mountSubscriptions(page)
  const row = host.locator('a[href="/channel/UC02"]')
  const publish = (ids: string[], viewer?: string) => page.evaluate(async ([path, ids, viewer]) => {
    const mod = await import(path) as typeof import('./fixtures/guide-harness')
    mod.showLoadedUploads(ids, viewer)
  }, [HARNESS, ids, viewer] as const)
  await publish(['UC02'])
  await expect(row.locator('.sub-new-count')).toHaveText('1')
  await publish([])
  await expect(row.locator('.sub-new-dot')).toBeVisible()
  await publish(['UC02', 'UC02'])
  await expect(row.locator('.sub-new-count')).toHaveText('2')
  await publish(['UC02'], '@another')
  await expect(row.locator('.sub-new-dot')).toBeVisible()
})

test('keeps Explore beside Home and places You and Groups above Subscriptions in the signed-in guide', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')

  const host = page.locator('[data-guide-harness="subscriptions"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path, list]) => {
        localStorage.removeItem('yt-client:groups')
        const mod = await import(path) as typeof import('./fixtures/guide-harness')
        mod.mountGuideWithSubscriptions(list)
      }, [HARNESS, CHANNELS] as const)
    }
    await expect(host.getByRole('link', { name: 'You', exact: true })).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  const sections = host.locator('.section')
  await expect(sections.nth(0).locator('a.item')).toHaveCount(3)
  await expect(sections.nth(0).locator('a.item .label')).toHaveText(['Home', 'Explore', 'Shorts'])
  await expect(sections.nth(1).locator('a.section-link')).toHaveAttribute('href', '/feed/you')
  await expect(sections.nth(2).locator('a.section-link')).toHaveAttribute('href', '/feed/subscriptions')
  await expect(host.getByRole('button', { name: 'Groups', exact: true })).toHaveCount(0)

  await page.evaluate(async ([path, list]) => {
    localStorage.setItem('yt-client:groups', JSON.stringify([
      { id: 'grp-a', name: 'Group A', emoji: '🎬', channels: [], updatedAt: Date.now() },
      { id: 'grp-a1', name: 'Inner A1', emoji: '🎵', parentId: 'grp-a', channels: [], updatedAt: Date.now() },
      { id: 'grp-b', name: 'Group B', emoji: '🎮', channels: [], updatedAt: Date.now() },
    ]))
    window.dispatchEvent(new StorageEvent('storage', { key: 'yt-client:groups' }))
    const mod = await import(path) as typeof import('./fixtures/guide-harness')
    mod.mountGuideWithSubscriptions(list)
  }, [HARNESS, CHANNELS] as const)

  await expect(sections.nth(2).getByRole('button', { name: 'Groups', exact: true })).toHaveAttribute('aria-expanded', 'false')
  await expect(sections.nth(2).getByRole('link', { name: /Group A/ })).toHaveCount(0)
  await sections.nth(2).getByRole('button', { name: 'Groups', exact: true }).click()
  await expect(sections.nth(2).getByRole('button', { name: 'Groups', exact: true })).toHaveAttribute('aria-expanded', 'true')
  await expect(sections.nth(2).getByRole('link', { name: /Group A/ })).toBeVisible()
  await expect(sections.nth(2).getByRole('link', { name: /Inner A1/ })).toBeVisible()
  await expect(sections.nth(2).getByRole('link', { name: /Group B/ })).toBeVisible()

  await expect(sections.nth(3).locator('a.section-link')).toHaveAttribute('href', '/feed/subscriptions')
  const youSection = sections.nth(1)
  await expect(youSection.locator('a.section-link')).toHaveAttribute('href', '/feed/you')
  await expect(youSection.locator('a.item .label')).toHaveText(['History', 'Watch later', 'Liked videos', 'Playlists', 'Groups', 'Downloads'])
  for (const hidden of ['Your channel', 'Your videos', 'Clips']) {
    await expect(youSection.getByRole('link', { name: hidden, exact: true })).toHaveCount(0)
  }

  const youMore = youSection.getByRole('button', { name: 'Show more', exact: true })
  await expect(youMore).toHaveAttribute('aria-expanded', 'false')
  await youMore.click()

  await expect(youSection.locator('a.item .label')).toHaveText([
    'History',
    'Watch later',
    'Liked videos',
    'Playlists',
    'Groups',
    'Downloads',
    'Your channel',
    'Your videos',
    'Clips',
  ])
  await expect(youSection.getByRole('link', { name: 'Your channel', exact: true })).toHaveAttribute('href', '/channel/@viewer')
  await expect(youSection.getByRole('link', { name: 'Groups', exact: true })).toHaveAttribute('href', '/feed/groups')
  await expect(youSection.getByRole('link', { name: 'Your videos', exact: true })).toHaveAttribute('href', '/channel/@viewer/videos')
  await expect(youSection.getByRole('link', { name: 'Clips', exact: true })).toHaveAttribute('href', '/feed/clips')

  const youLess = youSection.getByRole('button', { name: 'Show less', exact: true })
  await expect(youLess).toHaveAttribute('aria-expanded', 'true')
  await youLess.click()
  await expect(youSection.locator('a.item .label')).toHaveText(['History', 'Watch later', 'Liked videos', 'Playlists', 'Groups', 'Downloads'])
})

test('links live subscriptions to /live or /watch and redirects /channel/:id/live to stream or channel fallback', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')

  const host = page.locator('[data-guide-harness="subscriptions"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path]) => {
        const mod = await import(path) as typeof import('./fixtures/guide-harness')
        mod.mountGuideWithSubscriptions([
          { id: 'UC_LIVE_GUIDE', name: 'Guide Live', isLive: true },
          { id: 'UC_LIVE_DIRECT', name: 'Known Live', isLive: true, liveVideoId: 'live-known-7' },
        ])
      }, [HARNESS] as const)
    }
    await expect(host.getByRole('link', { name: /Guide Live/ })).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  await expect(host.getByRole('link', { name: /Guide Live/ })).toHaveAttribute('href', '/channel/UC_LIVE_GUIDE/live')
  await expect(host.getByRole('link', { name: /Known Live/ })).toHaveAttribute('href', '/watch?v=live-known-7')

  await page.evaluate(async ([path]) => {
    const mod = await import(path) as typeof import('./fixtures/guide-harness')
    mod.mountChannelLiveRedirect('UC_LIVE_GUIDE', '/channel/UC_LIVE_GUIDE', 'live-stream-42')
  }, [HARNESS] as const)
  await expect(page).toHaveURL('/watch?v=live-stream-42')

  await page.evaluate(async ([path]) => {
    const mod = await import(path) as typeof import('./fixtures/guide-harness')
    mod.mountChannelLiveRedirect('UC_OFFLINE', '/channel/UC_OFFLINE', null)
  }, [HARNESS] as const)
  await expect(page).toHaveURL('/channel/UC_OFFLINE')
})

test('clears a subscription new-content dot on click and reload without reordering the list', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const host = await mountSubscriptions(page)

  const subsSection = host.locator('.section').filter({
    has: page.locator('a[href="/feed/subscriptions"]'),
  })
  const subsLinks = subsSection.locator('a[href^="/channel/"]')
  const betaRow = host.locator('a[href="/channel/UC02"]')
  const epsilonRow = host.locator('a[href="/channel/UC05"]')

  await expect(betaRow.locator('.sub-new-dot')).toBeVisible()
  await expect(epsilonRow.locator('.sub-new-dot')).toBeVisible()

  await betaRow.click()
  await expect(page).toHaveURL('/channel/UC02')
  await expect(betaRow.locator('.sub-new-dot')).toHaveCount(0)
  await expect(epsilonRow.locator('.sub-new-dot')).toBeVisible()
  expect(await subsLinks.locator('.channel-name').allTextContents()).toEqual([
    'Live Gamma',
    'Live Zeta',
    'New Beta',
    'New Epsilon',
    'Plain Alpha',
    'Plain Delta',
    'Plain Eta',
  ])

  // Remounting the guide keeps New Beta's dot cleared from persisted localStorage.
  await page.evaluate(async ([path, list]) => {
    document.querySelector('[data-guide-harness="subscriptions"]')?.remove()
    const mod = await import(path) as typeof import('./fixtures/guide-harness')
    mod.mountGuideWithSubscriptions(list)
  }, [HARNESS, CHANNELS] as const)
  const remountedBeta = page.locator('[data-guide-harness="subscriptions"] a[href="/channel/UC02"]')
  await expect(remountedBeta).toBeVisible()
  await expect(remountedBeta.locator('.sub-new-dot')).toHaveCount(0)
  await expect(page.locator('[data-guide-harness="subscriptions"] a[href="/channel/UC05"] .sub-new-dot')).toBeVisible()
})
