import { useEffect, useState } from 'preact/hooks'

const HIDDEN = { visibility: 'hidden' } as const

/**
 * A thumbnail or avatar drawn over its slot, whose own background is the placeholder.
 *
 * An image that fails to load is hidden, so the slot shows plain rather than with the browser's broken-image icon,
 * and it is asked for once more when the browser comes back online: a failure during a network drop is the one a
 * second try can fix. It always loads lazily and is always decorative.
 */
export const Thumbnail = ({
  src,
  srcSet,
  sizes,
  fallbackSrc,
  fallbackSrcSet,
  tallFrame = false,
}: {
  src: string
  srcSet?: string | null
  /** How wide the picture is drawn, for a browser that cannot measure it. */
  sizes?: string
  fallbackSrc?: string | null
  fallbackSrcSet?: string | null
  /** A portrait frame crops a landscape still, which is then drawn wider than the frame a browser would measure. */
  tallFrame?: boolean
}) => {
  const [failedSrc, setFailedSrc] = useState<string>()
  const [fallbackActiveFor, setFallbackActiveFor] = useState<string>()
  const [retried, setRetried] = useState(false)
  const usingFallback = Boolean(fallbackSrc && fallbackSrc !== src && fallbackActiveFor === src)
  const displayedSrc = usingFallback ? fallbackSrc! : src
  const displayedSrcSet = usingFallback ? (fallbackSrcSet ?? undefined) : (srcSet ?? undefined)
  const failed = failedSrc === displayedSrc

  useEffect(() => {
    if (!failed || retried) return
    const retry = () => {
      setFailedSrc(undefined)
      setFallbackActiveFor(undefined)
      setRetried(true)
    }
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [failed, retried])

  return (
    <img
      // a new element, since Preact leaves an unchanged src alone and the failed one would never ask again
      key={`${retried ? 'retry' : 'first'}:${usingFallback ? 'fallback' : 'primary'}`}
      // before the address: attributes are set in this order, and a picture first given one loads at once in some browsers
      loading='lazy'
      // from the slot itself where the browser can measure it, as one card fits slots of many widths; else the given width
      sizes={displayedSrcSet && sizes && !tallFrame ? `auto, ${sizes}` : sizes}
      srcSet={displayedSrcSet}
      src={displayedSrc}
      alt=''
      style={failed ? HIDDEN : undefined}
      onError={() => {
        if (!usingFallback && fallbackSrc && fallbackSrc !== src) {
          setFallbackActiveFor(src)
          return
        }
        setFailedSrc(displayedSrc)
      }}
    />
  )
}
