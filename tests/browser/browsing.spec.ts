import type { SourceSearchPage } from '../../src/sources/types'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, plainTest, test, visitedBefore } from './test'

test('centres the search box, clears it, and opens the header menu', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 900 })
  await visitedBefore(page)
  await hideFknNotice(page)
  await page.goto('/settings')
  // the extension offer is the widest thing at the header's end, and it lands a second after the page
  const offer = page.getByRole('button', { name: 'Faster with the FKN extension' })
  await expect(offer).toBeVisible({ timeout: 30_000 })
  for (const width of [1920, 1600, 1440, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(offer).toBeVisible()
    await expect.poll(async () => {
      const box = await page.getByRole('search').boundingBox()
      return box ? Math.abs(box.x + box.width / 2 - width / 2) : Infinity
    }, { message: `off centre at ${width}` }).toBeLessThanOrEqual(10)
  }

  await expect(page.getByRole('button', { name: 'Search with your voice' })).toHaveCount(0)

  const input = page.getByRole('combobox', { name: 'Search', exact: true })
  const clear = page.getByRole('button', { name: 'Clear search query' })
  await expect(clear).toBeHidden()
  await input.fill('lofi')
  await expect(clear).toBeVisible()
  await clear.click()
  await expect(input).toHaveValue('')
  await expect(input).toBeFocused()
  await expect(clear).toBeHidden()

  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: /^Appearance/ }).click()
  await page.getByRole('menuitem', { name: 'Light theme' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.getByRole('menuitem', { name: 'Dark theme' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.keyboard.press('Escape')

  await page.goto('/')
  await page.getByRole('banner').getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(page).toHaveURL(/\/settings$/)
})

test('bolds the completion in suggestions and keeps the list up while the next one loads', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 90_000 })
  const input = page.getByRole('combobox', { name: 'Search' })
  const list = page.getByRole('listbox')
  await input.pressSequentially('rick a', { delay: 30 })
  await expect(list.getByRole('option').first()).toBeVisible({ timeout: 60_000 })
  const [listBox, searchBox] = await Promise.all([list.boundingBox(), page.locator('.search-box').boundingBox()])
  expect(Math.abs(listBox!.x - searchBox!.x), 'the list does not line up with the box').toBeLessThanOrEqual(1)
  // a row tied to a person or a thing bolds its whole name, as youtube.com does
  const plain = list.getByRole('option').filter({ hasNot: page.locator('.entity') }).first()
  await expect(plain.locator('b')).not.toHaveText('')
  expect(await plain.locator('b').textContent()).not.toMatch(/^rick a/i)

  const before = await list.getByRole('option').allTextContents()
  await page.evaluate(() => {
    const state = { vanished: false }
    Object.assign(window, { suggestState: state })
    new MutationObserver(() => {
      if (!document.getElementById('search-suggestions')) state.vanished = true
    }).observe(document.body, { childList: true, subtree: true })
  })
  await input.press('s')
  await expect.poll(() => list.getByRole('option').allTextContents(), { timeout: 60_000 }).not.toEqual(before)
  const vanished = await page.evaluate(() => (window as unknown as { suggestState: { vanished: boolean } }).suggestState.vanished)
  expect(vanished, 'the list blinked out while the next one loaded').toBe(false)

  await input.fill('')
  await expect(list).toBeHidden()
})

test('search has the chip row, persistent filters, wide rows and a preview on hover', async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/results?search_query=blender')
  const rows = page.locator('article.result').filter({ has: page.locator('a.thumb') })
  await expect(rows.first()).toBeVisible({ timeout: 120_000 })

  const chips = page.locator('.filter-chip')
  await expect(chips).toHaveText(['All', 'Videos', 'Shorts', 'Unwatched', 'Recently uploaded', 'Live'])
  await expect(page.getByRole('link', { name: 'All', exact: true })).toHaveAttribute('aria-current', 'true')
  await expect(page.getByText(/About [\d,]+ results/)).toHaveCount(0)

  const thumb = await rows.first().locator('a.thumb').boundingBox()
  expect(thumb!.width, 'the thumbnail is narrower than youtube.com draws it at 1280').toBeGreaterThanOrEqual(480)

  await rows.first().hover()
  await expect(rows.first().locator('video')).toHaveCount(1, { timeout: 30_000 })
  await page.mouse.move(0, 0)

  const duration = page.getByRole('button', { name: /^Duration/ })
  await duration.click()
  const menu = page.getByRole('menu', { name: 'Duration' })
  await expect(menu).toBeVisible()
  await menu.getByRole('menuitemradio', { name: 'Over 20 minutes' }).click()
  await expect(menu).toBeHidden()
  await expect(duration).toContainText('Over 20 minutes')
  await expect(page).toHaveURL(/duration=OVER_TWENTY_MINS/)

  await page.getByRole('link', { name: 'Videos', exact: true }).click()
  await expect(page).toHaveURL(/type=VIDEO/)
  await expect(page).toHaveURL(/duration=OVER_TWENTY_MINS/)
  await expect(page.getByRole('link', { name: 'Videos', exact: true })).toHaveAttribute('aria-current', 'true')
})

