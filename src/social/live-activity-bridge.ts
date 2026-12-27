import { startPlatform, waitForBroker } from '../engine/platform'

/** The calls of `@banou/social` FTube's players, its header, its Settings and the Share window make. */
export type LiveActivitySocial = Pick<
  typeof import('./index').social,
  'access' | 'onAccess' | 'ask' | 'setup' | 'stop' | 'post' | 'activity' | 'share'
  | 'onFriendActivity' | 'askToJoin' | 'onJoinAsks' | 'answerJoin' | 'reconnect'
>

let loaded: LiveActivitySocial | undefined
let loading: Promise<LiveActivitySocial> | undefined

/**
 * Mounts the FKN broker frame, then imports `@banou/social`, once a page: `@banou/social` pulls in `@fkn/lib`, which
 * adopts the broker frame as it loads, and both stay out of FTube's startup bundle.
 */
export const loadLiveActivitySocial = (): Promise<LiveActivitySocial> =>
  loading ??= (async () => {
    // Handing the broker to the worker cancels pending calls, including Social's first read.
    await Promise.all([waitForBroker(), startPlatform()])
    const { social } = await import('./index')
    loaded = social
    return social
  })().catch((error: unknown) => {
    loading = undefined
    throw error
  })

/**
 * `@banou/social` once `loadLiveActivitySocial` loaded it, else undefined. Social's popup opens only from a call made
 * inside the person's click, before any await, so a click reads the library from here.
 */
export const loadedLiveActivitySocial = (): LiveActivitySocial | undefined => loaded
