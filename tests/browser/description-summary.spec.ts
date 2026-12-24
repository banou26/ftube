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
