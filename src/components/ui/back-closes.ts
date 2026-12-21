import { useEffect, useRef } from 'preact/hooks'

/** While `enabled`, the browser's Back closes what is open instead of leaving the page: one more entry for the same address. */
export const useBackCloses = (enabled: boolean, onClose: () => void) => {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (!enabled) return
    const key = crypto.randomUUID()
    history.pushState({ ...history.state, open: key }, '')
    const onPopState = () => { if (history.state?.open !== key) close.current() }
    window.addEventListener('popstate', onPopState)
    return () => {
      window.removeEventListener('popstate', onPopState)
      if (history.state?.open === key) history.back()
    }
  }, [enabled])
}
