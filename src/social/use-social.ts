import type { Access } from './index'

import { useEffect, useState } from 'preact/hooks'

import { loadedLiveActivitySocial, loadLiveActivitySocial, type LiveActivitySocial } from './live-activity-bridge'

const UNAVAILABLE: Access = { ready: false, reason: 'unavailable' }

/**
 * `@banou/social`, loaded with the broker frame as the component mounts, and Social's access as it answers now and after
 * each change. Social's popup opens only from a call made inside the click, before any await, which a lazy import in
 * the click would come after.
 */
export const useSocial = () => {
  const [social, setSocial] = useState<LiveActivitySocial | undefined>(loadedLiveActivitySocial)
  const [access, setAccess] = useState<Access>()
  const load = async () => {
    const loaded = await loadLiveActivitySocial()
    setSocial(loaded)
    return loaded
  }
  const failed = () => setAccess(UNAVAILABLE)
  useEffect(() => { void load().catch(failed) }, [])
  useEffect(() => social?.onAccess(setAccess), [social])
  return { social, access, retry: () => void load().then(loaded => loaded.access()).then(setAccess, failed) }
}
