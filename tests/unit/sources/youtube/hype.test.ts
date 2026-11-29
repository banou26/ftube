import { describe, expect, it } from 'vite-plus/test'
import { Parser } from 'youtubei.js'

import { extractWatchHype, isHypeSuperTitleRun, parseHypeAwardResponse, parseHypeInfoPanel, parseHypeLeaderboard } from '../../../../src/sources/youtube/hype'
import { normalizeWatchMeta } from '../../../../src/sources/youtube/normalize'
import { encodeHypeInfoParams } from '../../../../src/sources/youtube/protobuf'

const paHypeEndpoint = (params: string) => ({
  name: 'showEngagementPanelEndpoint',
  payload: {
    identifier: { tag: 'PAhype_info_panel' },
    globalConfiguration: { params },
  },
})

const leaderboardEndpoint = () => ({
  name: 'browseEndpoint',
  payload: { browseId: 'FEhype_leaderboard' },
})

const hypeMenuItem = (params: string, iconType = 'STAR_SHOOTING') => ({
  text: 'Hype',
  icon_type: iconType,
  endpoint: {
    name: 'getPdgBuyFlowCommand',
    payload: { params },
  },
})

const makeWatchNextMemo = ({
  superTitleRuns = [],
  menuItems = [],
  channelId = 'UCV4G8eTI0qxMbveC0rL3nkA',
  channelName = 'Depielo',
  hypeFactoid,
}: {
  superTitleRuns?: unknown[]
  menuItems?: unknown[]
  channelId?: string
  channelName?: string
  hypeFactoid?: { value?: string, label?: string }
}) => new Map<string, unknown[]>([
  ['VideoPrimaryInfo', [{
    title: { text: 'Video title' },
    super_title_link: { runs: superTitleRuns },
    view_count: { view_count: { text: '42,000 views' }, short_view_count: { text: '42K views' } },
    published: { text: 'Nov 27, 2026' },
    relative_date: { text: '2 days ago' },
    menu: { items: menuItems, flexible_items: [], top_level_buttons: [] },
  }]],
  ['VideoSecondaryInfo', [{
    owner: { author: { id: channelId, name: channelName } },
    description: { text: 'Description' },
  }]],
  ...(hypeFactoid
    ? [['HypePointsFactoid', [{ factoid: { value: { text: hypeFactoid.value }, label: { text: hypeFactoid.label } } }]] as [string, unknown[]]]
    : []),
])

describe('encodeHypeInfoParams', () => {
  it('matches YouTube desktop web PAhype_info_panel params encoding', () => {
    expect(encodeHypeInfoParams('qizV1adisW8', 'UCV4G8eTI0qxMbveC0rL3nkA')).toBe(
      '0g4pCgtxaXpWMWFkaXNXOBIYVUNWNEc4ZVRJMHF4TWJ2ZUMwckwzbmtBGAE%3D',
    )
  })
})

