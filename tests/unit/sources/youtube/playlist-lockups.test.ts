import { describe, expect, it } from 'vite-plus/test'

import { Parser, YT } from 'youtubei.js/web'

import type { YoutubeClient } from '../../../../src/sources/youtube'

import { createYoutubeSource } from '../../../../src/sources/youtube'
import { normalizePlaylistLockup, normalizePlaylistLockupItem } from '../../../../src/sources/youtube/normalize'
import pages from '../../fixtures/playlist-lockups.json'

// "Popular Music Videos" read signed out on 2026-11-01, cut to its first two rows and the first row of the page after
// row 100: every row is a lockupViewModel, and the rest of the list hangs off a continuationItemViewModel
const PLAYLIST = 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI'

const parsedClient = (first: unknown = pages.first) => {
  const sent: unknown[] = []
  const actions = {
    session: { logged_in: false },
    execute: async (path: string, args: Record<string, unknown>) => {
      sent.push({ path, continuation: args.continuation })
      return Parser.parseResponse(pages.next as never)
    },
  }
  const client = {
    session: actions.session,
    actions,
    getPlaylist: async () => new YT.Playlist(actions as never, { data: first } as never),
  } as unknown as YoutubeClient
  return { client, sent }
}

const rowsOf = (list: { video: { id: string, title: string }, index?: number, setVideoId?: string }[]) =>
  list.map(({ video, index, setVideoId }) => ({ id: video.id, title: video.title, index, setVideoId }))

describe('a playlist served as lockup rows', () => {
  it('lists its rows', async () => {
    const { client } = parsedClient()
    const source = createYoutubeSource({ fetch: globalThis.fetch, createClient: async () => client })
    const page = await source.playlist(PLAYLIST)
    expect(rowsOf(page.items)).toEqual([
      { id: 'fOT0BUpITw8', title: 'BELLAKEO (Video Oficial) - Peso Pluma, Anitta', index: 1, setVideoId: undefined },
      { id: 'NFvDHYMzj9U', title: 'Arcángel - FN8 ( Video Lyric )', index: 2, setVideoId: undefined },
    ])
    expect(page.playlist).toMatchObject({ id: PLAYLIST, title: 'Popular Music Videos' })
  })

  it('pages past the first hundred rows through its continuation', async () => {
    const { client, sent } = parsedClient()
    const source = createYoutubeSource({ fetch: globalThis.fetch, createClient: async () => client })
    const first = await source.playlist(PLAYLIST)
    expect(first.cursor).toBeTruthy()
    const next = await source.playlist(PLAYLIST, first.cursor)
    // the rows' own continuation, not the one after the list that the section list carries
    expect(sent).toEqual([{ path: 'browse', continuation: expect.stringMatching(/^4qmFsgKBARIk/) }])
    expect(rowsOf(next.items)).toEqual([{
      id: '1STyaZA7-BY',
      title: 'Andrea Bocelli, Matteo Bocelli - Holy Night / Cantique de Noël (The Chosen Performance)',
      index: 101,
      setVideoId: undefined,
    }])
    expect(next.cursor).toBeUndefined()
  })
})

describe('the head of a playlist', () => {
  const headOf = async (first: unknown) => {
    const source = createYoutubeSource({ fetch: globalThis.fetch, createClient: async () => parsedClient(first).client })
    return (await source.playlist(PLAYLIST)).playlist
  }

  // OLAK5uy_nStXMoMOJZQKZVvrkUoGZYfCPWlT7kwgk read signed out on 2026-12-25: an album's sidebar names no owner
  it('has the line that says whose album it is', async () => {
    const { sidebar } = pages.first
    const album = {
      ...pages.first,
      header: {
        playlistHeaderRenderer: {
          title: { simpleText: 'DEADLINE' },
          subtitle: { simpleText: 'BLACKPINK • Album' },
          stats: [{ runs: [{ text: '5' }, { text: ' videos' }] }, { simpleText: '2,905,847 views' }],
          briefStats: [{ runs: [{ text: '5' }, { text: ' videos' }] }],
          shareData: { canShare: true },
          isEditable: false,
          editableDetails: { canDelete: false },
        },
      },
      sidebar: { playlistSidebarRenderer: { items: sidebar.playlistSidebarRenderer.items.slice(0, 1) } },
    }
    expect(await headOf(album)).toMatchObject({ bylineText: 'BLACKPINK • Album', channel: undefined })
    const playlist = await headOf(pages.first)
    expect(playlist.channel?.name).toBeTruthy()
    expect(playlist.bylineText).toBeUndefined()
  })

  // the notice over PLk1Sqn_f33KsmhzLeXk_qpWGgp_naQHkL, read signed out on 2026-12-25
  it('has YouTube\'s sentence on the videos it hides', async () => {
    const notice = (text: string) => ({ ...pages.first, alerts: [{ alertWithButtonRenderer: { type: 'INFO', text: { simpleText: text } } }] })
    expect((await headOf(notice('28 unavailable videos are hidden'))).hiddenVideosText).toBe('28 unavailable videos are hidden')
    expect((await headOf(notice('Another notice'))).hiddenVideosText).toBeUndefined()
    expect((await headOf(pages.first)).hiddenVideosText).toBeUndefined()
  })
})

