import { describe, expect, it } from 'vite-plus/test'

import { Parser } from 'youtubei.js'

import { normalizeChannelShelf } from '../../../../src/sources/youtube/normalize'

/* Rows of a channel's Home as youtube.com sent them signed out on 2026-12-25, cut to the fields that are read. */

const row = (items: object[], extra: object = {}) => normalizeChannelShelf(Parser.parseItem({
  shelfRenderer: { title: { runs: [{ text: 'A row' }] }, content: { horizontalListRenderer: { items } }, ...extra },
} as never))

const lockup = (kind: string, id: string, title: string, rows: object[][]) => ({ lockupViewModel: {
  contentType: `LOCKUP_CONTENT_TYPE_${kind}`,
  contentId: id,
  metadata: { lockupMetadataViewModel: {
    title: { content: title },
    metadata: { contentMetadataViewModel: { metadataRows: rows.map(metadataParts => ({ metadataParts })) } },
  } },
} })

const short = (id: string, title: string) => ({ shortsLockupViewModel: {
  entityId: `shorts-shelf-item-${id}`,
  onTap: { innertubeCommand: { reelWatchEndpoint: { videoId: id, sequenceParams: `after-${id}` } } },
  overlayMetadata: { primaryText: { content: title } },
} })

const own = (id: string, title: string) => lockup('VIDEO', id, title, [[{ text: { content: '94K' } }, { text: { content: '18h ago' } }]])

describe('a row that mixes videos and Shorts', () => {
  it('keeps the Shorts among the videos, each in its place', () => {
    const mixed = row([short('B4htzGNMqNA', 'Tensions'), own('39n5BNubF8k', 'Ceasefire'), short('rBKDLJfKvGk', 'Eerie music')])
    expect(mixed?.videos).toMatchObject([
      { id: 'B4htzGNMqNA', isShort: true },
      { id: '39n5BNubF8k', viewCount: '94K', publishedText: '18h ago' },
      { id: 'rBKDLJfKvGk', isShort: true },
    ])
    expect(mixed?.shorts).toMatchObject([
      { id: 'B4htzGNMqNA', shortsSequence: 'after-B4htzGNMqNA' },
      { id: 'rBKDLJfKvGk', shortsSequence: 'after-rBKDLJfKvGk' },
    ])
  })

  it('leaves a row of one kind as it was', () => {
    expect(row([short('B4htzGNMqNA', 'Tensions'), short('rBKDLJfKvGk', 'Eerie music')]))
      .toMatchObject({ videos: [], shorts: [{ id: 'B4htzGNMqNA' }, { id: 'rBKDLJfKvGk' }] })
    expect(row([own('39n5BNubF8k', 'Ceasefire')])).toMatchObject({ videos: [{ id: '39n5BNubF8k' }], shorts: [] })
  })
})
