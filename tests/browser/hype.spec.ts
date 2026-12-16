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
      sections: [
        {
          title: 'How to hype',
          body: '1. Pick a video you love uploaded in the last 7 days\n2. Give points to hype it up\n3. Watch it soar up the leaderboard',
        },
        {
          title: 'Which videos can I hype?',
          body: 'Only channels under 500K subscribers with the feature turned on can be hyped',
        },
        {
          title: 'What is the small creator bonus?',
          body: 'Smaller creators get bonus points when you hype their videos. The smaller the creator, the bigger the bonus!',
        },
        {
          title: 'How much can I hype?',
          body: 'You can hype 3 more times this week',
        },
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
  await about.getByRole('button', { name: 'Show more', exact: true }).click()
  const details = about.getByRole('region', { name: 'Video details' })
  await expect(details.locator('.detail-label')).toHaveText(['Date', 'Views', 'Likes', 'Hype points'])
  await expect(details.locator('.detail-value')).toHaveText(['Nov 1, 2026', '12,345', '3,746', '60'])

  // Clicking the Hype action opens the dialog read-only without calling hypeVideo yet.
  await actions.getByRole('button', { name: 'Hype', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Hype' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('60 hype points')).toBeVisible()
  await expect(dialog.getByRole('heading', { name: 'This video', exact: true })).toBeVisible()
  await expect(dialog.getByText('4 days')).toBeVisible()
  await expect(dialog.getByText('time left')).toBeVisible()
  await expect(dialog.getByText('<10')).toBeVisible()
  await expect(dialog.getByText('fans hyped')).toBeVisible()
  await expect(dialog.getByRole('heading', { name: 'How to hype', exact: true })).toBeVisible()
  await expect(dialog.getByRole('heading', { name: 'Which videos can I hype?', exact: true })).toBeVisible()
  await expect(dialog.getByRole('heading', { name: 'What is the small creator bonus?', exact: true })).toBeVisible()
  await expect(dialog.getByRole('heading', { name: 'How much can I hype?', exact: true })).toBeVisible()
  await expect(dialog.getByText('You can hype 3 more times this week')).toHaveCount(1)
  expect(await page.evaluate(() => window.__watchHarness?.hypeInfoCalls)).toBe(1)
  expect(await page.evaluate(() => window.__watchHarness?.hypeVideoCalls)).toBe(0)

  // Awarding Hype updates dialog, Watch description metadata, Video details, and quota without duplicating it.
  await dialog.getByRole('button', { name: 'Hype', exact: true }).click()
  await expect(dialog.getByText('60 points were added to the video')).toBeVisible()
  expect(await page.evaluate(() => window.__watchHarness?.hypeVideoCalls)).toBe(1)
  await expect(dialog.getByText('120 hype points')).toBeVisible()
  await expect(dialog.getByText('You can hype 2 more times this week')).toHaveCount(1)
  await expect(dialog.getByRole('button', { name: 'Hype again', exact: true })).toBeVisible()
  const topLink = dialog.getByRole('link', { name: 'Top hyped videos', exact: true })
  await expect(topLink).toHaveAttribute('href', '/feed/hype')
  await expect(topLink).not.toHaveAttribute('target', '_blank')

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
  await expect(dialog.getByRole('link', { name: 'Top hyped videos', exact: true })).toHaveAttribute('href', '/feed/hype')
})

test('centers Top hyped videos inside its button in theater mode and navigates internally to /feed/hype', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const host = await mount(page, {
    videoId: 'qizV1adisW8',
    theater: 'theater',
    hype: {
      pointsText: '5.6K hype points',
      canHype: true,
      infoPanel: { panelId: 'PAhype_info_panel', params: 'panel-params-1' },
    },
    hypeInfo: {
      stats: [
        { value: '3 days', label: 'time left' },
        { value: '10+', label: 'fans hyped' },
      ],
      sections: [
        { title: 'How to hype', body: '1. Pick a video\n2. Give points' },
        { title: 'How much can I hype?', body: 'You can hype 2 more times this week' },
      ],
      remainingText: 'You can hype 2 more times this week',
      requiresSignIn: false,
    },
  })

  await host.locator('.owner-row .actions').getByRole('button', { name: 'Hype', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Hype' })
  await expect(dialog).toBeVisible()

  const topLink = dialog.getByRole('link', { name: 'Top hyped videos', exact: true })
  await expect(topLink).toBeVisible()

  const alignment = await topLink.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const textNode = walker.nextNode()
    const range = document.createRange()
    if (textNode) range.selectNodeContents(textNode)
    const textBox = textNode ? range.getBoundingClientRect() : box
    const boxMidY = box.top + box.height / 2
    const textMidY = textBox.top + textBox.height / 2
    const boxMidX = box.left + box.width / 2
    const textMidX = textBox.left + textBox.width / 2
    const cs = getComputedStyle(el)
    return {
      height: box.height,
      paddingTop: parseFloat(cs.paddingTop),
      offsetY: Math.abs(boxMidY - textMidY),
      offsetX: Math.abs(boxMidX - textMidX),
    }
  })

  expect(alignment.height).toBeGreaterThanOrEqual(32)
  expect(alignment.height).toBeLessThanOrEqual(42)
  expect(alignment.paddingTop).toBe(0)
  expect(alignment.offsetY).toBeLessThanOrEqual(2)
  expect(alignment.offsetX).toBeLessThanOrEqual(2)

  // Clicking Top hyped videos closes the dialog and renders FTube's internal /feed/hype leaderboard.
  await topLink.click()
  await expect(dialog).toBeHidden()
  const feedPage = host.locator('[data-feed-hype="true"]')
  await expect(feedPage).toBeVisible()
  await expect(feedPage.getByRole('heading', { name: 'Hype', exact: true })).toBeVisible()
  await expect(feedPage.getByRole('heading', { name: 'Top 100', exact: true })).toBeVisible()
  await expect(feedPage.getByText('Top Hyped Leader Video')).toBeVisible()
  await expect(feedPage.getByText('#1 hyped')).toBeVisible()
  await expect(feedPage.getByRole('link', { name: 'View all', exact: true })).toHaveAttribute('href', '/playlist?list=OLAK5uy_top100')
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
  await about.getByRole('button', { name: 'Show more', exact: true }).click()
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
