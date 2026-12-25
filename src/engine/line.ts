/**
 * Whether FTube's own address answers within `patienceMs`, with whatever. A line can go silent without failing anything, and then
 * no request ever ends.
 */
export const lineAnswers = async (patienceMs = 4_000) => {
  if (navigator.onLine === false) return false
  // the service worker answers no HEAD
  return fetch('/', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(patienceMs) }).then(() => true, () => false)
}
