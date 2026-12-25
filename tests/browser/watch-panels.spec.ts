import type { Page } from '@playwright/test'
import type { WatchHarnessOptions } from './fixtures/watch-harness'

import { expect, test } from './test'

const mount = async (page: Page, options: WatchHarnessOptions) => {
  await page.setViewportSize({ width: 1280, height: 780 })
  await page.route('https://fkn.app/api*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  // Keep the hidden application's real player from replacing the fixture's transcript seek handler.
  await page.route('**/__yt_engine__/local.ts*', route => route.fulfill({
    contentType: 'text/javascript',
    body: `export const startLocalEngine = async () => ({
      signedIn: false, close() {}, api: {
        session: async () => ({ signedIn: false, accounts: [] }),
        warmPlayback: async () => null,
        prefetchPlayback: async () => null,
        openPlayback: async () => new Promise(() => {}),
        closePlayback: async () => null,
      },
    })`,
  }))
  await page.goto('/privacy')
  const host = page.locator('[data-watch-harness]')
  await expect(async () => {
    if (!await host.count()) {
      await page.evaluate(async ({ path, options }) => {
        const { mountWatchHarness } = await import(path) as typeof import('./fixtures/watch-harness')
        mountWatchHarness(options)
      }, { path: '/tests/browser/fixtures/watch-harness.tsx', options })
    }
    await expect(host.locator('h1.title')).toBeVisible({ timeout: 3000 })
  }).toPass({ timeout: 30_000 })
  return host
}

test('switches the desktop column between related filters, transcript and replay without refetching', async ({ page }) => {
  const host = await mount(page, { transcript: true, hasChatReplay: true, withChips: true })
  const aside = host.locator('aside.secondary')
  const tabs = aside.getByRole('tablist', { name: 'Watch panels' })
  await expect(tabs.getByRole('tab')).toHaveText(['Suggestions', 'Transcript', 'Chat replay'])
  await expect(tabs.getByRole('tab', { name: 'Suggestions' })).toHaveAttribute('aria-selected', 'true')
  await aside.getByRole('button', { name: 'Music', exact: true }).click()
  await expect(aside.getByRole('button', { name: 'Music', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await tabs.getByRole('tab', { name: 'Suggestions' }).press('ArrowRight')
  await expect(tabs.getByRole('tab', { name: 'Transcript' })).toBeFocused()
  await expect(aside.locator('article').first()).toBeHidden()
  await aside.getByRole('button', { name: /Start of the demonstration/ }).click()
  await expect(host).toHaveAttribute('data-seek', '62')
  await aside.getByRole('button', { name: 'Closing remarks' }).press('Enter')
  await expect(host).toHaveAttribute('data-seek', '74.625')
  await tabs.getByRole('tab', { name: 'Chat replay' }).click()
  await expect(aside.locator('.chat-replay .log')).toContainText('Hello chat replay!')
  await expect(aside.getByRole('button', { name: /Opening words/, includeHidden: true })).toBeHidden()
  const replayReads = () => page.evaluate(() => window.__watchHarness?.chatReplayCalls)
  const initial = await replayReads()
  await tabs.getByRole('tab', { name: 'Suggestions' }).click()
  await expect(aside.locator('.chat-replay')).toBeHidden()
  await expect(aside.getByRole('button', { name: 'Music', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await tabs.getByRole('tab', { name: 'Transcript' }).click()
  await expect(aside.getByRole('button', { name: /Opening words/, includeHidden: true })).toBeVisible()
  await expect(host).toHaveAttribute('data-reads', '1')
  await tabs.getByRole('tab', { name: 'Chat replay' }).click()
  await expect(aside.locator('.chat-replay')).toBeVisible()
  expect(await replayReads()).toBe(initial)
})

test('a live stream whose chat is off has its suggestions beside it, and no chat', async ({ page }) => {
  const host = await mount(page, { isLive: true, isChatOff: true })
  const aside = host.locator('aside.secondary')
  await expect(aside.locator('article').first()).toBeVisible()
  await expect(aside.getByRole('tab')).toHaveCount(0)
  await expect(host.getByRole('region', { name: 'Live chat' })).toHaveCount(0)
  await expect(host.getByRole('button', { name: 'Show chat' })).toHaveCount(0)
  expect(await page.evaluate(() => window.__watchHarness?.liveChatInitialCalls ?? 0)).toBe(0)
})

for (const [width, place] of [[1280, 'beside the player'], [390, 'under the video']] as const) {
  test(`mixes and playlists come after the first videos ${place}, and only among all suggestions`, async ({ page }) => {
    const host = await mount(page, {
      withChips: true,
      longDescription: true,
      relatedPlaylists: [
        { id: 'RDrel', title: 'Mix - Alpha Channel', videoCountText: 'Mix', mixVideoId: 'rel-all-1', mixNames: 'Alpha Channel, Beta Channel, and more' },
        { id: 'PLrel', title: 'A long name of a playlist that needs a second line beside a small picture', maker: 'Gamma Channel', videoCountText: '24 videos' },
      ],
    })
    await page.setViewportSize({ width, height: 780 })
    const cards = host.locator('[data-kb-card="true"]')
    await expect(cards.nth(3).getByRole('link').first()).toHaveAttribute('href', '/watch?v=rel-all-1&list=RDrel')
    await expect(cards.nth(3).getByText('Alpha Channel, Beta Channel, and more')).toBeVisible()
    await expect(cards.nth(4).getByRole('link').first()).toHaveAttribute('href', '/playlist?list=PLrel')
    await expect(cards.nth(4).getByText('24 videos')).toBeVisible()
    await expect(cards.nth(4).getByText('Gamma Channel')).toBeVisible()
    await expect(cards.nth(5)).toContainText('Long Related Video 2')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

    await host.getByRole('button', { name: 'Music', exact: true }).first().click()
    await expect(cards.first()).toContainText('Music Filtered Video 1')
    await expect(cards.filter({ hasText: 'Mix - Alpha Channel' })).toHaveCount(0)
  })
}

test('the tab row and transcript fit the player together and an explicit close releases the panel', async ({ page }) => {
  const host = await mount(page, { transcript: true })
  const aside = host.locator('aside.secondary')
  const tabs = aside.getByRole('tablist', { name: 'Watch panels' })
  await tabs.getByRole('tab', { name: 'Transcript' }).click()
  const panel = aside.getByRole('region', { name: 'Transcript' })
  const stage = host.locator('[data-watch-player-stage]')
  for (const height of [480, 315]) {
    await stage.evaluate((node, value) => { node.style.height = value + 'px' }, height)
    const frame = (await stage.boundingBox())!
    expect((await tabs.boundingBox())!.y).toBeCloseTo(frame.y, 0)
    await expect.poll(() => panel.evaluate(node => node.getBoundingClientRect().bottom))
      .toBeCloseTo(frame.y + frame.height, 0)
  }
  await panel.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(aside.locator('.transcript-panel')).toHaveCount(0)
  await expect(tabs.getByRole('tab', { name: 'Suggestions' })).toHaveAttribute('aria-selected', 'true')
})

test('shares one live conversation with the fullscreen player and groups suggestions by creator ID', async ({ page }) => {
  const host = await mount(page, { isLive: true, frame: true })
  const aside = host.locator('aside.secondary')
  const tabs = aside.getByRole('tablist', { name: 'Watch panels' })
  await expect(aside.locator('.live-chat .log')).toContainText('Hello theater chat!')
  // The default column leaves space for the 56px header, a tab row, and 36px of margins and gaps.
  for (const height of [1040, 660, 780]) {
    await page.setViewportSize({ width: 1280, height })
    await expect.poll(async () => Math.round((await aside.locator('.live-chat').boundingBox())!.height))
      .toBe(height - 56 - 40 - 36)
  }
  await tabs.getByRole('tab', { name: 'Suggestions' }).click()
  await expect(aside.locator('.live-chat')).toBeHidden()
  await expect(aside.locator('article').first()).toBeVisible()
  await tabs.getByRole('tab', { name: 'Live chat' }).click()
  const frame = host.locator('[data-frame-test]')
  const fullscreen = frame.getByRole('button', { name: 'Toggle test fullscreen' })
  await fullscreen.click()
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true)
  const open = frame.getByRole('button', { name: 'Chat and suggestions' })
  await open.click()
  const panel = frame.getByRole('complementary', { name: 'Watch panels' })
  await expect(panel.locator('.live-chat .log')).toContainText('Hello theater chat!')
  await expect(host.locator('.live-chat')).toHaveCount(1)
  expect(await frame.evaluate(el => el.querySelector('.side-panel')!.getBoundingClientRect().left
    >= el.querySelector('[data-player-surface]')!.getBoundingClientRect().right)).toBe(true)
  await panel.getByRole('tab', { name: 'Suggestions' }).click()
  await expect(panel.getByRole('region', { name: 'More from this creator' }).getByRole('link')).toHaveCount(1)
  await expect(panel.getByRole('region', { name: 'Related videos' }).getByRole('link')).toHaveCount(2)
  await panel.getByRole('tab', { name: 'Live chat' }).click()
  await expect(panel.locator('.live-chat')).toBeVisible()
  expect(await page.evaluate(() => window.__watchHarness?.liveChatInitialCalls)).toBe(1)
  await panel.getByRole('button', { name: 'Close panel' }).click()
  await expect(open).toBeFocused()
  await expect(aside.locator('.live-chat')).toHaveCount(1)
  await open.click()
  await panel.getByRole('tab', { name: 'Suggestions' }).click()
  await panel.getByRole('link', { name: /Different artist/ }).click()
  await expect(frame).toHaveAttribute('data-frame-test', 'clip-two')
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true)
  await expect(panel).toHaveCount(0)
  await fullscreen.click()
  await expect.poll(() => page.evaluate(() => !document.fullscreenElement)).toBe(true)
  await expect(aside.locator('.live-chat')).toBeVisible()
  expect(await page.evaluate(() => window.__watchHarness?.liveChatInitialCalls)).toBe(1)
})

test('hides unavailable choices and retains one-column recommendations', async ({ page }) => {
  const host = await mount(page, {})
  await expect(host.getByRole('tablist', { name: 'Watch panels' })).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 700 })
  await expect(host.locator('.related-grid')).toBeVisible()
  await expect(host.locator('.chat-replay, .live-chat')).toHaveCount(0)
})

test('fullscreen topics switch suggestions on request, ignore a slow result and never select a video by themselves', async ({ page }) => {
  const host = await mount(page, { frame: true, withChips: true, longTopics: true, chipDelays: { 'chip:music': 900 } })
  const frame = host.locator('[data-frame-test]')
  const start = await frame.getAttribute('data-frame-test')
  await frame.getByRole('button', { name: 'Toggle test fullscreen' }).click()
  await frame.getByRole('button', { name: 'More videos' }).click()
  const topics = frame.getByRole('group', { name: 'Video topics' })
  const trigger = topics.getByRole('button', { name: /^Choose a topic/ })
  const cards = frame.getByRole('list', { name: 'More videos' })
  const next = topics.getByRole('button', { name: 'Next topic' })
  const previous = topics.getByRole('button', { name: 'Previous topic' })
  await expect(trigger).toHaveText('Topic 01 · All')
  await expect(cards.getByText('Another episode')).toBeVisible()
  await expect(host).not.toHaveAttribute('data-last-topic')
  await next.click()
  await expect(host).toHaveAttribute('data-last-topic', 'chip:music')
  await next.click()
  await expect(trigger).toHaveText('Topic 03 · Coding')
  await expect(cards.getByText('Coding Filtered Video 1')).toBeVisible()
  await page.waitForTimeout(950)
  await expect(cards.getByText('Music Filtered Video 1')).toHaveCount(0)
  await expect(frame).toHaveAttribute('data-frame-test', start!)
  await next.click()
  await expect(frame.getByText('No videos for this topic.')).toBeVisible()
  await trigger.press('ArrowDown')
  const menu = page.getByRole('menu', { name: 'Choose a topic' })
  const selected = menu.getByRole('menuitemradio', { checked: true })
  await expect(selected).toBeFocused()
  await expect(selected).toHaveText('Topic 04 · Recently uploaded')
  await selected.press('End')
  const last = menu.getByRole('menuitemradio').last()
  await expect(last).toBeInViewport()
  await last.press('Enter')
  await expect(trigger).toBeFocused()
  await expect(trigger).toHaveText('Topic 38 · More recommendations 29')
  await next.click()
  await expect(cards.getByText('Another episode')).toBeVisible()
  await previous.click()
  await expect(trigger).toHaveText('Topic 38 · More recommendations 29')
  await frame.getByRole('button', { name: 'Hide videos' }).click()
  await frame.getByRole('button', { name: 'More videos' }).click()
  await expect(trigger).toHaveText('Topic 01 · All')
  await trigger.click()
  await menu.getByRole('menuitemradio', { name: /02 · Music/ }).click()
  await cards.getByText('Music Filtered Video 1').click()
  await expect(frame).toHaveAttribute('data-frame-test', 'rel-music-1')
  await expect(topics).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true)
})

test('fullscreen offers public topics on demand when the video has no related filters', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('yt-client:dismissed', JSON.stringify({ videos: ['dismissed'] })))
  const host = await mount(page, { frame: true })
  const frame = host.locator('[data-frame-test]')
  await frame.getByRole('button', { name: 'Toggle test fullscreen' }).click()
  await frame.getByRole('button', { name: 'More videos' }).click()
  const topics = frame.getByRole('group', { name: 'Video topics' })
  const cards = frame.getByRole('list', { name: 'More videos' })
  const trigger = topics.getByRole('button', { name: /^Choose a topic/ })
  await expect(trigger).toHaveText('Topic 01 · Suggestions')
  await trigger.click()
  const checked = page.getByRole('menuitemradio', { checked: true }).locator('.label')
  expect(await checked.evaluate(label => {
    const range = document.createRange()
    range.selectNodeContents(label)
    return range.getClientRects().length
  })).toBe(1)
  await expect(cards.getByText('Another episode')).toBeVisible()
  await expect(host).not.toHaveAttribute('data-public-topic')
  await page.getByRole('menuitemradio', { name: / · Technology$/ }).click()
  await expect(host).toHaveAttribute('data-public-topic', 'technology:ALL')
  await expect(cards.getByRole('link')).toHaveCount(1)
  await expect(cards.getByText('Explore technology')).toBeVisible()
  await expect(frame).toHaveAttribute('data-frame-test', 'watch-harness-1')
  await trigger.click()
  await page.getByRole('menuitemradio', { name: / · Suggestions$/ }).click()
  await expect(cards.getByText('Another episode')).toBeVisible()
  await topics.getByRole('button', { name: 'Next topic' }).click()
  await cards.getByText('Explore entertainment').click()
  await expect(frame).toHaveAttribute('data-frame-test', 'public-entertainment')
  await expect(topics).toHaveCount(0)
})

test.describe('touch topic navigation', () => {
  test.use({ hasTouch: true })

  test('filters the suggestions panel on tap and leaves normal playback controls intact', async ({ page }) => {
    const host = await mount(page, { frame: true, withChips: true })
    await page.setViewportSize({ width: 900, height: 420 })
    const frame = host.locator('[data-frame-test]')
    await frame.getByRole('button', { name: 'Toggle test fullscreen' }).tap()
    await frame.getByRole('button', { name: 'Suggestions', exact: true }).tap()
    const panel = frame.getByRole('complementary', { name: 'Watch panels' })
    await panel.getByRole('button', { name: 'Next topic' }).tap()
    await expect(panel.getByText('Music Filtered Video 1')).toBeVisible()
    await expect(panel.getByText('Another episode')).toHaveCount(0)
    await panel.getByRole('button', { name: 'Previous topic' }).tap()
    await expect(panel.getByText('Another episode')).toBeVisible()
    await panel.getByRole('button', { name: 'Close panel' }).tap()
    await expect(panel).toHaveCount(0)
    await frame.getByRole('button', { name: 'Toggle test fullscreen' }).tap()
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true)
  })
})
