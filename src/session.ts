import { useCallback, useEffect, useMemo, useState } from 'preact/hooks'
import { useQuery } from 'urql'

import { subscribeSignedIn } from './engine/signed-in'
import { gql } from './generated'
import { consumePendingAddedAccount } from './sign-in'

const SESSION_QUERY = gql(`
  query Session {
    session {
      signedIn
      name
      avatar
      handle
      accounts { authUser email brandPageId name avatar handle selected hasChannel }
    }
  }
`)

export type SessionAccount = {
  authUser?: string
  email?: string
  brandPageId?: string
  name?: string
  avatar?: string
  handle?: string
  selected?: boolean
  hasChannel?: boolean
}

export type AccountGroup = {
  authUser?: string
  email?: string
  accounts: SessionAccount[]
}

/** Unique identity key for one channel entry across Google multi-login sessions and brand channels. */
export const channelKey = (account: SessionAccount) => `${account.authUser ?? '0'}:${account.brandPageId ?? ''}`

/** Groups flat `accounts` entries by Google account (`authUser`) while preserving first-appearance order. */
export const groupAccounts = (accounts: SessionAccount[]): AccountGroup[] => {
  const byKey = new Map<string, AccountGroup>()
  for (const account of accounts) {
    const key = account.authUser ?? '0'
    let group = byKey.get(key)
    if (!group) {
      group = { authUser: account.authUser, email: account.email, accounts: [] }
      byKey.set(key, group)
    } else if (!group.email && account.email) {
      group.email = account.email
    }
    group.accounts.push(account)
  }
  return [...byKey.values()]
}

/** Fallback section label for a Google account group when `accounts_list` omitted an email header. */
export const accountGroupLabel = (group: Pick<AccountGroup, 'authUser' | 'email'>): string => {
  if (group.email) return group.email
  const parsed = group.authUser ? Number(group.authUser) : 0
  return Number.isSafeInteger(parsed) && parsed > 0 ? `Google account ${parsed + 1}` : 'Primary Google account'
}

/** A channel handle as youtube.com shows it, with the leading @ added when the answer left it out. */
export const atHandle = (handle: string) => handle.startsWith('@') ? handle : `@${handle}`

export type SessionState = {
  signedIn: boolean
  name?: string
  avatar?: string
  handle?: string
  accounts: SessionAccount[]
  ready: boolean
  retry?: () => void
  networkError: boolean
}

const useEngineReady = () => {
  const [ready, setReady] = useState(() => document.documentElement.dataset.engine === 'ready')

  useEffect(() => {
    if (ready) return
    const check = () => {
      if (document.documentElement.dataset.engine !== 'ready') return
      setReady(true)
      observer.disconnect()
    }
    const observer = new MutationObserver(check)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-engine'] })
    check()
    return () => observer.disconnect()
  }, [ready])

  return ready
}

/**
 * Every view shares one account query. Only an explicit account answer is ready.
 * On a failed read the header can refresh the query for all consumers.
 */
export const useSession = (): SessionState => {
  const engineReady = useEngineReady()
  // a stored sign-in can end after the session answered, and then the playlists are FTube's own
  const [, redraw] = useState(0)
  useEffect(() => subscribeSignedIn(() => redraw(count => count + 1)), [])
  const [{ data, error, fetching }, reexecute] = useQuery({ query: SESSION_QUERY, pause: !engineReady })
  const refresh = useCallback(() => reexecute({ requestPolicy: 'network-only' }), [reexecute])
  const session = data?.session
  const ready = engineReady && typeof session?.signedIn === 'boolean'
  const failed = engineReady && !ready && !fetching && (error !== undefined || data !== undefined)
  const signedIn = session?.signedIn ?? false
  const accounts = useMemo<SessionAccount[]>(() => (session?.accounts ?? []).map((account) => ({
    authUser: account.authUser ?? undefined,
    email: account.email ?? undefined,
    brandPageId: account.brandPageId ?? undefined,
    name: account.name ?? undefined,
    avatar: account.avatar ?? undefined,
    handle: account.handle ?? undefined,
    selected: account.selected ?? undefined,
    hasChannel: account.hasChannel ?? undefined,
  })), [session?.accounts])

  useEffect(() => {
    if (ready && signedIn && accounts.length > 0) consumePendingAddedAccount(accounts)
  }, [ready, signedIn, accounts])

  return {
    signedIn,
    name: session?.name ?? undefined,
    avatar: session?.avatar ?? undefined,
    handle: session?.handle ?? undefined,
    accounts,
    ready,
    retry: failed ? refresh : undefined,
    networkError: failed && !!error?.networkError && !error.graphQLErrors.length,
  }
}
