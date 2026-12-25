import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/description-harness.tsx'

test('a link in a description opens in this tab where FTube has the page, and in a tab of its own elsewhere (APP-2303)', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.goto('/privacy')
  await page.evaluate(async ([path]) => {
    const mod = await import(path!) as typeof import('./fixtures/description-harness')
    mod.mountPanelDescription(1, {
      runs: [
        { text: 'All parts', url: 'https://www.youtube.com/playlist?list=PLparts' },
        { text: ' by ' },
        { text: '@second', url: 'https://www.youtube.com/@second' },
        { text: ' and ' },
        { text: 'the shop', url: 'https://shop.example/' },
      ],
    })
  }, [HARNESS] as const)
  const text = page.locator('[data-description-harness]')
  await expect(text.getByRole('link', { name: 'the shop' })).toHaveAttribute('target', '_blank')
  await expect(text.getByRole('link', { name: '@second' })).toHaveAttribute('href', '/@second')
  await text.getByRole('link', { name: 'All parts' }).click()
  await expect(page).toHaveURL('/playlist?list=PLparts')
  expect(page.context().pages()).toHaveLength(1)
})

test('renders AI summary and How this was made between Chapters and Music/Transcript and omits them when absent (APP-976)', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/privacy')

  await page.evaluate(async ([path]) => {
    const mod = await import(path!) as typeof import('./fixtures/description-harness')
    mod.mountPanelDescription(4, {
      videoId: 'dgavC1xqb0s',
      chapters: [{ title: 'Intro', startSeconds: 0, thumbnail: null }],
      summary: {
        __typename: 'VideoSummary',
        title: 'AI-generated video summary',
        label: 'Summary',
        subtitle: 'AI can make mistakes, so double-check it.',
        paragraphs: ['Step-by-step faucet cartridge replacement overview.'],
      },
      howThisWasMade: {
        __typename: 'HowThisWasMade',
        title: 'How this was made',
        header: 'Auto-dubbed',
        body: 'Audio tracks for some languages were automatically generated. Learn more',
        bodyRuns: [
          { __typename: 'TextRun', text: 'Audio tracks for some languages were automatically generated. ', url: null, videoId: null, startSeconds: null, browseId: null },
          { __typename: 'TextRun', text: 'Learn more', url: 'https://support.google.com/youtube/answer/15569972?hl=en', videoId: null, startSeconds: null, browseId: null },
        ],
      },
      onShowTranscript: () => {},
    })
    mod.mountPanelDescription(4, {
      videoId: 'plain1',
      chapters: [{ title: 'Intro', startSeconds: 0, thumbnail: null }],
      onShowTranscript: () => {},
    })
  }, [HARNESS] as const)

  const withSummary = page.locator('[data-description-harness]').first()
  const headings = withSummary.locator('section > .chapters-heading, section > .chapters-head > .chapters-heading')
  await expect(headings).toHaveText([
    'Chapters',
    'AI-generated video summary',
    'How this was made',
    'Transcript',
  ])
  await expect(withSummary.locator('.video-summary')).toContainText('Step-by-step faucet cartridge replacement overview.')
  await expect(withSummary.locator('.how-this-was-made')).toContainText('Auto-dubbed')
  await expect(withSummary.locator('.how-this-was-made a')).toHaveAttribute(
    'href',
    'https://support.google.com/youtube/answer/15569972?hl=en',
  )

  const withoutSummary = page.locator('[data-description-harness]').last()
  await expect(withoutSummary.locator('.video-summary')).toHaveCount(0)
  await expect(withoutSummary.locator('.how-this-was-made')).toHaveCount(0)
})

test('ends a description with its music, transcript, channel and details, after the chapters and the summary', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  await page.evaluate(async ([path]) => {
    const mod = await import(path!) as typeof import('./fixtures/description-harness')
    const channelCard = {
      id: 'UC-owner',
      name: 'Studio',
      videosUrl: '/channel/UC-owner/videos',
      aboutUrl: '/channel/UC-owner/about',
      links: [{ title: 'Studio site', url: 'https://studio.example/' }],
      cards: [],
    }
    const shared = { channelCard, ownerId: 'UC-owner', publishedDateText: 'Nov 26, 2026', onShowTranscript: () => {} }
    mod.mountPanelDescription(4, {
      ...shared,
      music: {
        countText: '1 song',
        channelId: 'UC-music',
        songs: [{ title: 'A first song (7" Mix)', artist: 'The Singer', album: 'The Album' }],
      },
    })
    mod.mountPanelDescription(4, {
      ...shared,
      videoId: 'dockvid0001',
      chapters: [{ title: 'Intro', startSeconds: 0, thumbnail: null }],
      summary: { title: 'AI-generated video summary', paragraphs: ['What happens.'] },
    })
  }, [HARNESS] as const)
  const descriptions = page.locator('[data-description-harness]')
  await expect(descriptions).toHaveCount(2)
  const sections = (index: number) => descriptions.nth(index).locator('section')
    .evaluateAll(elements => elements.map(element => element.getAttribute('aria-label')))
  expect(await sections(0)).toEqual(['Music', 'Transcript', 'Channel', 'Video details'])
  expect(await sections(1)).toEqual(['Chapters', 'AI-generated video summary', 'Transcript', 'Channel', 'Video details'])

  const music = descriptions.first().getByRole('region', { name: 'Music' })
  await expect(music.getByRole('heading', { name: 'Music' })).toBeVisible()
  await expect(music.locator('.music-count')).toHaveText('1 song')
  await expect(music.locator('.song-title')).toHaveText('A first song (7" Mix)')
  await expect(music.locator('.song-line')).toHaveText(['The Singer', 'The Album'])
  await expect(music.getByRole('link', { name: 'Music', exact: true })).toHaveAttribute('href', '/channel/UC-music')

  // the page names the video's owner already, so the card does not
  const card = descriptions.first().getByRole('region', { name: 'Channel' })
  await expect(card.locator('.channel-head')).toHaveCount(0)
  await expect(card.getByRole('link', { name: 'Videos' })).toHaveAttribute('href', '/channel/UC-owner/videos')
  await expect(card.getByRole('link', { name: 'About' })).toHaveAttribute('href', '/channel/UC-owner/about')
  await expect(card.getByRole('link', { name: 'Studio site' })).toHaveAttribute('href', 'https://studio.example/')
})