test('an artist search opens on the artist card, and every row has a menu', async ({ page }) => {
  const guesses: string[] = []
  page.on('console', (message) => {
    if (message.text().startsWith('Heuristic Fragment Matching')) guesses.push(message.text())
  })
  await installMockPlayback(page)
  await installEngineHook(page, () => ({
    call: async ({ method, args, next }) => {
      const answer = await next(...args)
      if (method !== 'search') return answer
      const { results: [first, ...rows] } = answer as SourceSearchPage
      const channel = { id: 'UCartist', name: 'Sample Artist', handle: '@artist', isVerifiedArtist: true }
      return {
        ...answer as SourceSearchPage,
        results: [{
          kind: 'card', channel, mix: { id: 'RDartist', title: 'Mix - Sample Artist', videoId: 'dockvid0001' },
          videos: [{ ...first, channel, viewCount: '1.8B' }],
        }, ...rows],
      }
    },
  }))
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/results?search_query=sample+artist')
  const card = page.getByRole('region', { name: 'Sample Artist', exact: true })
  await expect(card).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('main .results > *').first()).toHaveAttribute('aria-label', 'Sample Artist')
  await expect(card.getByRole('link', { name: 'View Channel' })).toHaveAttribute('href', '/channel/UCartist')
  await expect(card.getByRole('link', { name: 'Mix' }).first()).toHaveAttribute('href', '/watch?v=dockvid0001&list=RDartist')

  const official = card.locator('article').filter({ has: page.locator('a[href="/watch?v=dockvid0001"]') })
  await expect(official).toContainText(/1\.8B\b/)
  const box = await official.boundingBox()
  expect(box!.y + box!.height, 'the official video is below the first screen').toBeLessThan(900)

  const more = page.locator('main article.result').first().getByRole('button', { name: /^More actions for / })
  await expect(more).toBeVisible()
  await more.click()
  await expect(page.getByRole('menuitem', { name: 'Save to Watch later' })).toBeVisible()
  expect(guesses, 'the cache matched a search fragment by guessing its type').toEqual([])
})

test('YouTube still opens an artist search on the artist card', { tag: '@youtube' }, async ({ page }) => {
  await page.goto('/results?search_query=rick+astley')
  await expect(page.getByRole('region', { name: 'Rick Astley', exact: true }).locator('article').first()).toBeVisible({ timeout: 60_000 })
})

plainTest('a search answers with videos', { tag: ['@youtube', '@watchdog'] }, async ({ page }) => {
  await page.goto('/results?search_query=big+buck+bunny')
  await expect(page.locator('article.result a[href^="/watch?v="]').first(), 'no video came').toBeVisible({ timeout: 60_000 })
})

