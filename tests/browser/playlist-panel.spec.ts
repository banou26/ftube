import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

for (const width of [320, 1280]) {
  test(`the list beside the player names who made each video, in rows no higher than their pictures, ${width}px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await hideFknNotice(page)
    await installMockPlayback(page)
    await installEngineHook(page, () => ({
      call: async ({ method, args, next }) => {
        if (method !== 'watch') return next(...args)
        const video = (id: string, title: string, more: object = {}) => ({ id, title, badges: [], durationSeconds: 245, ...more })
        const channel = { id: 'UCblue', name: 'Blue' }
        return {
          ...await next(...args) as object,
          playlist: {
            id: 'PLmakers',
            title: 'Songs',
            currentIndex: 0,
            items: [
              video('dockvid0001', 'A title that needs more than the two lines that a row has for it, on a phone as on a computer', { channel }),
              video('dockvid0002', 'Together', { channel, byline: [{ text: 'Blue' }, { text: 'and a second one whose name goes on past the end of its line' }] }),
              video('dockvid0003', 'Round the clock', { channel, isLive: true, durationSeconds: undefined }),
              video('dockvid0004', 'By nobody'),
            ],
          },
        }
      },
    }))
    await page.goto('/watch?v=dockvid0001&list=PLmakers&index=1')
    const rows = page.getByRole('region', { name: 'Playlist queue' }).getByRole('listitem')
    await expect(rows).toHaveCount(4, { timeout: 60_000 })
    await expect(rows.nth(0).getByText('Blue', { exact: true })).toBeVisible()
    await expect(rows.nth(1).getByText('Blue and a second one whose name goes on past the end of its line', { exact: true })).toBeVisible()
    await expect(rows.nth(1).getByText('4:05', { exact: true })).toBeVisible()
    await expect(rows.nth(2).getByText('LIVE', { exact: true })).toBeVisible()
    // 56 pixels of picture and 4 above and below it
    expect(await rows.evaluateAll(all => all.map(row => row.getBoundingClientRect().height))).toEqual([64, 64, 64, 64])
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  })
}
