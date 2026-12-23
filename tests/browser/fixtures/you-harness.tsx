import { render } from 'preact'
import { Client, fetchExchange, Provider } from 'urql'
import { Route, Switch, useSearch } from 'wouter'

import { LIKED_VIDEOS_ID, WATCH_LATER_ID } from '../../../src/components/playlist'
import { noteAccount } from '../../../src/engine/signed-in'
import YouPage from '../../../src/routes/feed-you'

const video = { id: 'video-0', title: 'Video 0', channel: { id: 'channel-0', name: 'Channel 0' } }

type MountYouOptions = {
  signedIn?: boolean
  watchLater?: boolean
  playlists?: boolean
  routed?: boolean
}

const buildAnswer = (options: MountYouOptions) => (operationName: string, variables?: { id?: string }) => {
  if (operationName === 'Session') return { session: { signedIn: options.signedIn ?? true, name: 'Viewer', avatar: null, handle: null, accounts: [] } }
  if (operationName === 'YouHistory') return { history: { sections: [{ items: [video] }] } }
  if (operationName === 'YouPlaylists') {
    return {
      playlists: {
        items: options.playlists
          ? [{ id: 'PL-demo-1', title: 'Saved Demo', thumbnail: null, videoCountText: '3 videos', channel: { id: 'channel-0', name: 'Channel 0' } }]
          : [],
      },
    }
  }
  if (operationName === 'YouPlaylist') {
    const hasWatchLater = options.watchLater === true && variables?.id === WATCH_LATER_ID
    const hasLiked = variables?.id === LIKED_VIDEOS_ID
    return { playlist: { playlist: { id: variables?.id }, items: hasWatchLater || hasLiked ? [{ video }] : [] } }
  }
  return null
}

const PlaylistDestination = () => {
  const list = new URLSearchParams(useSearch()).get('list')
  const heading = list === WATCH_LATER_ID ? 'Watch later' : list === LIKED_VIDEOS_ID ? 'Liked videos' : 'Playlist'
  return <main data-you-destination={list ?? 'playlist'}><h1>{heading}</h1></main>
}

// served by the dev server and imported from a spec, to render the signed-in You page against fixed answers: a liked video, nothing in Watch later by default
export const mountYou = (options: MountYouOptions = {}) => {
  const answer = buildAnswer(options)
  const fetchAnswer = async (_url: RequestInfo | URL, init?: RequestInit) => {
    const { operationName, variables } = JSON.parse(init?.body as string) as { operationName: string, variables?: { id?: string } }
    return new Response(JSON.stringify({ data: answer(operationName, variables) }), { headers: { 'content-type': 'application/json' } })
  }

  noteAccount(options.signedIn ?? true)
  document.querySelectorAll('[data-you-harness]').forEach(el => el.remove())
  if (options.routed) {
    const app = document.getElementById('app')
    if (app) {
      render(null, app)
      app.hidden = true
    }
    history.replaceState(null, '', '/feed/you')
    document.documentElement.dataset.engine = 'ready'
  }

  const host = document.createElement('div')
  host.setAttribute('data-you-harness', '')
  document.body.append(host)
  const client = new Client({ url: '/you-harness', exchanges: [fetchExchange], fetch: fetchAnswer, preferGetMethod: false })
  render(
    <Provider value={client}>
      {options.routed
        ? (
          <Switch>
            <Route path='/feed/you' component={YouPage} />
            <Route path='/feed/history'>{() => <main data-you-destination='history'><h1>History</h1></main>}</Route>
            <Route path='/feed/playlists'>{() => <main data-you-destination='playlists'><h1>Playlists</h1></main>}</Route>
            <Route path='/playlist' component={PlaylistDestination} />
          </Switch>
          )
        : <YouPage />}
    </Provider>,
    host,
  )
}
