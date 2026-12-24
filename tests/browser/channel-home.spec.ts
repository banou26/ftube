import { installMockChannel, still } from './mock-channel'
import { installMockPlayback } from './mock-playback'
import { expect, test } from './test'

test('a channel\'s featured video has description links, READ MORE, its length and a preview under the pointer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await installMockPlayback(page)
  // the sixth line, where the text is cut, is a blank one
  const descriptionRuns = [
    { text: 'Part 1: ' }, { text: 'https://youtu.be/partvid0001', videoId: 'partvid0001' },
    { text: '\nShop: ' }, { text: 'http://shop.example', url: 'http://shop.example/' },
    { text: '\nThird line\nFourth line\nFifth line\n\nSeventh line\nEighth line' },
  ]
  await installMockChannel(page, { tabs: { HOME: { home: { shelves: [], featured: {
    id: 'featvid0001', title: 'Featured demo', thumbnail: still(640, 360), durationSeconds: 754, inlinePlayerParams: 'demo-params',
    viewCount: '3.7M', publishedText: '4d ago', badges: [], descriptionRuns, description: descriptionRuns.map(run => run.text).join(''),
  } } } } })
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