test('draws a podcast, the people mentioned and a course beside their covers, and the rows only YouTube knows', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.goto('/privacy')
  await page.evaluate(async ([path]) => {
    const mod = await import(path!) as typeof import('./fixtures/description-harness')
    mod.mountPanelDescription(1, {
      publishedDateText: 'Nov 26, 2026',
      shelves: [
        { title: 'Podcast', cards: [{ title: 'The Podcast', subtitle: '452 episodes', url: '/playlist?list=PLpodcast' }] },
        { title: 'People mentioned', subtitle: '2 people', cards: [{ title: 'Ada Example', subtitle: 'Researcher' }, { title: 'Ben Example' }] },
        { title: 'Explore this course', cards: [{ title: 'Neural networks', subtitle: 'The Teacher', duration: '10 lessons', url: '/playlist?list=PLcourse' }] },
      ],
      moreDetails: [
        { label: 'Artist', runs: [{ text: 'The Singer', url: '/channel/UC-singer' }] },
        { label: 'Provider', runs: [{ text: 'The Label' }] },
        { label: 'Audio', runs: [{ text: 'Czech, English, French, German, Hindi, Hungarian, Italian, Japanese' }] },
      ],
    })
  }, [HARNESS] as const)
  const text = page.locator('[data-description-harness]')
  expect(await text.locator('section').evaluateAll(sections => sections.map(section => section.getAttribute('aria-label'))))
    .toEqual(['Podcast', 'People mentioned', 'Explore this course', 'Video details'])

  await expect(text.getByRole('link', { name: 'The Podcast 452 episodes' })).toHaveAttribute('href', '/playlist?list=PLpodcast')
  const people = text.getByRole('region', { name: 'People mentioned' })
  await expect(people).toContainText('2 people')
  await expect(people.locator('.song-title')).toHaveText(['Ada Example', 'Ben Example'])
  // a person leads nowhere on youtube.com either
  await expect(people.getByRole('link')).toHaveCount(0)
  await expect(text.getByRole('link', { name: /10 lessons\s*Neural networks\s*The Teacher/ })).toHaveAttribute('href', '/playlist?list=PLcourse')

  const details = text.getByRole('region', { name: 'Video details' })
  await expect(details.locator('.detail-row')).toHaveText(['DateNov 26, 2026', 'ArtistThe Singer', 'ProviderThe Label', /^AudioCzech, /])
  await expect(details.getByRole('link', { name: 'The Singer' })).toHaveAttribute('href', '/channel/UC-singer')
  const labels = await details.locator('.detail-label').evaluateAll(all => all.map((label) => {
    const words = document.createRange()
    words.selectNodeContents(label.querySelector('span') ?? label)
    const { left, right } = words.getBoundingClientRect()
    return { left: Math.round(left), right, value: label.nextElementSibling!.getBoundingClientRect().left }
  }))
  // a row without an icon begins where the words of the others do, and a long list stands beside its label
  expect(new Set(labels.map(label => label.left)).size).toBe(1)
  for (const label of labels) expect(label.right).toBeLessThan(label.value)
})

test('a podcast and a place in a chart stand beside the hashtags, each with its own page', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.goto('/privacy')
  await page.evaluate(async ([path]) => {
    const mod = await import(path!) as typeof import('./fixtures/description-harness')
    mod.mountPanelDescription(1, {
      hashtags: ['#one'],
      superTitle: [
        { text: 'The Podcast', url: '/playlist?list=PLpodcast' },
        { text: '#2 on music Trending chart', url: 'https://charts.youtube.com/charts/TrendingVideos' },
      ],
    })
  }, [HARNESS] as const)
  const links = page.locator('[data-description-harness] .meta').getByRole('link')
  expect(await links.evaluateAll(all => all.map(link => [link.textContent, link.getAttribute('href'), link.getAttribute('target')]))).toEqual([
    ['#one', '/hashtag/one', null],
    ['The Podcast', '/playlist?list=PLpodcast', null],
    ['#2 on music Trending chart', 'https://charts.youtube.com/charts/TrendingVideos', '_blank'],
  ])
})
