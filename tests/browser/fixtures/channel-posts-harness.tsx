import { render } from 'preact'
import { cacheExchange, Client, fetchExchange, Provider } from 'urql'

import { ChannelPage } from '../../../src/routes/channel'

const creator = { id: 'UCposts', name: 'Post author', isVerified: true }
const image = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/%3E'
const post = (id: string, publishedText: string, voteCountText: string) => ({
  id, author: creator, text: id, publishedText, voteCountText, likeStatus: 'INDIFFERENT',
  actionsToken: id, commentCountText: '12',
})
const poll = {
  ...post('poll', '1 hour ago', '16'),
  isCreator: true,
  isMembersOnly: true,
  text: 'A long question for the audience. '.repeat(18),
  poll: { choices: [{ text: 'First choice', votePercentage: '64%' }, { text: 'Other choice', votePercentage: '36%' }] },
}
const pictures = { ...post('gallery', '2 days ago', '1.2K'), attachedImages: [image, image] }
const video = {
  ...post('clip', '3 days ago', '850'),
  attachedVideo: { id: 'watchme', title: 'A short video', thumbnail: image, channel: creator, durationSeconds: 85 },
}

export const mountChannelPosts = (mode: 'slow' | 'retry' | 'empty' | 'ready') => {
  document.documentElement.dataset.engine = 'ready'
  document.getElementById('app')!.hidden = true
  const host = document.createElement('div')
  host.setAttribute('data-posts-test', '')
  document.body.append(host)
  const cursors: string[] = []
  const client = new Client({
    url: '/posts-test',
    exchanges: [cacheExchange, fetchExchange],
    preferGetMethod: false,
    fetch: async (_url, init) => {
      const { operationName, variables } = JSON.parse(init?.body as string) as {
        operationName: string
        variables: Record<string, string>
      }
      const answer = (data: unknown, errors?: { message: string }[]) => new Response(JSON.stringify({ data, errors }), {
        headers: { 'content-type': 'application/json' },
      })
      if (operationName === 'Session') return answer({ session: { signedIn: true, accounts: [] } })
      if (operationName === 'ChannelView') {
        const other = variables.id !== creator.id
        return answer({
          channel: {
            channel: other ? { id: 'UCother', name: 'Other channel' } : creator,
            tab: 'COMMUNITY', availableTabs: ['VIDEOS', 'COMMUNITY'], sortOptions: [], filterOptions: [],
            videos: { items: [], playlists: [] },
            posts: {
              items: other ? [post('other', '1 day ago', '42')] : mode === 'empty' ? [] : [poll, pictures, video],
              cursor: !other && (mode === 'slow' || mode === 'retry') ? 'second' : null,
            },
          },
        })
      }
      if (operationName === 'CommunityPosts') {
        const cursor = variables.cursor!
        cursors.push(cursor)
        host.dataset.cursors = cursors.join(',')
        if (mode === 'slow') {
          await new Promise<void>(resolve => { host.addEventListener('release', () => resolve(), { once: true }) })
          host.dataset.released = cursor
        }
        if (mode === 'retry' && cursors.length === 1) return answer(null, [{ message: 'Page unavailable' }])
        const popular = post('hit', '1 week ago', '2.4K')
        return answer({
          communityPosts: cursor === 'second'
            ? { items: [video, popular], cursor: mode === 'slow' ? 'third' : null }
            : { items: [popular, post('archive', '4 years ago', '6')], cursor: null },
        })
      }
      if (operationName === 'RatePost') {
        host.dataset.rate = variables.actionsToken
        return answer({ ratePost: { id: variables.actionsToken, likeStatus: variables.status } })
      }
      return answer(null)
    },
  })
  const show = (id: string) => {
    render(<Provider value={client}><ChannelPage id={id} base={`/channel/${id}`} tab='COMMUNITY' /></Provider>, host)
  }
  host.addEventListener('switch', () => show('UCother'))
  show(creator.id)
}
