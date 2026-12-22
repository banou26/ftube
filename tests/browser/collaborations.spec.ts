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

// searched by its exact title, so Cleo Abram's video with Marques Brownlee is on the first page
test('names both channels of a collaboration in search: its avatars open the choice of them, its names the video', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto(`/results?search_query=${encodeURIComponent('Quantum Computers, explained with MKBHD')}`)
  const row = page.locator('article.result').filter({ has: page.locator(`a[href="${VIDEO}"]`) }).first()
  await expect(row).toBeVisible({ timeout: 120_000 })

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
  await expect(page.locator('h1')).toContainText('Marques Brownlee', { timeout: 120_000 })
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

// a comment names its author by @handle, under the id of the channel the choice lists
test('a collaboration\'s choice keeps its channels\' names once a comment by one of them loads', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto(VIDEO)
  const comments = page.locator('main section').filter({ has: page.locator('.heading') })
  await expect(comments.locator(`a.author[href="${MKBHD}"]`).first()).toHaveText('@mkbhd', { timeout: 120_000 })
  const thread = comments.locator('.comment').filter({ has: page.locator(`a.author[href="${MKBHD}"]`) }).first()
  const profile = thread.getByRole('button', { name: 'View @mkbhd profile', exact: true }).first()
  await expect(profile).toHaveAttribute('aria-haspopup', 'dialog')
  await expect(profile.locator('img')).toHaveAttribute('src', /^https?:\/\//)

  await page.locator('.owner-row').getByRole('button', { name: 'Follow', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Collaborators' })
  await expect(dialog.locator('.name')).toHaveText(['Cleo Abram', 'Marques Brownlee'])
})

// channel-home-mkbhd.json's Videos row holds a video that its First Impressions row holds too, which the cache keeps
// as one video with the channel First Impressions gave it
test('a channel\'s own Home uploads name no channel, and a collaboration\'s names open the video', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/settings')
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 90_000 })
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
