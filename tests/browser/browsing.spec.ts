import { expect, test } from './test'

test('centres the search box, clears it, and opens the header menu', async ({ page }) => {
  for (const width of [1920, 1600, 1440, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/settings')
    // the extension offer is the widest thing at the header's end, and it lands a second after the page
    await expect(page.getByRole('button', { name: 'Faster with the FKN extension' })).toBeVisible({ timeout: 30_000 })
    const box = await page.getByRole('search').boundingBox()
    expect(box, 'the search form has no box').not.toBeNull()
    expect(Math.abs(box!.x + box!.width / 2 - width / 2), `off centre at ${width}`).toBeLessThanOrEqual(10)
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
  test.setTimeout(240_000)
  const guesses: string[] = []
  page.on('console', (message) => {
    if (message.text().startsWith('Heuristic Fragment Matching')) guesses.push(message.text())
  })
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/results?search_query=rick+astley')
  const card = page.getByRole('region', { name: 'Rick Astley', exact: true })
  await expect(card).toBeVisible({ timeout: 120_000 })
  await expect(page.locator('main .results > *').first()).toHaveAttribute('aria-label', 'Rick Astley')
  await expect(card.getByRole('link', { name: 'View Channel' })).toHaveAttribute('href', /^\/channel\/UC/)
  await expect(card.getByRole('link', { name: 'Mix' }).first()).toHaveAttribute('href', /^\/watch\?v=.+&list=RD/)

  const official = card.locator('article').filter({ has: page.locator('a[href="/watch?v=dQw4w9WgXcQ"]') })
  await expect(official).toContainText(/1\.\dB\b/)
  const box = await official.boundingBox()
  expect(box!.y + box!.height, 'the official video is below the first screen').toBeLessThan(900)

  const more = page.locator('main article.result').first().getByRole('button', { name: /^More actions for / })
  await expect(more).toBeVisible()
  await more.click()
  await expect(page.getByRole('menuitem', { name: 'Save to Watch later' })).toBeVisible()
  expect(guesses, 'the cache matched a search fragment by guessing its type').toEqual([])
})

// upstream reorders its shelves from one answer to the next, so a change there fails this test and leaves the card's green
test('an artist search keeps the "Latest from" shelf folded and the Shorts shelves', async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/results?search_query=rick+astley')
  const latest = page.getByRole('region', { name: 'Latest from Rick Astley' })
  await expect(latest).toBeVisible({ timeout: 120_000 })
  const rows = latest.locator('article.result')
  const shown = await rows.count()
  const fold = latest.getByRole('button', { name: /^\+\d+ More$/ })
  await expect(fold).toBeVisible()
  const hidden = Number((await fold.textContent())!.match(/\d+/)![0])
  await fold.click()
  await expect(rows).toHaveCount(shown + hidden)
  await expect(fold).toHaveCount(0)
  await expect(page.getByRole('region', { name: /Shorts/ }).first().locator('a[href^="/shorts/"]').first()).toBeVisible()
})

test('badges verified and artist channels on the watch page, its related column and the channel', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/watch?v=dQw4w9WgXcQ')
  const owner = page.locator('.owner-row')
  await expect(owner.locator('[data-badge="artist"]')).toBeVisible({ timeout: 120_000 })
  await expect(page.locator('article [data-badge]').first()).toBeAttached({ timeout: 60_000 })

  await owner.locator('a.channel-name').click()
  await expect(page.locator('h1 [data-badge="artist"]')).toBeVisible({ timeout: 120_000 })
  await expect(page.locator('h1'), 'the badge adds its label to the name').toHaveText('Rick Astley')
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

test('plays Shorts signed out, with the comment count, the pager and the ⋮ menu', async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/shorts')
  const grid = page.getByRole('main', { name: 'Shorts' })
  await expect(grid.locator('article.tile').nth(5)).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[data-short-id], video')).toHaveCount(0)
  await grid.getByRole('link', { name: 'Play Shorts', exact: true }).click()
  const slide = page.locator('[data-short-id]').first()
  await expect(slide).toBeVisible({ timeout: 120_000 })
  await expect(page.getByText('Sign in to see Shorts')).toHaveCount(0)
  await expect(page).toHaveURL(/\/shorts\/[\w-]{11}$/)
  const first = new URL(page.url()).pathname

  await expect(slide.getByRole('button', { name: 'Comments' })).toHaveText(/\d/, { timeout: 60_000 })
  await expect(page.getByRole('button', { name: 'Previous short' })).toBeHidden()

  const next = page.getByRole('button', { name: 'Next short' })
  const panel = slide.getByRole('complementary', { name: 'Comments', exact: true })
  await slide.getByRole('button', { name: 'Comments' }).click()
  await expect(panel).toBeVisible()
  // The Guide expands and the pager disappears during resize. Measure in one
  // frame so a disappearing button cannot leave a second locator waiting.
  for (const width of [1000, 1172, 1320, 1340]) {
    await page.setViewportSize({ width, height: 1000 })
    await expect.poll(() => panel.evaluate(node => {
      const pager = node.closest('main')!.querySelector('.pager')!.getBoundingClientRect()
      return !pager.width || pager.left >= node.getBoundingClientRect().right + 12
    }), { message: `the pager covers the comments at ${width}px` }).toBe(true)
  }
  await page.getByRole('button', { name: 'Close comments' }).click()
  await expect(next).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 900 })

  await slide.getByRole('button', { name: 'More actions' }).click()
  await expect(page.getByRole('menuitem', { name: 'Open in the full player' })).toBeVisible()
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Next short' }).click()
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000 }).not.toBe(first)
  await expect(page.getByRole('button', { name: 'Previous short' })).toBeVisible()
})

test('has a You page', async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.goto('/feed/you')
  const main = page.locator('main')
  await expect(main.getByRole('heading', { name: 'Enjoy your favorite videos' })).toBeVisible({ timeout: 90_000 })
  await expect(main.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByText('This page isn\'t available. Sorry about that.', { exact: true })).toHaveCount(0)

  const guide = page.getByRole('navigation', { name: 'Guide' })
  await expect(guide.getByRole('link', { name: 'You', exact: true })).toHaveAttribute('href', '/feed/you')
  await expect(guide.getByRole('link', { name: 'You', exact: true })).toHaveAttribute('aria-current', 'page')

  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(page.getByRole('navigation', { name: 'Guide' }).getByRole('link', { name: 'You' })).toHaveAttribute('href', '/feed/you')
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

test('leaves an empty Watch later shelf off the signed-in You page', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/settings')
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 90_000 })
  await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/you-harness.tsx'
    const { mountYou } = await import(harness) as { mountYou: () => void }
    mountYou()
  })
  const you = page.locator('[data-you-harness]')
  await expect(you.getByRole('region', { name: 'Liked videos' }).locator('article')).toHaveCount(1)
  await expect(you.getByRole('region', { name: 'History' })).toBeVisible()
  await expect(you.getByRole('region', { name: 'Watch later' })).toHaveCount(0)
})
