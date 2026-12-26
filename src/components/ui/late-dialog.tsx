import type { ComponentChildren } from 'preact'

import { Suspense } from 'preact/compat'

import { Dialog } from './dialog'
import { ErrorBoundary } from './error-boundary'

/** A window whose code comes once it opens. Where it does not come, a window with its `title` says so, and the page behind it stays. */
export const LateDialog = ({ title, onClose, children }: { title: string, onClose: () => void, children: ComponentChildren }) => (
  <ErrorBoundary place={(line: ComponentChildren) => <Dialog title={title} onClose={onClose}>{line}</Dialog>}>
    <Suspense fallback={null}>{children}</Suspense>
  </ErrorBoundary>
)