// the third row of PLFpGk3uRTlkc, read signed out on 2026-12-25 and cut to what its card shows
const station = (contentId: string) => Parser.parseItem({
  lockupViewModel: {
    contentId,
    contentType: 'LOCKUP_CONTENT_TYPE_STATION',
    contentImage: {
      collectionThumbnailViewModel: {
        primaryThumbnail: {
          thumbnailViewModel: {
            image: { sources: [{ url: 'https://i.ytimg.com/vi/c0Y4PqvDvqc/hqdefault.jpg', width: 336, height: 188 }] },
            overlays: [{
              thumbnailBottomOverlayViewModel: {
                badges: [{ thumbnailBadgeViewModel: { text: 'STATION', badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE' } }],
              },
            }],
          },
        },
      },
    },
    metadata: {
      lockupMetadataViewModel: {
        title: { content: 'Taylor Swift - The Life of a Showgirl: The Encore STATION' },
        metadata: {
          contentMetadataViewModel: {
            metadataRows: [
              {
                metadataParts: [{
                  text: {
                    content: 'Taylor Swift',
                    commandRuns: [{
                      startIndex: 0,
                      length: 12,
                      onTap: { innertubeCommand: { browseEndpoint: { browseId: 'UCqECaJ8Gagnn7YCbPEzWH6g' } } },
                    }],
                  },
                }],
              },
              { metadataParts: [{ text: { content: '77 watching' } }] },
            ],
            delimiter: ' ',
          },
        },
      },
    },
    rendererContext: {
      commandContext: { onTap: { innertubeCommand: { watchEndpoint: { videoId: 'c0Y4PqvDvqc', playlistId: 'PLFpGk3uRTlkc', index: 2 } } } },
    },
  },
} as never)

describe('a stream that runs round the clock', () => {
  it('is a live video in its playlist', () => {
    const row = station('c0Y4PqvDvqc')
    expect(normalizePlaylistLockupItem(row, 'PLFpGk3uRTlkc')).toMatchObject({
      index: 3,
      video: {
        id: 'c0Y4PqvDvqc',
        title: 'Taylor Swift - The Life of a Showgirl: The Encore STATION',
        isLive: true,
        viewCount: '77 watching',
        channel: { id: 'UCqECaJ8Gagnn7YCbPEzWH6g', name: 'Taylor Swift' },
      },
    })
    expect(normalizePlaylistLockup(row)).toBeUndefined()
  })

  it('is no station of songs, whose id is a playlist\'s', () => {
    const songs = station('RDCLAK5uy_k5n4srrEB1wgvIjPNTXS9G1ufE9WQxhnA')
    expect(normalizePlaylistLockupItem(songs, PLAYLIST)).toBeUndefined()
    expect(normalizePlaylistLockup(songs)).toMatchObject({ id: 'RDCLAK5uy_k5n4srrEB1wgvIjPNTXS9G1ufE9WQxhnA' })
  })
})

describe('a lockup row\'s slot id', () => {
  type MenuRow = { metadata: { menu_button: { on_tap: { command: { inline_content: { content: { items: unknown[] } } } } } } }

  const row = (payload: unknown) => {
    const page = new YT.Playlist({} as never, { data: structuredClone(pages.first) } as never)
    const lockup = page.memo.get('LockupView')?.[0] as unknown as MenuRow
    lockup.metadata.menu_button.on_tap.command.inline_content.content.items.push({
      renderer_context: { command_context: { on_tap: { payload } } },
    })
    return lockup
  }

  it('is read off the row\'s remove action for this playlist', () => {
    const remove = { playlistId: PLAYLIST, actions: [{ action: 'ACTION_REMOVE_VIDEO', setVideoId: 'SLOT' }] }
    expect(normalizePlaylistLockupItem(row(remove), PLAYLIST)?.setVideoId).toBe('SLOT')
  })

  it('stays unset when the action edits another playlist, so the row offers no Remove', () => {
    const remove = { playlistId: 'WL', actions: [{ action: 'ACTION_REMOVE_VIDEO', setVideoId: 'SLOT' }] }
    expect(normalizePlaylistLockupItem(row(remove), PLAYLIST)?.setVideoId).toBeUndefined()
  })
})
