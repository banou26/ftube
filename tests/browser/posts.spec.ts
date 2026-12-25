import type { Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { expect, hideFknNotice, test } from './test'

/* youtube.com's Posts tab, signed out (measured 2026-11-10): a post longer than four lines is cut there with a Read
   more that opens it in place, and its date and its footer's comment count link to /post/<id>, which shows the post
   and then its comments, sorted as on a watch page, under a comment prompt that asks to sign in. */

const closeYouTube = async (page: Page) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
}

test('opens a post from the Posts tab by its comment count, on the post and then its comments', async ({ page }) => {
  await hideFknNotice(page)
  await closeYouTube(page)
  await installEngineHook(page, () => {
    const author = { id: 'UCjournal', name: 'The Journal' }
    const post = (id: string, text: string) =>
      ({ id, text, publishedText: '2 hours ago', commentCountText: '1K', commentCountLabel: '1K comments', author })
    const posts = [post('short', 'Field notes'), post('long', 'A longer update from the author. '.repeat(38))]
    const comment = (id: string, text: string) => ({ id, text, runs: [{ text }], publishedText: '1 hour ago', author: { id: `UC${id}`, name: id } })
    const comments = [comment('ann', 'The one most people liked'), comment('bob', 'The one written last')]
    return {
      call: ({ method, args, next }) => {
        switch (method) {
          case 'session': return { signedIn: false, accounts: [] }
          case 'channelTags': return []
          case 'channel': return {
            channel: author, videos: { items: [], playlists: [] }, tab: 'COMMUNITY', availableTabs: ['HOME', 'COMMUNITY'],
            sortOptions: [], filterOptions: [], sortMenu: false, posts: { items: posts },
          }
          case 'post': return posts.find(({ id }) => id === args[0]) ?? null
          case 'postComments': return { items: args[2] === 'NEWEST' ? comments.toReversed() : comments, countText: '1,024 Comments' }
          default: return next(...args)
        }
      },
    }
  })
  await page.goto('/@journal/posts')
  const posts = page.locator('main article.post')
  const link = posts.first().getByRole('link', { name: '1K comments', exact: true })
  await expect(link).toHaveAttribute('href', '/post/short', { timeout: 30_000 })

  const long = posts.nth(1)
  await expect(posts.getByRole('button', { name: 'Read more' })).toHaveCount(1)
  const height = () => long.locator('.post-text').evaluate(element => ({
    height: element.getBoundingClientRect().height,
    lineHeight: Number.parseFloat(getComputedStyle(element).lineHeight),
  }))
  const clamped = await height()
  expect(clamped.height).toBeLessThanOrEqual(clamped.lineHeight * 4 + 1)
  await long.getByRole('button', { name: 'Read more' }).click()
  await expect(long.getByRole('button', { name: 'Show less' })).toBeVisible()
  expect((await height()).height).toBeGreaterThan(clamped.lineHeight * 4 + 1)

  await expect(posts.first().locator('.post-date')).toHaveAttribute('href', '/post/short')
  await link.click()
  await expect(page).toHaveURL('/post/short')
  const detail = page.getByRole('main')
  await expect(detail.locator('article.post')).toContainText('Field notes')
  const comments = detail.locator('section').filter({ has: page.locator('.heading') })
  await expect(comments.locator('.heading')).toHaveText('1,024 Comments')
  await expect(comments.locator('.comment').first()).toContainText('The one most people liked')
  await expect(comments.getByRole('button', { name: 'Sign in to comment' })).toBeVisible()

  // what needs the account says so, and opens nothing
  const first = comments.locator('.comment').first()
  for (const [control, says] of [
    [detail.locator('article.post').getByRole('button', { name: 'Like post', exact: true }), 'Liking'],
    [first.getByRole('button', { name: 'Dislike', exact: true }), 'Disliking'],
    [first.getByRole('button', { name: 'Reply', exact: true }), 'Replying'],
  ] as const) {
    await control.click()
    await expect(page.locator('.toast .message')).toHaveText(`${says} needs a YouTube sign-in`)
  }
  expect(page.context().pages()).toHaveLength(1)

  await comments.getByRole('tab', { name: 'Newest', exact: true }).click()
  await expect(comments.getByRole('tab', { name: 'Newest', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(comments.locator('.comment').first()).toContainText('The one written last')
})

test('shows a quiz\'s choices, everyone who made a post\'s video, YouTube\'s line for a private one, and a playlist', async ({ page }) => {
  await hideFknNotice(page)
  await closeYouTube(page)
  await installEngineHook(page, () => {
    const author = { id: 'UCjournal', name: 'The Journal' }
    const posts = [
      { id: 'quiz', text: 'Which one never freezes?', author, poll: { totalVotesText: '107K answered', choices: [{ text: 'Hydrogen' }, { text: 'Helium' }] } },
      { id: 'video', text: 'We made this', author, attachedVideo: {
        id: 'dockvid0001', title: 'A film of two', badges: [], channel: { id: 'UCblue', name: 'Blue' }, byline: [{ text: 'Blue' }, { text: 'and Green' }],
      } },
      { id: 'gone', text: 'Watch this', author, unavailableVideoText: 'This video isn\'t publicly available' },
      { id: 'list', text: 'All of it', author, attachedPlaylist: { id: 'PLall', title: 'Every film', videoCountText: '8 videos', channel: { id: 'UCblue', name: 'Blue' } } },
    ]
    return {
      call: ({ method, args, next }) => {
        switch (method) {
          case 'session': return { signedIn: false, accounts: [] }
          case 'channelTags': return []
          case 'channel': return {
            channel: author, videos: { items: [], playlists: [] }, tab: 'COMMUNITY', availableTabs: ['HOME', 'COMMUNITY'],
            sortOptions: [], filterOptions: [], sortMenu: false, posts: { items: posts },
          }
          case 'post': return posts.find(({ id }) => id === args[0]) ?? null
          case 'postComments': return { items: [] }
          default: return next(...args)
        }
      },
    }
  })
  const post = (text: string) => page.getByRole('main').locator('article.post').filter({ hasText: text })
  await page.goto('/@journal/posts')
  await expect(post('Which one never freezes?').locator('.poll-choice')).toHaveText(['Hydrogen', 'Helium'], { timeout: 30_000 })
  await expect(post('Which one never freezes?').locator('.poll-total')).toHaveText('107K answered')
  await expect(post('We made this').getByRole('link', { name: 'Blue and Green', exact: true })).toBeVisible()
  await expect(post('Watch this').getByText('This video isn\'t publicly available')).toBeVisible()
  await expect(post('All of it').getByRole('link', { name: 'View playlist Every film' })).toHaveAttribute('href', '/playlist?list=PLall')
  await expect(post('All of it').getByText('8 videos')).toBeVisible()
  await expect(post('All of it').getByText('Blue', { exact: true })).toBeVisible()
  await page.goto('/post/video')
  await expect(post('We made this').getByRole('link', { name: 'Blue and Green', exact: true })).toBeVisible({ timeout: 30_000 })
})

for (const width of [320, 1280]) {
  test(`draws a shared post inside the one that shares it, with its own likes and comments, ${width}px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await hideFknNotice(page)
    await closeYouTube(page)
    await installEngineHook(page, () => {
      const author = { id: 'UCjournal', name: 'The Journal' }
      const shared = { id: 'original', text: 'What changed at YouTube', publishedText: '6 days ago', voteCountText: '250', author: { id: 'UCpress', name: 'The Press' } }
      const sharing = { id: 'sharing', text: 'new updates for the week!', publishedText: 'shared 6 days ago', author, shared }
      const counted = { ...sharing, shared: { ...shared, commentCountText: '58', commentCountLabel: '58 comments' } }
      return {
        call: ({ method, args, next }) => {
          switch (method) {
            case 'session': return { signedIn: false, accounts: [] }
            case 'channelTags': return []
            case 'channel': return {
              channel: author, videos: { items: [], playlists: [] }, tab: 'COMMUNITY', availableTabs: ['HOME', 'COMMUNITY'],
              sortOptions: [], filterOptions: [], sortMenu: false, posts: { items: [counted] },
            }
            case 'post': return [sharing, shared].find(({ id }) => id === args[0]) ?? null
            case 'postComments': return { items: [], countText: ['Comments on', args[0], 'by', args[1]].join(' ') }
            default: return next(...args)
          }
        },
      }
    })
    const sharing = page.getByRole('main').locator('article.post', { hasText: 'new updates for the week!' })
    const original = sharing.locator('article.post')
    await page.goto('/@journal/posts')
    await expect(original).toContainText('What changed at YouTube', { timeout: 30_000 })
    await expect(sharing.getByRole('button', { name: 'Like post', exact: true })).toHaveCount(1)
    await expect(original.locator('.post-vote-count')).toHaveText('250')
    await expect(original.getByRole('link', { name: '58 comments', exact: true })).toHaveAttribute('href', '/post/original')

    await sharing.getByRole('link', { name: 'shared 6 days ago', exact: true }).click()
    await expect(page).toHaveURL('/post/sharing')
    await expect(page.getByRole('main').locator('.comments-column .heading')).toHaveText('Comments on original by UCpress')
    const [outer, inner] = [(await sharing.boundingBox())!, (await original.boundingBox())!]
    expect([inner.x, inner.width]).toEqual([outer.x, outer.width])
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

    await original.getByRole('link', { name: '6 days ago', exact: true }).click()
    await expect(page).toHaveURL('/post/original')
    await expect(page.getByRole('main').locator('article.post')).toHaveCount(1)
    await expect(page.getByRole('main').locator('article.post')).toContainText('What changed at YouTube')
  })
}

test('finds the posts of a real channel, and a post\'s own page with its comments', { tag: '@youtube' }, async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/@mkbhd/posts')
  await page.locator('main article.post a.post-comments').first().click({ timeout: 60_000 })
  await expect(page).toHaveURL(/\/post\/[\w-]+$/)
  // the list stays behind the post, hidden
  const detail = page.getByRole('main')
  await expect(detail.locator('article.post')).toBeVisible({ timeout: 60_000 })
  await expect(detail.locator('.comment').first()).toBeVisible({ timeout: 60_000 })
})

const HARNESS = '/tests/browser/fixtures/posts-harness.tsx'

const openHarness = async (page: Page) => {
  await closeYouTube(page)
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
}

// youtube.com sends a topic channel's posts with no Read more, cut at four lines, each opening its own page
test('cuts a post in a topic channel\'s Home row at four lines with no Read more, its date opening the post', async ({ page }) => {
  test.setTimeout(180_000)
  await openHarness(page)
  const post = page.locator('[data-posts-harness="topic-home"] article.post')
  // the harness's first import can add a dependency for the dev server to bundle, which reloads the page under it
  await expect(async () => {
    if (await post.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as { mountTopicHome: () => Promise<void> }
        await harness.mountTopicHome()
        await document.fonts.ready
      }, HARNESS)
    }
    await expect(post).toBeVisible({ timeout: 15_000 })
  }).toPass({ timeout: 120_000 })
  await expect(post.getByRole('link', { name: '4 hours ago' })).toHaveAttribute('href', '/post/UgkxVbNyGruvVOBe9ImiED0LNY0l3xRyYgNN')
  const text = await post.locator('.post-text').evaluate(element => ({
    height: element.getBoundingClientRect().height,
    full: element.scrollHeight,
    lineHeight: Number.parseFloat(getComputedStyle(element).lineHeight),
  }))
  expect(text.height).toBeLessThanOrEqual(text.lineHeight * 4 + 1)
  expect(text.full, 'the recorded post runs past four lines').toBeGreaterThan(text.lineHeight * 4 + 1)
  await expect(post.getByRole('button', { name: 'Read more' })).toHaveCount(0)
})

test('draws a cut text again without measuring it again when only its parent drew again', async ({ page }) => {
  test.setTimeout(180_000)
  await openHarness(page)
  let observed: { first: number, after: number } | undefined
  await expect(async () => {
    observed = await page.evaluate(async (path) => {
      const harness = await import(path) as { mountReadMore: () => () => void }
      document.querySelector('[data-posts-harness="read-more"]')?.remove()
      let count = 0
      const Native = ResizeObserver
      window.ResizeObserver = class extends Native {
        override observe(target: Element, options?: ResizeObserverOptions) {
          if (target.closest('[data-posts-harness="read-more"]')) count += 1
          super.observe(target, options)
        }
      }
      const drawAgain = harness.mountReadMore()
      const first = count
      drawAgain()
      await new Promise(resolve => setTimeout(resolve, 200))
      window.ResizeObserver = Native
      return { first, after: count }
    }, HARNESS)
  }).toPass({ timeout: 120_000 })
  expect(observed).toEqual({ first: 1, after: 1 })
})

test('signed in on a post page, shows the comment box and submits the post comment', async ({ page }) => {
  test.setTimeout(180_000)
  await openHarness(page)
  const section = page.locator('[data-posts-harness="signed-in-post-comments"]')
  await expect(async () => {
    if (await section.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as { mountSignedInPostComments: () => () => unknown[] }
        ;(window as unknown as { __postCommentsSent?: () => unknown[] }).__postCommentsSent = harness.mountSignedInPostComments()
      }, HARNESS)
    }
    await expect(section.getByLabel('Add a comment')).toBeVisible({ timeout: 15_000 })
  }).toPass({ timeout: 120_000 })

  const box = section.getByLabel('Add a comment')
  const submit = section.getByRole('button', { name: 'Comment', exact: true })
  await expect(submit).toHaveCount(0)
  await box.focus()
  await expect(submit).toBeDisabled()
  await box.fill('Great update!')
  await expect(submit).toBeEnabled()
  await submit.click()

  await expect(box).toHaveValue('')
  await expect(submit).toHaveCount(0)
  await expect(page.getByText('Comment posted')).toBeVisible()
  const sent = await page.evaluate(() => (window as unknown as { __postCommentsSent: () => unknown[] }).__postCommentsSent())
  expect(sent).toEqual([{ postId: 'UgkxPost1', channelId: 'UCauthor1', text: 'Great update!' }])
})