test('badges verified and artist channels on the watch page, its related column and the channel', async ({ page }) => {
  await installMockPlayback(page)
  await installEngineHook(page, () => ({
    call: async ({ method, args, next }) => {
      const artist = { id: 'UCartist', name: 'Sample Artist', handle: '@artist', isVerifiedArtist: true }
      if (method === 'watch') return { ...await next(...args) as object, channel: artist }
      if (method === 'channelAbout') return { links: [] }
      if (method !== 'channel') return next(...args)
      return {
        channel: artist, videos: { items: [], playlists: [] }, availableTabs: ['VIDEOS'], tab: 'VIDEOS',
        sortOptions: [], sortMenu: false, filterOptions: [],
      }
    },
  }))
  await page.goto('/watch?v=dockvid0001')
  const owner = page.locator('.owner-row')
  await expect(owner.locator('[data-badge="artist"]')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('main aside article [data-badge="verified"]').first()).toBeAttached()

  await owner.locator('a.channel-name').click()
  await expect(page.locator('h1 [data-badge="artist"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('h1'), 'the badge adds its label to the name').toHaveText('Sample Artist')
})

test('puts the home Shorts shelf after the first full row at any width', async ({ page }) => {
  await page.setViewportSize({ width: 2600, height: 900 })
  await page.goto('/settings')
  for (const width of [1200, 1800, 2500]) {
    const layout = await page.evaluate(async (width) => {
      document.querySelector('[data-grid-harness]')?.remove()
      const harness = '/tests/browser/fixtures/grid-harness.tsx'
      const { mountGrid } = await import(harness) as { mountGrid: (width: number) => void }
      mountGrid(width)
      const grid = document.querySelector('[data-grid-harness]')!.firstElementChild!
      const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length
      const shelfTop = grid.querySelector(':scope > section[aria-label="Shorts"]')!.getBoundingClientRect().top
      const above = [...grid.querySelectorAll(':scope > article')]
        .map(card => card.getBoundingClientRect().top)
        .filter(top => top < shelfTop)
      return { columns, above: above.length, rows: new Set(above).size }
    }, width)
    expect(layout.rows, `more than one row before the shelf at ${width}px`).toBe(1)
    expect(layout.above, `the first row is not full at ${width}px`).toBe(layout.columns)
  }
})

test('fits home video cards and the Shorts shelf within phone widths without blowing out', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.goto('/settings')
  for (const width of [360, 390, 430]) {
    await page.setViewportSize({ width, height: 844 })
    const layout = await page.evaluate(async (width) => {
      document.querySelector('[data-grid-harness]')?.remove()
      const harness = '/tests/browser/fixtures/grid-harness.tsx'
      const { mountGrid } = await import(harness) as { mountGrid: (width: number) => void }
      mountGrid(width)
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const grid = document.querySelector('[data-grid-harness]')!.firstElementChild!
      const card = grid.querySelector(':scope > article')!
      const thumb = card.querySelector('.thumb')!
      const shelf = grid.querySelector(':scope > section[aria-label="Shorts"]')!
      const track = shelf.querySelector('.track')!
      return {
        columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
        cardWidth: card.getBoundingClientRect().width,
        thumbHeight: thumb.getBoundingClientRect().height,
        shelfWidth: shelf.getBoundingClientRect().width,
        trackScrollWidth: track.scrollWidth,
        trackClientWidth: track.clientWidth,
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
      }
    }, width)
    const expectedWidth = width - 32
    expect(layout.columns, `expected 1 column at ${width}px`).toBe(1)
    expect(layout.cardWidth, `card blew out at ${width}px`).toBeLessThanOrEqual(expectedWidth + 0.5)
    expect(layout.cardWidth, `card shrunk past grid at ${width}px`).toBeGreaterThanOrEqual(expectedWidth - 2)
    expect(layout.thumbHeight, `thumb height exceeded 16:9 at ${width}px`).toBeLessThanOrEqual((expectedWidth * 9) / 16 + 2)
    expect(layout.shelfWidth, `shelf blew out at ${width}px`).toBeLessThanOrEqual(expectedWidth + 0.5)
    expect(layout.trackScrollWidth, `Shorts rail stopped overflowing horizontally at ${width}px`).toBeGreaterThan(layout.trackClientWidth)
    expect(layout.docOverflow, `page scrolled horizontally at ${width}px`).toBeLessThanOrEqual(0)

    const channelColumns = await page.evaluate(async (width) => {
      document.querySelector('[data-grid-harness]')?.remove()
      const harness = '/tests/browser/fixtures/grid-harness.tsx'
      const { mountGrid } = await import(harness) as { mountGrid: (width: number, variant?: 'channel') => void }
      mountGrid(width, 'channel')
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const grid = document.querySelector('[data-grid-harness]')!.firstElementChild!
      return getComputedStyle(grid).gridTemplateColumns.split(' ').length
    }, width)
    expect(channelColumns, `channel grid should stay single-column at ${width}px`).toBe(1)
  }
})

test('opens Gaming and Music from Explore on their shelves, as youtube.com does', async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.goto('/feed/you')
  const guide = page.getByRole('navigation', { name: 'Guide' })
  const explore = guide.getByRole('link', { name: 'Explore', exact: true })
  await expect(explore).toHaveAttribute('href', '/feed/explore')
  await explore.click()
  await expect(explore).toHaveAttribute('aria-current', 'page')
  const main = page.locator('main')
  for (const [label, id] of [
    ['Music', 'UC-9-kyTW8ZkZNDHQJ6FgpwQ'],
    ['Live', 'UC4R8DWoMoI7CAwX8_LjQHig'],
    ['Gaming', 'UCOpNcN46UbXVtpKMrmU4Abg'],
    ['News', 'UCYfdidRxbB8Qhf0Nx7ioOYw'],
    ['Sports', 'UCEgdi0XIXXZ-qJOFPf4JSKw'],
    ['Learning', 'UCtFRv9O2AHqOZjjynzrv-xg'],
    ['Fashion & Beauty', 'UCrpQ4p1Ql_hG8rKXIKM1MOQ'],
  ]) await expect(main.getByRole('link', { name: `View all ${label}`, exact: true })).toHaveAttribute('href', `/channel/${id}`)
  await expect(main.getByRole('link', { name: 'View all Technology' })).toHaveAttribute('href', '/hashtag/technology')

  const shelves = main.locator('section[aria-label]')
    .filter({ has: page.locator('h2') })
    .filter({ has: page.locator('a[href^="/watch?v="], a[href^="/playlist?list="], a[href^="/channel/"]') })
  for (const label of ['Gaming', 'Music']) {
    if (label === 'Music') await explore.click()
    await main.getByRole('link', { name: `View all ${label}`, exact: true }).click()
    await expect(main.getByRole('heading', { level: 1, name: label })).toBeVisible({ timeout: 120_000 })
    await expect(shelves.nth(1), `${label} opens on fewer than two shelves`).toBeVisible({ timeout: 120_000 })
    await expect(main.locator('.status')).toHaveCount(0)
  }

  // Music's rows are youtube.com's rich rows: one row of cards until Show more
  const first = shelves.first()
  const cards = first.locator('.card[data-kb-card], article')
  const collapsed = await cards.count()
  await first.getByRole('button', { name: 'Show more' }).click()
  await expect.poll(() => cards.count()).toBeGreaterThan(collapsed)
  await expect(first.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true')
})
