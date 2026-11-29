import type { WatchHarnessOptions } from './fixtures/watch-harness'

import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/watch-harness.tsx'

const mount = async (page: import('@playwright/test').Page, options: WatchHarnessOptions) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  const host = page.locator('[data-watch-harness]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path, opts]) => {
        const mod = await import(path) as typeof import('./fixtures/watch-harness')
        mod.mountWatchHarness(opts)
      }, [HARNESS, options] as const)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })
  await expect(host.locator('.owner-row')).toBeVisible({ timeout: 15_000 })
  return host
}

test('displays Hype points, opens read-only Hype stats dialog, and awards Hype cleanly', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const host = await mount(page, {
    videoId: 'qizV1adisW8',
    hype: {
      pointsText: '60 hype points',
      canHype: true,
      infoPanel: { panelId: 'PAhype_info_panel', params: 'panel-params-1' },
    },
    hypeInfo: {
      stats: [
        { value: '4 days', label: 'time left' },
        { value: '<10', label: 'fans hyped' },
      ],
      remainingText: 'You can hype 3 more times this week',
      requiresSignIn: false,
    },
    hypeAwardResult: {
      videoId: 'qizV1adisW8',
      pointsText: '120 hype points',
      exactPointsText: '120',
      pointsAddedText: '60 points were added to the video',
      remainingText: 'You can hype 2 more times this week',
      canHypeAgain: true,
      infoPanel: { panelId: 'PAhype_info_panel', params: 'panel-params-2' },
    },
  })

  const about = host.locator('.about')
  const actions = host.locator('.owner-row .actions')

  // Collapsed description metadata displays clickable hype points without expanding description.
  const metaBtn = about.locator('.meta').getByRole('button', { name: '60 hype points', exact: true })
  await expect(metaBtn).toBeVisible()
  await expect(actions.getByRole('button', { name: 'Hype', exact: true })).toBeVisible()

  // Expanding description shows structured Video details row including Hype points.
  await about.getByRole('button', { name: '...more', exact: true }).click()
  const details = about.getByRole('region', { name: 'Video details' })
  await expect(details.locator('.detail-label')).toHaveText(['Date', 'Views', 'Likes', 'Hype points'])
  await expect(details.locator('.detail-value')).toHaveText(['Nov 1, 2026', '12,345', '3,746', '60'])

  // Clicking the Hype action opens the dialog read-only without calling hypeVideo yet.
  await actions.getByRole('button', { name: 'Hype', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Hype' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('60 hype points')).toBeVisible()
  await expect(dialog.getByText('4 days')).toBeVisible()
  await expect(dialog.getByText('time left')).toBeVisible()
  await expect(dialog.getByText('<10')).toBeVisible()
  await expect(dialog.getByText('fans hyped')).toBeVisible()
  await expect(dialog.getByText('You can hype 3 more times this week')).toBeVisible()
  expect(await page.evaluate(() => window.__watchHarness?.hypeInfoCalls)).toBe(1)
  expect(await page.evaluate(() => window.__watchHarness?.hypeVideoCalls)).toBe(0)

  // Awarding Hype updates dialog, Watch description metadata, Video details, and leaderboard link.
  await dialog.getByRole('button', { name: 'Hype', exact: true }).click()
  await expect(dialog.getByText('60 points were added to the video')).toBeVisible()
  expect(await page.evaluate(() => window.__watchHarness?.hypeVideoCalls)).toBe(1)
  await expect(dialog.getByText('120 hype points')).toBeVisible()
  await expect(dialog.getByText('You can hype 2 more times this week')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Hype again', exact: true })).toBeVisible()
  const topLink = dialog.getByRole('link', { name: 'Top hyped videos' })
  await expect(topLink).toHaveAttribute('href', 'https://www.youtube.com/feed/hype')

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(about.locator('.meta').getByRole('button', { name: '120 hype points', exact: true })).toBeVisible()
  await expect(details.locator('.detail-value')).toHaveText(['Nov 1, 2026', '12,345', '3,746', '120'])

  // Clicking collapsed/expanded metadata button opens Hype dialog cleanly too.
  await about.getByRole('button', { name: 'Show less', exact: true }).click()
  await about.locator('.meta').getByRole('button', { name: '120 hype points', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Hype' })).toBeVisible()
})

test('supports ranked Hype metadata and read-only signed-out Hype display without award button', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const host = await mount(page, {
    videoId: '2CyaewxXnSw',
    signedIn: false,
    hype: {
      rankText: '#1 hyped',
      leaderboardUrl: 'https://www.youtube.com/feed/hype',
      canHype: false,
      infoPanel: { panelId: 'PAhype_info_panel', params: 'ranked-panel-1' },
    },
    hypeInfo: {
      stats: [
        { value: '22 hours', label: 'time left' },
        { value: '1K+', label: 'fans hyped' },
        { value: '1', label: 'highest rank' },
      ],
      remainingText: 'Sign in to hype',
      requiresSignIn: true,
    },
  })

  const metaBtn = host.locator('.about .meta').getByRole('button', { name: '#1 hyped', exact: true })
  await expect(metaBtn).toBeVisible()
  await expect(host.locator('.about .hashtag')).toHaveCount(0)

  await metaBtn.click()
  const dialog = page.getByRole('dialog', { name: 'Hype' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('22 hours')).toBeVisible()
  await expect(dialog.getByText('highest rank')).toBeVisible()
  await expect(dialog.getByText('Sign in to hype')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Hype', exact: true })).toHaveCount(0)
  await expect(dialog.getByRole('link', { name: 'Top hyped videos' })).toHaveAttribute('href', 'https://www.youtube.com/feed/hype')
})

test('omits Hype button and metadata completely when video is ineligible for Hype', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const host = await mount(page, {
    videoId: 'dQw4w9WgXcQ',
    hype: undefined,
  })

  const ownerRow = host.locator('.owner-row')
  await expect(ownerRow.locator('.actions').getByRole('button', { name: 'Hype', exact: true })).toHaveCount(0)
  await ownerRow.getByRole('button', { name: 'More actions', exact: true }).click()
  const moreMenu = page.getByRole('menu', { name: 'More actions' })
  await expect(moreMenu.getByRole('menuitem', { name: 'Hype' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  const about = host.locator('.about')
  await expect(about.locator('.hype-meta')).toHaveCount(0)
  await about.getByRole('button', { name: '...more', exact: true }).click()
  const details = about.getByRole('region', { name: 'Video details' })
  await expect(details.locator('.detail-label')).toHaveText(['Date', 'Views', 'Likes'])
})

test('overflows Hype into More actions on narrow viewports and still opens the dialog cleanly', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 })
  const host = await mount(page, {
    videoId: 'qizV1adisW8',
    hype: {
      pointsText: '60 hype points',
      canHype: true,
      infoPanel: { panelId: 'PAhype_info_panel', params: 'panel-params-1' },
    },
    hypeInfo: {
      stats: [{ value: '4 days', label: 'time left' }],
      remainingText: 'You can hype 3 more times this week',
      requiresSignIn: false,
    },
  })

  const ownerRow = host.locator('.owner-row')
  await expect(ownerRow.locator('.actions').getByRole('button', { name: 'Hype', exact: true })).toHaveCount(0)
  await ownerRow.getByRole('button', { name: 'More actions', exact: true }).click()
  const moreMenu = page.getByRole('menu', { name: 'More actions' })
  await expect(moreMenu.getByRole('menuitem', { name: 'Hype' })).toBeVisible()
  await moreMenu.getByRole('menuitem', { name: 'Hype' }).click()
  await expect(page.getByRole('dialog', { name: 'Hype' })).toBeVisible()
})
