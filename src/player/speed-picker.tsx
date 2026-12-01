import type { TargetedEvent } from 'preact'

import { css } from '@emotion/react'

import { coerceMaxRate, MAX_RATE, MIN_RATE, RATE_STEP, rateChipsFor, toRate } from './rates'

/* Playback speed panel: 24.4 rem wide (shrinking to fit narrow players) with 5 equal-flex chips in a 0.6 rem gap */
const style = css`
  width: min(24.4rem, 100%);
  color: var(--text-primary);

  .speed {
    margin-bottom: 2.4rem;
    font-size: 1.8rem;
    font-weight: 900;
    line-height: 2.2rem;
    text-align: center;
  }

  .slider-row {
    display: flex;
    align-items: center;
    gap: 1.6rem;
    margin-bottom: 2.4rem;
  }

  .speed-button {
    flex: none;
    height: 3.2rem;
    padding: 0;
    border: none;
    border-radius: 1.6rem;
    background: var(--bg-hover);
    color: inherit;
    font: inherit;
    font-weight: 500;
    line-height: 1.6rem;
    cursor: pointer;
    transition: background 0.2s ease;
  }

  .speed-button:hover {
    background: var(--bg-hover-strong);
  }

  .step {
    width: 3.2rem;
    font-size: 2.4rem;
  }

  /* a 4 px track filled up to the speed and a 16 px knob, in Chrome through the --fill gradient and in Firefox through
     its progress part */
  input {
    flex: 1;
    min-width: 0;
    height: 2.4rem;
    margin: 0;
    background: transparent;
    appearance: none;
    cursor: pointer;
  }

  input::-webkit-slider-runnable-track {
    height: 0.4rem;
    border-radius: 1.2rem;
    background: linear-gradient(to right, var(--text-primary) var(--fill), #909090 var(--fill));
  }

  input::-webkit-slider-thumb {
    width: 1.6rem;
    height: 1.6rem;
    margin-top: -0.6rem;
    border-radius: 50%;
    background: var(--text-primary);
    appearance: none;
  }

  input::-moz-range-track {
    height: 0.4rem;
    border-radius: 1.2rem;
    background: #909090;
  }

  input::-moz-range-progress {
    height: 0.4rem;
    border-radius: 1.2rem;
    background: var(--text-primary);
  }

  input::-moz-range-thumb {
    width: 1.6rem;
    height: 1.6rem;
    border: none;
    border-radius: 50%;
    background: var(--text-primary);
  }

  .chips {
    display: flex;
    gap: 0.6rem;
  }

  .chip {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .chip .speed-button {
    width: 100%;
    font-size: 1.2rem;
  }

  .chip-label {
    margin-top: 0.4rem;
    color: var(--text-secondary);
    font-size: 1rem;
    line-height: 1.4rem;
  }
`

// youtube.com's chips read 1.0 and 2.0 where its Settings row reads 1 and 2
const chipLabel = (rate: number) => (Number.isInteger(rate) ? rate.toFixed(1) : String(rate))

/** youtube.com's speed picker: the speed, a slider between - and + buttons that step by 0.05, and chips. */
export const SpeedPicker = ({ rate, maxRate = MAX_RATE, onRate }: { rate: number, maxRate?: number, onRate: (rate: number) => void }) => {
  const max = coerceMaxRate(maxRate)
  const clamped = toRate(rate, max)
  const chips = rateChipsFor(max)
  return (
    <div css={style}>
      <div className='speed' aria-live='polite'>{`${clamped.toFixed(2)}x`}</div>
      <div className='slider-row'>
        <button
          type='button'
          className='speed-button step'
          aria-label='Decrease playback speed 0.05'
          title='Decrease playback speed 0.05'
          onClick={() => onRate(toRate(clamped - RATE_STEP, max))}
        >
          -
        </button>
        <input
          type='range'
          min={MIN_RATE}
          max={max}
          step={RATE_STEP}
          value={clamped}
          aria-label='Playback speed'
          aria-valuetext={`${clamped.toFixed(2)}x`}
          style={{ '--fill': `${((clamped - MIN_RATE) / (max - MIN_RATE)) * 100}%` }}
          onInput={(event: TargetedEvent<HTMLInputElement>) => onRate(toRate(Number(event.currentTarget.value), max))}
        />
        <button
          type='button'
          className='speed-button step'
          aria-label='Increase playback speed 0.05'
          title='Increase playback speed 0.05'
          onClick={() => onRate(toRate(clamped + RATE_STEP, max))}
        >
          +
        </button>
      </div>
      <div className='chips'>
        {chips.map(chip => (
          <div key={chip} className='chip'>
            <button
              type='button'
              className='speed-button'
              title={chip === 1 ? 'Normal speed' : `${chipLabel(chip)}x speed`}
              onClick={() => onRate(chip)}
            >
              {chipLabel(chip)}
            </button>
            {chip === 1 ? <span className='chip-label'>Normal</span> : undefined}
          </div>
        ))}
      </div>
    </div>
  )
}
