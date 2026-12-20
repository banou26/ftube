import { render } from 'preact'
import { cacheExchange, Client, fetchExchange, Provider } from 'urql'

import { Header } from '../../../src/components/header'
import { RewindButton } from '../../../src/components/rewind-button'
import HistoryFeedPage, { ImportedHistoryView } from '../../../src/routes/feed-history'

const studio = { id: 'UCyear', name: 'Yearly workshop' }
const studioTwo = { id: 'UCfilm', name: 'Film lab' }
const video = (id: string, channel = studio) => ({
  id, title: 'Private fixture ' + id, channel, durationSeconds: 3600, progressPercent: 76, publishedText: '5 years ago',
})
const first = video('rewind-a')
const second = video('rewind-b')
const short = { ...video('rewind-c', studioTwo), isShort: true }
const hidden = video('rewind-hidden', { id: 'UChidden', name: 'Hidden studio' })

export const mountRewind = (mode: 'account' | 'header' | 'history' | 'switch' | 'import' | 'guest' | 'retry') => {
  document.documentElement.dataset.engine = 'ready'
  document.getElementById('app')!.hidden = true
  const host = document.createElement('div')
  host.setAttribute('data-rewind-test', '')
  document.body.append(host)
  const reads: string[] = []
  let cleared = false
  const client = (account: string) => new Client({
    url: '/synthetic-rewind',
    exchanges: [cacheExchange, fetchExchange],
    preferGetMethod: false,
    fetch: async (_url, init) => {
      const { operationName, variables } = JSON.parse(init?.body as string) as {
        operationName: string
        variables: { cursor?: string }
      }
      const answer = (data: unknown) => Response.json({ data })
      if (operationName === 'Session') {
        return answer({
          session: { signedIn: mode !== 'import' && mode !== 'guest', accounts: [{ authUser: account, selected: true }] },
        })
      }
      if (operationName === 'UnseenNotificationCount') return answer({ unseenNotificationCount: 0 })
      if (operationName === 'ClearHistory' && mode === 'history') {
        cleared = true
        return answer({ clearHistory: true })
      }
      if (operationName !== 'WatchHistory') {
        host.dataset.unexpected = operationName
        return answer(null)
      }
      reads.push(variables.cursor ?? 'first')
      host.dataset.reads = reads.join(',')
      if (mode === 'switch' && account === '0') {
        await new Promise<void>(resolve => { host.addEventListener('release', () => resolve(), { once: true }) })
        host.dataset.released = 'yes'
      }
      if (account === '1') return answer({
        history: { sections: [{ title: 'Today', items: [video('other', { id: 'UCother', name: 'Other studio' })] }] },
      })
      if (variables.cursor) {
        if (mode === 'retry' && reads.length === 2) return Response.json({ errors: [{ message: 'History unavailable' }] })
        return answer({
          history: { sections: [{ title: 'Dec 30, 2024', items: [first, video('earlier', studioTwo)] }] },
        })
      }
      return answer({
        history: {
          sections: cleared ? [] : [
            { title: 'Today', items: [first, first, second, short, hidden] },
            { title: 'Dec 31, 2024', items: [first] },
            { items: [video('no-day')] },
          ],
          cursor: mode === 'history' ? null : 'older',
          isPaused: true,
        },
      })
    },
  })
  const display = (account: string) => {
    render(
      <Provider value={client(account)}>
        {mode === 'history'
          ? <HistoryFeedPage />
          : mode === 'import'
            ? <ImportedHistoryView partial entries={[
                { ...first, watchedOn: '2024-01-01' },
                { ...short, watchedOn: '2024-12-31' },
                { ...hidden, watchedOn: '2024-02-14' },
              ]} />
            : mode === 'account' || mode === 'switch' || mode === 'retry'
              ? <RewindButton key={account} source={{ kind: 'account' }} />
              : <Header />}
      </Provider>,
      host,
    )
  }
  host.addEventListener('switch', () => display('1'))
  display('0')
}
