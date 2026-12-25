import { describe, expect, it } from 'vite-plus/test'

import { Misc, Parser, YTNodes } from 'youtubei.js'

import type { AccountRowFixture, AccountSectionFixture } from '../../fixtures/accounts-list'

import { handleFromUrl, normalizeAccountSettings, normalizeChannel, normalizeChannelAbout, normalizeChannelShelf, normalizeChannelTags, normalizeNotification, normalizeRuns, normalizeCommentThread, normalizeCommentView, normalizeCommunityPost, normalizeFeedVideo, normalizeLiveChatEmojis, normalizeLiveChatPinned, normalizeShortsLockup, normalizeGridPlaylist, normalizeLockupVideo, normalizePlaylistDetails, normalizePlaylistItem, normalizePlaylistLockup, normalizePlaylistPanelVideo, normalizeSearchChannel, normalizeSearchCorrection, normalizeSearchEmptyNotice, normalizeSearchTopic, normalizeSession, normalizeVideoDetails, normalizeWatchMeta, normalizeWatchPlaylist, parseChannelKeywords, outboundUrl } from '../../../../src/sources/youtube/normalize'
import { accountsListAnswer, BRAND_PAGE_ID, multiAccountsListAnswer, OTHER_PAGE_ID, twoChannels, twoGoogleAccounts } from '../../fixtures/accounts-list'

// the AccountItem nodes youtubei.js parses out of a WEB accounts_list answer, as the source's session read takes them
const accountItems = (rows: AccountRowFixture[]) => Parser.parseResponse(accountsListAnswer(rows)).actions_memo?.get('AccountItem')
const accountSections = (sections: AccountSectionFixture[]) => Parser.parseResponse(multiAccountsListAnswer(sections)).actions_memo?.get('AccountItemSection')

