import type { NotificationLevel } from '../../../src/generated/graphql'
import type { SourceApi } from '../../../src/sources/types'

import { createSchema, createYoga } from 'graphql-yoga'
import { render } from 'preact'
import { useState } from 'preact/hooks'
import { Client, fetchExchange, gql, Provider, useQuery } from 'urql'

import { SubscribeButton } from '../../../src/components/subscribe-button'
import { createCache } from '../../../src/graphql'
import { resolvers } from '../../../src/worker/resolvers'
import typeDefs from '../../../src/worker/schema.gql?raw'

// Subscription mutations call this URL so browser specs can return success or error responses.
const SUBSCRIBE_PATH = '/subscribe-harness/'

const WATCH_SUBSCRIBE = gql`
  query SubscribeHarness($id: ID!) {
    watch(id: $id) {
      id
      channel {
        id
        isSubscribed
        notificationLevel
      }
    }
  }
`

let setChannelOverride: ((next: { channelId: string, subscribed: boolean } | undefined) => void) | undefined

const SubscribedView = ({ compact }: { compact?: boolean }) => {
  const [override, setOverride] = useState<{ channelId: string, subscribed: boolean } | undefined>(undefined)
  setChannelOverride = setOverride
  const [{ data }] = useQuery({ query: WATCH_SUBSCRIBE, variables: { id: 'video-0' } })
  const channel = (data?.watch as {
    channel?: { id: string, isSubscribed?: boolean | null, notificationLevel?: NotificationLevel | null } | null
  } | undefined)?.channel
  const active = override ?? (channel ? { channelId: channel.id, subscribed: channel.isSubscribed } : undefined)
  return active
    ? (
      <SubscribeButton
        channel={{ id: active.channelId, name: 'Harness' }}
        subscribed={active.subscribed}
        notificationLevel={channel?.notificationLevel}
        compact={compact}
      />
    )
    : null
}

export const switchSubscribeTarget = (channelId: string, subscribed: boolean) => {
  setChannelOverride?.({ channelId, subscribed })
}

export type SubscribeHarnessOptions = {
  subscribed?: boolean
  compact?: boolean
}

/**
 * Mounts SubscribeButton against the real GraphQL schema, resolvers, and urql normalized cache
 * for testing subscription transitions, failures, unsubscribes, and reduced motion.
 */
export const mountSubscribe = (options: SubscribeHarnessOptions = {}) => {
  document.querySelector('[data-subscribe-harness]')?.remove()
  const host = document.createElement('div')
  host.setAttribute('data-subscribe-harness', String(Boolean(options.subscribed)))
  host.style.cssText = 'position: fixed; inset: 6rem auto auto 2rem; z-index: 10000; padding: 3rem; background: var(--bg-base)'
  document.body.append(host)

  let currentSubscribed = Boolean(options.subscribed)
  let currentLevel: NotificationLevel = 'PERSONALIZED'

  const source = {
    session: async () => ({ signedIn: true, name: 'Viewer', accounts: [] }),
    watch: async (id: string) => ({
      id,
      channel: {
        id: 'channel-0',
        isSubscribed: currentSubscribed,
        notificationLevel: currentLevel,
      },
    }),
    setSubscribed: async (channelId: string, subscribed: boolean) => {
      const response = await fetch(`${SUBSCRIBE_PATH}${subscribed ? 'subscribe' : 'unsubscribe'}`)
      if (!response.ok) throw new Error(`subscribe failed: ${response.status}`)
      currentSubscribed = subscribed
      return { id: channelId, isSubscribed: currentSubscribed }
    },
    setNotificationLevel: async (channelId: string, level: NotificationLevel) => {
      currentLevel = level
      return { id: channelId, notificationLevel: currentLevel }
    },
  } as unknown as SourceApi

  const yoga = createYoga<{ source: SourceApi }>({
    graphqlEndpoint: '/graphql',
    maskedErrors: false,
    schema: createSchema({ typeDefs, resolvers }),
  })
  const client = new Client({
    url: 'http://subscribe-harness.local/graphql',
    exchanges: [createCache(), fetchExchange],
    fetch: async (input, init) => yoga.handleRequest(new Request(input, init), { source }),
  })
  document.documentElement.dataset.engine = 'ready'
  render(<Provider value={client}><SubscribedView compact={options.compact} /></Provider>, host)
}
