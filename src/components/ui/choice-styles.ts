import { css } from '@emotion/react'

export const chipStyle = css`
  flex: none;
  height: 3.2rem;
  padding: 0 1.2rem;
  border: none;
  border-radius: 0.8rem;
  background: var(--bg-chip);
  color: var(--text-primary);
  font-size: 1.4rem;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;

  &:hover { background: var(--bg-chip-hover); }

  &[aria-pressed='true'],
  &[aria-selected='true'] {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  &[aria-pressed='true']:hover,
  &[aria-selected='true']:hover {
    background: var(--bg-inverse-hover);
  }
`

export const pillStyle = css`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  height: var(--action-height, 3.6rem);
  padding: 0 1.6rem;
  border-radius: 999px;
  border: none;
  color: var(--text-primary);
  background: var(--bg-chip);
  font-size: 1.4rem;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;

  &:hover:not(:disabled, [aria-disabled='true']) { background: var(--bg-chip-hover); }
`

export const tabStyle = css`
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 4.4rem;
  padding: 0;
  border: none;
  border-bottom: 0.25rem solid transparent;
  background: transparent;
  color: var(--text-secondary);
  font-weight: 500;
  cursor: pointer;

  &:hover { color: var(--text-primary); }
  &:focus-visible { outline-offset: -2px; }

  &[aria-selected='true'],
  &[aria-current='page'],
  &.active {
    color: var(--text-primary);
    border-bottom-color: var(--brand-red);
  }
`
