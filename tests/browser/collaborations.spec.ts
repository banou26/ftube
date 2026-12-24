import { still } from './mock-channel'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, test } from './test'

const CLEO = '/channel/UC415bOPUcGSamy543abLmRA'
const MKBHD = '/channel/UCBJycsmduvYEL83R_U4JriQ'
const VIDEO = '/watch?v=e3fz3dqhN44'

for (const width of [390, 1280]) {
  test(`the collaborator bell opens a usable menu above the dialog at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 })
    await installMockPlayback(page)
    await installEngineHook(page, () => ({
      call: async ({ method, args, next }) => {
        if (method === 'session') return { signedIn: true, name: 'Tester', accounts: [] }
        if (method === 'setNotificationLevel') return { id: args[0], notificationLevel: args[1] }
        if (method === 'setSubscribed') return { id: args[0], isSubscribed: args[1] }
        if (method !== 'watch') return next(...args)
        const watch = await next(...args) as object
        return {
          ...watch,
          byline: [{ text: 'Blue' }, { text: 'and Green' }],
          collaborators: [
            { id: 'UCblue', name: 'Blue', isSubscribed: true, notificationLevel: 'PERSONALIZED' },
            { id: 'UCgreen', name: 'Green', isSubscribed: true, notificationLevel: 'ALL' },
          ],
        }
      },
    }))
    await page.goto('/watch?v=dockvid0001')
    const launcher = page.getByRole('button', { name: 'Collaboration channels' }).first()
    await launcher.click()
    const dialog = page.getByRole('dialog', { name: 'Collaborators' })
    const first = dialog.getByRole('listitem').first()
    const bell = first.getByRole('button', { name: /^Subscribed/ })
    await bell.click()
    const menu = page.getByRole('menu', { name: 'Notifications' })
    const none = menu.getByRole('menuitem', { name: 'None' })
    await expect(none).toBeVisible()
    expect(await none.evaluate(el => {
      const r = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
    })).toBe(true)
    await none.click()
    await expect(bell).toHaveAccessibleName('Subscribed, notifications: None')
    await expect(bell).toBeFocused()
    await bell.press('Enter')
    await expect(menu.getByRole('menuitem', { name: 'All' })).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(menu.getByRole('menuitem', { name: 'Unsubscribe' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(bell).toBeFocused()
    await bell.click()
    await menu.getByRole('menuitem', { name: 'Unsubscribe' }).click()
    await expect(first.getByRole('button', { name: 'Subscribe', exact: true })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Subscribed, notifications: All' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  })
}

test('names both channels of a collaboration in search: its avatars open the choice of them, its names the video', async ({ page }) => {
  await installMockPlayback(page)
  await installEngineHook(page, (avatar) => ({
    call: async ({ method, args, next }) => {
      const cleo = { id: 'UC415bOPUcGSamy543abLmRA', name: 'Cleo Abram', handle: '@CleoAbram', avatar, isVerified: true }
      const mkbhd = { id: 'UCBJycsmduvYEL83R_U4JriQ', name: 'Marques Brownlee', handle: '@mkbhd', avatar, isVerified: true }
      if (method === 'search') {
        return {
          results: [{
            kind: 'video', id: 'e3fz3dqhN44', title: 'Quantum Computers, explained with MKBHD', badges: [], channel: cleo,
            byline: [{ text: 'Cleo Abram', isVerified: true }, { text: 'and Marques Brownlee', isVerified: true }],
            collaborators: [cleo, mkbhd],
          }],
          refinements: [], unwatchedChip: false,
        }
      }
      if (method === 'channelAbout') return { links: [] }
      if (method !== 'channel') return next(...args)
      return {
        channel: mkbhd, videos: { items: [], playlists: [] }, availableTabs: ['VIDEOS'], tab: 'VIDEOS',
        sortOptions: [], sortMenu: false, filterOptions: [],
      }
    },
  }), still(88, 88))
  await page.goto('/results?search_query=quantum')
  const row = page.locator('article.result').filter({ has: page.locator(`a[href="${VIDEO}"]`) })
  await expect(row).toBeVisible({ timeout: 60_000 })

  await expect(row.getByRole('link', { name: /^Cleo Abram Verified and Marques Brownlee Verified$/ })).toHaveAttribute('href', VIDEO)
  const avatars = row.getByRole('button', { name: 'Collaboration channels' })
  await expect(avatars.locator('img')).toHaveCount(2)

  await avatars.click()
  const dialog = page.getByRole('dialog', { name: 'Collaborators' })
  const channels = dialog.getByRole('link')
  await expect(channels).toHaveCount(2)
  await expect(channels.nth(0)).toHaveAttribute('href', CLEO)
  await expect(channels.nth(0)).toContainText('@CleoAbram')
  await expect(channels.nth(1)).toHaveAttribute('href', MKBHD)
  await expect(channels.nth(1)).toContainText('@mkbhd')
  await expect(dialog.getByRole('button', { name: /Subscribe|Follow/ })).toHaveCount(0)

  await channels.nth(1).click()
  await expect(page).toHaveURL(new RegExp(`${MKBHD}$`))
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('h1')).toContainText('Marques Brownlee')
})

// searched by its exact title, so Cleo Abram's video with Marques Brownlee is on the first page
test('YouTube still lists the channels of a collaboration in search', { tag: '@youtube' }, async ({ page }) => {
  await page.goto(`/results?search_query=${encodeURIComponent('Quantum Computers, explained with MKBHD')}`)
  const row = page.locator('article.result').filter({ has: page.locator(`a[href="${VIDEO}"]`) }).first()
  await expect(row.getByRole('button', { name: 'Collaboration channels' })).toBeVisible({ timeout: 60_000 })
})

test('names both channels on a collaboration\'s watch page, whose Follow opens one for each', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto(VIDEO)
  const owner = page.locator('.owner-row')
  const names = owner.getByRole('button', { name: /^Cleo Abram Verified and Marques Brownlee Verified$/ })
  await expect(names).toBeVisible({ timeout: 120_000 })
  await expect(owner.getByRole('button', { name: 'Collaboration channels' }).locator('img')).toHaveCount(2)
  for (const action of ['Like', 'Dislike', 'Share', 'More actions']) {
    await expect(owner.getByRole('button', { name: action, exact: true })).toBeVisible()
  }

  await owner.getByRole('button', { name: 'Follow', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Collaborators' })
  await expect(dialog.getByRole('link')).toHaveCount(2)
  await expect(dialog.getByRole('link').nth(0)).toHaveAttribute('href', CLEO)
  await expect(dialog.getByRole('link').nth(1)).toHaveAttribute('href', MKBHD)
  await expect(dialog.getByRole('button', { name: 'Follow', exact: true })).toHaveCount(2)
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).toHaveCount(0)

  await names.click()
  await expect(dialog.getByRole('link')).toHaveCount(2)
})

// channel-home-mkbhd.json's Videos row holds a video that its First Impressions row holds too, which the cache keeps
// as one video with the channel First Impressions gave it
test('a channel\'s own Home uploads name no channel, and a collaboration\'s names open the video', async ({ page }) => {
  test.setTimeout(180_000)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  const home = page.locator('[data-channel-home-harness]')
  const videos = home.getByRole('region', { name: 'Videos', exact: true })
  // the harness's first import can add a dependency for the dev server to bundle, which reloads the page under it
  await expect(async () => {
    if (await home.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as { mountChannelHome: () => void }
        harness.mountChannelHome()
      }, '/tests/browser/fixtures/channel-harness.tsx')
    }
    await expect(videos.locator('a[href^="/watch?v="]').first()).toBeVisible({ timeout: 15_000 })
  }).toPass({ timeout: 120_000 })
  await expect(videos.locator('.channel-name')).toHaveText(['Marques Brownlee and Auto Focus'])
  await expect(videos.locator('a.channel-name')).toHaveAttribute('href', '/watch?v=scwlR0QHGOk')
  const impressions = home.getByRole('region', { name: 'First Impressions!', exact: true })
  await expect(impressions.locator('.channel-name')).toHaveText(['Marques Brownlee', 'Marques Brownlee and Auto Focus'])
})
