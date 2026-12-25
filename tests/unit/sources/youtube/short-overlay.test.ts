import { describe, expect, it } from 'vite-plus/test'

import type { YoutubeClient } from '../../../../src/sources/youtube'

import { createYoutubeSource } from '../../../../src/sources/youtube'
import { SHORT_OVERLAY, shortPills } from '../../../../src/sources/youtube/short-overlay'

// the shapes of /reel/reel_item_watch on 2026-12-25
const button = (viewModel: object, innertubeCommand: object = {}) => ({
  reelCarouselButtonViewModel: { buttonViewModel: { buttonViewModel: { ...viewModel, onTap: { innertubeCommand } } } },
})
const opens = (url: string, reelWatchEndpoint?: object) => ({
  commandMetadata: { webCommandMetadata: { url, webPageType: 'WEB_PAGE_TYPE_SHORTS' } },
  reelWatchEndpoint,
})
const sound = (content: string) => button(
  { titleFormatted: { content }, iconImage: { clientResource: { imageName: 'MUSIC_NOTE_SYMBOL' } } },
  { showEngagementPanelEndpoint: { identifier: { surface: 'ENGAGEMENT_PANEL_SURFACE_SHORTS', tag: 'engagement-panel-shorts-audio-pivot' } } },
)
const answer = (...metadataItems: object[]) => ({
  overlay: { reelPlayerOverlayRenderer: { playerOverlay: { reelPlayerOverlayViewModel: { metapanel: { reelMetapanelViewModel: { metadataItems } } } } } },
})
const carousel = (...buttonViewModels: object[]) => answer({ reelCarouselViewModel: { buttonViewModels } })

/** The pills of an answer that holds only the fields asked for. */
const pillsOf = (whole: object) => shortPills(JSON.parse(JSON.stringify(whole, SHORT_OVERLAY.match(/\w+/g)!)))

describe('the pills under a Short', () => {
  it('reads them in youtube.com\'s order, each with what it opens', () => {
    expect(pillsOf(answer(
      { playerDisclosureViewModel: { text: 'Includes paid promotion' } },
      { reelChannelBarViewModel: { channelName: { content: '@RickAstleyYT' } } },
      { shortsVideoTitleViewModel: { text: { content: 'Never Gonna Give You Up' } } },
      { shortsDisclosuresViewModel: { disclosures: { content: 'Earns commission' } } },
      {
        reelCarouselViewModel: {
          buttonViewModels: [
            button({ iconName: 'INFO', title: 'AI', accessibilityText: 'AI: Content was made with AI' }),
            button({ titleFormatted: { content: 'Watch Music Video' } }, opens('/watch?v=rTga41r3a4s&pp=0gcJCWYDYPUE7EpB')),
            sound('Never Gonna Give You Up (Pianoforte) · Rick Astley'),
          ],
        },
      },
    ))).toEqual([
      { text: 'Includes paid promotion' },
      { text: 'Earns commission' },
      { text: 'AI' },
      { text: 'Watch Music Video', url: '/watch?v=rTga41r3a4s' },
      { text: 'Never Gonna Give You Up (Pianoforte) · Rick Astley', isSound: true },
    ])
  })

  it('leads from a series to its playlist, since its button names the Short it stands on', () => {
    expect(pillsOf(carousel(
      button({ titleFormatted: { content: 'Watch series • E6' } }, opens('/shorts/MxRpi8BEN4Q', { videoId: 'MxRpi8BEN4Q', playlistId: 'PLK8HgWiqe-xo' })),
      button({ titleFormatted: { content: 'Can You Cut It Perfectly in Half?' } }, opens('/shorts/pFWvGjPg9Us', { videoId: 'pFWvGjPg9Us' })),
    ))).toEqual([
      { text: 'Watch series • E6', url: '/playlist?list=PLK8HgWiqe-xo' },
      { text: 'Can You Cut It Perfectly in Half?', url: '/shorts/pFWvGjPg9Us' },
    ])
  })

  it('names the song in a maker\'s own sound', () => {
    expect(pillsOf(carousel(sound('Original Sound (Contains music from: GO · BLACKPINK)')))).toEqual([{ text: 'GO · BLACKPINK', isSound: true }])
  })

  it('is no link where the button leads out of the app\'s pages', () => {
    expect(pillsOf(carousel(button({ titleFormatted: { content: 'Shop' } }, opens('/redirect?q=https%3A%2F%2Fexample.com'))))).toEqual([{ text: 'Shop' }])
  })
})

it('asks for one Short\'s overlay without its player, and reads how the Short was made', async () => {
  const asked: unknown[][] = []
  const source = createYoutubeSource({
    fetch: globalThis.fetch,
    createClient: async () => ({
      actions: {
        execute: async (...args: unknown[]) => {
          asked.push(args)
          return {
            data: {
              engagementPanels: [
                { engagementPanelSectionListRenderer: { content: {} } },
                {
                  engagementPanelSectionListRenderer: {
                    content: {
                      structuredDescriptionContentRenderer: {
                        items: [{}, {
                          howThisWasMadeSectionViewModel: {
                            sectionTitle: { content: 'How this was made' },
                            bodyHeader: { content: 'Made with AI' },
                            bodyText: {
                              content: 'Sounds or visuals were altered or fully generated. Learn more',
                              commandRuns: [{
                                startIndex: 51, length: 10,
                                onTap: { innertubeCommand: { urlEndpoint: { url: '//support.google.com/youtube/answer/15447836?hl=en' } } },
                              }],
                            },
                          },
                        }],
                      },
                    },
                  },
                },
              ],
            },
          }
        },
      },
    }) as unknown as YoutubeClient,
  })
  expect(await source.shortOverlay('0gR_HJ2s2HU')).toEqual({
    pills: [],
    howThisWasMade: {
      title: 'How this was made',
      header: 'Made with AI',
      body: 'Sounds or visuals were altered or fully generated. Learn more',
      bodyRuns: [
        { text: 'Sounds or visuals were altered or fully generated. ' },
        { text: 'Learn more', url: 'https://support.google.com/youtube/answer/15447836?hl=en' },
      ],
    },
  })
  expect(asked).toEqual([[SHORT_OVERLAY, { playerRequest: { videoId: '0gR_HJ2s2HU' }, disablePlayerResponse: true }]])
})