describe('extractWatchHype & normalizeWatchMeta', () => {
  const expectedParams = '0g4pCgtxaXpWMWFkaXNXOBIYVUNWNEc4ZVRJMHF4TWJ2ZUMwckwzbmtBGAE%3D'

  it('extracts hype points, infoPanel, and award ability on an unranked eligible video', () => {
    const memo = makeWatchNextMemo({
      superTitleRuns: [
        { text: '60 hype points', endpoint: paHypeEndpoint(expectedParams) },
      ],
      menuItems: [hypeMenuItem('buy-flow-params-1')],
    })
    const meta = normalizeWatchMeta({ contents_memo: memo }, 'qizV1adisW8')
    expect(meta?.hashtags).toEqual([])
    expect(meta?.hype).toEqual({
      pointsText: '60 hype points',
      canHype: true,
      infoPanel: { panelId: 'PAhype_info_panel', params: expectedParams },
    })
    expect(extractWatchHype({ contents_memo: memo }, 'qizV1adisW8', 'UCV4G8eTI0qxMbveC0rL3nkA').awardParams).toBe('buy-flow-params-1')
  })

  it('extracts #rank hyped and leaderboard link without treating it as a hashtag', () => {
    const memo = makeWatchNextMemo({
      superTitleRuns: [
        { text: '#1 hyped', endpoint: leaderboardEndpoint() },
        { text: ' ' },
        { text: '#f1', endpoint: { name: 'browseEndpoint', payload: { browseId: 'FEhashtag' } } },
      ],
      menuItems: [hypeMenuItem('buy-flow-params-ranked', 'STAR_SHOOTING_OUTLINE')],
      channelId: 'UCranked1111111111111111',
    })
    const meta = normalizeWatchMeta({ contents_memo: memo }, '2CyaewxXnSw')
    expect(meta?.hashtags).toEqual(['#f1'])
    expect(meta?.hype).toEqual({
      rankText: '#1 hyped',
      leaderboardUrl: '/feed/hype',
      canHype: true,
      infoPanel: {
        panelId: 'PAhype_info_panel',
        params: encodeHypeInfoParams('2CyaewxXnSw', 'UCranked1111111111111111'),
      },
    })
    expect(isHypeSuperTitleRun({ text: '#1 hyped', endpoint: leaderboardEndpoint() })).toBe(true)
    expect(isHypeSuperTitleRun({ text: '#f1', endpoint: { name: 'browseEndpoint', payload: { browseId: 'FEhashtag' } } })).toBe(false)
  })

  it('keeps regular hashtags and supports eligible videos currently at 0 hype points', () => {
    const memo = makeWatchNextMemo({
      superTitleRuns: [
        { text: '#lasvegasgp', endpoint: { name: 'browseEndpoint', payload: { browseId: 'FEhashtag' } } },
      ],
      menuItems: [hypeMenuItem('buy-flow-zero')],
    })
    const meta = normalizeWatchMeta({ contents_memo: memo }, 'qizV1adisW8')
    expect(meta?.hashtags).toEqual(['#lasvegasgp'])
    expect(meta?.hype).toEqual({
      canHype: true,
      infoPanel: { panelId: 'PAhype_info_panel', params: expectedParams },
    })
  })

  it('marks signed-out eligible videos as read-only (canHype: false) while keeping points and infoPanel', () => {
    const memo = makeWatchNextMemo({
      superTitleRuns: [
        { text: '60 hype points', endpoint: paHypeEndpoint(expectedParams) },
      ],
      menuItems: [],
    })
    const meta = normalizeWatchMeta({ contents_memo: memo }, 'qizV1adisW8')
    expect(meta?.hype).toEqual({
      pointsText: '60 hype points',
      canHype: false,
      infoPanel: { panelId: 'PAhype_info_panel', params: expectedParams },
    })
  })

  it('omits hype on ineligible videos and does not confuse Super Thanks MONEY_HEART with Hype', () => {
    const memo = makeWatchNextMemo({
      superTitleRuns: [
        { text: '#OfficialMusicVideo', endpoint: { name: 'browseEndpoint', payload: { browseId: 'FEhashtag' } } },
      ],
      menuItems: [{
        text: 'Thanks',
        icon_type: 'MONEY_HEART',
        endpoint: { name: 'getPdgBuyFlowCommand', payload: { params: 'super-thanks-params' } },
      }],
    })
    const meta = normalizeWatchMeta({ contents_memo: memo }, 'dQw4w9WgXcQ')
    expect(meta?.hashtags).toEqual(['#OfficialMusicVideo'])
    expect(meta?.hype).toBeUndefined()
  })

  it('uses HypePointsFactoid as fallback when super_title_link omits hype points', () => {
    const memo = makeWatchNextMemo({
      superTitleRuns: [],
      menuItems: [],
      hypeFactoid: { value: '1.2K', label: 'Hype points' },
    })
    const meta = normalizeWatchMeta({ contents_memo: memo }, 'qizV1adisW8')
    expect(meta?.hype).toEqual({
      pointsText: '1.2K hype points',
      exactPointsText: '1.2K',
      canHype: false,
    })
  })
  it('parses real youtubei.js Parser.parseResponse NavigationEndpoint instances cleanly', () => {
    const rawUnranked = {
      contents: {
        twoColumnWatchNextResults: {
          results: {
            results: {
              contents: [{
                videoPrimaryInfoRenderer: {
                  title: { runs: [{ text: 'Cash is King.' }] },
                  superTitleLink: {
                    runs: [{
                      text: '60 hype points',
                      navigationEndpoint: {
                        showEngagementPanelEndpoint: {
                          identifier: { tag: 'PAhype_info_panel' },
                          globalConfiguration: { params: expectedParams },
                        },
                      },
                    }],
                  },
                  videoActions: {
                    menuRenderer: {
                      items: [{
                        menuServiceItemRenderer: {
                          text: { simpleText: 'Hype' },
                          icon: { iconType: 'STAR_SHOOTING' },
                          serviceEndpoint: {
                            getPdgBuyFlowCommand: { params: 'real-buy-flow-params' },
                          },
                        },
                      }],
                    },
                  },
                },
              }, {
                videoSecondaryInfoRenderer: {
                  owner: {
                    videoOwnerRenderer: {
                      title: { runs: [{ text: 'Depielo', navigationEndpoint: { browseEndpoint: { browseId: 'UCV4G8eTI0qxMbveC0rL3nkA' } } }] },
                    },
                  },
                },
              }],
            },
          },
        },
      },
    }
    const parsedUnranked = Parser.parseResponse(rawUnranked as never)
    const metaUnranked = normalizeWatchMeta(parsedUnranked, 'qizV1adisW8')
    expect(metaUnranked?.hashtags).toEqual([])
    expect(metaUnranked?.hype).toEqual({
      pointsText: '60 hype points',
      canHype: true,
      infoPanel: { panelId: 'PAhype_info_panel', params: expectedParams },
    })
    expect(extractWatchHype(parsedUnranked, 'qizV1adisW8', 'UCV4G8eTI0qxMbveC0rL3nkA').awardParams).toBe('real-buy-flow-params')

    const rawRanked = {
      contents: {
        twoColumnWatchNextResults: {
          results: {
            results: {
              contents: [{
                videoPrimaryInfoRenderer: {
                  title: { runs: [{ text: 'Top Hyped' }] },
                  superTitleLink: {
                    runs: [
                      { text: '#1 hyped', navigationEndpoint: { browseEndpoint: { browseId: 'FEhype_leaderboard' } } },
                      { text: ' ' },
                      { text: '#f1', navigationEndpoint: { browseEndpoint: { browseId: 'FEhashtag' } } },
                    ],
                  },
                },
              }, {
                videoSecondaryInfoRenderer: {
                  owner: {
                    videoOwnerRenderer: {
                      title: { runs: [{ text: 'Creator', navigationEndpoint: { browseEndpoint: { browseId: 'UCranked1111111111111111' } } }] },
                    },
                  },
                },
              }],
            },
          },
        },
      },
    }
    const parsedRanked = Parser.parseResponse(rawRanked as never)
    const metaRanked = normalizeWatchMeta(parsedRanked, '2CyaewxXnSw')
    expect(metaRanked?.hashtags).toEqual(['#f1'])
    expect(metaRanked?.hype).toEqual({
      rankText: '#1 hyped',
      leaderboardUrl: '/feed/hype',
      canHype: false,
      infoPanel: {
        panelId: 'PAhype_info_panel',
        params: encodeHypeInfoParams('2CyaewxXnSw', 'UCranked1111111111111111'),
      },
    })

    // Ranked-only superTitleLink (no hashtags alongside #1 hyped) must never leak "#1 hyped" into hashtags.
    const rawRankedOnly = {
      contents: {
        twoColumnWatchNextResults: {
          results: {
            results: {
              contents: [{
                videoPrimaryInfoRenderer: {
                  title: { runs: [{ text: 'Top Hyped Only' }] },
                  superTitleLink: {
                    runs: [
                      { text: '#1 hyped', navigationEndpoint: { browseEndpoint: { browseId: 'FEhype_leaderboard' } } },
                    ],
                  },
                },
              }],
            },
          },
        },
      },
    }
    const metaRankedOnly = normalizeWatchMeta(Parser.parseResponse(rawRankedOnly as never), '2CyaewxXnSw')
    expect(metaRankedOnly?.hashtags).toEqual([])
    expect(metaRankedOnly?.hype?.rankText).toBe('#1 hyped')
  })
})

