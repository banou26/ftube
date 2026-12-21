const listeners = new Set<() => void>()

/** Whether a click is a plain primary click on `/` while already on `/`. */
export const isPlainHomeClick = (event: MouseEvent, pathname: string) =>
  pathname === '/'
  && !event.defaultPrevented
  && event.button === 0
  && !event.metaKey
  && !event.ctrlKey
  && !event.shiftKey
  && !event.altKey

/** Triggers a fresh reload of the Home feed when `/` is already active. */
export const requestHomeRefresh = () => {
  for (const listener of Array.from(listeners)) listener()
}

/** Subscribes to Home refresh requests and returns an unsubscribe function. */
export const subscribeHomeRefresh = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
