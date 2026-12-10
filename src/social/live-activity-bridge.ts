import { waitForBroker } from '../engine/platform'

/** Social Live Activity RPC subset required by FTube, loaded lazily after the FKN broker is ready. */
export type LiveActivitySocialClient = Pick<
  typeof import('./index').social,
  'liveActivity' | 'allowLiveActivity' | 'setActivity' | 'clearActivity' | 'stopLiveActivity'
>

/**
 * Lazily mounts the FKN broker frame and imports the Social Live Activity client so `@banou/social` and `@fkn/lib`
 * stay out of FTube's startup bundle.
 */
export const loadLiveActivitySocial = async (): Promise<LiveActivitySocialClient> => {
  await waitForBroker()
  const { social } = await import('./index')
  return social
}
