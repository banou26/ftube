import { render } from 'preact'
import { cacheExchange, Client, fetchExchange, Provider } from 'urql'

import { CreatorLink } from '../../../src/components/creator-link'
import { Guide } from '../../../src/components/guide'

/** A long signed-in rail and repeated channel bylines sharing one query cache. */
export const mountCreatorLinks = (rail: boolean) => {
  document.documentElement.dataset.engine = 'ready'
  document.getElementById('app')!.hidden = true
  const host = document.createElement('div')
  host.setAttribute('data-creator-harness', '')
  document.body.append(host)
  const featured = { id: 'UCfirst', name: 'A live channel', isLive: true, liveVideoId: 'live123' }
  const requests: string[] = []
  const response = (data: unknown) => new Response(JSON.stringify({ data }), { headers: { 'content-type': 'application/json' } })
  const client = new Client({
    url: '/creator-harness',
    exchanges: [cacheExchange, fetchExchange],
    preferGetMethod: false,
    fetch: async (_url, init) => {
      const { operationName, variables } = JSON.parse(init?.body as string) as { operationName: string, variables: { id: string } }
      if (operationName === 'Session') return response({ session: { signedIn: true, name: 'Viewer', accounts: [] } })
      if (operationName === 'GuideSubscriptions') return response({
        subscribedChannels: [featured, ...Array.from({ length: 1100 }, (_, i) => ({ id: `UC${i}`, name: `Channel ${i}` }))],
      })
      if (operationName !== 'CommentProfileCard') return response(null)
      const { id } = variables
      requests.push(id)
      host.dataset.lookups = requests.join(',')
      if (id === 'UCslow') await new Promise<void>(resolve => { host.addEventListener('answer', () => resolve(), { once: true }) })
      if (id === 'UCmissing') return response({ channel: null, channelAbout: null })
      return response({
        channel: {
          channel: {
            id, name: id === featured.id ? 'A live channel' : 'Earlier creator',
            handle: 'creator', subscriberCountText: '32 subscribers', videoCountText: '5 videos',
            isSubscribed: true, isVerified: true,
          },
          videos: { items: [{ id: 'v1', title: 'Latest upload', durationSeconds: 42 }] },
        },
        channelAbout: { joinedDateText: 'Joined May 2, 2017' },
      })
    },
  })
  render(
    <Provider value={client}>
      {rail && <Guide variant='expanded' />}
      <div style={{ padding: '2rem', marginLeft: rail ? '32rem' : 0, display: 'grid', gap: '1rem', justifyItems: 'start' }}>
        <CreatorLink channel={featured}>Creator byline</CreatorLink>
        <CreatorLink channel={{ id: 'UCslow', name: 'Slow creator' }}>Slow creator</CreatorLink>
        <CreatorLink channel={{ id: 'UCmissing', name: 'Known name' }}>Known name</CreatorLink>
      </div>
    </Provider>,
    host,
  )
}
