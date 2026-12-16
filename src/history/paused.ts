import { useQuery } from 'urql'

import { gql } from '../generated'

const HISTORY_PAUSE_QUERY = gql(`
  query HistoryPause {
    history { isPaused }
  }
`)

/** Read only the pause flag on demand. Pending, unavailable and inactive reads have no known status. */
export const useHistoryPaused = (enabled: boolean): boolean | undefined => {
  const [{ data, fetching, stale, error }] = useQuery({
    query: HISTORY_PAUSE_QUERY,
    requestPolicy: 'cache-first',
    pause: !enabled,
  })
  if (!enabled || fetching || stale || error) return undefined
  return data?.history?.isPaused ?? undefined
}
