import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { Parser } from 'youtubei.js'

import { createYoutubeSource } from '../../../../src/sources/youtube'
import { normalizeChannelLockup, normalizeLockupVideo } from '../../../../src/sources/youtube/normalize'

const searchLockupsResponse = (signedIn = false) => ({
  estimatedResults: '142000',
  contents: {
    twoColumnSearchResultsRenderer: {
      primaryContents: {
        sectionListRenderer: {
          contents: [
            {
              itemSectionRenderer: {
                contents: [
                  {
                    lockupViewModel: {
                      contentId: 'UC0GHeUcPxfNEZqbFyxy2frQ',
                      contentType: 'LOCKUP_CONTENT_TYPE_CHANNEL',
                      contentImage: {
                        decoratedAvatarViewModel: {
                          avatar: {
                            avatarViewModel: {
                              image: {
                                sources: [
                                  {
                                    url: '//yt3.googleusercontent.com/ytc/AIdro_nsAH9yMvEd6mZqccuFqd8wNlm9PJ8vtKuG4C0jUfCDsYE=s88-c-k-c0x00ffffff-no-rj-mo',
                                    width: 88,
                                    height: 88,
                                  },
                                  {
                                    url: '//yt3.googleusercontent.com/ytc/AIdro_nsAH9yMvEd6mZqccuFqd8wNlm9PJ8vtKuG4C0jUfCDsYE=s176-c-k-c0x00ffffff-no-rj-mo',
                                    width: 176,
                                    height: 176,
                                  },
                                ],
                              },
                              avatarImageSize: 'AVATAR_SIZE_XXL',
                            },
                          },
                          rendererContext: {
                            commandContext: {
                              onTap: {
                                innertubeCommand: {
                                  browseEndpoint: {
                                    browseId: 'UC0GHeUcPxfNEZqbFyxy2frQ',
                                    canonicalBaseUrl: '/@TheFantasio974',
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                      metadata: {
                        lockupMetadataViewModel: {
                          title: {
                            content: 'TheFantasio974',
                            attachmentRuns: [
                              {
                                startIndex: 14,
                                length: 0,
                                element: {
                                  type: {
                                    imageType: {
                                      image: {
                                        sources: [
                                          {
                                            clientResource: { imageName: 'CHECK_CIRCLE_FILLED' },
                                            width: 14,
                                            height: 14,
                                          },
                                        ],
                                      },
                                    },
                                  },
                                },
                              },
                            ],
                          },
                          metadata: {
                            contentMetadataViewModel: {
                              metadataRows: [
                                {
                                  metadataParts: [
                                    { text: { content: '@TheFantasio974' } },
                                    { text: { content: '1.55M subscribers' } },
                                  ],
                                },
                                {
                                  metadataParts: [
                                    {
                                      text: {
                                        content: "Heureux d'avoir fait ce chemin avec vous, c'était une belle aventure.",
                                      },
                                    },
                                  ],
                                  lockupContentMetadataRowExtension: {
                                    contentType: 'METADATA_ROW_CONTENT_TYPE_DESCRIPTION',
                                  },
                                },
                              ],
                              delimiter: ' • ',
                            },
                          },
                        },
                      },
                      attachmentSlot: {
                        lockupAttachmentsViewModel: {
                          attachments: [
                            {
                              flexibleActionsViewModel: {
                                actionsRows: [
                                  {
                                    actions: [
                                      {
                                        subscribeButtonViewModel: {
                                          subscribeButtonContent: {
                                            buttonText: 'Subscribe',
                                            subscribeState: {
                                              key: 'sub-key-fanta',
                                              subscribed: false,
                                            },
                                            onTapCommand: {
                                              innertubeCommand: signedIn
                                                ? {
                                                    commandMetadata: {
                                                      webCommandMetadata: {
                                                        sendPost: true,
                                                        apiUrl: '/youtubei/v1/subscription/subscribe',
                                                      },
                                                    },
                                                    subscribeEndpoint: {
                                                      channelIds: ['UC0GHeUcPxfNEZqbFyxy2frQ'],
                                                    },
                                                  }
                                                : {
                                                    signInEndpoint: {},
                                                  },
                                            },
                                          },
                                          unsubscribeButtonContent: {
                                            buttonText: 'Subscribed',
                                            subscribeState: {
                                              key: 'sub-key-fanta',
                                              subscribed: true,
                                            },
                                            onTapCommand: { innertubeCommand: {} },
                                          },
                                          stateEntityStoreKey: 'sub-key-fanta',
                                          isSignedOut: !signedIn,
                                          channelId: 'UC0GHeUcPxfNEZqbFyxy2frQ',
                                        },
                                      },
                                    ],
                                  },
                                ],
                              },
                            },
                          ],
                        },
                      },
                    },
                  },
                  {
                    lockupViewModel: {
                      contentId: 'Hb0lOOOmEjo',
                      contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
                      contentImage: {
                        thumbnailViewModel: {
                          image: {
                            sources: [
                              { url: 'https://i.ytimg.com/vi/Hb0lOOOmEjo/hq720.jpg', width: 720 },
                            ],
                          },
                          overlays: [
                            {
                              thumbnailBottomOverlayViewModel: {
                                badges: [
                                  {
                                    thumbnailBadgeViewModel: {
                                      text: '2:33',
                                      badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT',
                                    },
                                  },
                                ],
                              },
                            },
                          ],
                        },
                      },
                      metadata: {
                        lockupMetadataViewModel: {
                          title: { content: 'JDG réagis au drama de FANTA' },
                          image: {
                            decoratedAvatarViewModel: {
                              avatar: {
                                avatarViewModel: {
                                  image: {
                                    sources: [
                                      {
                                        url: 'https://yt3.ggpht.com/mamie=s68-c-k-c0x00ffffff-no-rj',
                                        width: 68,
                                        height: 68,
                                      },
                                    ],
                                  },
                                  avatarImageSize: 'AVATAR_SIZE_M',
                                },
                              },
                              rendererContext: {
                                commandContext: {
                                  onTap: {
                                    innertubeCommand: {
                                      browseEndpoint: {
                                        browseId: 'UCCOyQtehLmHWKgDhuXSqyeg',
                                        canonicalBaseUrl: '/@mamietwitch8717',
                                      },
                                    },
                                  },
                                },
                              },
                            },
                          },
                          metadata: {
                            contentMetadataViewModel: {
                              delimiter: ' ',
                              metadataRows: [
                                {
                                  metadataParts: [
                                    {
                                      avatarStack: {
                                        avatarStackViewModel: {
                                          avatars: [
                                            {
                                              decoratedAvatarViewModel: {
                                                avatar: {
                                                  avatarViewModel: {
                                                    image: {
                                                      sources: [
                                                        {
                                                          url: 'https://yt3.ggpht.com/mamie=s68-c-k-c0x00ffffff-no-rj',
                                                          width: 68,
                                                          height: 68,
                                                        },
                                                      ],
                                                    },
                                                    avatarImageSize: 'AVATAR_SIZE_XS',
                                                  },
                                                },
                                                rendererContext: {
                                                  commandContext: {
                                                    onTap: {
                                                      innertubeCommand: {
                                                        browseEndpoint: {
                                                          browseId: 'UCCOyQtehLmHWKgDhuXSqyeg',
                                                        },
                                                      },
                                                    },
                                                  },
                                                },
                                              },
                                            },
                                          ],
                                          text: {
                                            content: 'Mamie twitch',
                                            commandRuns: [
                                              {
                                                startIndex: 0,
                                                length: 12,
                                                onTap: {
                                                  innertubeCommand: {
                                                    browseEndpoint: {
                                                      browseId: 'UCCOyQtehLmHWKgDhuXSqyeg',
                                                    },
                                                  },
                                                },
                                              },
                                            ],
                                          },
                                        },
                                      },
                                    },
                                    {
                                      text: { content: '213K' },
                                      leadingIcon: { name: 'PLAY_ARROW_OUTLINED', width: 12, height: 12 },
                                    },
                                    {
                                      text: { content: '4y ago' },
                                    },
                                  ],
                                  lockupContentMetadataRowExtension: {
                                    contentType: 'METADATA_ROW_CONTENT_TYPE_BYLINE',
                                  },
                                },
                                {
                                  isSpacerRow: true,
                                  lockupContentMetadataRowExtension: {
                                    contentType: 'METADATA_ROW_CONTENT_TYPE_SPACER',
                                  },
                                },
                                {
                                  metadataParts: [
                                    {
                                      text: {
                                        content: 'jdg #twitch #drama #clips #fanta',
                                      },
                                      maxLines: 2,
                                    },
                                  ],
                                  lockupContentMetadataRowExtension: {
                                    contentType: 'METADATA_ROW_CONTENT_TYPE_DESCRIPTION',
                                  },
                                },
                              ],
                            },
                          },
                        },
                      },
                    },
                  },
                  {
                    lockupViewModel: {
                      contentId: 'gW31rH0ycVs',
                      contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
                      contentImage: {
                        thumbnailViewModel: {
                          image: {
                            sources: [
                              { url: 'https://i.ytimg.com/vi/gW31rH0ycVs/hq720.jpg', width: 720 },
                            ],
                          },
                        },
                      },
                      metadata: {
                        lockupMetadataViewModel: {
                          title: { content: 'FUSION, AU COEUR DU VOLCAN - Coop Minecraft Map' },
                          metadata: {
                            contentMetadataViewModel: {
                              delimiter: ' ',
                              metadataRows: [
                                {
                                  metadataParts: [
                                    {
                                      avatarStack: {
                                        avatarStackViewModel: {
                                          avatars: [
                                            {
                                              decoratedAvatarViewModel: {
                                                avatar: {
                                                  avatarViewModel: {
                                                    image: {
                                                      sources: [
                                                        {
                                                          url: 'https://yt3.ggpht.com/fanta=s68-c-k-c0x00ffffff-no-rj',
                                                          width: 68,
                                                          height: 68,
                                                        },
                                                      ],
                                                    },
                                                    avatarImageSize: 'AVATAR_SIZE_XS',
                                                  },
                                                },
                                                rendererContext: {
                                                  commandContext: {
                                                    onTap: {
                                                      innertubeCommand: {
                                                        browseEndpoint: {
                                                          browseId: 'UC0GHeUcPxfNEZqbFyxy2frQ',
                                                        },
                                                      },
                                                    },
                                                  },
                                                },
                                              },
                                            },
                                          ],
                                          text: {
                                            content: 'TheFantasio974',
                                            commandRuns: [
                                              {
                                                startIndex: 0,
                                                length: 14,
                                                onTap: {
                                                  innertubeCommand: {
                                                    browseEndpoint: {
                                                      browseId: 'UC0GHeUcPxfNEZqbFyxy2frQ',
                                                    },
                                                  },
                                                },
                                              },
                                            ],
                                          },
                                        },
                                      },
                                      icon: { name: 'CHECK_CIRCLE_FILLED', width: 14, height: 14 },
                                    },
                                    {
                                      text: { content: '952K' },
                                      leadingIcon: { name: 'PLAY_ARROW_OUTLINED', width: 12, height: 12 },
                                    },
                                    {
                                      text: { content: '11y ago' },
                                    },
                                  ],
                                  lockupContentMetadataRowExtension: {
                                    contentType: 'METADATA_ROW_CONTENT_TYPE_BYLINE',
                                  },
                                },
                                {
                                  isSpacerRow: true,
                                  lockupContentMetadataRowExtension: {
                                    contentType: 'METADATA_ROW_CONTENT_TYPE_SPACER',
                                  },
                                },
                                {
                                  metadataParts: [
                                    {
                                      text: { content: 'Un complot dévastateur se trame...' },
                                    },
                                  ],
                                  lockupContentMetadataRowExtension: {
                                    contentType: 'METADATA_ROW_CONTENT_TYPE_DESCRIPTION',
                                  },
                                },
                              ],
                            },
                          },
                        },
                      },
                    },
                  },
                  {
                    lockupViewModel: {
                      contentId: 'PL123FantaQuest',
                      contentType: 'LOCKUP_CONTENT_TYPE_PLAYLIST',
                      contentImage: {
                        collectionThumbnailViewModel: {
                          primaryThumbnail: {
                            thumbnailViewModel: {
                              image: {
                                sources: [
                                  { url: 'https://i.ytimg.com/vi/abc/hqdefault.jpg', width: 480 },
                                ],
                              },
                              overlays: [
                                {
                                  thumbnailOverlayBadgeViewModel: {
                                    thumbnailBadges: [
                                      { thumbnailBadgeViewModel: { text: '25 videos' } },
                                    ],
                                  },
                                },
                              ],
                            },
                          },
                        },
                      },
                      metadata: {
                        lockupMetadataViewModel: {
                          title: { content: 'THE QUEST - Fanta et Bob Minecraft Adventure' },
                          metadata: {
                            contentMetadataViewModel: {
                              metadataRows: [
                                {
                                  metadataParts: [
                                    {
                                      text: {
                                        content: 'TheFantasio974',
                                        commandRuns: [
                                          {
                                            startIndex: 0,
                                            length: 14,
                                            onTap: {
                                              innertubeCommand: {
                                                browseEndpoint: {
                                                  browseId: 'UC0GHeUcPxfNEZqbFyxy2frQ',
                                                },
                                              },
                                            },
                                          },
                                        ],
                                      },
                                      icon: { name: 'CHECK_CIRCLE_FILLED', width: 14, height: 14 },
                                    },
                                  ],
                                },
                              ],
                            },
                          },
                        },
                      },
                    },
                  },
                  {
                    videoRenderer: {
                      videoId: 'legacyAvatar1',
                      title: { runs: [{ text: 'Legacy Video With Decorated Avatar' }] },
                      thumbnail: {
                        thumbnails: [
                          { url: 'https://i.ytimg.com/vi/legacyAvatar1/hqdefault.jpg', width: 480 },
                        ],
                      },
                      ownerText: {
                        runs: [
                          {
                            text: 'Decorated Owner',
                            navigationEndpoint: {
                              browseEndpoint: { browseId: 'UClegacy1' },
                            },
                          },
                        ],
                      },
                      avatar: {
                        decoratedAvatarViewModel: {
                          avatar: {
                            avatarViewModel: {
                              image: {
                                sources: [
                                  {
                                    url: '//yt3.googleusercontent.com/decorated-owner=s68-c-k-c0x00ffffff-no-rj',
                                    width: 68,
                                  },
                                ],
                              },
                            },
                          },
                        },
                      },
                      lengthText: { simpleText: '10:00' },
                      shortViewCountText: { simpleText: '50K views' },
                      publishedTimeText: { simpleText: '2 days ago' },
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    },
  },
  ...(signedIn
    ? {
        frameworkUpdates: {
          entityBatchUpdate: {
            mutations: [
              {
                entityKey: 'sub-key-fanta',
                payload: {
                  subscriptionStateEntity: {
                    key: 'sub-key-fanta',
                    subscribed: true,
                  },
                },
              },
            ],
          },
        },
      }
    : {}),
})

describe('YouTube search lockups (APP-1318)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('parses channel and video search lockups without parser warnings and populates channel icons', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const source = createYoutubeSource({
      fetch: globalThis.fetch,
      createClient: async () => ({
        actions: { execute: async () => Parser.parseResponse(searchLockupsResponse(false) as never) },
      }) as never,
    })

    const { results } = await source.search('thefantasio974')
    expect(errorSpy).not.toHaveBeenCalled()

    const channel = results.find((row) => row.kind === 'channel')
    expect(channel).toMatchObject({
      kind: 'channel',
      id: 'UC0GHeUcPxfNEZqbFyxy2frQ',
      name: 'TheFantasio974',
      handle: '@TheFantasio974',
      subscriberCountText: '1.55M subscribers',
      description: "Heureux d'avoir fait ce chemin avec vous, c'était une belle aventure.",
      avatar: 'https://yt3.googleusercontent.com/ytc/AIdro_nsAH9yMvEd6mZqccuFqd8wNlm9PJ8vtKuG4C0jUfCDsYE=s176-c-k-c0x00ffffff-no-rj-mo',
      isVerified: true,
      isSubscribed: undefined,
    })

    const firstVideo = results.find((row) => row.kind === 'video' && row.id === 'Hb0lOOOmEjo')
    expect(firstVideo).toMatchObject({
      kind: 'video',
      id: 'Hb0lOOOmEjo',
      viewCount: '213K',
      publishedText: '4y ago',
      descriptionSnippet: 'jdg #twitch #drama #clips #fanta',
      channel: {
        id: 'UCCOyQtehLmHWKgDhuXSqyeg',
        name: 'Mamie twitch',
        avatar: 'https://yt3.ggpht.com/mamie=s68-c-k-c0x00ffffff-no-rj',
      },
    })
    expect(firstVideo && firstVideo.kind === 'video' ? firstVideo.byline : undefined).toBeUndefined()

    const secondVideo = results.find((row) => row.kind === 'video' && row.id === 'gW31rH0ycVs')
    expect(secondVideo).toMatchObject({
      kind: 'video',
      id: 'gW31rH0ycVs',
      viewCount: '952K',
      publishedText: '11y ago',
      descriptionSnippet: 'Un complot dévastateur se trame...',
      channel: {
        id: 'UC0GHeUcPxfNEZqbFyxy2frQ',
        name: 'TheFantasio974',
        avatar: 'https://yt3.ggpht.com/fanta=s68-c-k-c0x00ffffff-no-rj',
        isVerified: true,
      },
    })

    const playlist = results.find((row) => row.kind === 'playlist' && row.id === 'PL123FantaQuest')
    expect(playlist).toMatchObject({
      kind: 'playlist',
      id: 'PL123FantaQuest',
      videoCountText: '25 videos',
      channel: {
        id: 'UC0GHeUcPxfNEZqbFyxy2frQ',
        name: 'TheFantasio974',
        avatar: 'https://yt3.googleusercontent.com/ytc/AIdro_nsAH9yMvEd6mZqccuFqd8wNlm9PJ8vtKuG4C0jUfCDsYE=s176-c-k-c0x00ffffff-no-rj-mo',
        isVerified: true,
      },
    })

    const legacyVideo = results.find((row) => row.kind === 'video' && row.id === 'legacyAvatar1')
    expect(legacyVideo).toMatchObject({
      kind: 'video',
      id: 'legacyAvatar1',
      channel: {
        id: 'UClegacy1',
        name: 'Decorated Owner',
        avatar: 'https://yt3.googleusercontent.com/decorated-owner=s68-c-k-c0x00ffffff-no-rj',
      },
    })
  })

  it('reads signed-in subscribe state from a channel lockup entity mutation', async () => {
    const source = createYoutubeSource({
      fetch: globalThis.fetch,
      createClient: async () => ({
        actions: { execute: async () => Parser.parseResponse(searchLockupsResponse(true) as never) },
      }) as never,
    })

    const { results } = await source.search('thefantasio974')
    const channel = results.find((row) => row.kind === 'channel')
    expect(channel).toMatchObject({
      id: 'UC0GHeUcPxfNEZqbFyxy2frQ',
      isSubscribed: true,
    })
  })

  it('normalizes a collaboration search lockup with inline views and date on row 0', () => {
    const result = normalizeLockupVideo({
      content_id: 'collabSearch1',
      content_type: 'VIDEO',
      metadata: {
        title: { text: 'Collab Video' },
        image: {
          avatar: { image: [{ url: 'https://yt3.ggpht.com/cleo=s68', width: 68 }] },
          renderer_context: {
            command_context: {
              on_tap: {
                command: {
                  inline_content: {
                    custom_content: {
                      items: [
                        {
                          title: { text: 'Cleo Abram' },
                          leading_accessory: { image: [{ url: 'https://yt3.ggpht.com/cleo=s68', width: 68 }] },
                          renderer_context: { command_context: { on_tap: { payload: { browseId: 'UCcleo' } } } },
                        },
                        {
                          title: { text: 'Marques Brownlee' },
                          leading_accessory: { image: [{ url: 'https://yt3.ggpht.com/mkbhd=s68', width: 68 }] },
                          renderer_context: { command_context: { on_tap: { payload: { browseId: 'UCmkbhd' } } } },
                        },
                      ],
                    },
                  },
                },
              },
            },
          },
        },
        metadata: {
          delimiter: ' ',
          metadata_rows: [
            {
              content_type: 'BYLINE',
              metadata_parts: [
                {
                  avatar_stack: { text: { text: 'Cleo Abram' } },
                  icon_name: 'CHECK_CIRCLE_FILLED',
                },
                { text: { text: 'and Marques Brownlee' } },
                { text: { text: '11M' } },
                { text: { text: '2y ago' } },
              ],
            },
            { is_spacer: true, metadata_parts: [] },
            {
              content_type: 'DESCRIPTION',
              metadata_parts: [{ text: { content: undefined, text: 'Quantum computers explained' } }],
            },
          ],
        },
      },
    })

    expect(result).toMatchObject({
      id: 'collabSearch1',
      viewCount: '11M',
      publishedText: '2y ago',
      descriptionSnippet: 'Quantum computers explained',
      channel: { id: 'UCcleo', name: 'Cleo Abram', isVerified: true },
      byline: [
        { text: 'Cleo Abram', isVerified: true },
        { text: 'and Marques Brownlee' },
      ],
      collaborators: [
        { id: 'UCcleo', name: 'Cleo Abram', isVerified: true },
        { id: 'UCmkbhd', name: 'Marques Brownlee' },
      ],
    })
  })

  it('preserves stats on localized 2-row collaborator lockups and falls back when collaborators metadata is absent', () => {
    const localized = normalizeLockupVideo({
      content_id: 'locCollab1',
      content_type: 'VIDEO',
      content_image: { image: [{ url: 'https://i.ytimg.com/vi/locCollab1/hqdefault.jpg', width: 480, height: 360 }] },
      metadata: {
        title: { text: 'Localized collab video' },
        image: {
          avatar: { image: [{ url: 'https://yt3.ggpht.com/loc-a=s68-c-k-c0x00ffffff-no-rj', width: 68, height: 68 }] },
          renderer_context: { command_context: { on_tap: { payload: { browseId: 'UCLocA' } } } },
        },
        metadata: {
          delimiter: ' ',
          metadata_rows: [
            { metadata_parts: [{ text: { text: 'Channel A', endpoint: { payload: { browseId: 'UCLocA' } } } }, { text: { text: 'et Channel B' } }] },
            { metadata_parts: [{ text: { text: '12K views' } }, { text: { text: '2 days ago' } }] },
          ],
        },
      },
    })

    expect(localized).toMatchObject({
      id: 'locCollab1',
      viewCount: '12K views',
      publishedText: '2 days ago',
      channel: { id: 'UCLocA', name: 'Channel A', avatar: 'https://yt3.ggpht.com/loc-a=s68-c-k-c0x00ffffff-no-rj' },
      byline: [{ text: 'Channel A' }, { text: 'et Channel B' }],
    })
    expect(localized?.descriptionSnippet).toBeUndefined()
  })

  it('assigns lone video count to videoCountText when subscriber count is hidden on channel lockups', () => {
    const channel = normalizeChannelLockup({
      content_id: 'UCHiddenSubs',
      content_type: 'CHANNEL',
      content_image: { avatar: { image: [{ url: '//yt3.ggpht.com/hidden=s176', width: 176, height: 176 }] } },
      metadata: {
        title: { text: 'Hidden Subs Channel' },
        metadata: {
          metadata_rows: [
            { metadata_parts: [{ text: { text: '@HiddenSubs' } }, { text: { text: '442 videos' } }] },
          ],
        },
      },
    })

    expect(channel).toMatchObject({
      id: 'UCHiddenSubs',
      name: 'Hidden Subs Channel',
      handle: '@HiddenSubs',
      videoCountText: '442 videos',
      avatar: 'https://yt3.ggpht.com/hidden=s176',
    })
    expect(channel?.subscriberCountText).toBeUndefined()
  })

  it('hydrates Shelf videos, OfficialCard channel & videos, and collaborators from page-known channels', async () => {
    const section = {
      contents: [
        {
          type: 'LockupView',
          content_id: 'UCshared',
          content_type: 'CHANNEL',
          content_image: { avatar: { image: [{ url: '//yt3.ggpht.com/shared-avatar=s176', width: 176, height: 176 }] } },
          metadata: {
            title: { text: 'Shared Channel', runs: [{ text: 'Shared Channel', attachment: { element: { type: { imageType: { image: { sources: [{ clientResource: { imageName: 'CHECK_CIRCLE_FILLED' } }] } } } } } }] },
            metadata: { metadata_rows: [{ metadata_parts: [{ text: { text: '@SharedChannel' } }] }] },
          },
        },
        {
          type: 'OfficialCardView',
          header: {
            title: { text: { text: 'Shared Channel' } },
            actions: { actions_rows: [{ actions: [{ type: 'SubscribeButtonView', channel_id: 'UCshared' }] }] },
            metadata: { metadata_rows: [{ metadata_parts: [{ text: { text: '@SharedChannel' } }] }] },
          },
          contents: [
            {
              items: [
                {
                  type: 'LockupView',
                  content_id: 'cardVid1',
                  content_type: 'VIDEO',
                  content_image: { image: [{ url: 'https://i.ytimg.com/vi/cardVid1/hqdefault.jpg', width: 480, height: 360 }] },
                  metadata: {
                    title: { text: 'Card Video 1' },
                    metadata: {
                      metadata_rows: [
                        { metadata_parts: [{ text: { text: 'Shared Channel', endpoint: { payload: { browseId: 'UCshared' } } } }, { text: { text: '9K' } }, { text: { text: '1d ago' } }] },
                      ],
                    },
                  },
                },
              ],
            },
          ],
        },
        {
          type: 'Shelf',
          title: { text: 'Latest from Shared Channel' },
          content: {
            type: 'VerticalList',
            items: [
              {
                type: 'Video',
                video_id: 'shelfVid1',
                title: { text: 'Shelf Video 1' },
                thumbnails: [{ url: 'https://i.ytimg.com/vi/shelfVid1/hqdefault.jpg', width: 480, height: 360 }],
                duration: { seconds: 120 },
                author: { id: 'UCshared', name: 'Shared Channel', is_verified: false },
                short_view_count: { text: '5K' },
                published: { text: '3d ago' },
              },
            ],
          },
        },
        {
          type: 'LockupView',
          content_id: 'collabHydrate1',
          content_type: 'VIDEO',
          content_image: { image: [{ url: 'https://i.ytimg.com/vi/collabHydrate1/hqdefault.jpg', width: 480, height: 360 }] },
          metadata: {
            title: { text: 'Collab Video' },
            image: {
              renderer_context: {
                command_context: {
                  on_tap: {
                    command: {
                      inline_content: {
                        custom_content: {
                          items: [
                            { title: { text: 'Shared Channel' }, renderer_context: { command_context: { on_tap: { payload: { browseId: 'UCshared' } } } } },
                            { title: { text: 'Partner' }, renderer_context: { command_context: { on_tap: { payload: { browseId: 'UCpartner' } } } } },
                          ],
                        },
                      },
                    },
                  },
                },
              },
            },
            metadata: {
              delimiter: ' ',
              metadata_rows: [
                { metadata_parts: [{ text: { text: 'Shared Channel' } }, { text: { text: 'and Partner' } }] },
                { metadata_parts: [{ text: { text: '2K' } }, { text: { text: '1h ago' } }] },
              ],
            },
          },
        },
      ],
    }

    const source = createYoutubeSource({
      fetch: globalThis.fetch,
      createClient: async () => ({
        actions: { execute: async () => ({ contents_memo: new Map([['ItemSection', [section]]]) }) },
      }) as never,
    })

    const { results } = await source.search('shared')
    const card = results.find((row) => row.kind === 'card')
    const shelf = results.find((row) => row.kind === 'shelf')
    const collabVideo = results.find((row) => row.kind === 'video' && row.id === 'collabHydrate1')

    expect(card).toMatchObject({
      kind: 'card',
      channel: { id: 'UCshared', avatar: 'https://yt3.ggpht.com/shared-avatar=s176', isVerified: true },
      videos: [
        {
          id: 'cardVid1',
          channel: { id: 'UCshared', avatar: 'https://yt3.ggpht.com/shared-avatar=s176', isVerified: true },
        },
      ],
    })
    expect(shelf).toMatchObject({
      kind: 'shelf',
      videos: [
        {
          id: 'shelfVid1',
          channel: { id: 'UCshared', avatar: 'https://yt3.ggpht.com/shared-avatar=s176', isVerified: true },
        },
      ],
    })
    expect(collabVideo).toMatchObject({
      kind: 'video',
      collaborators: [
        { id: 'UCshared', avatar: 'https://yt3.ggpht.com/shared-avatar=s176', isVerified: true },
        { id: 'UCpartner', name: 'Partner' },
      ],
    })
  })
})
