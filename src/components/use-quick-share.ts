import { useEffect, useRef, useState } from 'preact/hooks'

import { copyShareLink, shareButtonTitle, shouldQuickShare } from '../player/quick-share'
import { useSetting } from '../settings'
import { showToast } from './ui/toast'

const COPIED_RESET_MS = 1_800

/** Shared Quick share behavior for Share buttons across Watch, Shorts, Fullscreen, and Miniplayer. */
export const useQuickShare = (url: string) => {
  const quickShareButton = useSetting('quickShareButton')
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const mountedRef = useRef(true)
  const copySeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    copySeqRef.current += 1
    clearTimeout(timerRef.current)
    setCopied(false)
    return () => clearTimeout(timerRef.current)
  }, [url])

  const onShareClick = (event: MouseEvent, openDialog: () => void) => {
    if (event.shiftKey) event.preventDefault()
    if (!shouldQuickShare(quickShareButton, event.shiftKey)) {
      openDialog()
      return
    }
    const seq = copySeqRef.current
    const target = event.currentTarget as Element | null
    void copyShareLink(url, target).then((ok) => {
      if (!mountedRef.current || copySeqRef.current !== seq) return
      if (!ok) {
        showToast('Could not copy the link')
        return
      }
      showToast('Link copied to clipboard')
      setCopied(true)
      clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => {
        if (mountedRef.current && copySeqRef.current === seq) setCopied(false)
      }, COPIED_RESET_MS)
    })
  }

  return {
    quickShareButton,
    copied,
    title: shareButtonTitle(quickShareButton, copied),
    onShareClick,
  }
}
