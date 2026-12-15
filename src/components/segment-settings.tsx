import type { TargetedEvent } from 'preact'
import type { Settings } from '../settings'

import { css } from '@emotion/react'
import { ChevronDown, RotateCcw } from 'lucide-react'

import {
  CATEGORY_IDS, SEGMENT_ACTIONS, SEGMENT_CATEGORIES, segmentAction, segmentColor,
  type SegmentAction, type SegmentCategory, type SegmentRules,
} from '../player/segment-options'

const style = css`
  min-width: 0;
  container-type: inline-size;
  color: var(--text-primary);
  font-size: 1.4rem;

  summary {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    min-height: 3.8rem;
    padding: 0 0.8rem;
    border-radius: 0.8rem;
    list-style: none;
    cursor: pointer;
    font-weight: 500;
  }

  summary::-webkit-details-marker { display: none; }
  summary svg { flex: none; margin-left: auto; }
  &[open] summary svg { transform: rotate(180deg); }
  summary:hover, button:enabled:hover { background: var(--bg-hover); }
  :focus-visible { outline: 2px solid var(--accent-focus); outline-offset: 1px; }

  .segment-option {
    display: grid;
    grid-template-columns: 3.6rem minmax(0, 1fr) 16rem 3.6rem;
    align-items: center;
    gap: 0.8rem;
    padding: 0.5rem 0;
    border-top: 1px solid var(--border-subtle);
  }

  select {
    min-width: 0;
    height: 3.6rem;
    padding-inline: 0.8rem;
    font: inherit;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    color: inherit;
    background: var(--bg-input);
    cursor: pointer;
  }

  input, button {
    width: 3.6rem;
    height: 3.6rem;
    background: transparent;
    padding: 0.6rem;
    border: none;
    border-radius: 50%;
    cursor: pointer;
    color: var(--text-secondary);
  }

  input::-webkit-color-swatch-wrapper { padding: 0; }
  input::-webkit-color-swatch { border: 1px solid var(--border); border-radius: 0.6rem; }
  input::-moz-color-swatch { border: 1px solid var(--border); border-radius: 0.6rem; }
  button { display: grid; place-items: center; }
  button:disabled { cursor: default; opacity: 0.35; }

  @container (max-width: 38rem) {
    .segment-option {
      grid-template-columns: 3.6rem minmax(0, 1fr) 3.6rem;
      gap: 0.2rem 0.6rem;
      padding-bottom: 1rem;
    }
    select { grid-column: 2 / -1; grid-row: 2; }
    button { grid-column: 3; grid-row: 1; }
  }
`

/** Edit the active profile's actions and marker colors while keeping the master switch separate. */
export const SegmentSettings = ({ settings, onUpdate }: {
  settings: Settings
  onUpdate: (patch: Partial<Settings>) => void
}) => {
  const rules = settings.sponsorRules
  const change = (id: SegmentCategory, patch: SegmentRules[SegmentCategory]) => {
    const sponsorRules = { ...rules }
    if (patch) sponsorRules[id] = { ...rules[id], ...patch }
    else delete sponsorRules[id]
    // The original color picker and saved profiles use the same sponsorColor field.
    if (id === 'sponsor' && !patch?.action) {
      onUpdate({ sponsorRules, sponsorColor: patch?.color ?? SEGMENT_CATEGORIES.sponsor.color })
    } else {
      onUpdate({ sponsorRules })
    }
  }

  return (
    <details css={style} data-setting-target='sponsor-segments'>
      <summary>SponsorBlock segment types <ChevronDown size={17} aria-hidden='true' /></summary>
      {CATEGORY_IDS.map(id => {
        const { name, color } = SEGMENT_CATEGORIES[id]
        const selected = segmentColor(settings, id)
        return (
          <div className='segment-option' key={id} data-segment-option={id}>
            <input
              type='color'
              value={selected}
              title={`${name} · ${selected.toUpperCase()}`}
              aria-label={`${name} marker color`}
              onInput={(event: TargetedEvent<HTMLInputElement>) => change(id, { color: event.currentTarget.value })}
            />
            <span>{name}</span>
            <select
              aria-label={`${name} action`}
              value={segmentAction(rules, id)}
              onChange={(event: TargetedEvent<HTMLSelectElement>) => change(id, { action: event.currentTarget.value as SegmentAction })}
            >
              {Object.entries(SEGMENT_ACTIONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <button
              type='button'
              aria-label={`Reset ${name.toLowerCase()} segment`}
              title='Reset segment'
              disabled={!rules[id] && selected === color}
              onClick={() => change(id, undefined)}
            >
              <RotateCcw size={16} aria-hidden='true' />
            </button>
          </div>
        )
      })}
    </details>
  )
}
