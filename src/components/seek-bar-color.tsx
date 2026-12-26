import type { TargetedEvent } from 'preact'

import { css } from '@emotion/react'
import { RotateCcw } from 'lucide-react'
import { useId, useMemo } from 'preact/hooks'

import { useSetting } from '../settings'
import { DEFAULT_SEEK_COLOR, generateThemePalette } from '../theme/palette'

const style = css`
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.8rem;
  min-width: 0;
  min-height: 4.4rem;
  font-size: 1.4rem;
  color: var(--text-primary);

  label { cursor: pointer; }
  .swatch {
    position: relative;
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 0.8rem;
    height: 3.6rem;
    padding: 0 1.2rem 0 0.8rem;
    font: 1.3rem var(--font-mono);
    background: var(--bg-chip);
    border-radius: 1.8rem;
  }
  .swatch::before {
    content: '';
    width: 2rem;
    height: 2rem;
    border-radius: 50%;
    border: 1px solid var(--border-strong);
    background: var(--seek-color);
  }
  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    cursor: pointer;
    opacity: 0;
  }
  button {
    display: grid;
    place-items: center;
    width: 3.6rem;
    height: 3.6rem;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }
  button:disabled { opacity: 0.4; cursor: default; }
  button:enabled:hover, .swatch:hover { background: var(--bg-chip-hover); }
  .swatch:has(:focus-visible), button:focus-visible { outline: 2px solid var(--accent-focus); outline-offset: 2px; }
`

/** The editor previews a profile draft. The settings page changes the active profile immediately. */
export const SeekBarColor = ({ value, onChange, editor }: {
  value?: string
  onChange: (color?: string) => void
  editor?: boolean
}) => {
  const id = useId()
  const theme = useSetting('customThemeColor')
  const fallback = useMemo(() => theme ? generateThemePalette(theme, 'dark')['--theme-color'] : DEFAULT_SEEK_COLOR, [theme])
  const color = value ?? fallback
  return (
    <div className='row' css={style}>
      <label htmlFor={id}>Seek bar color</label>
      <span className='swatch'>
        {color.toUpperCase()}
        <input id={id} type='color' value={color} data-setting-target={editor ? undefined : 'seek-bar-color'}
          onInput={(event: TargetedEvent<HTMLInputElement>) => onChange(event.currentTarget.value)} />
      </span>
      <button type='button' title='Reset seek bar color' aria-label='Reset seek bar color' disabled={!value} onClick={() => onChange()}>
        <RotateCcw size={17} aria-hidden='true' />
      </button>
    </div>
  )
}