describe('youtube normalization', () => {
  const lockup = (type: string, parts: object[], channelId?: string) => ({
    content_id: 'abc',
    content_type: type,
    metadata: {
      title: { text: 'A title' },
      metadata: { metadata_rows: [{ metadata_parts: parts }] },
      ...(channelId ? { image: { renderer_context: { command_context: { on_tap: { payload: { browseId: channelId } } } } } } : {}),
    },
  })

  it('reads the verified and the artist\'s mark in the form that some visitors get', () => {
    const icon = { customImageSource: { youtubeIconSource: { clientResource: { icon: 'YTICON_FILL_VERIFIED_BADGE_S12' } } } }
    const marks = (label: string) => {
      const row = Parser.parseItem({ contentMetadataViewModel: { metadataRows: [{ metadataParts: [
        { text: { content: 'A maker' }, icon: { accessibilityLabel: label, ytIcon: { sources: [icon] } } },
      ] }] } }) as unknown as { metadata_rows: { metadata_parts: object[] }[] }
      return normalizeLockupVideo(lockup('VIDEO', row.metadata_rows[0]!.metadata_parts, 'UCmaker'))?.channel
    }
    expect(marks('Verified')).toMatchObject({ id: 'UCmaker', name: 'A maker', isVerified: true, isVerifiedArtist: undefined })
    expect(marks('Official Artist Channel')).toMatchObject({ isVerified: undefined, isVerifiedArtist: true })
    const attachment = { element: { type: { imageType: { image: { sources: [icon] } } } } }
    expect(normalizeLockupVideo(lockup('VIDEO', [{ text: { text: 'A maker', runs: [{ text: 'A maker', attachment }] } }], 'UCmaker'))?.channel)
      .toMatchObject({ isVerified: true })
  })

  it('takes a film\'s kind and year for no channel\'s name', () => {
    const film = normalizeLockupVideo(lockup('MOVIE', [{ text: { text: 'Comedy 2001' } }], 'UCmovies'))
    expect(film?.byline).toEqual([{ text: 'Comedy 2001' }])
    expect(film?.channel).toBeUndefined()
  })

  it.each([['PODCAST', '452 episodes'], ['COURSE', '36 lessons']])('takes a %s for a playlist', (type, count) => {
    expect(normalizePlaylistLockup({
      ...lockup(type, [{ text: { text: 'A maker' } }], 'UCmaker'),
      content_image: { primary_thumbnail: { image: [], overlays: [{ badges: [{ text: count }] }] } },
    })).toMatchObject({ id: 'abc', videoCountText: count, channel: { id: 'UCmaker', name: 'A maker' } })
  })

  it('keeps the notification avatar and still in their own slots', () => {
    expect(normalizeNotification({
      notification_id: 'n1',
      short_message: { text: 'Blender uploaded a new video' },
      sent_time: { text: '1 hour ago' },
      thumbnails: [{ url: 'avatar', width: 48 }],
      video_thumbnails: [{ url: 'still', width: 320 }],
      endpoint: { payload: { videoId: 'abc' } },
      read: false,
    })).toEqual({
      id: 'n1',
      message: 'Blender uploaded a new video',
      sentText: '1 hour ago',
      avatar: 'avatar',
      thumbnail: 'still',
      videoId: 'abc',
      read: undefined,
    })
  })

  it('describes only the stills upstream actually published', () => {
    const srcsetOf = (thumbnails: { url?: string, width?: number }[]) =>
      normalizeFeedVideo({ video_id: 'v', title: { text: 'T' }, thumbnails })?.thumbnailSrcset

    expect(srcsetOf([{ url: 'b', width: 480 }, { url: 'a', width: 120 }])).toBe('a 120w, b 480w')
    expect(srcsetOf([{ url: 'only', width: 480 }])).toBeUndefined()
    expect(srcsetOf([{ url: 'sized', width: 480 }, { url: 'unsized' }])).toBeUndefined()
    expect(srcsetOf([{ url: 'a', width: 120 }, { url: 'b', width: 480 }, { url: 'c' }]))
      .toBe('a 120w, b 480w')
    expect(srcsetOf([{ url: 'jpg', width: 480 }, { url: 'webp', width: 480 }, { url: 'a', width: 120 }]))
      .toBe('a 120w, webp 480w')
  })

  it('drops a notification with no message to show', () => {
    expect(normalizeNotification({ notification_id: 'n1' })).toBeUndefined()
    expect(normalizeNotification({ short_message: { text: 'orphan' } })).toBeUndefined()
    expect(normalizeNotification(undefined)).toBeUndefined()
  })

  it('segments a rich text body into linkable runs', () => {
    expect(normalizeRuns({
      text: 'See 1:23 and https://example.com and #tag',
      runs: [
        { text: 'See ' },
        { text: '1:23', endpoint: { payload: { videoId: 'abc', startTimeSeconds: 83 } } },
        { text: ' and ' },
        { text: 'https://example.com', endpoint: { payload: { url: 'https://example.com' } } },
        { text: ' and ' },
        { text: '#tag', endpoint: { payload: { browseId: 'UChashtag' } } },
      ],
    })).toEqual([
      { text: 'See ', url: undefined, videoId: undefined, startSeconds: undefined, browseId: undefined },
      { text: '1:23', url: undefined, videoId: 'abc', startSeconds: 83, browseId: undefined },
      { text: ' and ', url: undefined, videoId: undefined, startSeconds: undefined, browseId: undefined },
      { text: 'https://example.com', url: 'https://example.com', videoId: undefined, startSeconds: undefined, browseId: undefined },
      { text: ' and ', url: undefined, videoId: undefined, startSeconds: undefined, browseId: undefined },
      { text: '#tag', url: undefined, videoId: undefined, startSeconds: undefined, browseId: 'UChashtag' },
    ])
  })

  it('keeps a chapter that starts at zero', () => {
    expect(normalizeRuns({
      text: 'Intro',
      runs: [{ text: 'Intro', endpoint: { payload: { videoId: 'abc', startTimeSeconds: 0 } } }],
    })[0]).toMatchObject({ startSeconds: 0, videoId: 'abc' })
  })

  it('yields one unlinked run for a body that carries none', () => {
    expect(normalizeRuns({ text: 'Plain body' })).toEqual([
      { text: 'Plain body', url: undefined, videoId: undefined, startSeconds: undefined, browseId: undefined },
    ])
    expect(normalizeRuns('a string')).toEqual([{ text: 'a string' }])
    expect(normalizeRuns(undefined)).toEqual([])
    expect(normalizeRuns('')).toEqual([])
  })

  it('reads the About panel from both renderer generations', () => {
    expect(normalizeChannelAbout({
      metadata: {
        description: 'We make things',
        country: 'Norway',
        joined_date: { text: 'Joined 3 Mar 2011' },
        view_count: '12,345,678 views',
        subscriber_count: '1.2M subscribers',
        video_count: '431 videos',
        canonical_channel_url: 'https://www.youtube.com/@achannel',
        links: [{ title: { text: 'Site' }, link: { text: 'example.com' } }],
      },
    })).toEqual({
      description: 'We make things',
      country: 'Norway',
      joinedDateText: 'Joined 3 Mar 2011',
      viewCountText: '12,345,678 views',
      subscriberCountText: '1.2M subscribers',
      videoCountText: '431 videos',
      canonicalUrl: 'https://www.youtube.com/@achannel',
      links: [{ title: 'Site', url: 'https://example.com/', displayUrl: 'example.com' }],
    })
  })

  // through the class itself, which has the field from the patch in patches/
  it('reads the biography of an artist beside the description', () => {
    const about = (data: object) => normalizeChannelAbout({ metadata: new YTNodes.AboutChannelView(data) })
    expect(about({ description: 'Welcome!', artistBio: { content: 'A band from Oslo.' }, artistBioLabel: { content: 'Biography' } }))
      .toMatchObject({ description: 'Welcome!', biography: 'A band from Oslo.' })
    expect(about({ description: 'Welcome!' })?.biography).toBeUndefined()
  })

  it('links an About entry to its destination rather than to upstream\'s redirect page', () => {
    const link = (shown: string, url: string) => ({
      title: { text: 'Tickets' },
      link: { text: shown, endpoint: { payload: { url } } },
    })
    expect(normalizeChannelAbout({ metadata: { links: [
      link('lnk.to/abc', 'https://www.youtube.com/redirect?event=channel_description&redir_token=t&q=https%3A%2F%2Flnk.to%2Fabc'),
      // a destination that is not a web address falls back to the shown text
      link('example.org', 'https://www.youtube.com/redirect?event=channel_description&q=javascript%3Aalert(1)'),
    ] } })?.links.map(({ url, displayUrl }) => [url, displayUrl])).toEqual([
      ['https://lnk.to/abc', 'lnk.to/abc'],
      ['https://example.org/', 'example.org'],
    ])
  })

  it('falls back to the legacy About renderer, whose fields are Text nodes', () => {
    expect(normalizeChannelAbout({
      description: { text: 'An older channel' },
      country: { text: 'Japan' },
      joined_date: { text: 'Joined 1 Jan 2008' },
      view_count: { text: '99 views' },
      canonical_channel_url: 'https://www.youtube.com/channel/UC1',
      primary_links: [{ title: { text: 'Blog' }, endpoint: { metadata: { url: 'https://blog.example' } } }],
    })).toMatchObject({
      description: 'An older channel',
      country: 'Japan',
      viewCountText: '99 views',
      links: [{ title: 'Blog', url: 'https://blog.example/' }],
    })
    expect(normalizeChannelAbout({})).toBeUndefined()
    expect(normalizeChannelAbout(undefined)).toBeUndefined()
  })

  it('keeps a community post that carries no words and no attachment', () => {
    expect(normalizeCommunityPost({
      id: 'Ugkx',
      author: { id: 'UC1', name: 'Chan' },
      published: { text: '2 days ago' },
      vote_count: { text: '1.2K' },
    })).toEqual({
      id: 'Ugkx',
      author: { id: 'UC1', name: 'Chan', avatar: undefined, handle: undefined, isVerified: undefined },
      text: '',
      publishedText: '2 days ago',
      voteCountText: '1.2K',
      attachedVideo: undefined,
      attachedImage: undefined,
    })
    expect(normalizeCommunityPost({ content: { text: 'orphan' } })).toBeUndefined()
    expect(normalizeCommunityPost(undefined)).toBeUndefined()
    expect(normalizeCommunityPost({
      id: 'UgkxMemberNode',
      author: { id: 'UC1', name: 'Chan' },
      content: { text: 'VIP update' },
      is_members_only: true,
      members_only_label: 'Members only',
    })).toMatchObject({
      id: 'UgkxMemberNode',
      isMembersOnly: true,
      membersOnlyLabel: 'Members only',
    })
    expect(normalizeCommunityPost({
      id: 'UgkxVideoPost',
      author: { id: 'UC1', name: 'IGN' },
      content: { text: 'Check out this gameplay clip' },
      attachment: {
        type: 'Video',
        id: 'vid-attached-1',
        title: { text: 'GTA 6 Trailer' },
        thumbnails: [{ url: 'https://i.ytimg.com/vi/vid-attached-1/hqdefault.jpg', width: 480 }],
      },
    })).toMatchObject({
      id: 'UgkxVideoPost',
      attachedImage: undefined,
      attachedVideo: {
        id: 'vid-attached-1',
        title: 'GTA 6 Trailer',
        thumbnail: 'https://i.ytimg.com/vi/vid-attached-1/hqdefault.jpg',
      },
    })
  })

  it('keeps the shorts that every feed used to drop', () => {
    expect(normalizeShortsLockup({
      entity_id: 'shorts-entity',
      on_tap_endpoint: { payload: { videoId: 'realId' } },
      thumbnail: [{ url: 'small', width: 120 }, { url: 'large', width: 480 }],
      overlay_metadata: { primary_text: { text: 'A Short' }, secondary_text: { text: '1.2M views' } },
    })).toEqual({
      id: 'realId',
      title: 'A Short',
      thumbnail: 'large',
      viewCount: '1.2M views',
      isShort: true,
      badges: [],
    })
  })

  it("takes a short's views, its age, and a title that is missing, from the label for screen readers", () => {
    // as youtube.com sent them on 2026-12-25 for a channel's tab, a search and the Shorts page: the label, and what its own tile prints
    const read = (accessibilityText: string, line: string, title?: string) => {
      const short = normalizeShortsLockup(Parser.parseItem({
        shortsLockupViewModel: {
          entityId: 'shorts-shelf-item-abc123',
          accessibilityText,
          onTap: { innertubeCommand: { reelWatchEndpoint: { videoId: 'abc123' } } },
          overlayMetadata: {
            ...title ? { primaryText: { content: title } } : {},
            secondRow: { metadataParts: [{ text: { content: line } }] },
          },
        },
      } as never))
      expect([short?.viewCount, short?.publishedText].filter(Boolean).join(' · ')).toBe(line)
      return short?.title
    }
    expect(read('Guess The Flag, 241 million views - play Short', '241M views', 'Guess The Flag')).toBe('Guess The Flag')
    expect(read('Glue *cough* #glue, 578 thousand views, 1 year ago - play Short', '578K views · 1y ago', 'Glue *cough* #glue')).toBe('Glue *cough* #glue')
    expect(read('Haaland, Neymar, Mbappé & Yamal, 6.4 million views - play Short', '6.4M views')).toBe('Haaland, Neymar, Mbappé & Yamal')
    expect(read('A new one, No views - play Short', 'No views')).toBe('A new one')
    read('Drumless Editions, 211 views, 3 months ago - play Short', '211 views · 3mo ago')
    read('Paint, 317 views, 3 weeks ago - play Short', '317 views · 3w ago')
    read('Robotaxi, 1.1 thousand views, 1 day ago - play Short', '1.1K views · 1d ago')
    read('The Game of Love, 433 views, 3 hours ago - play Short', '433 views · 3h ago')
    read('Space Station, 1.8 thousand views, 57 minutes ago - play Short', '1.8K views · 57\u00a0min ago')
  })

  it('derives a still for a short whose own image field is empty', () => {
    expect(normalizeShortsLockup({
      on_tap_endpoint: { payload: { videoId: 'abc123' } },
      overlay_metadata: { primary_text: { text: 'A Short' } },
    })?.thumbnail).toBe('https://i.ytimg.com/vi/abc123/hqdefault.jpg')
    expect(normalizeShortsLockup({
      on_tap_endpoint: { payload: { videoId: 'abc123' } },
      overlay_metadata: { primary_text: { text: 'A Short' } },
      content_image: { image: [{ url: 'real', width: 480 }] },
    })?.thumbnail).toBe('real')
  })

  it('takes the portrait still a short\'s thumbnail view carries over a letterboxed one', () => {
    expect(normalizeShortsLockup({
      on_tap_endpoint: { payload: { videoId: 'abc123' } },
      overlay_metadata: { primary_text: { text: 'A Short' } },
      thumbnail: [{ url: 'letterboxed', width: 480, height: 270 }],
      thumbnail_view_model: { image: [{ url: 'portrait', width: 405, height: 720 }] },
    })?.thumbnail).toBe('portrait')
  })

  it('keeps the reel sequence a Shorts tile opens the Shorts player with', () => {
    const lockup = Parser.parseItem({
      shortsLockupViewModel: {
        entityId: 'shorts-shelf-item-abc123',
        onTap: { innertubeCommand: { reelWatchEndpoint: { videoId: 'abc123', sequenceParams: 'channel-sequence' } } },
        overlayMetadata: { primaryText: { content: 'A Short' } },
      },
    } as never)
    expect(normalizeShortsLockup(lockup)?.shortsSequence).toBe('channel-sequence')
  })

  it('reads inlinePlayerParams on a Shorts lockup when inline_player_data carries params', () => {
    expect(normalizeShortsLockup({
      on_tap_endpoint: { payload: { videoId: 'abc123' } },
      overlay_metadata: { primary_text: { text: 'A Short' } },
      inline_player_data: { payload: { videoId: 'abc123', params: 'YAHIAQG%3D' } },
    })?.inlinePlayerParams).toBe('YAHIAQG=')
    expect(normalizeShortsLockup({
      on_tap_endpoint: { payload: { videoId: 'abc123' } },
      overlay_metadata: { primary_text: { text: 'A Short' } },
      inline_player_data: { payload: { videoId: 'abc123' } },
    })?.inlinePlayerParams).toBeUndefined()
  })

  it('falls back to the entity id and drops a short with no title', () => {
    expect(normalizeShortsLockup({
      entity_id: 'shorts-entity',
      overlay_metadata: { primary_text: { text: 'A Short' } },
    })?.id).toBe('shorts-entity')
    expect(normalizeShortsLockup({ entity_id: 'shorts-entity' })).toBeUndefined()
    expect(normalizeShortsLockup(undefined)).toBeUndefined()
  })

  it('reads a search channel off the shape normalizeChannel cannot take', () => {
    expect(normalizeSearchChannel({
      id: 'UC123',
      author: {
        id: 'UC123',
        name: 'A Channel',
        url: 'https://www.youtube.com/@achannel',
        thumbnails: [{ url: 'avatar', width: 176 }],
        is_verified: true,
      },
      // Both slots are MISNAMED upstream: subscriberCountText carries the handle and videoCountText carries the subscriber count (youtubei.js parser/classes/Channel.js:25).
      subscriber_count: { text: '@achannel' },
      video_count: { text: '1.2M subscribers' },
      description_snippet: { text: 'We make things' },
      subscribe_button: { subscribed: true },
    })).toEqual({
      id: 'UC123',
      name: 'A Channel',
      avatar: 'avatar',
      handle: '@achannel',
      subscriberCountText: '1.2M subscribers',
      description: 'We make things',
      isSubscribed: true,
      isVerified: true,
    })
  })

  it('takes the search channel handle off the misnamed slot when the url has none', () => {
    expect(normalizeSearchChannel({
      id: 'UC123',
      author: { id: 'UC123', name: 'A Channel' },
      subscriber_count: { text: '@achannel' },
      video_count: { text: '1.2M subscribers' },
    })).toMatchObject({ handle: '@achannel', subscriberCountText: '1.2M subscribers' })
    expect(normalizeSearchChannel({
      id: 'UC123',
      author: { id: 'UC123', name: 'A Channel' },
      subscriber_count: { text: '1.2M subscribers' },
    })?.handle).toBeUndefined()
  })

  it('drops a search node that is not a channel', () => {
    expect(normalizeSearchChannel({ id: 'UC123' })).toBeUndefined()
    expect(normalizeSearchChannel({})).toBeUndefined()
    expect(normalizeSearchChannel({ author: { id: 'N/A', name: 'N/A' } })).toBeUndefined()
  })

  it('reads the card badges upstream already localized', () => {
    expect(normalizeFeedVideo({
      video_id: 'abc',
      title: { text: 'Video title' },
      is_upcoming: true,
      badges: [
        { label: '4K', style: 'BADGE_STYLE_TYPE_SIMPLE' },
        { label: 'CC', style: 'BADGE_STYLE_TYPE_SIMPLE' },
        { label: 'Members only', style: 'BADGE_STYLE_TYPE_MEMBERS_ONLY' },
      ],
    })).toMatchObject({
      id: 'abc',
      isUpcoming: true,
      isMembersOnly: true,
      badges: ['4K', 'CC', 'Members only'],
    })
  })

  it('leaves badges an empty list rather than absent', () => {
    expect(normalizeFeedVideo({ video_id: 'abc', title: { text: 'T' } })?.badges).toEqual([])
    expect(normalizeVideoDetails({ id: 'abc', title: 'T' })?.badges).toEqual([])
  })

  it('picks an image that covers its slot rather than the widest published', () => {
    const video = normalizeFeedVideo({
      video_id: 'abc',
      title: { text: 'T' },
      thumbnails: [
        { url: 'mq.jpg', width: 320 },
        { url: 'hq.jpg', width: 480 },
        { url: 'sd.jpg', width: 640 },
        { url: 'hd.jpg', width: 1280 },
        { url: 'maxres.jpg', width: 1920 },
      ],
      author: {
        id: 'UC1',
        name: 'Chan',
        thumbnails: [
          { url: 'a48.jpg', width: 48 },
          { url: 'a176.jpg', width: 176 },
          { url: 'a800.jpg', width: 800 },
        ],
      },
    })
    expect(video?.thumbnail).toBe('hd.jpg')
    expect(video?.channel?.avatar).toBe('a176.jpg')
  })

  it('falls back to the widest image when nothing published covers the slot', () => {
    const video = normalizeFeedVideo({
      video_id: 'abc',
      title: { text: 'T' },
      author: { id: 'UC1', name: 'Chan', thumbnails: [{ url: 'a32.jpg', width: 32 }, { url: 'a68.jpg', width: 68 }] },
    })
    expect(video?.channel?.avatar).toBe('a68.jpg')
  })

  it('normalizes feed videos', () => {
    expect(normalizeFeedVideo({
      video_id: 'abc',
      title: { text: 'Video title' },
      duration: { seconds: 125 },
      thumbnails: [
        { url: 'small', width: 120 },
        { url: 'large', width: 640 },
      ],
      author: { id: 'channel', name: 'Channel' },
    })).toEqual({
      id: 'abc',
      title: 'Video title',
      thumbnail: 'large',
      thumbnailSrcset: 'small 120w, large 640w',
      durationSeconds: 125,
      badges: [],
      channel: { id: 'channel', name: 'Channel' },
    })
  })

  it('normalizes feed video snippets and live state', () => {
    expect(normalizeFeedVideo({
      video_id: 'abc',
      title: { text: 'Video title' },
      description_snippet: { text: 'A short teaser' },
      is_live: true,
    })).toMatchObject({
      id: 'abc',
      description: 'A short teaser',
      descriptionSnippet: 'A short teaser',
      isLive: true,
    })
  })

  it('normalizes player details', () => {
    expect(normalizeVideoDetails({
      id: 'abc',
      title: 'Video title',
      short_description: 'Description',
      duration: 90,
      view_count: 42,
      channel_id: 'channel',
      author: 'Channel',
    })).toMatchObject({
      id: 'abc',
      title: 'Video title',
      description: 'Description',
      durationSeconds: 90,
      viewCount: '42',
    })
  })

  it('normalizes a C4TabbedHeader channel', () => {
    expect(normalizeChannel({
      metadata: {
        external_id: 'UC123',
        title: 'Channel',
        description: 'About the channel',
        avatar: [{ url: 'avatar', width: 160 }],
      },
      header: {
        channel_handle: { text: '@channel' },
        subscribers: { text: '1.5M subscribers' },
        videos_count: { text: '425 videos' },
        banner: [
          { url: 'banner-small', width: 512 },
          { url: 'banner-large', width: 2048 },
        ],
      },
    })).toEqual({
      id: 'UC123',
      name: 'Channel',
      avatar: 'avatar',
      handle: '@channel',
      subscriberCountText: '1.5M subscribers',
      videoCountText: '425 videos',
      banner: 'banner-large',
      description: 'About the channel',
      tags: [],
    })
  })

  it('normalizes a PageHeader channel', () => {
    expect(normalizeChannel({
      metadata: { external_id: 'UC123', title: 'Channel' },
      header: {
        content: {
          image: { avatar: { image: [{ url: 'avatar', width: 160 }] } },
          banner: { image: [{ url: 'banner', width: 2048 }] },
          description: { description: { text: 'About the channel' } },
          metadata: {
            metadata_rows: [
              { metadata_parts: [{ text: { text: '@channel' } }] },
              {
                metadata_parts: [
                  { text: { text: '1.5M subscribers' } },
                  { text: { text: '425 videos' } },
                ],
              },
            ],
          },
        },
      },
    })).toEqual({
      id: 'UC123',
      name: 'Channel',
      avatar: 'avatar',
      handle: '@channel',
      subscriberCountText: '1.5M subscribers',
      videoCountText: '425 videos',
      banner: 'banner',
      description: 'About the channel',
      tags: [],
    })
  })

  it('parses quoted channel keywords and microformat tags case-insensitively', () => {
    expect(parseChannelKeywords('IGN "Video Games"  game  "video games"')).toEqual(['IGN', 'Video Games', 'game'])
    expect(parseChannelKeywords(undefined)).toEqual([])
    expect(normalizeChannelTags({
      metadata: { keywords: '3d "Free Software"' },
      microformat: { tags: ['free software', 'Animation'] },
    })).toEqual(['3d', 'Free Software', 'Animation'])
    expect(normalizeChannel({
      metadata: {
        external_id: 'UC123',
        title: 'Channel',
        keywords: '3d "Free Software"',
      },
    }).tags).toEqual(['3d', 'Free Software'])
    expect(normalizeChannel({
      metadata: {
        external_id: 'UC_no_tags',
        title: 'Tagless Channel',
      },
    }).tags).toEqual([])
  })

  it('extracts live status and liveVideoId from channel header avatar tap or live badge metadata', () => {
    expect(normalizeChannel({
      metadata: { external_id: 'UClive', title: 'Live Creator' },
      header: {
        content: {
          image: {
            avatar: { image: [{ url: 'https://yt3.googleusercontent.com/live.jpg', width: 160 }] },
            renderer_context: {
              command_context: {
                on_tap: { payload: { videoId: 'live-stream-42' } },
              },
            },
          },
        },
      },
    })).toMatchObject({
      id: 'UClive',
      isLive: true,
      liveVideoId: 'live-stream-42',
    })

    // @BBCNews with several streams at once, whose avatar opens its Live tab
    const several = normalizeChannel({
      metadata: { external_id: 'UC16niRr50-MSBwiO3YDb3RA', title: 'BBC News' },
      header: { content: { image: { renderer_context: { command_context: { on_tap: {
        payload: { browseId: 'UC16niRr50-MSBwiO3YDb3RA' }, metadata: { url: '/channel/UC16niRr50-MSBwiO3YDb3RA/streams' },
      } } } } } },
    })
    expect(several.isLive).toBe(true)
    expect(several.liveVideoId).toBeUndefined()

    const offline = normalizeChannel({
      metadata: { external_id: 'UCoff', title: 'Offline Creator' },
      header: {
        content: {
          image: {
            avatar: { image: [{ url: 'https://yt3.googleusercontent.com/off.jpg', width: 160 }] },
          },
        },
      },
    })
    expect(offline.isLive).toBeUndefined()
    expect(offline.liveVideoId).toBeUndefined()
  })

  it('normalizes lockup watch-next items', () => {
    expect(normalizeLockupVideo({
      content_id: 'abc',
      content_type: 'VIDEO',
      content_image: {
        image: [{ url: 'thumb', width: 640 }],
        overlays: [{ badges: [{ text: '1:02:03', badge_style: 'THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT' }] }],
      },
      metadata: {
        title: { text: 'Related video' },
        image: {
          avatar: { image: [{ url: 'avatar', width: 68 }] },
          renderer_context: { command_context: { on_tap: { payload: { browseId: 'UC123' } } } },
        },
        metadata: {
          metadata_rows: [
            { metadata_parts: [{ text: { text: 'Channel' } }] },
            {
              metadata_parts: [
                { text: { text: '1.1M views' } },
                { text: { text: '3 months ago' } },
              ],
            },
          ],
        },
      },
    })).toEqual({
      id: 'abc',
      title: 'Related video',
      thumbnail: 'thumb',
      durationSeconds: 3723,
      viewCount: '1.1M views',
      publishedText: '3 months ago',
      metaDelimiter: ' ',
      badges: [],
      channel: { id: 'UC123', name: 'Channel', avatar: 'avatar' },
    })
  })

  it('reads what YouTube labels a row with, and when a playlist was updated', () => {
    const metadata = (rows: object[]) => ({ title: { text: 'A title' }, metadata: { metadata_rows: rows } })
    expect(normalizeLockupVideo({
      content_id: 'abc',
      content_type: 'VIDEO',
      metadata: metadata([
        { metadata_parts: [{ text: { text: 'Channel' } }] },
        { badges: [{ text: 'Free with ads', style: 'BADGE_COMMERCE' }, { text: 'PG-13', style: 'BADGE_MEDIA' }, { text: 'Auto-dubbed', style: 'BADGE_DEFAULT' }, { text: 'Premium', style: 'BADGE_PREMIUM' }, { text: 'Members only', style: 'BADGE_MEMBERS_ONLY' }, { text: 'HBO Max', style: 'BADGE_SIMPLE_BLUE_ICON' }] },
      ]),
    })).toMatchObject({ badges: ['Free with ads', 'PG-13', 'Auto-dubbed', 'Premium'], isMembersOnly: true })
    expect(normalizePlaylistLockup({
      content_id: 'PL123',
      content_type: 'PLAYLIST',
      metadata: metadata([
        { metadata_parts: [{ text: { text: 'YouTube Music' } }, { text: { text: 'Playlist' } }] },
        { metadata_parts: [{ text: { text: 'Updated today' } }] },
        { metadata_parts: [{ text: { text: 'View full playlist' } }] },
      ]),
    })?.updatedText).toBe('Updated today')
  })

  it('reads the library\'s own nodes for a stream\'s start, a small card\'s labels and a game\'s viewers', () => {
    const start = Math.ceil(Date.now() / 60_000) * 60 + 86_400
    const text = (...runs: string[]) => ({ runs: runs.map((run) => ({ text: run })) })
    const row = { videoId: 'abc', title: text('Launch'), thumbnail: { thumbnails: [] }, thumbnailOverlays: [], shortBylineText: text('NASA') }
    const when = new Intl.DateTimeFormat('en-US', { dateStyle: 'short', timeStyle: 'short' }).format(start * 1_000)
    expect(normalizeFeedVideo(Parser.parseItem({
      videoRenderer: { ...row, upcomingEventData: { startTime: String(start), upcomingEventText: text('Premieres ', 'DATE_PLACEHOLDER') } },
    }))).toMatchObject({ isUpcoming: true, publishedText: `Premieres ${when}` })
    expect(normalizeFeedVideo(Parser.parseItem({
      gridVideoRenderer: { ...row, publishedTimeText: text('1d ago'), badges: [{ metadataBadgeRenderer: { label: 'New', style: 'BADGE_STYLE_TYPE_SIMPLE' } }] },
    }))).toMatchObject({ publishedText: '1d ago', badges: ['New'] })
    const [game] = normalizeChannelShelf(Parser.parseItem({ shelfRenderer: {
      title: text('Top live games'),
      content: { horizontalListRenderer: { items: [{ gameCardRenderer: { game: { gameDetailsRenderer: {
        title: text('Blocks'), boxArt: { thumbnails: [] }, endpoint: { browseEndpoint: { browseId: 'UCgame' } }, liveViewersText: text('249K', ' watching worldwide'),
      } } } }] } },
    } }))!.games
    expect(game).toMatchObject({ id: 'UCgame', viewersText: '249K watching worldwide' })
  })

  it('takes a row\'s views or its age for no channel\'s name, as in a course', () => {
    const row = (...parts: object[]) => normalizeLockupVideo({
      content_id: 'abc',
      content_type: 'VIDEO',
      metadata: {
        title: { text: 'A lesson' },
        image: { renderer_context: { command_context: { on_tap: { payload: { browseId: 'UC123' } } } } },
        metadata: { metadata_rows: [{ metadata_parts: parts }] },
      },
    })
    const age = { text: { text: '3y ago' } }
    expect(row({ text: { text: '71K' }, leading_icon_name: 'PLAY_ARROW_OUTLINED' }, age))
      .toMatchObject({ viewCount: '71K', viewCountIcon: true, publishedText: '3y ago', channel: undefined })
    expect(row(age)).toMatchObject({ viewCount: undefined, publishedText: '3y ago', channel: undefined })
  })

  it('reads the moving thumbnail a related lockup plays on hover', () => {
    const moving = 'https://i.ytimg.com/an_webp/abc/mqdefault_6s.webp?du=3000&sqp=x&rs=y'
    expect(normalizeLockupVideo({
      content_id: 'abc',
      content_type: 'VIDEO',
      content_image: {
        image: [{ url: 'thumb', width: 640 }],
        overlays: [
          { type: 'ThumbnailBottomOverlayView', badges: [{ text: '12:34' }] },
          { type: 'ThumbnailHoverOverlayToggleActionsView' },
          { type: 'AnimatedThumbnailOverlayView', thumbnail: [{ url: moving, width: 320 }] },
        ],
      },
      metadata: { title: { text: 'Related video' } },
    })).toMatchObject({ id: 'abc', thumbnail: 'thumb', animatedThumbnail: moving, durationSeconds: 754 })
  })

  it('drops non-video lockups', () => {
    expect(normalizeLockupVideo({
      content_id: 'PL123',
      content_type: 'PLAYLIST',
      metadata: { title: { text: 'A playlist' } },
    })).toBeUndefined()
  })

  it('normalizes a short lockup as a video and still refuses a collection', () => {
    expect(normalizeLockupVideo({
      content_id: 'abc',
      content_type: 'SHORT',
      metadata: { title: { text: 'A short' } },
    })).toMatchObject({ id: 'abc', title: 'A short', isShort: true })
    expect(normalizeLockupVideo({
      content_id: 'def',
      content_type: 'VIDEO',
      metadata: { title: { text: 'Tapped short' } },
      renderer_context: { command_context: { on_tap: { name: 'reelWatchEndpoint', metadata: { url: '/shorts/def' } } } },
    })).toMatchObject({ id: 'def', title: 'Tapped short', isShort: true })
    expect(normalizeLockupVideo({
      content_id: 'UC123',
      content_type: 'CHANNEL',
      metadata: { title: { text: 'A channel' } },
    })).toBeUndefined()
  })

  it('marks feed videos as Shorts from their SHORTS overlay, reelWatchEndpoint, or /shorts/ url', () => {
    expect(normalizeFeedVideo({
      video_id: 's1',
      title: { text: 'Overlay short' },
      thumbnail_overlays: [{ type: 'ThumbnailOverlayTimeStatus', style: 'SHORTS' }],
    })?.isShort).toBe(true)
    expect(normalizeFeedVideo({
      video_id: 's2',
      title: { text: 'Endpoint short' },
      endpoint: { name: 'reelWatchEndpoint' },
    })?.isShort).toBe(true)
    expect(normalizeFeedVideo({
      video_id: 's3',
      title: { text: 'Url short' },
      endpoint: { metadata: { url: '/shorts/s3' } },
    })?.isShort).toBe(true)
    expect(normalizeFeedVideo({
      video_id: 'v1',
      title: { text: 'Regular video' },
      endpoint: { name: 'watchEndpoint', metadata: { url: '/watch?v=v1' } },
    })?.isShort).toBeUndefined()
  })

  it('normalizes a playlist lockup through its collection thumbnail', () => {
    expect(normalizePlaylistLockup({
      content_id: 'PL123',
      content_type: 'PLAYLIST',
      content_image: {
        primary_thumbnail: {
          image: [{ url: 'cover', width: 640 }],
          overlays: [{ badges: [{ text: '50 videos' }] }],
        },
      },
      metadata: {
        title: { text: 'Watch later' },
        image: {
          avatar: { image: [{ url: 'avatar', width: 68 }] },
          renderer_context: { command_context: { on_tap: { payload: { browseId: 'UC123' } } } },
        },
        metadata: {
          metadata_rows: [{ metadata_parts: [{ text: { text: 'Channel' } }] }],
        },
      },
    })).toEqual({
      id: 'PL123',
      title: 'Watch later',
      maker: 'Channel',
      thumbnail: 'cover',
      videoCountText: '50 videos',
      channel: { id: 'UC123', name: 'Channel', avatar: 'avatar' },
    })
  })

  it('reads an album lockup as a playlist', () => {
    // cut from the Releases row on Rick Astley's Home, 2026-11-05
    const lockup = new YTNodes.LockupView({
      contentId: 'OLAK5uy_k0Ob3gxnIKX5SU4di2PRhpNiVfGe7_rbk',
      contentType: 'LOCKUP_CONTENT_TYPE_ALBUM',
      contentImage: {
        collectionThumbnailViewModel: {
          primaryThumbnail: {
            thumbnailViewModel: {
              image: { sources: [{ url: 'cover', width: 180, height: 180 }] },
              overlays: [{
                thumbnailOverlayBadgeViewModel: {
                  thumbnailBadges: [{ thumbnailBadgeViewModel: { text: '2 songs', badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT' } }],
                  position: 'THUMBNAIL_OVERLAY_BADGE_POSITION_BOTTOM_END',
                },
              }],
            },
          },
        },
      },
      metadata: {
        lockupMetadataViewModel: {
          title: { content: 'Raindrops' },
          metadata: {
            contentMetadataViewModel: {
              metadataRows: [{
                metadataParts: [
                  {
                    text: {
                      content: 'Rick Astley',
                      commandRuns: [{
                        startIndex: 0,
                        length: 11,
                        onTap: {
                          innertubeCommand: {
                            commandMetadata: { webCommandMetadata: { url: '/channel/UCuAXFkgsw1L7xaCfnd5JJOw', apiUrl: '/youtubei/v1/browse' } },
                            browseEndpoint: { browseId: 'UCuAXFkgsw1L7xaCfnd5JJOw' },
                          },
                        },
                      }],
                    },
                  },
                  { text: { content: 'Album' } },
                ],
              }],
            },
          },
        },
      },
    })
    expect(normalizePlaylistLockup(lockup)).toMatchObject({
      id: 'OLAK5uy_k0Ob3gxnIKX5SU4di2PRhpNiVfGe7_rbk',
      title: 'Raindrops',
      thumbnail: 'cover',
      videoCountText: '2 songs',
      channel: { id: 'UCuAXFkgsw1L7xaCfnd5JJOw', name: 'Rick Astley' },
    })
  })

  it('drops lockups that are not playlists', () => {
    expect(normalizePlaylistLockup({
      content_id: 'abc',
      content_type: 'VIDEO',
      metadata: { title: { text: 'A video' } },
    })).toBeUndefined()
    expect(normalizePlaylistLockup({ content_type: 'PLAYLIST', metadata: {} })).toBeUndefined()
    expect(normalizePlaylistLockup({})).toBeUndefined()
  })

  it('omits bogus channel entities on playlist lockups with generic labels, episode titles, watch links, or own channel flag', () => {
    const withRow = (
      part: { text: { text: string, endpoint?: { payload?: { browseId?: string, videoId?: string, playlistId?: string } } } },
      contentType = 'PLAYLIST',
    ) => ({
      content_id: 'PL123',
      content_type: contentType,
      metadata: {
        title: { text: 'Retro Tech' },
        image: {
          avatar: { image: [{ url: 'avatar', width: 68 }] },
          renderer_context: { command_context: { on_tap: { payload: { browseId: 'UCBJycsmduvYEL83R_U4JriQ' } } } },
        },
        metadata: { metadata_rows: [{ metadata_parts: [part] }] },
      },
    })

    for (const label of ['Playlist', 'Podcast', 'Course', 'Updated today', 'View full playlist']) {
      expect(normalizePlaylistLockup(withRow({
        text: { text: label, endpoint: { payload: { browseId: 'UCBJycsmduvYEL83R_U4JriQ' } } },
      }))?.channel).toBeUndefined()
    }
    expect(normalizePlaylistLockup(withRow({
      text: { text: 'Retro Tech: Flying Cars' },
    }, 'SHOW'))?.channel).toBeUndefined()
    expect(normalizePlaylistLockup(withRow({
      text: { text: 'Retro Tech: Flying Cars', endpoint: { payload: { videoId: 'ifI_fwg55k8' } } },
    }))?.channel).toBeUndefined()
    expect(normalizePlaylistLockup(withRow({
      text: { text: 'Retro Tech', endpoint: { payload: { browseId: 'VLPL123' } } },
    }))?.channel).toBeUndefined()
    expect(normalizePlaylistLockup(withRow({
      text: { text: '再生リスト', endpoint: { payload: { browseId: 'UCBJycsmduvYEL83R_U4JriQ' } } },
    }), { own: true })?.channel).toBeUndefined()
  })

  it('normalizes a grid playlist', () => {
    expect(normalizeGridPlaylist({
      id: 'PL123',
      title: { text: 'Mixes' },
      thumbnails: [
        { url: 'small', width: 120 },
        { url: 'large', width: 640 },
      ],
      video_count: { text: '12 videos' },
      author: { id: 'UC123', name: 'Channel', thumbnails: [{ url: 'avatar', width: 68 }] },
    })).toEqual({
      id: 'PL123',
      title: 'Mixes',
      thumbnail: 'large',
      videoCountText: '12 videos',
      channel: { id: 'UC123', name: 'Channel', avatar: 'avatar' },
    })
  })

  it('falls back to a playlist custom thumbnail', () => {
    expect(normalizeGridPlaylist({
      id: 'PL123',
      title: { text: 'Bossa Lofi' },
      thumbnail_renderer: { thumbnail: [{ url: 'custom-small', width: 100 }, { url: 'custom', width: 480 }] },
      video_count: { text: '27 videos' },
    })).toMatchObject({
      id: 'PL123',
      title: 'Bossa Lofi',
      thumbnail: 'custom',
      videoCountText: '27 videos',
    })
  })

  it('reads an album on its artist\'s own tab: its cover, its songs, and no name for the channel', () => {
    const album = Parser.parseItem({ playlistRenderer: {
      playlistId: 'OLAK5uy_album',
      title: { simpleText: 'Patient Zero' },
      thumbnails: [{ thumbnails: [{ url: 'still', width: 480, height: 270 }] }, { thumbnails: [{ url: 'second', width: 43, height: 20 }] }],
      thumbnailRenderer: { playlistCustomThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'cover', width: 640, height: 640 }] } } },
      thumbnailOverlays: [
        { thumbnailOverlayHoverTextRenderer: { text: { runs: [{ text: 'Play all' }] }, icon: { iconType: 'PLAY_ALL' } } },
        { thumbnailOverlayBottomPanelRenderer: { text: { simpleText: '3 songs' }, icon: { iconType: 'MUSIC' } } },
      ],
      thumbnailText: { runs: [{ text: '3', bold: true }, { text: ' videos' }] },
      longBylineText: { runs: [
        { text: 'Taylor Swift', navigationEndpoint: { browseEndpoint: { browseId: 'UCsinger' } } }, { text: ' · ' }, { text: 'Album' },
      ] },
      shortBylineText: { runs: [{ text: 'Taylor Swift' }, { text: ' · ' }, { text: 'Album' }] },
    } })
    expect(normalizeGridPlaylist(album, { own: true })).toEqual({
      id: 'OLAK5uy_album', title: 'Patient Zero', thumbnail: 'cover', videoCountText: '3 songs', channel: undefined,
    })
  })

  it('reads a legacy playlist byline that is a Text rather than an Author', () => {
    expect(normalizeGridPlaylist({
      id: 'PL123',
      title: { text: 'Mixes' },
      video_count_short: { text: '12' },
      author: { text: 'Channel', endpoint: { payload: { browseId: 'UC123' } } },
    })).toMatchObject({
      videoCountText: '12',
      channel: { id: 'UC123', name: 'Channel' },
    })
  })

  it('drops playlist nodes without an id or a title', () => {
    expect(normalizeGridPlaylist({ title: { text: 'Untitled' } })).toBeUndefined()
    expect(normalizeGridPlaylist({ id: 'PL123', title: { toString: () => 'N/A' } })).toBeUndefined()
    expect(normalizeGridPlaylist({})).toBeUndefined()
  })

  it('normalizes a playlist row with the slot id its edits need', () => {
    expect(normalizePlaylistItem({
      id: 'abc',
      title: { text: 'Row title' },
      index: { text: '3' },
      set_video_id: 'slot-1',
      video_info: { text: '1.2M views • 3 years ago' },
      duration: { text: '10:00', seconds: 600 },
      thumbnails: [{ url: 'thumb', width: 640 }],
      author: { id: 'UC123', name: 'Channel' },
    })).toEqual({
      video: {
        id: 'abc',
        title: 'Row title',
        thumbnail: 'thumb',
        durationSeconds: 600,
        viewCount: '1.2M views',
        publishedText: '3 years ago',
        badges: [],
        channel: { id: 'UC123', name: 'Channel' },
      },
      setVideoId: 'slot-1',
      index: 3,
    })
  })

  it("drops a playlist row's placeholder author", () => {
    expect(normalizePlaylistItem({
      id: 'abc',
      title: { text: 'Row title' },
      author: { id: 'N/A', name: 'N/A' },
    })?.video.channel).toBeUndefined()
  })

  it('drops playlist rows that are not entries of the playlist', () => {
    expect(normalizePlaylistItem({
      id: 'abc',
      title: { text: 'Recommended' },
      style: 'PLAYLIST_VIDEO_RENDERER_STYLE_RECOMMENDED_VIDEO',
    })).toBeUndefined()
    expect(normalizePlaylistItem({ title: { text: 'No id' } })).toBeUndefined()
    expect(normalizePlaylistItem({})).toBeUndefined()
  })

  it('normalizes playlist details against the id the caller browsed with', () => {
    expect(normalizePlaylistDetails({
      info: {
        title: 'My playlist',
        description: 'What it holds',
        author: { id: 'UC123', name: 'Channel', thumbnails: [{ url: 'avatar', width: 88 }] },
        thumbnails: [{ url: 'cover', width: 640 }],
        total_items: '25 videos',
        views: '1,204 views',
        last_updated: 'Updated today',
        privacy: 'UNLISTED',
        is_editable: true,
        can_delete: true,
        can_reorder: true,
      },
    }, 'PL123')).toEqual({
      id: 'PL123',
      title: 'My playlist',
      description: 'What it holds',
      thumbnail: 'cover',
      videoCountText: '25 videos',
      viewCountText: '1,204 views',
      updatedText: 'Updated today',
      privacy: 'UNLISTED',
      isEditable: true,
      canDelete: true,
      canReorder: true,
      channel: { id: 'UC123', name: 'Channel', avatar: 'avatar' },
    })
  })

  it('treats absent playlist stats as absent rather than as the text N/A', () => {
    expect(normalizePlaylistDetails({
      info: { total_items: 'N/A', views: 'N/A', last_updated: 'N/A' },
    }, 'PL123')).toEqual({ id: 'PL123', title: 'PL123' })
    expect(normalizePlaylistDetails({}, 'PL123')).toEqual({ id: 'PL123', title: 'PL123' })
  })

  it('normalizes watch metadata from a /next response memo', () => {
    const memo = new Map<string, unknown[]>([
      ['VideoPrimaryInfo', [{
        view_count: { view_count: { text: '55,504,131 views' }, short_view_count: { text: '55M views' } },
        published: { text: 'Jun 8, 2021' },
        relative_date: { text: '4 years ago' },
      }]],
      ['VideoSecondaryInfo', [{
        owner: {
          subscriber_count: { text: '2.5M subscribers' },
          author: {
            id: 'UC123',
            name: 'Channel',
            thumbnails: [{ url: 'avatar', width: 88 }],
            url: 'https://www.youtube.com/@channel',
          },
        },
        description: { text: 'Full description\nwith lines' },
      }]],
      ['SegmentedLikeDislikeButtonView', [{ like_count: 123456, short_like_count: '123K' }]],
      ['CommentsEntryPointHeader', [{ comment_count: { text: '4.2K' } }]],
      ['ItemSection', [{ target_id: 'comments-section' }, { target_id: 'watch-next-feed' }]],
      ['CompactVideo', [{
        video_id: 'rel1',
        title: { text: 'Related one' },
        duration: { seconds: 60 },
        author: { id: 'UC456', name: 'Other' },
      }]],
      ['LockupView', [{
        content_id: 'rel2',
        content_type: 'VIDEO',
        metadata: { title: { text: 'Related two' } },
      }, {
        content_id: 'RDabc',
        content_type: 'PLAYLIST',
        content_image: { primary_thumbnail: { overlays: [{ badges: [{ icon_name: 'MIX', text: 'Mix' }] }] } },
        metadata: { title: { text: 'Mix - Channel' }, metadata: { metadata_rows: [{ metadata_parts: [{ text: { text: 'Other, Third, and more' } }] }] } },
        renderer_context: { command_context: { on_tap: { payload: { videoId: 'rel2' } } } },
      }, {
        content_id: 'UCseries',
        content_type: 'SHOW',
        metadata: { title: { text: 'A series that YouTube sells' } },
      }]],
    ])
    expect(normalizeWatchMeta({ contents_memo: memo }, 'abc')).toEqual({
      id: 'abc',
      isLive: false,
      hasChatReplay: false,
      concurrentViewers: undefined,
      viewCountText: '55,504,131 views',
      publishedDateText: 'Jun 8, 2021',
      shortViewCountText: '55M views',
      relativeDateText: '4 years ago',
      hashtags: [],
      likeCount: 123456,
      likeCountText: '123K',
      commentCountText: '4.2K',
      description: 'Full description\nwith lines',
      descriptionRuns: [{ text: 'Full description\nwith lines', url: undefined, videoId: undefined, startSeconds: undefined, browseId: undefined }],
      channel: {
        id: 'UC123',
        name: 'Channel',
        avatar: 'avatar',
        handle: '@channel',
        subscriberCountText: '2.5M subscribers',
      },
      related: [
        { id: 'rel1', title: 'Related one', durationSeconds: 60, badges: [], channel: { id: 'UC456', name: 'Other' } },
        { id: 'rel2', title: 'Related two', metaDelimiter: ' ', badges: [] },
      ],
      relatedPlaylists: [{ id: 'RDabc', title: 'Mix - Channel', videoCountText: 'Mix', mixVideoId: 'rel2', mixNames: 'Other, Third, and more' }],
      chapters: [],
      heatmap: [],
      badges: [],
      superTitle: [],
      shelves: [],
      details: [],
      cardTeasers: [],
      relatedChips: [],
    })
  })

  it('reads the collapsed description line: the bare rounded count, the relative date and the hashtags', () => {
    const memo = new Map<string, unknown[]>([
      ['VideoPrimaryInfo', [{
        super_title_link: {
          runs: [
            { text: '#OfficialMusicVideo', endpoint: { payload: { browseId: 'FEhashtag' } } },
            { text: ' ' },
            { text: '#NeverGonnaGiveYouUp', endpoint: { payload: { browseId: 'FEhashtag' } } },
          ],
        },
        view_count: { view_count: { text: '1,832,711,164 views' }, extra_short_view_count: { text: '1.8B' } },
        published: { text: 'Oct 25, 2009' },
        relative_date: { text: '17y ago' },
      }]],
    ])
    expect(normalizeWatchMeta({ contents_memo: memo }, 'dQw4w9WgXcQ')).toMatchObject({
      viewCountText: '1,832,711,164 views',
      publishedDateText: 'Oct 25, 2009',
      shortViewCountText: '1.8B views',
      relativeDateText: '17y ago',
      hashtags: ['#OfficialMusicVideo', '#NeverGonnaGiveYouUp'],
    })
  })

  it('says "1 view" of a video with one', () => {
    const memo = new Map<string, unknown[]>([['VideoPrimaryInfo', [{ view_count: { view_count: { text: '1 view' }, extra_short_view_count: { text: '1' } } }]]])
    expect(normalizeWatchMeta({ contents_memo: memo }, '3kvqX54GLAc')).toMatchObject({ viewCountText: '1 view', shortViewCountText: '1 view' })
  })

  it('follows youtube.com\'s redirect page to an address that a creator wrote without its scheme', () => {
    expect(outboundUrl('https://www.youtube.com/redirect?event=channel_description&q=www.tiktok.com%2F%40linustech')).toBe('https://www.tiktok.com/@linustech')
    expect(outboundUrl('https://www.youtube.com/redirect?q=https%3A%2F%2Flttstore.com%2F')).toBe('https://lttstore.com/')
    expect(outboundUrl('https://www.youtube.com/redirect?q=javascript%3Aalert(1)')).toBeUndefined()
    expect(outboundUrl('https://www.youtube.com/redirect')).toBeUndefined()
  })

  it('names the site of a link that youtube.com draws as an icon and "/ name", and leaves every other link', () => {
    const icon = '\u00a0\u00a0/\u00a0mkbhd\u00a0\u00a0'
    const channel = '\u00a0\u00a0\u00a0/\u00a0@mrbeast2\u00a0\u00a0'
    const parts: [string, Record<string, unknown>?][] = [
      [icon, { urlEndpoint: { url: 'https://www.youtube.com/redirect?event=video_description&q=http%3A%2F%2Ftwitter.com%2FMKBHD' } }],
      ['\n'],
      [icon, { urlEndpoint: { url: 'https://www.youtube.com/redirect?event=video_description&q=http%3A%2F%2Fwww.instagram.com%2FMKBHD' } }],
      ['\n'],
      [channel, { browseEndpoint: { browseId: 'UC4-79UOlP48-QNGgCko5p2g' } }],
      ['\n'],
      ['http://lttstore.com', { urlEndpoint: { url: 'https://www.youtube.com/redirect?q=http%3A%2F%2Flttstore.com' } }],
      [' / alone '],
    ]
    let start = 0
    const commandRuns = parts.flatMap(([part, innertubeCommand]) => {
      const run = { startIndex: start, length: part.length, onTap: { innertubeCommand } }
      start += part.length
      return innertubeCommand ? [run] : []
    })
    const text = Misc.Text.fromAttributed({ content: parts.map(([part]) => part).join(''), commandRuns })
    expect(normalizeRuns(text).map(run => run.text)).toEqual([
      'twitter.com\u00a0/\u00a0mkbhd', '\n', 'instagram.com\u00a0/\u00a0mkbhd', '\n', 'youtube.com\u00a0/\u00a0@mrbeast2', '\n', 'http://lttstore.com', ' / alone ',
    ])
  })

  describe('a watch page youtube.com draws differently', () => {
    const watchNext = (...contents: unknown[]) =>
      Parser.parseResponse({ contents: { twoColumnWatchNextResults: { results: { results: { contents } } } } } as never)
    // trimmed from /next on 2026-11-10: a members-only video carries empty counts, a badge and no comments section
    const membersOnly = {
      videoPrimaryInfoRenderer: {
        title: { runs: [{ text: 'Extras - GTA 6 on PC May be Sooner than We Thought' }] },
        viewCount: { videoViewCountRenderer: { viewCount: {}, shortViewCount: {}, originalViewCount: '0' } },
        badges: [{ metadataBadgeRenderer: { icon: { iconType: 'SPONSORSHIP_STAR' }, style: 'BADGE_STYLE_TYPE_MEMBERS_ONLY', label: 'Members only' } }],
        relativeDateText: { simpleText: '4d ago' },
      },
    }

    it('reads a members-only video\'s badge, with no N/A count and no comments section', () => {
      expect(normalizeWatchMeta(watchNext(membersOnly), 'CNbsMah32Ss')).toMatchObject({
        title: 'Extras - GTA 6 on PC May be Sooner than We Thought',
        isMembersOnly: true,
        badges: [],
        commentsHidden: true,
        viewCountText: undefined,
        shortViewCountText: undefined,
        relativeDateText: '4d ago',
        unavailableText: undefined,
      })
    })

    // trimmed from /next on 2026-12-25
    it('reads what it takes to watch a film, not its rating', () => {
      const film = (label: string) => ({
        videoPrimaryInfoRenderer: {
          title: { runs: [{ text: 'A film' }] },
          badges: [
            { metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_MEDIA', label: 'PG-13' } },
            { metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_YPC', label } },
          ],
        },
      })
      expect(normalizeWatchMeta(watchNext(film('Buy or rent')), 'YF0lpFHGO-M')?.offerText).toBe('Buy or rent')
      expect(normalizeWatchMeta(watchNext(film('Free with ads')), 'NfKTserUv1Y')?.offerText).toBe('Free with ads')
      expect(normalizeWatchMeta(watchNext(membersOnly), 'CNbsMah32Ss')?.offerText).toBeUndefined()
    })

    it('reads a video with no description as having none, not the text N/A', () => {
      const bare = {
        videoPrimaryInfoRenderer: { title: { runs: [{ text: 'The Witcher 3: Wild Hunt - The Sword Of Destiny Trailer' }] } },
      }
      const owner = { videoSecondaryInfoRenderer: { owner: { videoOwnerRenderer: { title: { runs: [{ text: 'The Witcher' }] } } } } }
      expect(normalizeWatchMeta(watchNext(bare, owner), 'HtVdAasjOgU')).toMatchObject({ description: undefined, descriptionRuns: [] })
    })

    it('reads the other labels under a title: how it was made, and what a film costs and its age rating', () => {
      const labels = (...badges: { style: string, label: string }[]) => normalizeWatchMeta(watchNext({
        videoPrimaryInfoRenderer: { title: { runs: [{ text: 'A video' }] }, badges: badges.map((badge) => ({ metadataBadgeRenderer: badge })) },
      }), 'a')?.badges
      expect(labels({ style: 'BADGE_STYLE_TYPE_SIMPLE', label: 'AI' })).toEqual(['AI'])
      expect(labels({ style: 'BADGE_STYLE_TYPE_YPC', label: 'Buy or rent' }, { style: 'BADGE_STYLE_TYPE_MEDIA', label: 'PG-13' })).toEqual(['Buy or rent', 'PG-13'])
      expect(labels()).toEqual([])
    })

    it('reads a title with a hashtag in it as runs too, and no other', () => {
      const titleRuns = (...runs: unknown[]) => normalizeWatchMeta(watchNext({ videoPrimaryInfoRenderer: { title: { runs } } }), 'a')?.titleRuns
      const hashtag = { text: '#333', navigationEndpoint: { commandMetadata: { webCommandMetadata: { url: '/hashtag/333' } }, browseEndpoint: { browseId: 'FEhashtag' } } }
      expect(titleRuns({ text: 'A talk ' }, hashtag)).toEqual([{ text: 'A talk ' }, { text: '#333', url: '/hashtag/333' }])
      expect(titleRuns({ text: 'A talk #333' })).toBeUndefined()
    })

    it('has no date for a film, whose answer has none, rather than the text N/A', () => {
      expect(normalizeWatchMeta(watchNext({ videoPrimaryInfoRenderer: { title: { runs: [{ text: 'A film' }] } } }), 'a')?.publishedDateText).toBeUndefined()
    })

    it('reads the rows under a film\'s description, each name with its link, and the notice of an age limit', () => {
      const linked = (text: string, url: string) => ({ runs: [{ text, navigationEndpoint: { commandMetadata: { webCommandMetadata: { url } }, urlEndpoint: { url } } }] })
      const details = (...rows: { title: string, contents: unknown[] }[]) => normalizeWatchMeta(watchNext({
        videoSecondaryInfoRenderer: {
          metadataRowContainer: { metadataRowContainerRenderer: { rows: rows.map(({ title, contents }) => ({ metadataRowRenderer: { title: { simpleText: title }, contents } })) } },
        },
      }), 'a')?.details
      expect(details(
        { title: 'Rating', contents: [linked('PG-13', 'https://support.google.com/youtube/answer/146397')] },
        { title: 'Audio', contents: [{ simpleText: 'Czech' }, { simpleText: 'English' }] },
        { title: 'Actors', contents: [linked('Ada Example', '/results?search_query=Ada+Example&sp=EgIQBA%253D%253D'), linked('Ben Example', '/results?search_query=Ben+Example&sp=EgIQBA%253D%253D')] },
      )).toEqual([
        { label: 'Rating', runs: [{ text: 'PG-13', url: 'https://support.google.com/youtube/answer/146397' }] },
        { label: 'Audio', runs: [{ text: 'Czech' }, { text: ', ' }, { text: 'English' }] },
        {
          label: 'Actors',
          runs: [
            { text: 'Ada Example', url: '/results?search_query=Ada+Example&sp=EgIQBA%253D%253D' },
            { text: ', ' },
            { text: 'Ben Example', url: '/results?search_query=Ben+Example&sp=EgIQBA%253D%253D' },
          ],
        },
      ])
      expect(details({ title: 'Notice', contents: [linked('Age-restricted video (based on Community Guidelines)', 'http://www.youtube.com/t/community_guidelines')] })).toEqual([
        { label: 'Notice', runs: [{ text: 'Age-restricted video (based on Community Guidelines)', url: 'http://www.youtube.com/t/community_guidelines' }] },
      ])
    })

    it('reads the line on a broadcaster with the link to its source', () => {
      const url = 'https://en.wikipedia.org/wiki/PBS?wprov=yicw1'
      const primary = { videoPrimaryInfoRenderer: { title: { runs: [{ text: 'A video' }] } } }
      const note = {
        itemSectionRenderer: {
          contents: [{
            infoPanelContentRenderer: {
              paragraphs: [{ runs: [{ text: 'PBS is an American public broadcast service.' }] }],
              inlineSource: { runs: [{ text: 'Wikipedia', navigationEndpoint: { commandMetadata: { webCommandMetadata: { url } }, urlEndpoint: { url } } }] },
            },
          }],
        },
      }
      expect(normalizeWatchMeta(watchNext(primary, note), 'a')?.publisherNote).toEqual([
        { text: 'PBS is an American public broadcast service.' }, { text: ' ' }, { text: 'Wikipedia', url },
      ])
      expect(normalizeWatchMeta(watchNext(primary), 'b')?.publisherNote).toBeUndefined()
    })

    it('takes a place in a chart, a podcast and a place on the map beside the counts for what they are, not for hashtags', () => {
      const beside = (...runs: { text: string, url?: string, browseId?: string }[]) => normalizeWatchMeta(watchNext({
        videoPrimaryInfoRenderer: {
          title: { runs: [{ text: 'A video' }] },
          superTitleLink: {
            runs: runs.map(({ text, url, browseId }) => ({
              text,
              ...(url ? { navigationEndpoint: { commandMetadata: { webCommandMetadata: { url } }, ...(browseId ? { browseEndpoint: { browseId } } : { urlEndpoint: { url } }) } } : {}),
            })),
          },
        },
      }), 'a')
      expect(beside({ text: '#53 global top music video', url: '/playlist?list=PL4fGSI1pDJn5kI81J1fYWK5eZRl1zJ5kM', browseId: 'VLPL4fGSI1pDJn5kI81J1fYWK5eZRl1zJ5kM' })).toMatchObject({
        hashtags: [],
        superTitle: [{ text: '#53 global top music video', url: '/playlist?list=PL4fGSI1pDJn5kI81J1fYWK5eZRl1zJ5kM' }],
      })
      expect(beside({ text: '#2 on music Trending chart', url: 'https://charts.youtube.com/charts/TrendingVideos' })).toMatchObject({
        hashtags: [],
        superTitle: [{ text: '#2 on music Trending chart', url: 'https://charts.youtube.com/charts/TrendingVideos' }],
      })
      expect(beside({ text: 'SAN DIEGO ZOO', url: '/results?search_query=San+Diego+Zoo&sp=EiG4AQHC' })?.superTitle).toEqual([
        { text: 'SAN DIEGO ZOO', url: '/results?search_query=San+Diego+Zoo&sp=EiG4AQHC' },
      ])
      expect(beside(
        { text: '#cocomelon', url: '/hashtag/cocomelon', browseId: 'FEhashtag' },
        { text: ' ' },
        { text: '#pbandj', url: '/hashtag/pbandj', browseId: 'FEhashtag' },
      )).toMatchObject({ hashtags: ['#cocomelon', '#pbandj'], superTitle: [] })
      // the number of products a video is tagged with leads nowhere
      expect(normalizeWatchMeta(watchNext({ videoPrimaryInfoRenderer: { superTitleLink: { simpleText: '4 products' } } }), 'b')).toMatchObject({ hashtags: [], superTitle: [] })
    })

    it('tells comments that are on from comments turned off and from none at all', () => {
      const primary = { videoPrimaryInfoRenderer: { title: { runs: [{ text: 'A video' }] } } }
      const loading = { itemSectionRenderer: { contents: [{ continuationItemRenderer: { trigger: 'CONTINUATION_TRIGGER_ON_ITEM_SHOWN' } }], sectionIdentifier: 'comment-item-section', targetId: 'comments-section' } }
      const off = { itemSectionRenderer: { contents: [{ messageRenderer: { text: { runs: [{ text: 'Comments are turned off' }] } } }], sectionIdentifier: 'comment-item-section' } }
      const comments = (...sections: unknown[]) => {
        const meta = normalizeWatchMeta(watchNext(primary, ...sections), 'a')
        return { hidden: meta?.commentsHidden, off: meta?.commentsOff }
      }
      expect(comments(loading)).toEqual({ hidden: undefined, off: undefined })
      expect(comments(off)).toEqual({ hidden: undefined, off: true })
      expect(comments()).toEqual({ hidden: true, off: undefined })
    })

    it('reads upstream\'s own line for a video that no longer exists', () => {
      const gone = {
        itemSectionRenderer: {
          contents: [{
            backgroundPromoRenderer: {
              title: { runs: [{ text: 'This video isn\'t available anymore' }] },
              ctaButton: { buttonRenderer: { text: { simpleText: 'GO TO HOME' }, navigationEndpoint: { browseEndpoint: { browseId: 'FEwhat_to_watch' } } } },
              style: { value: 'BACKGROUND_PROMO_STYLE_TYPE_FULL_HEIGHT' },
            },
          }],
        },
      }
      expect(normalizeWatchMeta(watchNext(gone), 'aaaaaaaaaaa')).toMatchObject({
        unavailableText: 'This video isn\'t available anymore',
        title: undefined,
        channel: undefined,
      })
      expect(normalizeWatchMeta(watchNext(membersOnly, gone), 'CNbsMah32Ss')?.unavailableText).toBeUndefined()
    })
  })

  it('reads liveness off the view count, which is where upstream puts it', () => {
    const memo = new Map<string, unknown[]>([
      ['VideoPrimaryInfo', [{
        title: { text: 'Live now' },
        view_count: { view_count: { text: '12,043 watching now' }, is_live: true, original_view_count: 12043 },
      }]],
    ])
    const meta = normalizeWatchMeta({ contents_memo: memo }, 'live1')
    expect(meta?.isLive).toBe(true)
    expect(meta?.concurrentViewers).toBe(12043)
  })

  it('normalizes a queue row off its singular thumbnail field', () => {
    expect(normalizePlaylistPanelVideo({
      video_id: 'q1',
      title: { text: 'Queue row' },
      thumbnail: [{ url: 'small', width: 120 }, { url: 'large', width: 480 }],
      duration: { text: '1:01', seconds: 61 },
      author: 'Owner',
      set_video_id: 'set-q1',
    })).toEqual({
      id: 'q1',
      title: 'Queue row',
      thumbnail: 'large',
      thumbnailSrcset: 'small 120w, large 480w',
      durationSeconds: 61,
      badges: [],
    })
  })

  it('unwraps a queue row and drops the rows that carry no video', () => {
    expect(normalizePlaylistPanelVideo({ primary: { video_id: 'q2', title: { text: 'Wrapped' } } }))
      .toEqual({ id: 'q2', title: 'Wrapped', thumbnail: undefined, durationSeconds: undefined, badges: [] })
    expect(normalizePlaylistPanelVideo({ playlist_video: {} })).toBeUndefined()
    expect(normalizePlaylistPanelVideo({
      video_id: 'q3',
      title: { text: 'No length' },
      duration: { text: 'N/A', seconds: Number.NaN },
    })).toMatchObject({ id: 'q3', durationSeconds: undefined })
  })

  it('reads the queue panel off the watch response container', () => {
    expect(normalizeWatchMeta({
      contents_memo: new Map([
        ['TwoColumnWatchNextResults', [{
          playlist: {
            id: 'PL1',
            title: 'My queue',
            author: { id: 'UC1', name: 'Owner' },
            contents: [{ video_id: 'q1', title: { text: 'First' }, selected: true }],
            current_index: 0,
            is_infinite: false,
          },
        }]],
      ]),
    }, 'q1')?.playlist).toEqual({
      id: 'PL1',
      title: 'My queue',
      author: 'Owner',
      items: [{ id: 'q1', title: 'First', thumbnail: undefined, durationSeconds: undefined, badges: [] }],
      currentIndex: 0,
      offset: 0,
      isInfinite: false,
    })
  })

  it('reads the video youtube.com autoplays next off the watch response container', () => {
    const meta = (autoplay: unknown) => normalizeWatchMeta({
      contents_memo: new Map([['TwoColumnWatchNextResults', [{ autoplay }]]]),
    }, 'v1')?.autoplayId
    expect(meta({ sets: [{ autoplay_video: { payload: { videoId: 'next1' } } }], count_down_secs: 5 })).toBe('next1')
    expect(meta(undefined)).toBeUndefined()
    expect(meta({ sets: [] })).toBeUndefined()
  })

  it('takes a mix byline off its Text node and reports the queue as infinite', () => {
    expect(normalizeWatchPlaylist({
      id: 'RD1',
      title: 'Mix',
      author: { text: 'YouTube' },
      is_infinite: true,
    })).toEqual({ id: 'RD1', title: 'Mix', author: 'YouTube', items: [], currentIndex: undefined, isInfinite: true })
    expect(normalizeWatchPlaylist(undefined)).toBeUndefined()
    expect(normalizeWatchPlaylist({})).toBeUndefined()
  })

  it('returns undefined watch metadata without parsed contents', () => {
    expect(normalizeWatchMeta(undefined, 'abc')).toBeUndefined()
    expect(normalizeWatchMeta({}, 'abc')).toBeUndefined()
  })

  it('extracts exact integer likeCount from modern and legacy like buttons and drops invalid values', () => {
    const viewMemo = new Map<string, unknown[]>([
      ['SegmentedLikeDislikeButtonView', [{ like_count: 3746.9, short_like_count: '3.7K' }]],
    ])
    expect(normalizeWatchMeta({ contents_memo: viewMemo }, 'v1')).toMatchObject({
      likeCount: 3746,
      likeCountText: '3.7K',
    })

    const legacyMemo = new Map<string, unknown[]>([
      ['SegmentedLikeDislikeButton', [{ like_button: { like_count: 987, short_like_count: '987' } }]],
    ])
    expect(normalizeWatchMeta({ contents_memo: legacyMemo }, 'v2')).toMatchObject({
      likeCount: 987,
      likeCountText: '987',
    })

    const overflowMemo = new Map<string, unknown[]>([
      ['SegmentedLikeDislikeButtonView', [{ like_count: 2_147_483_648, short_like_count: '2.1B' }]],
    ])
    expect(normalizeWatchMeta({ contents_memo: overflowMemo }, 'v3')).toMatchObject({
      likeCount: undefined,
      likeCountText: '2.1B',
    })

    const negativeMemo = new Map<string, unknown[]>([
      ['SegmentedLikeDislikeButtonView', [{ like_count: -5 }]],
    ])
    expect(normalizeWatchMeta({ contents_memo: negativeMemo }, 'v4')).toMatchObject({
      likeCount: undefined,
      likeCountText: undefined,
    })

    const hiddenLikesMemo = new Map<string, unknown[]>([
      ['SegmentedLikeDislikeButtonView', [{ like_count: Number.NaN, short_like_count: 'Like' }]],
    ])
    expect(normalizeWatchMeta({ contents_memo: hiddenLikesMemo }, 'v5')).toMatchObject({
      likeCount: undefined,
      likeCountText: 'Like',
    })
  })

  it('keeps a viewer dislike distinct from a public count on a YouTube comment or reply', () => {
    const view = new YTNodes.CommentView({ commentId: 'UgxViewer' } as never)
    view.content = { text: 'Synthetic reply' } as never
    view.is_disliked = true
    view.like_count = '24'
    for (const item of [normalizeCommentThread({ comment: view }), normalizeCommentView(view)]) {
      expect(item).toMatchObject({ id: 'UgxViewer', isDisliked: true, likeCountText: '24' })
      expect(item?.dislikeCount).toBeUndefined()
    }
  })

  it('normalizes comment threads', () => {
    expect(normalizeCommentThread({
      comment: {
        comment_id: 'UgxComment',
        content: { text: 'Nice video' },
        published_time: '2 days ago',
        like_count: '1.2K',
        reply_count: '24',
        is_pinned: true,
        pinned_text: 'Pinned by @Mrwhosetheboss',
        is_hearted: true,
        creator_thumbnail_url: '//yt3.ggpht.com/creator-avatar',
        heart_active_tooltip: 'Loved by Creator',
        author: {
          id: 'UC123',
          name: '@viewer',
          thumbnails: [{ url: 'avatar', width: 48 }],
        },
      },
    })).toEqual({
      id: 'UgxComment',
      author: { id: 'UC123', name: '@viewer', avatar: 'avatar', handle: '@viewer' },
      text: 'Nice video',
      runs: [{ text: 'Nice video', url: undefined, videoId: undefined, startSeconds: undefined, browseId: undefined }],
      publishedText: '2 days ago',
      likeCountText: '1.2K',
      replyCount: 24,
      isPinned: true,
      pinnedText: 'Pinned by @Mrwhosetheboss',
      isHearted: true,
      heartAvatar: 'https://yt3.ggpht.com/creator-avatar',
      heartTooltip: 'Loved by Creator',
    })
    expect(normalizeCommentThread({
      comment: {
        comment_id: 'UgxPlain',
        content: { text: 'Plain' },
        is_hearted: false,
        creator_thumbnail_url: 'creator-avatar',
        heart_active_tooltip: 'Ignored',
      },
    })).toMatchObject({ id: 'UgxPlain', heartAvatar: undefined, heartTooltip: undefined })

    const view = new YTNodes.CommentView({
      commentId: 'UgxPatchedPin',
      pinnedText: 'Pinned by @Creator',
      commentKey: 'c-key',
      commentSurfaceKey: 'cs-key',
      toolbarStateKey: 'ts-key',
      toolbarSurfaceKey: 'tsu-key',
      sharedKey: 'sh-key',
    } as never)
    expect(view.is_pinned).toBe(true)
    expect(view.pinned_text).toBe('Pinned by @Creator')
    view.content = { text: 'Hello' } as never
    expect(normalizeCommentView(view)).toMatchObject({
      id: 'UgxPatchedPin',
      isPinned: true,
      pinnedText: 'Pinned by @Creator',
    })
    view.applyMutations({
      properties: { content: { content: 'Hello' } },
      toolbar: {},
      author: { displayName: '@fan', channelId: 'UCfan', sponsorBadgeUrl: 'https://yt3.ggpht.com/badge=s32-k-nd', sponsorBadgeA11y: 'Member (6 months)' },
    } as never)
    expect(normalizeCommentView(view)?.memberBadge).toEqual({ url: 'https://yt3.ggpht.com/badge=s32-k-nd', label: 'Member (6 months)' })
    view.applyMutations({
      properties: { content: { content: 'Hello' } },
      toolbar: {},
      author: {
        displayName: '',
        channelId: 'UCold',
        channelCommand: { innertubeCommand: { commandMetadata: { webCommandMetadata: { url: '/user/OldName', webPageType: 'WEB_PAGE_TYPE_CHANNEL' } }, browseEndpoint: { browseId: 'UCold' } } },
      },
    } as never)
    expect(normalizeCommentView(view)?.author).toMatchObject({ id: 'UCold', name: 'OldName', handle: undefined })
    expect(normalizeCommentView({
      comment_id: 'UgxNotPinned',
      content: { text: 'Hello' },
      is_pinned: false,
      pinned_text: 'Pinned by @Ignored',
    })).toMatchObject({
      id: 'UgxNotPinned',
      isPinned: undefined,
      pinnedText: undefined,
    })
    expect(normalizeCommentView({
      comment_id: 'UgxNaPin',
      content: { text: 'Hello' },
      is_pinned: true,
      pinned_text: { text: 'Pinned by @TextObj' },
    })).toMatchObject({
      id: 'UgxNaPin',
      isPinned: true,
      pinnedText: 'Pinned by @TextObj',
    })
    expect(normalizeCommentView({
      comment_id: 'UgxEmptyPin',
      content: { text: 'Hello' },
      is_pinned: true,
      pinned_text: 'N/A',
    })).toMatchObject({
      id: 'UgxEmptyPin',
      isPinned: true,
      pinnedText: undefined,
    })
  })

  it("lists every channel of WEB's accounts_list with the page ID only a brand channel's row carries", () => {
    const session = normalizeSession(accountItems(twoChannels('own')))
    expect(session).toEqual({
      signedIn: true,
      name: 'Viewer',
      avatar: 'https://yt3.ggpht.com/viewer=s88',
      handle: '@viewer',
      accounts: [
        { brandPageId: undefined, name: 'Viewer', avatar: 'https://yt3.ggpht.com/viewer=s88', handle: '@viewer', selected: true, hasChannel: true },
        { brandPageId: BRAND_PAGE_ID, name: 'Viewer', avatar: 'https://yt3.ggpht.com/viewer-brand=s88', handle: '@viewer-brand', selected: undefined, hasChannel: true },
      ],
    })
  })

  it('takes the name, picture and handle of the selected row, a brand channel included', () => {
    const session = normalizeSession(accountItems(twoChannels('brand')))
    expect(session).toMatchObject({ name: 'Viewer', avatar: 'https://yt3.ggpht.com/viewer-brand=s88', handle: '@viewer-brand' })
    expect(session.accounts.map((account) => [account.brandPageId, account.selected])).toEqual([[undefined, undefined], [BRAND_PAGE_ID, true]])
  })

  it('groups channels across multiple Google accounts with per-section email and authUser from signinUrl', () => {
    const session = normalizeSession(accountSections(twoGoogleAccounts('second-own')))
    expect(session).toEqual({
      signedIn: true,
      name: 'Second',
      avatar: 'https://yt3.ggpht.com/second=s88',
      handle: '@second',
      accounts: [
        { authUser: '1', email: 'second@example.com', brandPageId: undefined, name: 'Second', avatar: 'https://yt3.ggpht.com/second=s88', handle: '@second', selected: true, hasChannel: true },
        { authUser: '1', email: 'second@example.com', brandPageId: OTHER_PAGE_ID, name: 'Second Brand', avatar: 'https://yt3.ggpht.com/second-brand=s88', handle: '@second-brand', selected: undefined, hasChannel: true },
        { email: 'first@example.com', brandPageId: undefined, name: 'Viewer', avatar: 'https://yt3.ggpht.com/viewer=s88', handle: '@viewer', selected: undefined, hasChannel: true },
        { email: 'first@example.com', brandPageId: BRAND_PAGE_ID, name: 'Viewer', avatar: 'https://yt3.ggpht.com/viewer-brand=s88', handle: '@viewer-brand', selected: undefined, hasChannel: true },
      ],
    })
  })

  it("treats youtubei.js's 'N/A' account texts as absent", () => {
    expect(normalizeSession([{
      account_name: { text: 'Viewer' },
      channel_handle: { text: undefined, toString: () => 'N/A' },
    }])).toMatchObject({ signedIn: true, name: 'Viewer', handle: undefined })
  })

  it('still reports a signed-in session when the account list is unreadable', () => {
    expect(normalizeSession(undefined)).toEqual({ signedIn: true, name: undefined, avatar: undefined, handle: undefined, accounts: [] })
    expect(normalizeSession([])).toMatchObject({ signedIn: true, accounts: [] })
  })

  it('drops comments without an id and approximates shortened reply counts', () => {
    expect(normalizeCommentThread({ comment: { content: { text: 'orphan' } } })).toBeUndefined()
    expect(normalizeCommentThread({})).toBeUndefined()
    expect(normalizeCommentThread({
      comment: { comment_id: 'a', reply_count: '1.2K' },
    })).toMatchObject({ id: 'a', text: '', replyCount: 1200 })
  })
})

describe('verified badges', () => {
  const lockup = (iconName?: string) => normalizeLockupVideo({
    content_id: 'abc',
    content_type: 'VIDEO',
    metadata: {
      title: { text: 'Related video' },
      image: { renderer_context: { command_context: { on_tap: { payload: { browseId: 'UC123' } } } } },
      metadata: {
        metadata_rows: [
          { metadata_parts: [{ text: { text: 'Channel' }, icon_name: iconName }] },
          { metadata_parts: [{ text: { text: '1.1M views' } }] },
        ],
      },
    },
  })

  it('reads a lockup channel\'s badge off the icon its name part carries', () => {
    expect(lockup('CHECK_CIRCLE_FILLED')?.channel).toMatchObject({ isVerified: true, isVerifiedArtist: undefined })
    expect(lockup('AUDIO_BADGE')?.channel).toMatchObject({ isVerified: undefined, isVerifiedArtist: true })
    expect(lockup()?.channel).toMatchObject({ isVerified: undefined, isVerifiedArtist: undefined })
  })

  const pageHeader = (imageName: string) => normalizeChannel({
    metadata: { external_id: 'UC123', title: 'Channel' },
    header: {
      content: {
        title: {
          text: {
            text: 'Channel',
            runs: [{
              text: 'Channel',
              attachment: { element: { type: { imageType: { image: { sources: [{ clientResource: { imageName } }] } } } } },
            }],
          },
        },
      },
    },
  })

  it('reads a page header\'s badge off its title attachment', () => {
    expect(pageHeader('CHECK_CIRCLE_FILLED')).toMatchObject({ isVerified: true, isVerifiedArtist: undefined })
    expect(pageHeader('AUDIO_BADGE')).toMatchObject({ isVerified: undefined, isVerifiedArtist: true })
  })

  it('carries the author badges of the watch owner and a search channel', () => {
    const memo = new Map<string, unknown[]>([
      ['VideoSecondaryInfo', [{ owner: { author: { id: 'UC123', name: 'Rick Astley', is_verified: false, is_verified_artist: true } } }]],
    ])
    expect(normalizeWatchMeta({ contents_memo: memo }, 'abc')?.channel).toMatchObject({ isVerified: undefined, isVerifiedArtist: true })
    expect(normalizeSearchChannel({ id: 'UC9', author: { id: 'UC9', name: 'BBC', is_verified: true } }))
      .toMatchObject({ isVerified: true, isVerifiedArtist: undefined })
  })
})

describe('the watch comment count', () => {
  it('falls back to the comments panel header, the only place a short carries it', () => {
    const meta = normalizeWatchMeta({
      contents_memo: new Map<string, unknown[]>([['VideoPrimaryInfo', [{ title: { text: 'A short' } }]]]),
      engagement_panels: [
        { panel_identifier: 'engagement-panel-structured-description', header: {} },
        { panel_identifier: 'engagement-panel-comments-section', header: { contextual_info: { text: '330' } } },
      ],
    }, 'short1')
    expect(meta?.commentCountText).toBe('330')
  })
})

describe('search topic cards', () => {
  const watchCard = (header: Record<string, unknown>) => Parser.parseItem({
    universalWatchCardRenderer: { header: { watchCardRichHeaderRenderer: header } },
  } as never)

  it('reads a channel header avatar, verified badge and channel flag off WatchCardRichHeader', () => {
    const card = watchCard({
      title: { simpleText: 'Marques Brownlee' },
      titleNavigationEndpoint: { browseEndpoint: { browseId: 'UCBJycsmduvYEL83R_U4JriQ' } },
      subtitle: { simpleText: '@mkbhd' },
      avatar: { thumbnails: [{ url: 'https://yt3.ggpht.com/mkbhd=s176-c-k-c0x00ffffff-no-rj', width: 40, height: 40 }] },
      titleBadge: { metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_VERIFIED', icon: { iconType: 'CHECK_CIRCLE_THICK' } } },
      style: 'WATCH_CARD_RICH_HEADER_RENDERER_STYLE_LEFT_AVATAR',
    })
    expect(normalizeSearchTopic(card)).toEqual({
      title: 'Marques Brownlee',
      subtitle: '@mkbhd',
      channelId: 'UCBJycsmduvYEL83R_U4JriQ',
      avatar: 'https://yt3.ggpht.com/mkbhd=s176-c-k-c0x00ffffff-no-rj',
      isChannel: true,
      isVerified: true,
      isVerifiedArtist: undefined,
      hero: undefined,
      videos: [],
    })
  })

  it('keeps a right-avatar topic card without marking it as a channel and normalizes protocol-relative avatars', () => {
    const league = watchCard({
      title: { simpleText: 'NBA' },
      titleNavigationEndpoint: { browseEndpoint: { browseId: 'UCWJ2lWNubArHWmf3FIHbfcQ' } },
      subtitle: { simpleText: 'League' },
      avatar: { thumbnails: [{ url: '//ssl.gstatic.com/onebox/media/sports/logos/nba.png', width: 40, height: 40 }] },
      style: 'WATCH_CARD_RICH_HEADER_RENDERER_STYLE_RIGHT_AVATAR',
    })
    expect(normalizeSearchTopic(league)).toEqual({
      title: 'NBA',
      subtitle: 'League',
      channelId: 'UCWJ2lWNubArHWmf3FIHbfcQ',
      avatar: 'https://ssl.gstatic.com/onebox/media/sports/logos/nba.png',
      isChannel: undefined,
      isVerified: undefined,
      isVerifiedArtist: undefined,
      hero: undefined,
      videos: [],
    })
  })
})

describe('video recommendation feedback tokens', () => {
  it('extracts Not interested and Don\'t recommend tokens from legacy MenuServiceItem entries', () => {
    const normalized = normalizeFeedVideo({
      video_id: 'v-feed',
      title: { text: 'Feed video' },
      menu: {
        items: [
          { icon_type: 'NOT_INTERESTED', text: { text: 'Not interested' }, endpoint: { payload: { feedbackToken: 'tok-ni' } } },
          { icon_type: 'REMOVE_CIRCLE', text: { text: "Don't recommend channel" }, endpoint: { payload: { feedbackToken: 'tok-dr' } } },
        ],
      },
    })
    expect(normalized?.notInterestedToken).toBe('tok-ni')
    expect(normalized?.dontRecommendToken).toBe('tok-dr')
  })

  it('extracts feedback tokens from LockupView sheet menu items', () => {
    const normalized = normalizeLockupVideo({
      content_id: 'v-lockup',
      content_type: 'VIDEO',
      metadata: {
        title: { text: 'Lockup video' },
        menu_button: {
          on_tap: {
            command: {
              inline_content: {
                content: {
                  items: [
                    {
                      title: { text: 'Not interested' },
                      leading_image: [{ client_resource: { image_name: 'NOT_INTERESTED' } }],
                      renderer_context: { command_context: { on_tap: { payload: { feedbackToken: 'lockup-ni' } } } },
                    },
                    {
                      title: { text: "Don't recommend channel" },
                      leading_image: { sources: [{ client_resource: { image_name: 'DO_NOT_DISTURB' } }] },
                      renderer_context: { command_context: { on_tap: { command: { feedback_token: 'lockup-dr' } } } },
                    },
                  ],
                },
              },
            },
          },
        },
      },
    })
    expect(normalized?.notInterestedToken).toBe('lockup-ni')
    expect(normalized?.dontRecommendToken).toBe('lockup-dr')
  })
})

describe('live chat banners and custom emojis', () => {
  it('normalizes pinned banners with header text and message content', () => {
    expect(normalizeLiveChatPinned({
      action_id: 'pin-1',
      header: { text: { text: 'Pinned by Streamer' } },
      contents: {
        id: 'msg-pin',
        message: { text: 'Read the rules', runs: [{ text: 'Read the rules' }] },
        author: { id: 'UCowner', name: 'Streamer' },
      },
    })).toEqual({
      id: 'pin-1',
      header: 'Pinned by Streamer',
      message: {
        id: 'msg-pin',
        author: { id: 'UCowner', name: 'Streamer', avatar: undefined, handle: undefined, isVerified: undefined },
        text: 'Read the rules',
        runs: [{ text: 'Read the rules', bold: undefined, url: undefined, videoId: undefined, startSeconds: undefined, browseId: undefined }],
        timestampText: undefined,
        isOwner: undefined,
        isModerator: undefined,
        isMember: undefined,
        purchaseAmountText: undefined,
        headerBackgroundColor: undefined,
        bodyBackgroundColor: undefined,
      },
    })
    expect(normalizeLiveChatPinned({
      action_id: 'redirect-1',
      banner_type: 'LIVE_CHAT_BANNER_TYPE_CROSS_CHANNEL_REDIRECT',
      contents: { id: 'r1', message: { text: 'Channel redirected' }, author: { id: 'UC1', name: 'Other' } },
    })).toBeUndefined()
    expect(normalizeLiveChatPinned({
      action_id: 'poll-1',
      contents: { id: 'poll-msg' },
    })).toBeUndefined()
    expect(normalizeLiveChatPinned({})).toBeUndefined()
  })

  it('extracts deduplicated custom emojis with shortcuts and image URLs', () => {
    expect(normalizeLiveChatEmojis([
      {
        emoji_id: 'e1',
        shortcuts: [':party:'],
        image: [{ url: 'https://yt3.ggpht.com/party.png', width: 48 }],
        is_custom_emoji: true,
      },
      {
        emoji_id: 'UCkszU2WH9gy1mb0dV-11UJg/yt',
        shortcuts: [':yt:'],
        image: [{ url: 'https://yt3.ggpht.com/yt.png', width: 48 }],
        is_custom_emoji: true,
      },
      {
        emoji_id: 'e1-dup',
        shortcuts: [':party:'],
        image: [{ url: 'https://yt3.ggpht.com/party2.png', width: 48 }],
        is_custom_emoji: true,
      },
      {
        emoji_id: 'e-std',
        shortcuts: [':smile:'],
        image: [{ url: 'https://yt3.ggpht.com/smile.png', width: 48 }],
        is_custom_emoji: false,
      },
      {
        emoji_id: 'e-no-img',
        shortcuts: [':empty:'],
        image: [],
        is_custom_emoji: true,
      },
    ])).toEqual([
      { id: 'e1', shortcut: ':party:', url: 'https://yt3.ggpht.com/party.png' },
      { id: 'UCkszU2WH9gy1mb0dV-11UJg/yt', shortcut: ':yt:', url: 'https://yt3.ggpht.com/yt.png', group: 'youtube' },
    ])
  })

  it('decodes percent-encoded UTF-8 channel handles from URLs while tolerating malformed sequences', () => {
    expect(handleFromUrl('https://www.youtube.com/@RTBFiXP%C3%A9')).toBe('@RTBFiXPé')
    expect(handleFromUrl('/@Pok%C3%A9monFR/shorts')).toBe('@PokémonFR')
    expect(handleFromUrl('/@bad%E0%A4%Ahandle')).toBe('@bad%E0%A4%Ahandle')
    expect(handleFromUrl(undefined)).toBeUndefined()
  })
})

describe('search correction and empty-search notices', () => {
  it('parses ShowingResultsFor, DidYouMean, and BackgroundPromo while ignoring ordinary video nodes', () => {
    expect(normalizeSearchCorrection([
      {
        type: 'ShowingResultsFor',
        showing_results_for: { text: 'Showing results for' },
        corrected_query: { text: 'minecraft' },
        search_instead_for: { text: 'Search instead for' },
        original_query: { text: 'mincraft' },
      },
      { video_id: 'v1', title: { text: 'Minecraft' } },
    ])).toEqual({
      kind: 'SHOWING_RESULTS_FOR',
      label: 'Showing results for',
      correctedQuery: 'minecraft',
      originalLabel: 'Search instead for',
      originalQuery: 'mincraft',
    })

    expect(normalizeSearchCorrection([
      {
        type: 'DidYouMean',
        text: 'Did you mean:',
        corrected_query: { text: 'minecraft' },
      },
    ])).toEqual({
      kind: 'DID_YOU_MEAN',
      label: 'Did you mean:',
      correctedQuery: 'minecraft',
    })

    expect(normalizeSearchCorrection([
      { video_id: 'v1', title: { text: 'Ordinary result' } },
    ])).toBeUndefined()

    const memo = new Map<string, unknown[]>([
      ['BackgroundPromo', [{
        type: 'BackgroundPromo',
        icon_type: 'EMPTY_SEARCH',
        title: { text: 'No results found' },
        body_text: { text: 'Try different keywords or remove search filters' },
      }]],
    ])
    expect(normalizeSearchEmptyNotice([], memo)).toEqual({
      title: 'No results found',
      body: 'Try different keywords or remove search filters',
    })
    expect(normalizeSearchEmptyNotice([{ video_id: 'v1' }])).toBeUndefined()
  })
})

describe('watch description AI summary and How this was made (APP-976)', () => {
  it('extracts YouTube-supplied AI summary and How this was made while ignoring chapter ExpandableMetadata', () => {
    const memo = new Map<string, unknown[]>([['VideoPrimaryInfo', [{ title: { text: 'Test' } }]]])
    const withSections = normalizeWatchMeta({
      contents_memo: memo,
      engagement_panels: [
        {
          panel_identifier: 'engagement-panel-structured-description',
          content: {
            items: [
              {
                type: 'ExpandableMetadata',
                header: { expanded_title: { text: 'In this video' } },
                expanded_content: { type: 'HorizontalCardList', cards: [] },
              },
              {
                type: 'ExpandableMetadata',
                header: {
                  collapsed_label: { text: 'Summary' },
                  collapsed_title: { text: 'Collapsed fallback summary.' },
                  expanded_title: { text: 'AI-generated video summary' },
                  expanded_subtitle: { text: 'AI can make mistakes, so double-check it.' },
                },
                expanded_content: {
                  type: 'VideoSummaryContentView',
                  paragraphs: [
                    { text: { text: 'First summary paragraph.' } },
                    { text: { text: 'Second summary paragraph.' } },
                  ],
                },
              },
              {
                type: 'HowThisWasMadeSectionView',
                body_header: { text: 'Auto-dubbed' },
                body_text: {
                  text: 'Audio tracks for some languages were automatically generated. Learn more',
                  runs: [
                    { text: 'Audio tracks for some languages were automatically generated. ' },
                    { text: 'Learn more', endpoint: { payload: { url: '//support.google.com/youtube/answer/15569972?hl=en' } } },
                  ],
                },
              },
            ],
          },
        },
      ],
    }, 'dgavC1xqb0s')

    expect(withSections?.summary).toEqual({
      title: 'AI-generated video summary',
      label: 'Summary',
      subtitle: 'AI can make mistakes, so double-check it.',
      paragraphs: ['First summary paragraph.', 'Second summary paragraph.'],
    })
    expect(withSections?.howThisWasMade).toEqual({
      title: 'How this was made',
      header: 'Auto-dubbed',
      body: 'Audio tracks for some languages were automatically generated. Learn more',
      bodyRuns: [
        { text: 'Audio tracks for some languages were automatically generated. ', bold: undefined, url: undefined, videoId: undefined, startSeconds: undefined, browseId: undefined },
        { text: 'Learn more', bold: undefined, url: 'https://support.google.com/youtube/answer/15569972?hl=en', videoId: undefined, startSeconds: undefined, browseId: undefined },
      ],
    })

    const chapterOnly = normalizeWatchMeta({
      contents_memo: memo,
      engagement_panels: [{
        content: {
          items: [{
            type: 'ExpandableMetadata',
            header: { expanded_title: { text: 'In this video' }, collapsed_title: { text: 'Chapter 1' } },
            expanded_content: { type: 'HorizontalCardList', cards: [] },
          }],
        },
      }],
    }, 'plain1')
    expect(chapterOnly?.summary).toBeUndefined()
    expect(chapterOnly?.howThisWasMade).toBeUndefined()
  })

  it('populates emojiUrl and emojiLabel on custom emoji runs while omitting them on standard Unicode runs and sanitizes URLs', () => {
    expect(normalizeRuns({
      runs: [
        { text: 'Wave ' },
        { text: '😀', emoji: { is_custom_emoji: false } },
        {
          text: ':hand-pink-waving:',
          emoji: {
            is_custom_emoji: true,
            shortcuts: [':hand-pink-waving:'],
            image: [{ url: '//yt3.ggpht.com/waving.png' }],
          },
        },
        {
          text: ':bad-xss:',
          emoji: {
            is_custom_emoji: true,
            shortcuts: [':bad-xss:'],
            image: [{ url: 'javascript:alert(1)' }],
          },
        },
        { text: 'Bad link', endpoint: { payload: { url: 'javascript:alert(1)' } } },
        { text: 'Out link', endpoint: { payload: { url: '/redirect?q=https%3A%2F%2Fexample.com%2Fdocs' } } },
      ],
    })).toEqual([
      { text: 'Wave ', bold: undefined, url: undefined, videoId: undefined, startSeconds: undefined, browseId: undefined },
      { text: '😀', bold: undefined, url: undefined, videoId: undefined, startSeconds: undefined, browseId: undefined },
      {
        text: ':hand-pink-waving:',
        emojiUrl: 'https://yt3.ggpht.com/waving.png',
        emojiLabel: ':hand-pink-waving:',
      },
      { text: ':bad-xss:', bold: undefined, url: undefined, videoId: undefined, startSeconds: undefined, browseId: undefined },
      { text: 'Bad link', bold: undefined, url: undefined, videoId: undefined, startSeconds: undefined, browseId: undefined },
      { text: 'Out link', bold: undefined, url: 'https://example.com/docs', videoId: undefined, startSeconds: undefined, browseId: undefined },
    ])
  })

  it('normalizes SPaccount_notifications and SPaccount_privacy raw Innertube browse payloads', () => {
    const actions: Record<string, { apiUrl: string, payload: Record<string, unknown> }> = {}
    let seq = 0
    const register = (id: string, action: { apiUrl: string, payload: Record<string, unknown> }) => {
      const token = `${id}#${++seq}`
      actions[token] = action
      return token
    }

    const notifications = normalizeAccountSettings({
      data: {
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
                          contents: [{
                            pageIntroductionRenderer: {
                              headerText: { runs: [{ text: 'Notifications' }] },
                              bodyText: { runs: [{ text: 'Choose when and how to be notified' }] },
                            },
                          }],
                        },
                      },
                      {
                        itemSectionRenderer: {
                          contents: [{
                            settingsOptionsRenderer: {
                              title: { runs: [{ text: 'General' }] },
                              options: [
                                {
                                  settingsSwitchRenderer: {
                                    title: { runs: [{ text: 'Subscriptions' }] },
                                    subtitle: { runs: [{ text: 'Notify me about activity from the channels I subscribe to' }] },
                                    enabled: true,
                                    enableServiceEndpoint: {
                                      commandMetadata: { webCommandMetadata: { apiUrl: '/youtubei/v1/account/set_setting' } },
                                      setSettingEndpoint: { settingItemId: 'sub_id', boolValue: true },
                                    },
                                    disableServiceEndpoint: {
                                      setSettingEndpoint: { settingItemId: 'sub_id', boolValue: false },
                                    },
                                  },
                                },
                                {
                                  settingBooleanRenderer: {
                                    itemId: 'rec_id',
                                    title: { simpleText: 'Recommended videos' },
                                    summary: { simpleText: 'Notify me of videos I might like' },
                                    enabled: false,
                                    disabled: true,
                                    enableServiceEndpoint: {
                                      setSettingEndpoint: { settingItemId: 'rec_id', boolValue: true },
                                    },
                                  },
                                },
                                {
                                  dropdownRenderer: {
                                    label: 'Email frequency',
                                    entries: [
                                      {
                                        dropdownItemRenderer: {
                                          label: { simpleText: 'Only occasional emails' },
                                          descriptionText: { simpleText: 'Important updates only' },
                                          isSelected: true,
                                          onSelectCommand: {
                                            commandMetadata: { webCommandMetadata: { apiUrl: '/youtubei/v1/account/set_setting' } },
                                            setSettingEndpoint: { settingItemId: 'email_freq', stringValue: 'occasional' },
                                          },
                                        },
                                      },
                                      {
                                        dropdownItemRenderer: {
                                          label: { simpleText: 'Every update' },
                                          isSelected: false,
                                          onSelectCommand: {
                                            setSettingEndpoint: { settingItemId: 'email_freq', stringValue: 'all' },
                                          },
                                        },
                                      },
                                    ],
                                  },
                                },
                              ],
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
      },
    }, 'NOTIFICATIONS', register)

    expect(notifications.kind).toBe('NOTIFICATIONS')
    expect(notifications.title).toBe('Notifications')
    expect(notifications.description).toBe('Choose when and how to be notified')
    expect(notifications.sections).toHaveLength(1)
    expect(notifications.sections[0]?.title).toBe('General')
    expect(notifications.sections[0]?.items).toHaveLength(3)

    const [subItem, recItem, dropdownItem] = notifications.sections[0]!.items
    expect(subItem).toMatchObject({
      kind: 'TOGGLE',
      title: 'Subscriptions',
      description: 'Notify me about activity from the channels I subscribe to',
      enabled: true,
    })
    expect(actions[subItem!.disableToken!]).toEqual({
      apiUrl: 'account/set_setting',
      payload: { settingItemId: 'sub_id', boolValue: false },
    })

    expect(recItem).toMatchObject({
      id: 'rec_id',
      kind: 'TOGGLE',
      title: 'Recommended videos',
      enabled: false,
      disabled: true,
    })

    expect(dropdownItem?.kind).toBe('DROPDOWN')
    expect(dropdownItem?.options?.map(option => ({
      label: option.label,
      description: option.description,
      selected: option.selected,
    }))).toEqual([
      { label: 'Only occasional emails', description: 'Important updates only', selected: true },
      { label: 'Every update', selected: false },
    ])
    expect(actions[dropdownItem!.options![1]!.actionToken!]).toEqual({
      apiUrl: 'account/set_setting',
      payload: { settingItemId: 'email_freq', stringValue: 'all' },
    })

    const privacy = normalizeAccountSettings({
      data: {
        contents: {
          twoColumnBrowseResultsRenderer: {
            tabs: [{
              tabRenderer: {
                selected: true,
                content: {
                  sectionListRenderer: {
                    contents: [{
                      itemSectionRenderer: {
                        contents: [{
                          settingCategoryCollectionRenderer: {
                            title: { runs: [{ text: 'Playlists and subscriptions' }] },
                            items: [
                              {
                                settingsCheckboxRenderer: {
                                  id: 'priv_subs',
                                  title: { runs: [{ text: 'Keep all my subscriptions private' }] },
                                  helpText: { runs: [{ text: 'Your subscriptions will not be visible to others' }] },
                                  enabled: true,
                                  enableServiceEndpoint: {
                                    setSettingEndpoint: { settingItemId: 'priv_subs', boolValue: true },
                                  },
                                  disableServiceEndpoint: {
                                    setSettingEndpoint: { settingItemId: 'priv_subs', boolValue: false },
                                  },
                                },
                              },
                              {
                                settingSingleOptionMenuRenderer: {
                                  title: { runs: [{ text: 'Saved playlists' }] },
                                  items: [
                                    {
                                      settingMenuItemRenderer: {
                                        name: 'Private',
                                        selected: true,
                                        serviceEndpoint: {
                                          setSettingEndpoint: { settingItemId: 'priv_pl', stringValue: 'private' },
                                        },
                                      },
                                    },
                                    {
                                      settingMenuItemRenderer: {
                                        name: 'Public',
                                        selected: false,
                                        serviceEndpoint: {
                                          setSettingEndpoint: { settingItemId: 'priv_pl', stringValue: 'public' },
                                        },
                                      },
                                    },
                                  ],
                                },
                              },
                            ],
                          },
                        }],
                      },
                    }],
                  },
                },
              },
            }],
          },
        },
      },
    }, 'PRIVACY', register)

    expect(privacy.kind).toBe('PRIVACY')
    expect(privacy.sections).toHaveLength(1)
    expect(privacy.sections[0]?.items[0]).toMatchObject({
      id: 'priv_subs',
      kind: 'TOGGLE',
      title: 'Keep all my subscriptions private',
      enabled: true,
    })
    expect(privacy.sections[0]?.items[1]).toMatchObject({
      kind: 'DROPDOWN',
      title: 'Saved playlists',
    })
    expect(actions[privacy.sections[0]!.items[1]!.options![1]!.actionToken!]).toEqual({
      apiUrl: 'account/set_setting',
      payload: { settingItemId: 'priv_pl', stringValue: 'public' },
    })
  })
})

