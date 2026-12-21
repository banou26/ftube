import type { VideoCardData } from '../../../src/components/video-card'

import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'

import { ShortsTile } from '../../../src/components/shorts-tile'
import { VideoCard } from '../../../src/components/video-card'

const video = (name: string, isShort = false): VideoCardData => ({
  id: name,
  title: name,
  isShort,
  thumbnail: `/still-${name}-720.png`,
  thumbnailSrcset: `/still-${name}-360.png 360w, /still-${name}-720.png 720w`,
})

/** Real cards in slots of set widths, each still offered 360 and 720 px wide. */
export const mountThumbnailSizeHarness = () => {
  const host = document.createElement('div')
  host.id = 'thumbnail-size-harness'
  host.style.cssText = 'position: fixed; inset: 0; z-index: 10000; overflow: auto; background: var(--bg-base)'
  document.body.append(host)
  const client = new Client({
    url: '/thumbnail-size-harness',
    exchanges: [fetchExchange],
    fetch: async () => new Response(JSON.stringify({ data: null }), { headers: { 'content-type': 'application/json' } }),
    preferGetMethod: false,
  })
  render(
    <Provider value={client}>
      <div style={{ width: 206 }}><VideoCard video={video('shelf')} variant='shelf' /></div>
      <div style={{ width: 420 }}><VideoCard video={video('grid')} /></div>
      <div style={{ width: 900 }}><VideoCard video={video('list-short', true)} layout='list' /></div>
      <div style={{ width: 167 }}><ShortsTile short={video('tile', true)} /></div>
    </Provider>,
    host,
  )
}
