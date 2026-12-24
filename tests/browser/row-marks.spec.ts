import type { Locator, Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

test.use({ colorScheme: 'light' })

const mountMarks = async (page: Page, options: { unwatchedChip?: boolean } = {}) => {
  await page.goto('/privacy?search_query=never+gonna+give+you+up')
  await page.evaluate(async (options) => {
    const harness = '/tests/browser/fixtures/marks-harness.tsx'
    const { mountMarks } = await import(harness) as { mountMarks: (options: { unwatchedChip?: boolean }) => void }
    mountMarks(options)
  }, options)
  return page.locator('[data-marks-harness]')
}

// where a mark sits in its row, relative to the still or to the text it leads
const offset = (inner: Locator, outer: Locator) => Promise.all([inner.boundingBox(), outer.boundingBox()])
  .then(([a, b]) => ({ left: Math.round(a!.x - b!.x), top: Math.round(a!.y - b!.y) }))

test('a compact, a grid and a search row draw the marks their answer names, and nothing on a row without', async ({ page }) => {
  const harness = await mountMarks(page)
  const rowsOf = (kind: 'compact' | 'grid') => harness.locator(`[data-marks="${kind}"] article`)

  // youtube.com's marks, measured signed out at 1280 px on 2026-11-10: New sits 4px into the still's top-left corner in
  // near-black on white, the music note leads the length inside its badge, and a 12px play arrow leads the view count
  for (const kind of ['compact', 'grid'] as const) {
    await test.step(`${kind}: New, the music note and the play arrow`, async () => {
      const rows = rowsOf(kind)
      const [marked, plain] = [rows.nth(0), rows.nth(1)]

      const corner = marked.locator('.thumb [data-mark="corner"]')
      await expect(corner).toHaveText('New')
      expect(await offset(corner, marked.locator('.thumb'))).toEqual({ left: 4, top: 4 })
      await expect(corner).toHaveCSS('background-color', 'rgb(255, 255, 255)')
      await expect(corner).toHaveCSS('color', 'rgb(15, 15, 15)')

      const length = marked.locator('.badge')
      await expect(length).toHaveText('3:24')
      await expect(length.locator('[data-mark="music"]')).toBeVisible()
      expect(await length.evaluate(badge => {
        const text = document.createRange()
        text.selectNodeContents([...badge.childNodes].find(node => node.nodeType === Node.TEXT_NODE)!)
        return badge.querySelector('svg')!.getBoundingClientRect().right <= text.getBoundingClientRect().left
      }), 'the note leads the length').toBe(true)

      const meta = marked.locator('.meta')
      await expect(meta).toHaveText('208M 17y ago')
      expect(await meta.evaluate(element => {
        const [views, date] = [...element.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map((node) => {
          const text = document.createRange()
          text.selectNodeContents(node)
          return text.getBoundingClientRect()
        })
        return Math.round(date!.left - views!.right)
      }), 'the space the answer sends shows as an 8px gap').toBe(8)
      const arrow = meta.locator('[data-mark="views"]')
      await expect(arrow).toBeVisible()
      expect(await arrow.boundingBox()).toMatchObject({ width: 12, height: 12 })
      expect(await meta.evaluate(element => element.firstElementChild?.getAttribute('data-mark'))).toBe('views')

      await expect(plain.locator('.badge')).toHaveText('35:24')
      await expect(plain.locator('.meta')).toHaveText('3.9M • 14h ago')
      await expect(plain.locator('[data-mark]')).toHaveCount(0)
    })

    // youtube.com's mark, measured signed out at 1280 px on 2026-11-10 on MKBHD's Live tab with Members only applied and
    // on Linus Tech Tips' Videos tab: its own line 2px under the date, a 12px star then 2px then 12px medium text, 18px
    // tall, in #107516 on light and #2ba640 on dark
    await test.step(`${kind}: Members only on its own line under the date`, async () => {
      const rows = rowsOf(kind)
      const members = rows.nth(2)
      const mark = members.locator('.members-only')
      await expect(mark).toHaveText('Members only')
      await expect(members.locator('.meta')).toHaveText('Streamed 4y ago')
      await expect(mark).toHaveCSS('color', 'rgb(16, 117, 22)')
      await expect(mark).toHaveCSS('font-size', '12px')
      await expect(mark).toHaveCSS('font-weight', '500')

      const [date, line, star] = await Promise.all([members.locator('.meta').boundingBox(), mark.boundingBox(), mark.locator('svg').boundingBox()])
      expect({ left: Math.round(line!.x - date!.x), top: Math.round(line!.y - date!.y - date!.height), height: line!.height })
        .toEqual({ left: 0, top: 2, height: 18 })
      expect(star).toMatchObject({ width: 12, height: 12 })
      expect(await mark.evaluate(element => {
        const text = document.createRange()
        text.selectNodeContents([...element.childNodes].find(node => node.nodeType === Node.TEXT_NODE)!)
        return Math.round(text.getBoundingClientRect().left - element.querySelector('svg')!.getBoundingClientRect().right)
      }), 'the text follows the star').toBe(2)

      await expect(rows.nth(0).locator('.members-only')).toHaveCount(0)
      await expect(rows.nth(1).locator('.members-only')).toHaveCount(0)
    })
  }

  await test.step('search: the words its answer bolds, and the music note', async () => {
    const row = harness.locator('[data-marks="search"] article.result')
    const bold = row.locator('.description b')
    await expect(bold).toHaveText('Never Gonna Give You Up')
    await expect(bold).toHaveCSS('font-weight', '500')
    await expect(row.locator('.description')).toHaveText('The official video for Never Gonna Give You Up by Rick Astley.')
    await expect(row.locator('.badge [data-mark="music"]')).toBeVisible()
    await expect(row.locator('.badge')).toHaveText('3:34')
  })

  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  for (const kind of ['compact', 'grid'] as const) {
    await expect(rowsOf(kind).nth(2).locator('.members-only'), `${kind}: Members only in the dark`).toHaveCSS('color', 'rgb(43, 166, 64)')
  }
})

// youtube.com shows no chip bar at all on some searches ("election results", measured 2026-11-10)
test('the Unwatched chip shows only on a search whose answer offers it', async ({ page }) => {
  const chips = (await mountMarks(page, { unwatchedChip: false })).locator('[data-marks="search"] .filter-chips a.filter-chip')
  await expect(page.locator('[data-marks="search"] article.result')).toBeVisible()
  await expect(chips).toHaveText(['All', 'Videos', 'Shorts', 'Recently uploaded', 'Live'])

  const offered = (await mountMarks(page)).locator('[data-marks="search"] .filter-chips a.filter-chip')
  await expect(page.locator('[data-marks="search"] article.result')).toBeVisible()
  await expect(offered).toHaveText(['All', 'Videos', 'Shorts', 'Unwatched', 'Recently uploaded', 'Live'])
})

/** Answers every page that lists videos with one song that has youtube.com's marks. */
const answerWithSong = async (page: Page) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installEngineHook(page, () => {
    const channel = { id: 'UCsinger', name: 'The Singer' }
    const song = {
      id: 'song0000001', title: 'A new song', durationSeconds: 204, isMusic: true, viewCount: '208M', viewCountIcon: true,
      publishedText: '17y ago', metaDelimiter: ' ', badges: [], channel,
    }
    return {
      call: async ({ method, args, next }) => {
        switch (method) {
          case 'watch': return { ...await next(...args) as object, related: [song] }
          case 'search': return {
            results: [{ ...song, kind: 'video', snippetRuns: [{ text: 'All about ' }, { text: 'a new song', bold: true }] }],
            refinements: [], unwatchedChip: false,
          }
          case 'playlist': return { playlist: { id: args[0], title: 'Songs', channel }, items: [{ video: song, index: 1 }] }
          case 'channelTags': return []
          case 'channel': return {
            channel, videos: { items: [], playlists: [] }, tab: 'HOME', availableTabs: ['HOME'],
            sortOptions: [], filterOptions: [], sortMenu: false,
            home: { shelves: [{ title: 'Songs', videos: [song], shorts: [], playlists: [], channels: [], games: [], posts: [] }] },
          }
          default: return next(...args)
        }
      },
    }
  })
  await page.setViewportSize({ width: 1280, height: 900 })
}

// the play arrow, the music note and the gap, with no bullet
const expectSongMarks = async (row: Locator) => {
  await expect(row).toHaveCount(1, { timeout: 30_000 })
  await expect(row.locator('.meta [data-mark="views"]')).toBeVisible()
  await expect(row.locator('.badge [data-mark="music"]')).toBeVisible()
  await expect(row.locator('.meta').filter({ hasText: '•' })).toHaveCount(0)
}

test('the related column and a search draw the marks of their answers', async ({ page }) => {
  await answerWithSong(page)
  await page.goto('/watch?v=dockvid0001')
  await expectSongMarks(page.locator('main aside article'))

  await page.goto('/results?search_query=a+new+song')
  const row = page.locator('article.result')
  await expect(row.locator('.description b')).toHaveText('a new song', { timeout: 30_000 })
  await expect(row.locator('.badge [data-mark="music"]')).toBeVisible()
})

test('a playlist and a channel\'s Home shelves draw the marks of their answers', async ({ page }) => {
  await answerWithSong(page)
  await page.goto('/playlist?list=PLsongs')
  await expectSongMarks(page.locator('main .rows article'))

  await page.goto('/@singer')
  await expectSongMarks(page.locator('main .shelf-rail article'))
})

test('YouTube names the marks of a song\'s related videos, and of a search for it', { tag: '@youtube' }, async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/watch?v=dQw4w9WgXcQ')
  const related = page.locator('main aside article')
  await expect(related.locator('.meta [data-mark="views"]').first()).toBeAttached({ timeout: 60_000 })
  await expect(related.locator('.badge [data-mark="music"]').first()).toBeAttached()

  await page.goto('/results?search_query=never+gonna+give+you+up')
  const rows = page.locator('article.result')
  await expect(rows.locator('.description b').first()).toBeAttached({ timeout: 60_000 })
  await expect(rows.locator('.badge [data-mark="music"]').first()).toBeAttached()
})

// a first visit's session is made on the device, and only with the switches of youtube.com's own page do its rows come in full
test('YouTube names the marks of a playlist\'s videos on a first visit', { tag: '@youtube' }, async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI')
  const rows = page.locator('main .rows article')
  await expect(rows.locator('.meta [data-mark="views"]').first()).toBeAttached({ timeout: 60_000 })
  await expect(rows.locator('.badge [data-mark="music"]').first()).toBeAttached()
})
