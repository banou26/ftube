import { installEngineHook } from './mock-engine'
import { expect, hideFknNotice, test } from './test'

// YouTube's lists by topic name a video's channel without its picture (APP-2467)
test('a card whose channel came without its picture has the letter in its place, and the picture once YouTube was asked for it', async ({ page }) => {
  await hideFknNotice(page)
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => {
      if (method === 'session') return { signedIn: false, accounts: [] }
      if (method === 'hashtag') return {
        tag: 'technology', title: '#technology', tab: 'ALL', availableTabs: ['ALL'],
        items: [{ id: 'dockvid0001', title: 'Rye', durationSeconds: 300, badges: [], channel: { id: 'UCbakers', name: 'The Bakers' } }],
      }
      if (method === 'channelPicture') return new Promise((resolve) => {
        Object.assign(window, { bring: () => resolve({ id: args[0], name: 'The Bakers', avatar: 'data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=' }) })
      })
      return next(...args)
    },
  }))
  await page.goto('/hashtag/technology')
  const picture = page.locator('article').getByRole('link', { name: 'The Bakers', exact: true }).first()
  await expect(picture).toHaveText('T', { timeout: 60_000 })
  await expect.poll(() => page.evaluate(() => 'bring' in window)).toBe(true)
  await page.evaluate(() => { (window as unknown as { bring: () => void }).bring() })
  await expect(picture.locator('img')).toHaveAttribute('src', /^data:image\/gif/)
  await expect(picture).toHaveText('')
})