describe('parseHypeInfoPanel', () => {
  it('extracts stats and weekly quota from live desktop PAhype_info_panel headline/paragraphs shape', () => {
    const raw = {
      content: {
        engagementPanelSectionListRenderer: {
          panelIdentifier: 'PAhype_info_panel',
          content: {
            sectionListRenderer: {
              contents: [{
                itemSectionRenderer: {
                  contents: [
                    {
                      linearLayoutViewModel: {
                        items: [{ basicContentViewModel: { headline: { content: 'This video' } } }],
                      },
                    },
                    {
                      linearLayoutViewModel: {
                        items: [
                          {
                            basicContentViewModel: {
                              headline: { content: '4 days' },
                              paragraphs: [{ text: { content: 'time left' } }],
                            },
                          },
                          {
                            basicContentViewModel: {
                              headline: { content: '<10' },
                              paragraphs: [{ text: { content: 'fans hyped' } }],
                            },
                          },
                          {
                            basicContentViewModel: {
                              headline: { content: '1' },
                              paragraphs: [{ text: { content: 'highest rank' } }],
                            },
                          },
                        ],
                      },
                    },
                    {
                      linearLayoutViewModel: {
                        items: [{
                          basicContentViewModel: {
                            paragraphs: [
                              {
                                headline: { content: 'How to hype' },
                                text: { content: '1. Pick a video you love uploaded in the last 7 days\n2. Give points to hype it up\n3. Watch it soar up the leaderboard' },
                              },
                              {
                                headline: { content: 'Which videos can I hype?' },
                                text: { content: 'Only channels under 500K subscribers with the feature turned on can be hyped' },
                              },
                              {
                                headline: { content: 'What is the small creator bonus?' },
                                text: { content: 'Smaller creators get bonus points when you hype their videos. The smaller the creator, the bigger the bonus!' },
                              },
                              { headline: { content: 'How much can I hype?' }, text: { content: 'You can hype 1 more time this week' } },
                            ],
                          },
                        }],
                      },
                    },
                  ],
                },
              }],
            },
          },
        },
      },
    }
    expect(parseHypeInfoPanel(raw)).toEqual({
      stats: [
        { value: '4 days', label: 'time left' },
        { value: '<10', label: 'fans hyped' },
        { value: '1', label: 'highest rank' },
      ],
      sections: [
        {
          title: 'How to hype',
          body: '1. Pick a video you love uploaded in the last 7 days\n2. Give points to hype it up\n3. Watch it soar up the leaderboard',
        },
        {
          title: 'Which videos can I hype?',
          body: 'Only channels under 500K subscribers with the feature turned on can be hyped',
        },
        {
          title: 'What is the small creator bonus?',
          body: 'Smaller creators get bonus points when you hype their videos. The smaller the creator, the bigger the bonus!',
        },
        {
          title: 'How much can I hype?',
          body: 'You can hype 1 more time this week',
        },
      ],
      remainingText: 'You can hype 1 more time this week',
      requiresSignIn: false,
    })
  })

  it('extracts stats and remaining weekly quota for signed-in viewers', () => {
    const raw = {
      content: {
        engagementPanelSectionListRenderer: {
          panelIdentifier: 'PAhype_info_panel',
          content: {
            sectionListRenderer: {
              contents: [{
                itemSectionRenderer: {
                  contents: [{
                    elementRenderer: {
                      newElement: {
                        type: {
                          componentType: {
                            model: {
                              linearLayoutViewModel: {
                                items: [
                                  { basicContentViewModel: { title: { content: '6 days' }, subtitle: { content: 'time left' } } },
                                  { basicContentViewModel: { title: { content: '<10' }, subtitle: { content: 'fans hyped' } } },
                                  { basicContentViewModel: { title: { content: '1' }, subtitle: { content: 'highest rank' } } },
                                ],
                              },
                            },
                          },
                        },
                      },
                    },
                  }, {
                    elementRenderer: {
                      newElement: {
                        type: {
                          componentType: {
                            model: {
                              basicContentViewModel: {
                                paragraphs: [
                                  { title: { content: 'How to hype' }, body: { content: '1. Pick a video...' } },
                                  { title: { content: 'How much can I hype?' }, body: { content: 'You can hype 1 more time this week' } },
                                ],
                              },
                            },
                          },
                        },
                      },
                    },
                  }],
                },
              }],
            },
          },
        },
      },
    }
    expect(parseHypeInfoPanel(raw)).toEqual({
      stats: [
        { value: '6 days', label: 'time left' },
        { value: '<10', label: 'fans hyped' },
        { value: '1', label: 'highest rank' },
      ],
      sections: [
        { title: 'How to hype', body: '1. Pick a video...' },
        { title: 'How much can I hype?', body: 'You can hype 1 more time this week' },
      ],
      remainingText: 'You can hype 1 more time this week',
      requiresSignIn: false,
    })
  })

  it('marks requiresSignIn when the panel offers Sign in to hype', () => {
    const raw = {
      content: {
        engagementPanelSectionListRenderer: {
          content: {
            linearLayoutViewModel: {
              items: [
                { basicContentViewModel: { title: { content: '4 days' }, subtitle: { content: 'time left' } } },
                { basicContentViewModel: { title: { content: '<10' }, subtitle: { content: 'fans hyped' } } },
              ],
            },
            paragraphs: [
              {
                title: { content: 'How much can I hype?' },
                body: {
                  content: 'Sign in to hype',
                  commandRuns: [{ onTap: { innertubeCommand: { signInEndpoint: {} } } }],
                },
              },
            ],
          },
        },
      },
    }
    expect(parseHypeInfoPanel(raw)).toEqual({
      stats: [
        { value: '4 days', label: 'time left' },
        { value: '<10', label: 'fans hyped' },
      ],
      sections: [
        { title: 'How much can I hype?', body: 'Sign in to hype' },
      ],
      remainingText: 'Sign in to hype',
      requiresSignIn: true,
    })
  })

  it('extracts untitled quota copy even inside a container that also carries a headline', () => {
    const raw = {
      engagementPanelSectionListRenderer: {
        content: {
          headline: { simpleText: 'Hype stats' },
          paragraphs: [
            { body: { content: 'Stat footnote ignored' } },
            { body: { content: 'You can hype 2 more times this week' } },
          ],
        },
      },
    }
    expect(parseHypeInfoPanel(raw)).toEqual({
      stats: [],
      sections: [],
      remainingText: 'You can hype 2 more times this week',
      requiresSignIn: false,
    })
  })
})

