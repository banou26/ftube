import { css } from '@emotion/react'

// its height and margins add up to nothing, so what is below it stays where it is
const style = css`
  height: 0.3rem;
  margin: -1.4rem 0 1.1rem;
  border-radius: 999px;
  background: var(--border-subtle);
  overflow: hidden;

  > div {
    height: 100%;
    border-radius: inherit;
    background: var(--accent);
    transition: width 0.15s ease;
  }
`

/** A thin line, for the bottom margin of the row above it. */
export const ProgressBar = ({ label, value, max }: { label: string, value: number, max: number }) => (
  <div css={style} role='progressbar' aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
    <div style={{ width: `${(value / max) * 100}%` }} />
  </div>
)
