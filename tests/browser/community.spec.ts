import { installEngineHook } from './mock-engine'
import { expect, test } from './test'

test('a channel\'s community sorts its posts by chips, marks the creator\'s, and opens a post to comment', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await installEngineHook(page, () => {
    const post = (id: string) => ({
      id, text: `Field notes ${id}`, publishedText: '2 hours ago', commentCountText: '3', isCreator: id === 'creator-1',
      author: { id: 'UCdemo', name: 'Demo studio' },
    })
    return {
      call: ({ method, args, next }) => {
        if (method === 'session') return { signedIn: false, accounts: [] }
        if (method === 'post') return post(String(args[0]))
        if (method === 'postComments') return { items: [], countText: '0' }
        if (method !== 'channelCommunity') return next(...args)
        const sort = args[1] === 'Newest' ? 'newest' : args[1] === 'Creator posts' ? 'creator' : 'top'
        return {
          available: true, channelId: 'UCdemo', title: 'Demo studio Community', sortOptions: ['Top', 'Newest', 'Creator posts'],
          appliedSort: args[1] ?? 'Top', posts: { items: [post(`${sort}-1`), post(`${sort}-2`)] },
        }
      },
    }
  })
  await page.goto('/@demo/community')
  await expect(page.locator('main h1')).toHaveText('Demo studio Community', { timeout: 60_000 })
  await expect(page).toHaveURL('/@demo/community')

  const chip = (name: string) => page.getByRole('group', { name: 'Sort community posts' }).getByRole('button', { name, exact: true })
  const posts = page.locator('main article.post')
  await expect(chip('Top')).toHaveAttribute('aria-pressed', 'true')
  await expect(chip('Newest')).toHaveAttribute('aria-pressed', 'false')
  await expect(posts).toHaveCount(2)
  await expect(posts.first()).toContainText('Field notes top-1')
  await expect(posts.first().getByRole('button', { name: 'Like post', exact: true })).toBeVisible()
  await expect(posts.first().getByRole('button', { name: 'Dislike post', exact: true })).toBeVisible()
  await expect(posts.locator('.creator-badge')).toHaveCount(0)

  await chip('Newest').click()
  await expect(page).toHaveURL('/@demo/community?sort=Newest')
  await expect(chip('Newest')).toHaveAttribute('aria-pressed', 'true')
  await expect(posts.first()).toContainText('Field notes newest-1')

  await chip('Creator posts').click()
  await expect(chip('Creator posts')).toHaveAttribute('aria-pressed', 'true')
  await expect(posts.first().locator('.creator-badge')).toHaveText('Creator')

  await posts.first().locator('a.post-comments').click()
  await expect(page).toHaveURL('/post/creator-1')
  await expect(posts.getByRole('button', { name: 'Like post', exact: true })).toBeVisible()
})

test('YouTube still opens a community with its sorts', { tag: '@youtube' }, async ({ page }) => {
  await page.goto('/@s0laacol4/community')
  await expect(page.locator('main article.post').first()).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('main .sorts').getByRole('button', { name: 'Newest', exact: true })).toBeVisible()
})
