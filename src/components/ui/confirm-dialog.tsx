import type { ComponentChildren } from 'preact'

import { css } from '@emotion/react'

import { Dialog } from './dialog'

const style = css`
  .confirm-note {
    margin: 0 0 2rem;
    font-size: 1.4rem;
    line-height: 2rem;
    color: var(--text-secondary);
  }

  .confirm-actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.8rem;
  }

  .cancel,
  .confirm {
    height: 3.6rem;
    padding: 0 1.6rem;
    border: none;
    border-radius: 1.8rem;
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
  }

  .cancel {
    background: transparent;
    color: var(--text-primary);
  }

  .cancel:hover {
    background: var(--bg-hover);
  }

  .confirm {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .confirm:hover:not(:disabled) {
    background: var(--bg-inverse-hover);
  }

  .confirm:disabled {
    cursor: default;
    opacity: 0.6;
  }
`

/** Asks before something goes for good. While `busy`, which its button then says, it stays. */
export const ConfirmDialog = ({ title, action, busy, onConfirm, onClose, children }: {
  title: string
  action: string
  busy?: string
  onConfirm: () => void
  onClose: () => void
  children: ComponentChildren
}) => (
  <Dialog title={title} onClose={() => { if (!busy) onClose() }}>
    <div css={style}>
      <p className='confirm-note'>{children}</p>
      <div className='confirm-actions'>
        <button type='button' className='cancel' disabled={Boolean(busy)} onClick={onClose}>Cancel</button>
        <button type='button' className='confirm' disabled={Boolean(busy)} onClick={onConfirm}>{busy ?? action}</button>
      </div>
    </div>
  </Dialog>
)
