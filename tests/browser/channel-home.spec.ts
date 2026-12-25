import type { SourceChannelShelf } from '../../src/sources/types'

import { installMockChannel, mockVideos, still } from './mock-channel'
import { installMockPlayback } from './mock-playback'
import { expect, test } from './test'

const shelf = (title: string, items: Partial<SourceChannelShelf>): SourceChannelShelf => ({
  title, videos: [], shorts: [], playlists: [], channels: [], games: [], posts: [], ...items,
})

test('a channel\'s featured video has description links, READ MORE, its length and a preview under the pointer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await installMockPlayback(page)
  // the sixth line, where the text is cut, is a blank one
  const descriptionRuns = [
    { text: 'Part 1: ' }, { text: 'https://youtu.be/partvid0001', videoId: 'partvid0001' },
    { text: '\nShop: ' }, { text: 'http://shop.example', url: 'http://shop.example/' },
    { text: '\nThird line\nFourth line\nFifth line\n\nSeventh line\nEighth line' },
  ]
  const demo = { id: 'featvid0001', title: 'Featured demo', thumbnail: still(640, 360), durationSeconds: 754, viewCount: '3.7M', publishedText: '4d ago', badges: [] }
  // the same video in a row, which comes without a description
  await installMockChannel(page, { tabs: { HOME: { home: {
    shelves: [shelf('Videos', { uploads: true, videos: [demo] })],
    featured: { ...demo, inlinePlayerParams: 'demo-params', descriptionRuns, description: descriptionRuns.map(run => run.text).join('') },
  } } } })
  await page.goto('/@demo')

  const featured = page.getByRole('region', { name: 'Featured video' })
  const titleLink = featured.locator('h2.featured-title a')
  await expect(titleLink).toBeVisible({ timeout: 60_000 })
  await expect(titleLink).toHaveAttribute('href', '/watch?v=featvid0001')

  const description = featured.locator('.featured-description')
  await expect(description).toBeVisible()
  expect(await description.locator('a').evaluateAll(anchors =>
    anchors.map(anchor => ['href', 'target', 'rel'].map(name => anchor.getAttribute(name))))).toEqual([
    ['/watch?v=partvid0001', null, null],
    ['http://shop.example/', '_blank', 'noreferrer noopener'],
  ])

  // Clipped cleanly by max-height rather than -webkit-line-clamp so a blank paragraph line never gets a lone ellipsis
  const clampStyle = await description.evaluate((element) => {
    const computed = getComputedStyle(element)
    return {
      lineClamp: computed.webkitLineClamp,
      overflowY: computed.overflowY,
      height: Math.round(element.getBoundingClientRect().height),
    }
  })
  expect(clampStyle.lineClamp).toBe('none')
  expect(clampStyle.overflowY).toBe('hidden')
  expect(clampStyle.height).toBe(120)
  const textLines = (await description.innerText()).split('\n').map((line) => line.trim())
  expect(textLines).not.toContain('...')
  expect(textLines).not.toContain('…')

  const readMore = featured.getByRole('link', { name: 'READ MORE', exact: true })
  await expect(readMore).toBeVisible()
  await expect(readMore).toHaveAttribute('href', '/watch?v=featvid0001')

  const thumb = featured.locator('a.featured-thumb')
  expect(await thumb.evaluate((element) => getComputedStyle(element).position)).toBe('relative')
  await expect(thumb.locator('.badge')).toHaveText('12:34')

  // Hovering the featured thumbnail mounts the inline HoverPreview player and moving onto the text unmounts it
  await expect(featured.locator('video')).toHaveCount(0)
  await thumb.hover()
  await expect(featured.locator('video')).toHaveCount(1)
  await titleLink.hover()
  await expect(featured.locator('video')).toHaveCount(0)
})