describe('parseHypeLeaderboard', () => {
  it('extracts ranked Hype shelves, View all playlist ids, durations, badges, and channels', () => {
    const raw = {
      header: {
        pageHeaderRenderer: {
          pageTitle: 'Hype',
          content: {
            pageHeaderViewModel: {
              title: { dynamicTextViewModel: { text: { content: 'Hype' } } },
            },
          },
        },
      },
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [{
            tabRenderer: {
              selected: true,
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      itemSectionRenderer: {
                        contents: [{ carouselItemRenderer: { carouselItems: [] } }],
                      },
                    },
                    {
                      itemSectionRenderer: {
                        contents: [{
                          shelfRenderer: {
                            title: { simpleText: 'Top 100' },
                            menu: {
                              menuRenderer: {
                                topLevelButtons: [{
                                  buttonRenderer: {
                                    text: { simpleText: 'View all' },
                                    navigationEndpoint: {
                                      browseEndpoint: { browseId: 'VLOLAK5uy_top100' },
                                    },
                                  },
                                }],
                              },
                            },
                            content: {
                              horizontalListRenderer: {
                                items: [
                                  {
                                    gridVideoRenderer: {
                                      videoId: '2CyaewxXnSw',
                                      title: { runs: [{ text: 'First Hyped Video' }] },
                                      thumbnail: {
                                        thumbnails: [
                                          { url: 'https://i.ytimg.com/vi/2CyaewxXnSw/mqdefault.jpg', width: 320, height: 180 },
                                          { url: 'https://i.ytimg.com/vi/2CyaewxXnSw/hqdefault.jpg', width: 480, height: 360 },
                                        ],
                                      },
                                      shortBylineText: {
                                        runs: [{
                                          text: 'Rising Creator',
                                          navigationEndpoint: { browseEndpoint: { browseId: 'UCHr1XaWy-s1n9-QVPK94_NA' } },
                                        }],
                                      },
                                      ownerBadges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_VERIFIED' } }],
                                      badges: [{ metadataBadgeRenderer: { label: '#1 hyped' } }],
                                      thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { text: { simpleText: '16:06' } } }],
                                      channelThumbnail: { thumbnails: [{ url: '//yt3.ggpht.com/avatar=s68', width: 68 }] },
                                    },
                                  },
                                  {
                                    gridVideoRenderer: {
                                      videoId: '2CyaewxXnSw',
                                      title: { runs: [{ text: 'Duplicate entry ignored' }] },
                                    },
                                  },
                                ],
                              },
                            },
                          },
                        }],
                      },
                    },
                    {
                      itemSectionRenderer: {
                        contents: [{
                          shelfRenderer: {
                            title: { simpleText: 'Gaming' },
                            content: {
                              horizontalListRenderer: {
                                items: [{
                                  gridVideoRenderer: {
                                    videoId: '0W-8MMkaeFg',
                                    title: { runs: [{ text: 'Gaming Clip' }] },
                                    shortViewCountText: { simpleText: '85K views' },
                                    publishedTimeText: { simpleText: '2 days ago' },
                                    badges: [{ metadataBadgeRenderer: { label: '4K' } }],
                                    thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { text: { simpleText: '1:02:03' } } }],
                                    shortBylineText: {
                                      runs: [{
                                        text: 'Indie Gamer',
                                        navigationEndpoint: { browseEndpoint: { browseId: 'UCgame123' } },
                                      }],
                                    },
                                  },
                                }],
                              },
                            },
                          },
                        }],
                      },
                    },
                  ],
                },
              },
            },
          }],
        },
      },
    }

    expect(parseHypeLeaderboard(raw)).toEqual({
      title: 'Hype',
      shelves: [
        {
          title: 'Top 100',
          playlistId: 'OLAK5uy_top100',
          entries: [{
            rankBadge: '#1 hyped',
            video: {
              id: '2CyaewxXnSw',
              title: 'First Hyped Video',
              thumbnail: 'https://i.ytimg.com/vi/2CyaewxXnSw/hqdefault.jpg',
              thumbnailSrcset: 'https://i.ytimg.com/vi/2CyaewxXnSw/mqdefault.jpg 320w, https://i.ytimg.com/vi/2CyaewxXnSw/hqdefault.jpg 480w',
              durationSeconds: 966,
              badges: [],
              channel: {
                id: 'UCHr1XaWy-s1n9-QVPK94_NA',
                name: 'Rising Creator',
                avatar: 'https://yt3.ggpht.com/avatar=s68',
                isVerified: true,
              },
            },
          }],
        },
        {
          title: 'Gaming',
          entries: [{
            video: {
              id: '0W-8MMkaeFg',
              title: 'Gaming Clip',
              durationSeconds: 3723,
              viewCount: '85K views',
              publishedText: '2 days ago',
              badges: ['4K'],
              channel: {
                id: 'UCgame123',
                name: 'Indie Gamer',
              },
            },
          }],
        },
      ],
    })
  })
})

