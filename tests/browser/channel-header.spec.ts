import type { Locator, Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { expect, hideFknNotice, test } from './test'

const destinations = [
  { title: 'Official website', url: 'https://www.youtube.com/redirect?q=https%3A%2F%2Fcreator.example%2Fhome' },
  { title: 'Photo diary', url: 'https://www.instagram.com/creator' },
  { title: 'News', url: 'https://x.com/creator' },
  { title: 'Listen', url: 'https://open.spotify.com/artist/example' },
  { title: 'Shows', url: 'https://live.example/tickets' },
  { title: 'Highlights', url: 'https://www.youtube.com/@example' },
]

type Scenario = {
  banner?: boolean
  long?: boolean
  owner?: boolean
  hold?: boolean
  links: typeof destinations
}

const openChannel = async (page: Page, scenario: Scenario) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await installEngineHook(page, ({ banner, long, owner, hold, links }) => {
    const ready = hold ? new Promise<void>(resolve => {
      document.addEventListener('show-channel-links', () => resolve(), { once: true })
    }) : undefined
    const artwork = (width: number, height: number) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#416573"/></svg>`,
    )}`
    return {
      call: ({ method, args }) => {
        if (method === 'session') return { signedIn: false, accounts: [] }
        if (method === 'channelTags' || method === 'subscribedChannels') return []
        if (method === 'channelAbout') {
          const about = { description: 'The complete biography', links }
          return ready ? ready.then(() => about) : about
        }
        if (method !== 'channel') return null
        return {
          channel: {
            id: 'UCcreator', name: long ? 'Artist'.repeat(33) : 'Sample Artist', handle: '@creator',
            isVerifiedArtist: true, isSubscribed: true, isOwnChannel: owner, hasCommunityPage: long,
            isLive: long, liveVideoId: long ? 'current-live' : undefined,
            avatar: long ? undefined : artwork(160, 160), banner: banner ? artwork(2800, 400) : undefined,
            description: 'A description about the channel. '.repeat(4),
            pronouns: 'she/her', subscriberCountText: '125K subscribers', videoCountText: '155 videos', tags: [],
          },
          videos: { items: [], playlists: [] }, availableTabs: ['VIDEOS', 'ABOUT'],
          tab: args[1] ?? 'VIDEOS', sortOptions: [], sortMenu: false, filterOptions: [],
        }
      },
    }
  }, scenario)
  await page.goto('/@creator/videos')
  const header = page.locator('main header.header')
  await expect(header.locator('h1')).toBeVisible()
  return header
}

const bounds = (locator: Locator) => locator.evaluate(el => {
  const { left, top, right, bottom, width, height } = el.getBoundingClientRect()
  return { left, top, right, bottom, width, height }
})

test('keeps the creator and subscription beside each other as links arrive, with keyboard access to the rest', async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 960 })
  const header = await openChannel(page, {
    banner: true, hold: true, links: [
      ...destinations,
      { title: 'Copy', url: 'https://creator.example/home' },
      { title: 'Unsafe', url: 'javascript:void(0)' },
    ],
  })
  const tabs = page.getByRole('navigation', { name: 'Channel sections' })
  await expect(header.locator('.links-skeleton')).toBeVisible()
  const tabTop = (await bounds(tabs)).top
  await page.evaluate(() => document.dispatchEvent(new Event('show-channel-links')))
  const group = header.getByRole('group', { name: 'Channel links' })
  const links = group.locator('a[target="_blank"]')
  await expect(links).toHaveCount(4)
  await expect(links.first()).toHaveAccessibleName('Official website (creator.example)')
  await expect(links.first()).toHaveAttribute('href', 'https://creator.example/home')
  await expect(links.nth(1)).toHaveAccessibleName('Photo diary (instagram.com)')
  expect(await links.evaluateAll(anchors => anchors.every(a => a.getAttribute('rel')?.includes('noopener')
    && a.getAttribute('rel')?.includes('noreferrer') && a.querySelector('svg[aria-hidden="true"]')))).toBe(true)
  const banner = await bounds(header.locator('.banner'))
  const profile = await bounds(header.locator('.avatar-wrap'))
  const controls = await bounds(group)
  const subscription = await bounds(header.getByRole('button', { name: 'Follow', exact: true }))
  const info = await bounds(header.locator('.info'))
  expect(profile.top).toBeLessThan(banner.bottom)
  expect(profile.bottom).toBeGreaterThan(banner.bottom)
  expect(banner.right - controls.right).toBeLessThanOrEqual(16)
  expect(controls.bottom).toBeLessThan(banner.bottom)
  expect(subscription.right).toBeCloseTo(banner.right, 0)
  expect(subscription.top).toBeGreaterThanOrEqual(info.top)
  expect(subscription.bottom).toBeLessThanOrEqual(info.bottom)
  expect((await bounds(tabs)).top).toBe(tabTop)
  expect(tabTop - banner.bottom).toBeLessThanOrEqual(120)
  await expect(header.getByRole('button', { name: 'Add to group' })).toBeVisible()
  await expect(header.getByRole('img', { name: 'Official Artist Channel' })).toBeVisible()
  await links.first().focus()
  for (let index = 1; index < 4; index++) {
    await page.keyboard.press('Tab')
    await expect(links.nth(index)).toBeFocused()
  }
  await page.keyboard.press('Tab')
  const more = group.getByRole('link', { name: '2 more links' })
  await expect(more).toBeFocused()
  await expect(more).toHaveText('+2')
  await more.press('Enter')
  await expect(page).toHaveURL('/@creator/about')
  await expect(page.locator('.about-links a')).toHaveCount(6)
})

test('fits long creator names, live playback and the correct remaining count down to 320px', async ({ page }) => {
  const header = await openChannel(page, { banner: true, long: true, links: destinations.slice(0, 5) })
  const avatar = header.getByRole('link', { name: /^Watch Artist.* live$/ })
  await expect(avatar).toHaveAttribute('href', '/watch?v=current-live')
  await expect(avatar.locator('.avatar-live-badge')).toBeVisible()
  await expect(header.getByRole('link', { name: 'Community', exact: true })).toHaveAttribute('href', '/@creator/community')
  await expect(header.locator('h1')).toHaveText('Artist'.repeat(33))
  for (const width of [320, 390, 540, 620, 768, 1000, 1440]) {
    await page.setViewportSize({ width, height: 820 })
    const group = header.getByRole('group', { name: 'Channel links' })
    const remaining = width <= 600 ? 3 : 1
    await expect(group.getByRole('link', { name: remaining === 1 ? '1 more link' : '3 more links' })).toHaveText('+' + remaining)
    const banner = await bounds(header.locator('.banner'))
    const controls = await bounds(group)
    expect(controls.top).toBeGreaterThanOrEqual(banner.top)
    expect(controls.bottom).toBeLessThanOrEqual(banner.bottom)
    expect(controls.left).toBeGreaterThan((await bounds(avatar)).right)
    expect((await bounds(avatar)).top).toBeLessThan(banner.bottom)
    expect(await header.locator('h1').evaluate(el => el.clientHeight / Number.parseFloat(getComputedStyle(el).lineHeight))).toBe(2)
    expect(await header.evaluate(el => {
      const box = el.getBoundingClientRect()
      return Array.from(el.querySelectorAll('a, button, h1, [data-badge]')).every(child => {
        const { left, right } = child.getBoundingClientRect()
        return left >= box.left - 1 && right <= box.right + 1
      }) && document.documentElement.scrollWidth <= innerWidth
    }), `Header fits at ${width}px`).toBe(true)
  }
})

test('distinguishes two destinations on the same service without a separate icon request', async ({ page }) => {
  const remote: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).hostname.endsWith('instagram.com')) remote.push(request.url())
  })
  const header = await openChannel(page, { banner: true, links: [
    { title: 'Photography', url: 'https://instagram.com/studio' },
    { title: 'Tour dates', url: 'https://www.instagram.com/tour' },
    { title: 'Second channel', url: 'https://www.youtube.com/@second' },
  ] })
  await expect(header.locator('.links .site')).toHaveText(['Photography', 'Tour dates'])
  // a channel that FTube shows opens in place (APP-2303)
  const second = header.getByRole('link', { name: 'Second channel (youtube.com)' })
  await expect(second).toHaveAttribute('href', '/@second')
  await expect(second).not.toHaveAttribute('target')
  expect(remote).toEqual([])
})

test('preserves both Studio destinations and a standalone link without banner art', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  const header = await openChannel(page, { owner: true, links: destinations.slice(0, 1) })
  const link = header.getByRole('link', { name: /Official website/ })
  await expect(link).toHaveAttribute('href', 'https://creator.example/home')
  await expect(header.locator('.banner, .more-links, .subscribe')).toHaveCount(0)
  await expect(header.getByRole('link', { name: 'Customize channel' })).toHaveAttribute('href', 'https://studio.youtube.com/channel/UCcreator/editing')
  await expect(header.getByRole('link', { name: 'Manage videos' })).toHaveAttribute('href', 'https://studio.youtube.com/channel/UCcreator/videos')
  expect((await bounds(link)).top).toBeGreaterThanOrEqual((await bounds(header.locator('.identity'))).bottom)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
})

test('omits an empty links strip and keeps the description linked to About', async ({ page }) => {
  const header = await openChannel(page, { links: [] })
  await expect(header.locator('.meta')).toHaveText('@creator • she/her • 125K subscribers • 155 videos')
  await expect(header.locator('.links')).toHaveCount(0)
  await expect(header.locator('a.description')).toHaveAttribute('href', '/@creator/about')
})