test('a row that mixes videos and Shorts has them in order, with pictures of one height', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const [first, second] = mockVideos(2)
  const [one, two] = ['Short 1', 'Short 2'].map((title, index) => (
    { id: `shortvid00${index}`, title, thumbnail: still(405, 608), viewCount: '8.1K views', isShort: true, badges: [] }
  ))
  await installMockChannel(page, { tabs: { HOME: { home: { shelves: [
    shelf('The latest', { uploads: true, videos: [one!, first!, two!, second!], shorts: [one!, two!] }),
  ] } } } })
  await page.goto('/@demo')

  const row = page.getByRole('region', { name: 'The latest' })
  await expect(row.getByRole('heading', { level: 3 }).getByRole('link')).toHaveText(['Short 1', 'Demo video 1', 'Short 2', 'Demo video 2'], { timeout: 60_000 })
  await expect(row.getByRole('link', { name: 'Short 1' })).toHaveAttribute('href', '/shorts/shortvid000')
  const pictures = () => row.locator('.thumb-wrap').evaluateAll(nodes => nodes.map(node => [node.clientWidth, node.clientHeight]))
  expect(await pictures()).toEqual([[132, 198], [352, 198], [132, 198], [352, 198]])

  // the wide ones fit a narrow phone, and the Shorts stay as tall as they are
  await page.setViewportSize({ width: 320, height: 640 })
  const [tall, wide] = await pictures()
  expect(wide![0]).toBeLessThanOrEqual(await row.evaluate(node => node.clientWidth))
  expect(tall![1]).toBe(wide![1])
  expect(tall![0]).toBeLessThan(tall![1]!)
})

test('a row of Shorts has the title that its channel gave it', async ({ page }) => {
  const short = { id: 'shortvid001', title: 'Short 1', thumbnail: still(405, 608), viewCount: '8.1K views', isShort: true, badges: [] }
  await installMockChannel(page, { tabs: { HOME: { home: { shelves: [shelf('Building tips', { shorts: [short] })] } } } })
  await page.goto('/@demo')

  const row = page.getByRole('region', { name: 'Building tips' })
  await expect(row.getByRole('heading', { level: 2, name: 'Building tips' })).toBeVisible({ timeout: 60_000 })
  await expect(row.getByRole('link', { name: 'Short 1' }).first()).toHaveAttribute('href', '/shorts/shortvid001')
})

test('a Short that YouTube sends as one of a row\'s videos has their wide picture', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const [first, second] = mockVideos(2)
  const short = { id: 'shortvid001', title: 'Short 1', thumbnail: still(640, 360), durationSeconds: 42, isShort: true, badges: [] }
  await installMockChannel(page, { tabs: { HOME: { home: { shelves: [shelf('Collaborations', { videos: [first!, short, second!] })] } } } })
  await page.goto('/@demo')

  const row = page.getByRole('region', { name: 'Collaborations' })
  await expect(row.getByRole('heading', { level: 3 }).getByRole('link')).toHaveText(['Demo video 1', 'Short 1', 'Demo video 2'], { timeout: 60_000 })
  const [video, alike] = await row.locator('.thumb-wrap').evaluateAll(nodes => nodes.map(node => [node.clientWidth, node.clientHeight]))
  expect(alike).toEqual(video)
})

test('a news channel\'s Home starts with its live programme, its channel, viewers and description beside the picture', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await installMockChannel(page, { tabs: { HOME: { home: { shelves: [
    shelf('Featured', { lead: true, videos: [{
      id: 'livevideo01', title: 'LIVE: Demo news', thumbnail: still(336, 188), isLive: true, viewCount: '1.4K watching', badges: [],
      descriptionSnippet: 'News in real time.', channel: { id: 'UCdemo', name: 'Demo studio', isVerified: true },
    }] }),
    shelf('Nightly news', { uploads: true, videos: mockVideos(2) }),
  ] } } } })
  await page.goto('/@demo')

  const programme = page.getByRole('region', { name: 'Featured', exact: true })
  await expect(programme.getByRole('link', { name: 'LIVE: Demo news' })).toHaveAttribute('href', '/watch?v=livevideo01', { timeout: 60_000 })
  await expect(programme.getByRole('link', { name: 'Demo studio' })).toBeVisible()
  await expect(programme.getByText('1.4K watching')).toBeVisible()
  await expect(programme.getByText('News in real time.')).toBeVisible()
  await expect(programme.getByRole('heading', { level: 2 })).toHaveCount(0)
  const picture = (await programme.locator('.thumb-wrap').boundingBox())!
  expect(Math.round(picture.width)).toBe(246)
  expect((await programme.locator('h3').boundingBox())!.x).toBeGreaterThan(picture.x + picture.width)
  const next = page.getByRole('region', { name: 'Nightly news' })
  expect((await next.boundingBox())!.y).toBeGreaterThan(picture.y + picture.height)

  // on a phone the picture is as wide as the page, with the texts under it
  await page.setViewportSize({ width: 320, height: 640 })
  await expect.poll(async () => Math.round((await programme.locator('.thumb-wrap').boundingBox())!.width)).toBe(288)
  const [wide, heading] = [(await programme.locator('.thumb-wrap').boundingBox())!, (await programme.locator('h3').boundingBox())!]
  expect(heading.y).toBeGreaterThanOrEqual(wide.y + wide.height)
  await expect(programme.getByText('News in real time.')).toBeVisible()
})

