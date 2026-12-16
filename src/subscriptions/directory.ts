import type { AllSubscribedChannelsQuery } from '../generated/graphql'

import { useEffect, useRef, useState } from 'preact/hooks'
import { useClient } from 'urql'

import { gql } from '../generated'

const ALL_SUBSCRIBED_CHANNELS_QUERY = gql(`
  query AllSubscribedChannels($cursor: String) {
    subscriptionDirectory(cursor: $cursor) {
      items {
        id
        name
        avatar
        handle
        subscriberCountText
        videoCountText
        description
        isSubscribed
        notificationLevel
        isVerified
        isVerifiedArtist
      }
      cursor
    }
  }
`)

type Page = AllSubscribedChannelsQuery['subscriptionDirectory']
type Directory = { channels: Page['items'], status: 'loading' | 'more' | 'complete' | 'failed' }

const AUTO_PAGE_LIMIT = 64

/** Keep earlier pages subscribed to channel and bell mutations. Only the directory follows cursors. */
export const useSubscriptionDirectory = (enabled: boolean) => {
  const client = useClient()
  const [state, setState] = useState<Directory>({ channels: [], status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const resume = useRef<() => void>(undefined)

  useEffect(() => {
    if (!enabled) {
      setState({ channels: [], status: 'loading' })
      return
    }
    let active = true
    let status: Directory['status'] = 'loading'
    const channels = new Map<string, Page['items'][number]>()
    const requests = new Map<string, { unsubscribe: () => void }>()
    const publish = () => setState({ channels: [...channels.values()], status })
    const read = (cursor = '') => {
      if (!active) return
      const pageNumber = requests.size + 1
      let delivered = false
      const request = client.query(ALL_SUBSCRIBED_CHANNELS_QUERY, { cursor: cursor || undefined }, {
        requestPolicy: attempt ? 'network-only' : 'cache-first',
      }).subscribe(result => {
        if (!active || result.stale) return
        const page = result.data?.subscriptionDirectory
        if (result.error || !page) {
          status = 'failed'
          publish()
          return
        }
        const before = channels.size
        for (const channel of page.items) channels.set(channel.id, channel)
        if (!delivered) {
          delivered = true
          const next = page.cursor
          if (!next) status = 'complete'
          else if (next === cursor || requests.has(next) || (cursor && before === channels.size)) status = 'failed'
          else if (pageNumber % AUTO_PAGE_LIMIT === 0) {
            status = 'more'
            resume.current = () => {
              resume.current = undefined
              status = 'loading'
              publish()
              read(next)
            }
          } else {
            queueMicrotask(() => read(next))
          }
        }
        publish()
      })
      requests.set(cursor, request)
    }
    publish()
    read()
    return () => {
      active = false
      resume.current = undefined
      for (const request of requests.values()) request.unsubscribe()
    }
  }, [client, enabled, attempt])

  return { ...state, retry: () => setAttempt(value => value + 1), more: () => resume.current?.() }
}
