import type { RewindSource } from '../history/rewind'

import { css } from '@emotion/react'
import { Rewind } from 'lucide-react'
import { createPortal, Suspense } from 'preact/compat'
import { useCallback, useState } from 'preact/hooks'
import { useClient } from 'urql'

import { getFullscreenElement } from '../player/fullscreen'
import { lazyRoute } from './lazy-route'
import { pillStyle } from './ui/choice-styles'
import { Dialog } from './ui/dialog'
import { ErrorBoundary } from './ui/error-boundary'

const RewindSummary = lazyRoute(() => import('./rewind'))

const buttonStyle = css`
  ${pillStyle}
  padding-inline: 1.2rem;
`

/** The summary and its history read are mounted only after a deliberate open. */
export const RewindButton = ({ source, iconOnly }: { source: RewindSource, iconOnly?: boolean }) => {
  const client = useClient()
  const [openedFor, setOpenedFor] = useState<typeof client>()
  const open = openedFor === client
  const close = useCallback(() => setOpenedFor(undefined), [])
  return (
    <>
      <button
        type='button'
        aria-label='Rewind'
        title='Rewind'
        aria-haspopup='dialog'
        aria-expanded={open}
        className={iconOnly ? 'icon-button rewind-entry' : undefined}
        css={iconOnly ? undefined : buttonStyle}
        onClick={() => setOpenedFor(client)}
      >
        <Rewind size={iconOnly ? 22 : 18} fill='var(--brand-red)' strokeWidth={1.5} color='var(--brand-red)' aria-hidden='true' />
        {!iconOnly && 'Rewind'}
      </button>
      {open && createPortal(
        <Dialog title='Rewind' onClose={close}>
          <ErrorBoundary>
            <Suspense fallback={<p role='status'>Loading Rewind…</p>}>
              <RewindSummary source={source} />
            </Suspense>
          </ErrorBoundary>
        </Dialog>,
        getFullscreenElement() ?? document.body,
      )}
    </>
  )
}