test('a playlist in a row says whose it is where it is another channel\'s', async ({ page }) => {
  await installMockChannel(page, { tabs: { HOME: { home: { shelves: [shelf('Study hall', { playlists: [
    { id: 'PLother', title: 'How to become', maker: 'Study hall', videoCountText: '19 videos' },
    { id: 'PLown', title: 'Biology', maker: 'Demo studio', videoCountText: '40 videos' },
  ] })] } } } })
  await page.goto('/@demo')

  const cards = page.getByRole('region', { name: 'Study hall' }).locator('.card-meta')
  await expect(cards).toHaveText(['Study hall', 'View full playlist'], { timeout: 60_000 })
})

test('Play all beside a row\'s title starts the row\'s playlist in order', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await installMockChannel(page, { tabs: { HOME: { home: { shelves: [
    shelf('Nightly news', { uploads: true, videos: mockVideos(2), url: '/playlist?list=PLnightly', playAllUrl: '/watch?v=demovid0001&list=PLnightly' }),
    shelf('Nightly news with a title as long as a phone', { uploads: true, videos: mockVideos(2), playAllUrl: '/watch?v=demovid0001&list=PLlong' }),
    shelf('Collaborations', { videos: mockVideos(2) }),
  ] } } } })
  await page.goto('/@demo')

  const row = page.getByRole('region', { name: 'Nightly news', exact: true })
  const play = row.getByRole('link', { name: 'Play all in Nightly news', exact: true })
  await expect(play).toHaveText('Play all', { timeout: 60_000 })
  await expect(page.getByRole('link', { name: 'Play all in Collaborations' })).toHaveCount(0)
  const [title, button] = [(await row.getByRole('heading', { level: 2 }).boundingBox())!, (await play.boundingBox())!]
  expect(button.x).toBeGreaterThanOrEqual(title.x + title.width)
  expect(button.y + button.height / 2).toBeCloseTo(title.y + title.height / 2, 0)

  // under a title that fills the line, it starts where the title does
  await page.setViewportSize({ width: 320, height: 640 })
  const long = page.getByRole('region', { name: 'Nightly news with a title as long as a phone' })
  const [words, icon] = [(await long.getByRole('heading', { level: 2 }).boundingBox())!, (await long.locator('.play-row svg').boundingBox())!]
  expect(icon.y).toBeGreaterThanOrEqual(words.y + words.height)
  expect(icon.x).toBe(words.x)
  await page.setViewportSize({ width: 1280, height: 900 })

  const shuffle = (value?: boolean) => page.evaluate(async ([path, on]) => {
    const { queueMode } = await import(path as string) as typeof import('../../src/player/up-next')
    if (on) queueMode.shuffle = true
    return queueMode.shuffle
  }, ['/src/player/up-next.ts', value] as const)
  expect(await shuffle(true)).toBe(true)
  await play.click()
  await expect(page).toHaveURL('/watch?v=demovid0001&list=PLnightly')
  expect(await shuffle()).toBe(false)
})

test('a long Home reads its later rows when a person comes to the end of the first', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  const rows = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, index) =>
    shelf(`Row ${first + index}`, { uploads: true, videos: mockVideos(3) }))
  const videos = (cursor?: string) => ({ items: [], playlists: [], cursor })
  await installMockChannel(page, {
    tabs: { HOME: { home: { shelves: rows(1, 5) }, videos: videos('later') } },
    later: { later: { home: { shelves: rows(1, 7) }, videos: videos('last') } },
  })
  await page.goto('/@demo')

  const row = (number: number) => page.getByRole('region', { name: `Row ${number}`, exact: true })
  await expect(row(1).getByRole('link', { name: 'Demo video 1' })).toBeVisible({ timeout: 60_000 })
  // the end is nearer than where a list asks for more, and a Home does not yet
  const last = (await row(5).boundingBox())!
  expect(last.y + last.height).toBeLessThan(720 + 1200)
  await page.waitForTimeout(1_000)
  expect(await page.evaluate(() => document.documentElement.dataset.cursor)).toBeUndefined()

  await row(5).scrollIntoViewIfNeeded()
  await expect(row(7)).toBeAttached()
  await row(7).scrollIntoViewIfNeeded()
  await expect(page.locator('html')).toHaveAttribute('data-cursor', 'last')
  // the last ones do not come, which leaves the rows in place
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(row(1)).toBeAttached()
  await expect(row(7)).toBeAttached()
})
