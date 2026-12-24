import { clearSignedIn } from './signed-in'

// A restored session changes the engine's identity. Let the app protect an active
// player or editor before restarting it, without importing UI code into the engine.
let onRestored = () => location.reload()

type CloudCheck = { onMissing?: () => void }
let checking: CloudCheck | undefined

/** The first signed-out header can precede the cloud frame's last restore attempt. */
export const afterCloudCheck = (onMissing: () => void) => {
  if (checking) checking.onMissing = onMissing
  else onMissing()
}

/** A session is there now that this page's engine started without. */
export const openRestoredSession = () => onRestored()

/** Register the app action for a restored session that needs a fresh engine. */
export const setSessionRecoveryHandler = (handler: () => void) => {
  onRestored = handler
}

/** Limit a tab to one automatic reload per minute if restoration is slow on every visit. */
export const canReloadForSession = () => {
  try {
    const key = 'ftube:session-reload'
    const now = Date.now()
    const last = sessionStorage.getItem(key)
    if (last && now - Number(last) < 60_000) return false
    sessionStorage.setItem(key, String(now))
    return true
  } catch {
    return false
  }
}

/** A missing cookie alone leaves the saved choice intact until sign-out is confirmed. */
export type SessionRead = { cookie?: string, denied?: boolean, emptyBrowserJar?: boolean }

/** Only a complete read can restart the engine. A confirmed sign-out ends recovery. */
export const applyLateSession = (result: SessionRead) => {
  if (result.denied) clearSignedIn()
  else if (result.cookie) openRestoredSession()
}

/**
 * A persistent frame can restore its jar in place, without another installation.
 * Cover the delayed store reads, then recheck only on a return or a fresh attachment.
 * These probes must never request a new permission or attach another frame.
 */
export const watchSessionRecovery = ({
  read, current, onInstalled,
}: {
  read: () => Promise<SessionRead>
  current: () => boolean
  onInstalled?: (probe: () => void) => () => void
}) => {
  const cloud: CloudCheck | undefined = onInstalled ? {} : undefined
  if (cloud) checking = cloud
  let stopped = false
  let reading = false
  let previouslyEmpty = false
  let pending: (() => void) | undefined
  const timers: ReturnType<typeof setTimeout>[] = []
  const cancelTimers = () => {
    for (const timer of timers.splice(0)) clearTimeout(timer)
  }
  const stop = () => {
    if (stopped) return
    stopped = true
    if (checking === cloud) checking = undefined
    cancelTimers()
    unsubscribe?.()
    document.removeEventListener?.('visibilitychange', resume)
    if (typeof window !== 'undefined') {
      window.removeEventListener('pageshow', resume)
      window.removeEventListener('online', resume)
    }
  }
  const probe = (final = false) => {
    if (stopped) return
    if (!current()) return stop()
    if (document.hidden) return
    if (reading) {
      pending = () => probe(final)
      return
    }
    reading = true
    void read().then(result => {
      if (stopped || !current()) return stop()
      if (!result.denied && (document.hidden || pending)) return
      // The extension can confirm all three cookies are absent. Require two
      // successful empty snapshots ending at the final check, never a frame read.
      const expired = final && previouslyEmpty && result.emptyBrowserJar
      previouslyEmpty = Boolean(result.emptyBrowserJar)
      if (!expired && !result.denied && !result.cookie) return
      stop()
      if (expired) clearSignedIn()
      else applyLateSession(result)
    }, () => { previouslyEmpty = false }).finally(() => {
      reading = false
      const next = pending
      pending = undefined
      if (next) next()
      else if (final && cloud && checking === cloud && !document.hidden && current()) {
        checking = undefined
        cloud.onMissing?.()
      }
    })
  }
  // The initial cloud read has already waited 1.5 s. Mirage's store can catch up
  // around 1, 4 or 12 seconds. On return, the frame may still be resuming too.
  const schedule = (delays: number[]) => {
    cancelTimers()
    if (stopped || document.hidden) return
    for (const delay of delays) timers.push(setTimeout(() => probe(delay === delays.at(-1)), delay))
  }
  const resume = () => {
    previouslyEmpty = false
    schedule([500, 4_500, 13_000])
    probe()
  }
  const unsubscribe = onInstalled?.(resume)
  schedule(onInstalled ? [3_000, 11_500] : [500, 3_000, 13_000])
  document.addEventListener?.('visibilitychange', resume)
  if (typeof window !== 'undefined') {
    window.addEventListener('pageshow', resume)
    window.addEventListener('online', resume)
  }
  return stop
}