describe('parseHypeAwardResponse', () => {
  it('parses awarded hype points, remaining weekly hypes, and updated info panel', () => {
    const raw = {
      command: {
        commandExecutorCommand: {
          commands: [
            {
              showEngagementPanelEndpoint: {
                engagementPanel: {
                  engagementPanelSectionListRenderer: {
                    panelIdentifier: 'hype-buy-flow-panel-id',
                    header: {
                      engagementPanelTitleHeaderRenderer: {
                        actionButton: {
                          buttonViewModel: {
                            iconName: 'INFO',
                            onTap: {
                              innertubeCommand: {
                                showEngagementPanelEndpoint: {
                                  identifier: { tag: 'PAhype_info_panel' },
                                  globalConfiguration: { params: 'updated-panel-params' },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                    content: {
                      hypeBuyFlowViewModel: {
                        rollingNumberTitle: {
                          rollFromNumber: { text: '60', value: '60' },
                          rollToNumber: { text: '120', value: '120' },
                        },
                        subtitle: { content: '60 points were added to the video' },
                      },
                    },
                    footer: {
                      hypeBuyFlowFooterViewModel: {
                        belowButtonText: { content: 'You can hype 2 more times this week' },
                      },
                    },
                  },
                },
              },
            },
          ],
        },
      },
      frameworkUpdates: {
        entityBatchUpdate: {
          mutations: [
            {
              payload: {
                hypeTeaserEntity: {
                  key: 'teaser-1',
                  buttonState: 'HYPE_TEASER_BUTTON_STATE_HYPE_AGAIN',
                },
              },
            },
            {
              payload: {
                hypePointsEntity: {
                  key: 'points-1',
                  compactRollToNumber: { text: '120', value: '120' },
                  expandedRollToNumber: { text: '120', value: '120' },
                },
              },
            },
          ],
        },
      },
    }
    expect(parseHypeAwardResponse('qizV1adisW8', raw)).toEqual({
      videoId: 'qizV1adisW8',
      pointsText: '120 hype points',
      exactPointsText: '120',
      pointsAddedText: '60 points were added to the video',
      remainingText: 'You can hype 2 more times this week',
      canHypeAgain: true,
      infoPanel: { panelId: 'PAhype_info_panel', params: 'updated-panel-params' },
    })
  })

  it('throws the upstream limit or error message when no points were awarded', () => {
    const raw = {
      onResponseReceivedActions: [
        {
          openPopupAction: {
            popup: {
              notificationActionRenderer: {
                responseText: { simpleText: 'Weekly hype limit reached' },
              },
            },
          },
        },
      ],
    }
    expect(() => parseHypeAwardResponse('qizV1adisW8', raw)).toThrow('Weekly hype limit reached')
  })
})
