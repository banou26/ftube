import type { Page } from '@playwright/test'
import type { FeedViewSettings } from '../../src/feeds/settings'

import { takeoutZip } from '../unit/fixtures/takeout-zip'
import { expect as expectSoon, test } from './test'

// signed out of YouTube, where a channel is followed in FTube itself and kept in this profile (APP-2013)

test.use({ viewport: { width: 1440, height: 900 } })

// lists of up to 200 channels, each with an answer of its own, take a busy machine longer than 5 s
const expect = expectSoon.configure({ timeout: 30_000 })

const BLENDER = 'UCSMOQeBJ2RAnuFungnQOxLg'

const channelId = (age: number) => `UC${String(age).padStart(22, '0')}`

/** The guide, the Subscriptions page and the channel list, over a source that is signed out. */
const mountSignedOut = async (page: Page, path: string, options: { delayedUploads?: boolean } = {}) => {
  await page.goto(path)
  const harness = page.locator('[data-channels-harness]')
  await expect(async () => {
    if (await harness.count() === 0) {
      await page.evaluate(async ([fixture, more]) => {
        const { mountChannelsSurface } = await import(fixture) as typeof import('./fixtures/menu-data-harness')
        mountChannelsSurface({ signedOut: true, ...more })
      }, ['/tests/browser/fixtures/menu-data-harness.tsx', options] as const)
    }
    await expect(harness).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  return harness
}

const go = (page: Page, path: string) => page.evaluate(to => history.pushState(null, '', to), path)

const upTo = (count: number) => [...Array(count).keys()]

/** Follows a channel for each age, with one upload that many days old. */
const followAges = (page: Page, ages: number[]) => page.evaluate((follows) => {
  localStorage.setItem('yt-client:follows', JSON.stringify({ follows }))
  dispatchEvent(new StorageEvent('storage', { key: 'yt-client:follows' }))
}, ages.map(age => ({ id: channelId(age), name: `Channel ${age}`, updatedAt: 1 })))

test('subscriptions brought over from the file YouTube exports make the page, the guide and the channel list', async ({ page }) => {
  test.setTimeout(120_000)
  const harness = await mountSignedOut(page, '/feed/subscriptions')
  const dialog = page.getByRole('dialog', { name: 'Import subscriptions' })
  const pick = async (...files: Parameters<typeof takeoutZip>[0]) => {
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'takeout-20261226T090000Z-001.zip', mimeType: 'application/zip', buffer: await takeoutZip(files),
    })
  }
  const own: [string, string] = ['Takeout/YouTube und YouTube Music/Kanäle/Kanal.csv', 'Kanal-ID,Kanaltitel (Original),Land des Kanals\nUCownownownownownownown_,Mein Kanal,DE\n']
  await harness.getByRole('button', { name: 'Import subscriptions', exact: true }).click()
  await expect(dialog.getByText('Choose a Google Takeout ZIP or a subscriptions CSV.', { exact: true })).toBeVisible()
  await pick(own)
  await expect(page.getByText('No channels found. Choose a Google Takeout ZIP or a subscriptions CSV.')).toBeVisible()
  await pick(own, ['Takeout/YouTube und YouTube Music/Abos/Abos.csv', [
    'Kanal-ID,Kanal-URL,Kanaltitel',
    'UCbbbbbbbbbbbbbbbbbbbbbb,http://www.youtube.com/channel/UCbbbbbbbbbbbbbbbbbbbbbb,Beta Music',
    'UCaaaaaaaaaaaaaaaaaaaaaa,http://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa,Alpha Tech',
  ].join('\n')])
  await expect(page.getByText('Following 2 channels', { exact: true })).toBeVisible()

  const cards = harness.locator('main article')
  await expect(cards).toHaveCount(2)
  await expect(cards.nth(0)).toContainText('New build')
  await expect(cards.nth(1)).toContainText('Monthly jam')
  await expect(cards.nth(0).locator('.thumb .badge')).toHaveText('2:05')

  const guide = harness.getByRole('navigation', { name: 'Guide' })
  await expect(guide.locator('.channel-name')).toHaveText(['Alpha Tech', 'Beta Music'])
  await expect(guide.getByRole('link', { name: 'Subscriptions', exact: true })).toHaveCount(1)

  await harness.getByRole('link', { name: 'Manage channels', exact: true }).click()
  const rows = harness.locator('.list .row')
  await expect(rows).toHaveCount(2)
  await rows.nth(0).getByRole('button', { name: 'Following', exact: true }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Beta Music')
  await page.locator('.toast', { hasText: 'Unfollowed' }).getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(rows).toHaveCount(2)
})

test('the import dialog keeps the keyboard in it, also while the page behind it changes, and its button readable', async ({ page }) => {
  test.setTimeout(120_000)
  const harness = await mountSignedOut(page, '/feed/subscriptions')
  await harness.getByRole('button', { name: 'Import subscriptions', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Import subscriptions' })
  const close = dialog.getByRole('button', { name: 'Close', exact: true })
  const choose = dialog.getByRole('button', { name: 'Choose file', exact: true })
  await expect(close).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(choose).toBeFocused()
  await page.evaluate(() => dispatchEvent(new StorageEvent('storage', { key: 'yt-client:follows' })))
  await page.waitForTimeout(200)
  await expect(choose).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(close).toBeFocused()

  const background = (part: typeof choose) => part.evaluate(element => getComputedStyle(element).backgroundColor)
  const link = dialog.getByRole('link', { name: 'Open Google Takeout', exact: true })
  await link.hover()
  const grey = await background(link)
  await choose.hover()
  expect(await background(choose)).not.toBe(grey)
})

/** The Subscriptions page of 200 channels, their uploads 199 to 0 days old, so that each answer changes the page, and 2:05 long. */
const openLongList = async (page: Page, filters: Partial<FeedViewSettings> = {}) => {
  const harness = await mountSignedOut(page, '/privacy')
  await page.evaluate(async ([path, patch]) => {
    const { updateFeedViewSettings } = await import(path) as typeof import('../../src/feeds/settings')
    updateFeedViewSettings(patch)
  }, ['/src/feeds/settings.ts', filters] as const)
  await followAges(page, upTo(200).reverse())
  await go(page, '/feed/subscriptions')
  return { harness, cards: harness.locator('main article') }
}

for (const [name, filters] of [['no filter', {}], ['a filter on the duration', { durationFilter: { preset: 'under4' } }]] as const) {
  test(`a long list with ${name} asks for the durations of the channels on the page alone`, async ({ page }) => {
    test.setTimeout(120_000)
    // so tall that the end of the list is in view behind its placeholders
    await page.setViewportSize({ width: 1440, height: 4_000 })
    const { harness, cards } = await openLongList(page, filters)
    for (const shown of [60, 120]) {
      await expect(cards).toHaveCount(shown)
      await expect(cards.last().locator('.thumb .badge')).toHaveText('2:05')
      // nor do more come by themselves
      await page.waitForTimeout(500)
      await expect(cards).toHaveCount(shown)
      expect(await harness.getAttribute('data-duration-lookups')).toBe(String(shown))
      await cards.last().scrollIntoViewIfNeeded()
    }
    await expect(cards).toHaveCount(180)
  })
}

test('a page of a long list is filled from what its filters let through', async ({ page }) => {
  test.setTimeout(120_000)
  const { harness, cards } = await openLongList(page, { uploadDate: 'month' })
  await expect(cards.last().locator('.thumb .badge')).toHaveText('2:05')
  const shown = await cards.count()
  expect(shown).toBeGreaterThan(25)
  expect(shown).toBeLessThan(35)
  await page.waitForTimeout(500)
  await expect(harness).toHaveAttribute('data-duration-lookups', String(shown))
})

test('a channel that cannot be asked again keeps the uploads it had', async ({ page }) => {
  test.setTimeout(120_000)
  const harness = await mountSignedOut(page, '/privacy')
  await followAges(page, upTo(3))
  await go(page, '/feed/subscriptions')
  const cards = harness.locator('main article')
  await expect(cards).toHaveCount(3)
  await go(page, '/privacy')
  await page.evaluate((id) => { (window as unknown as { __failChannelUpload: (id: string) => void }).__failChannelUpload(id) }, channelId(0))
  await go(page, '/feed/subscriptions')
  await expect(cards).toHaveCount(3)
  await page.waitForTimeout(500)
  // each answered a moment ago
  await expect(harness).toHaveAttribute('data-upload-lookups', '3')
  await go(page, '/privacy')
  await page.evaluate(() => {
    const later = Date.now() + 11 * 60_000
    Date.now = () => later
  })
  await go(page, '/feed/subscriptions')
  await expect(harness).toHaveAttribute('data-upload-lookups', '6')
  await page.waitForTimeout(500)
  await expect(cards).toHaveCount(3)
  await expect(harness.getByText(/Could not load/)).toHaveCount(0)
})

// the engine ends when one of its calls waits 90 seconds, and it starts ten reads a second
test('a long list is asked for ten channels at a time, no more once the page is left, and goes on from there', async ({ page }) => {
  test.setTimeout(120_000)
  const harness = await mountSignedOut(page, '/privacy', { delayedUploads: true })
  const answer = (from: number, to: number) => page.evaluate((ids) => {
    for (const id of ids) (window as unknown as { __resolveChannelUpload: (id: string) => void }).__resolveChannelUpload(id)
  }, upTo(to).slice(from).map(channelId))
  await followAges(page, upTo(80))
  await go(page, '/feed/subscriptions')
  await expect(harness).toHaveAttribute('data-upload-lookups', '10')
  await expect(harness.getByRole('progressbar', { name: 'Loading channels' })).toHaveAttribute('aria-valuenow', '0')

  await go(page, '/privacy')
  await answer(0, 10)
  await page.waitForTimeout(500)
  await expect(harness).toHaveAttribute('data-upload-lookups', '10')

  await go(page, '/feed/subscriptions')
  const cards = harness.locator('main article')
  await expect(cards).toHaveCount(10)
  await expect(harness).toHaveAttribute('data-upload-lookups', '20')
  await answer(10, 20)
  await expect(cards).toHaveCount(20)
  await expect(harness.getByRole('progressbar', { name: 'Loading channels' })).toHaveAttribute('aria-valuenow', '20')
})

test('the page starts with the list of the last visit, and asks the channels with the newest videos among the first', async ({ page }) => {
  test.setTimeout(120_000)
  const cards = page.locator('[data-channels-harness] main article')
  const badge = cards.last().locator('.thumb .badge')
  await mountSignedOut(page, '/privacy')
  await followAges(page, upTo(80).reverse())
  await go(page, '/feed/subscriptions')
  await expect(cards).toHaveCount(60)
  await expect(badge).toHaveText('2:05')

  // a reload, after which no channel has answered yet
  const harness = await mountSignedOut(page, '/feed/subscriptions', { delayedUploads: true })
  await expect(cards).toHaveCount(60)
  await expect(cards.first()).toContainText('Upload 0')
  await expect(badge).toHaveText('2:05')
  const loading = harness.getByRole('progressbar', { name: 'Loading channels' })
  await expect(loading).toHaveAttribute('aria-valuenow', '0')
  await expect(harness).toHaveAttribute('data-upload-lookups', '10')
  await page.evaluate((ids) => {
    for (const id of ids) (window as unknown as { __resolveChannelUpload: (id: string) => void }).__resolveChannelUpload(id)
  }, upTo(10).map(channelId))
  await expect(harness).toHaveAttribute('data-upload-lookups', '20')
  await expect(loading).toHaveAttribute('aria-valuenow', '10')
  // the length of a video stays what it was
  expect(await harness.getAttribute('data-duration-lookups')).toBeNull()
})

test('a long list moves a few times while it loads, rather than with every channel', async ({ page }) => {
  test.setTimeout(120_000)
  const harness = await mountSignedOut(page, '/privacy', { delayedUploads: true })
  // each channel answers with a newer video than the ones before, which goes on top
  const ages = upTo(100).reverse()
  await followAges(page, ages)
  await go(page, '/feed/subscriptions')
  await expect(harness).toHaveAttribute('data-upload-lookups', '10')
  const [titles, counts] = await harness.evaluate(async (host, ids) => {
    const titles = new Set<string>()
    const counts = new Set<string>()
    new MutationObserver(() => {
      titles.add(host.querySelector('main article h3')?.textContent ?? '')
      counts.add(host.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow') ?? '')
    }).observe(host, { subtree: true, childList: true, characterData: true, attributes: true })
    for (const id of ids) {
      (window as unknown as { __resolveChannelUpload: (id: string) => void }).__resolveChannelUpload(id)
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    return [titles.size, counts.size] as const
  }, ages.map(channelId))
  await expect(harness.locator('main article').first()).toContainText('Upload 0')
  expect(titles).toBeLessThan(12)
  expect(counts).toBeGreaterThan(40)
})

test('opening a followed channel signed out keeps no note of the visit', async ({ page }) => {
  test.setTimeout(120_000)
  const harness = await mountSignedOut(page, '/privacy')
  await followAges(page, [0])
  await go(page, `/channel/${channelId(0)}`)
  const channel = harness.getByRole('navigation', { name: 'Guide' }).getByRole('link', { name: 'Channel 0' })
  await expect(channel).toHaveAttribute('aria-current', 'page')
  await channel.click()
  expect(await page.evaluate(() => localStorage.getItem('yt-client:seen-subscriptions'))).toBeNull()
})

test('an embed has no follows, as its storage is apart for each site', async ({ page }) => {
  test.setTimeout(180_000)
  await page.addInitScript((id) => {
    if (window === top) localStorage.setItem('yt-client:follows', JSON.stringify({ follows: [{ id, name: 'Channel 0', updatedAt: 1 }] }))
  }, channelId(0))
  for (const [path, count] of [['/privacy', 1], ['/embed?v=jNQXAC9IVRw', 0]] as const) {
    const guide = (await mountSignedOut(page, path)).getByRole('navigation', { name: 'Guide' })
    // the guide has Liked videos until the session has answered
    await expect(guide.getByRole('link', { name: 'History', exact: true })).toBeVisible()
    await expect(guide.getByRole('link', { name: 'Liked videos', exact: true })).toHaveCount(0)
    await expect(guide.locator('.channel-name')).toHaveCount(count)
  }
})

test('a channel followed on its page is there on the Subscriptions page after a reload', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto(`/channel/${BLENDER}`)
  await expect(page.locator('h1')).toHaveText('Blender', { timeout: 90_000 })
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Follow', exact: true }).click()
  await expect(main.getByRole('button', { name: 'Following', exact: true })).toHaveAttribute('aria-pressed', 'true')

  await page.goto('/feed/subscriptions')
  const cards = main.locator('article')
  await expect(cards.first().getByRole('link', { name: 'Blender' }).first()).toBeVisible({ timeout: 90_000 })
  await expect(cards.first().locator('.thumb .badge')).toHaveText(/^\d+:\d{2}(:\d{2})?$/, { timeout: 30_000 })
  await expect(page.getByRole('navigation', { name: 'Guide' }).getByRole('link', { name: 'Blender' })).toBeVisible()
})
