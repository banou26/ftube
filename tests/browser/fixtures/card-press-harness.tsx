import type { VideoCardData } from '../../../src/components/video-card'

import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'

import { ShortsTile } from '../../../src/components/shorts-tile'
import { VideoCard } from '../../../src/components/video-card'
import { VideoCardCompact } from '../../../src/components/video-card-compact'

const LONG = 'A title that goes on for so long that no card has the room for all of its words, and so ends in three dots'

const card = (id: string, data: Partial<VideoCardData> = {}): VideoCardData => ({
  id, title: 'Short', viewCount: '40K views', publishedText: '7 hours ago', channel: { id: `UC-${id}`, name: 'Maker', isVerified: true }, ...data,
})

/** One card of every kind that names a video beside or under its picture. */
export const mountCardPressHarness = () => {
  document.getElementById('app')!.hidden = true
  const host = document.createElement('div')
  host.setAttribute('data-card-press-harness', '')
  host.style.cssText = 'padding: 24px; display: grid; grid-template-columns: repeat(4, 260px); gap: 32px'
  document.body.append(host)
  const client = new Client({
    url: '/card-press-harness',
    exchanges: [fetchExchange],
    fetch: async () => new Response(JSON.stringify({ data: null }), { headers: { 'content-type': 'application/json' } }),
    preferGetMethod: false,
  })
  render(
    <Provider value={client}>
      <VideoCard video={card('gridshort01')} />
      <VideoCard video={card('gridlong001', { title: LONG })} />
      <VideoCard video={card('gridnames01', {
        byline: [{ text: 'Alpha' }, { text: ' and ' }, { text: 'Beta' }], collaborators: [{ id: 'UC-alpha', name: 'Alpha' }, { id: 'UC-beta', name: 'Beta' }],
      })} />
      <VideoCard video={card('shelfcard01')} variant='shelf' />
      <VideoCardCompact video={card('compactslim', { title: 'Two lines of title' })} />
      <div style={{ gridColumn: 'span 2' }}><VideoCardCompact video={card('compact0001')} /></div>
      <div style={{ gridColumn: 'span 2' }}><VideoCardCompact video={card('compactlong', { title: LONG })} /></div>
      <ShortsTile short={card('shortstile1', { channel: { id: 'UC-shorts', name: 'Maker with a long name' } })} browse />
      <ShortsTile short={card('shortslong1', { title: LONG })} />
      <div style={{ gridColumn: '1 / -1' }}>
        <VideoCard video={card('listcard001', { description: 'What it is about.' })} layout='list' showDescription />
      </div>
    </Provider>,
    host,
  )
}
