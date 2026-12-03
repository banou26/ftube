import { useCallback, useEffect } from 'preact/hooks'
import { useLocation, useSearch } from 'wouter'

import { useDocumentTitle } from '../app'
import { closeEasterEggOverlay, consumeEasterEggReturnPath } from '../easter-egg/header-bridge'
import { EasterEggStage } from '../easter-egg/overlay'

/** Standalone `/easter-egg` route entry sharing the lazy in-page turret overlay stage. */
const EasterEggPage = () => {
  useDocumentTitle('Version Secret')
  const [, navigate] = useLocation()
  const search = useSearch()
  const clip = new URLSearchParams(search).get('clip') ?? undefined

  useEffect(() => {
    closeEasterEggOverlay()
  }, [])

  const handleClose = useCallback(() => {
    closeEasterEggOverlay()
    const target = consumeEasterEggReturnPath()
    navigate(target || '/')
  }, [navigate])

  return (
    <EasterEggStage
      initialClipId={clip}
      onClose={handleClose}
    />
  )
}

export default EasterEggPage
