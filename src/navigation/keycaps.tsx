import { css } from '@emotion/react'

const keycapsStyle = css`
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  flex: none;
  pointer-events: none;

  kbd {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.8rem;
    height: 1.8rem;
    padding: 0 0.45rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.4rem;
    background: var(--bg-chip);
    color: var(--text-secondary);
    font-family: inherit;
    font-size: 1.1rem;
    font-weight: 500;
    line-height: 1;
    white-space: nowrap;
  }
`

/**
 * Renders decorative shortcut keycaps (`aria-hidden='true'`) beside an action so visual hints never alter the
 * host control's accessible name. Pair with `aria-keyshortcuts` or a sibling `.sr-only` `aria-describedby` note.
 */
export const Keycaps = (
  { keys, dataHint, class: className }: {
    keys: readonly string[]
    dataHint?: string
    class?: string
  },
) => (
  <span
    css={keycapsStyle}
    className={className ? `kb-nav-hints ${className}` : 'kb-nav-hints'}
    aria-hidden='true'
    data-kb-nav-hint={dataHint ?? keys.join('+')}
  >
    {keys.map((key, index) => <kbd key={`${index}:${key}`}>{key}</kbd>)}
  </span>
)

export default Keycaps
