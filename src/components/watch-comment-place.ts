import { useCallback, useRef, useState } from 'preact/hooks'

// The thread can have hundreds of rows. Find the one crossing the middle of the
// reading area, or the next one if that point falls in the gap between comments.
const middleRow = (list: HTMLElement, middle: number) => {
  const box = list.getBoundingClientRect()
  if (middle < box.top || middle >= box.bottom) return
  const rows = list.children
  let first = 0, end = rows.length
  while (first < end) {
    const mid = (first + end) >>> 1
    if (rows[mid]!.getBoundingClientRect().bottom <= middle) first = mid + 1
    else end = mid
  }
  return rows[first]?.getAttribute('data-comment-id')
}

/** Remember what was being read before a turn changes the layout and removes the old list. */
export const useWatchCommentPlace = (videoId: string, narrow: string) => {
  const [openFor, setOpenFor] = useState<string>()
  const place = useRef<{ video: string, row: string }>(undefined)
  const close = useCallback(() => {
    place.current = undefined
    setOpenFor(undefined)
  }, [])
  const follow = useCallback((list: HTMLDivElement | null) => {
    if (!list) return
    const sheet = list.closest<HTMLElement>('.compact-scroll')
    const target = sheet ?? window
    const media = matchMedia(narrow)
    const remember = () => {
      // The new column widths can trigger a scroll before the new list mounts.
      if (media.matches !== Boolean(sheet)) return
      const top = sheet ? sheet.scrollTop : window.scrollY
      const middle = sheet ? sheet.getBoundingClientRect().top + sheet.clientHeight / 2 : innerHeight / 2
      const row = top > 0 && middleRow(list, middle)
      place.current = row ? { video: videoId, row } : undefined
      if (!sheet) setOpenFor(row ? videoId : undefined)
    }
    const saved = place.current
    // The dialog first focuses its close button and lays out its scrolling area.
    if (saved?.video === videoId) requestAnimationFrame(() => {
      if (!list.isConnected) return
      const row = list.querySelector<HTMLElement>(`[data-comment-id="${CSS.escape(saved.row)}"]`)
      row?.scrollIntoView({ block: 'center', behavior: 'instant' })
    })
    target.addEventListener('scroll', remember, { passive: true })
    return () => target.removeEventListener('scroll', remember)
  }, [videoId, narrow])
  return { reading: openFor === videoId, open: () => setOpenFor(videoId), close, follow, hasRow: place.current?.video === videoId }
}
