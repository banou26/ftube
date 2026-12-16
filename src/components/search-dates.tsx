import type { TargetedInputEvent, TargetedSubmitEvent } from 'preact'

import { css } from '@emotion/react'
import { useId, useState } from 'preact/hooks'
import { useLocation } from 'wouter'

import { writeSavedSearchFilters } from './search-filters'
import { dateRangeSearch, searchDates, validSearchDates } from './search-ranges'
import { pillStyle } from './ui/choice-styles'
import { Dialog } from './ui/dialog'

const form = css`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
  gap: 1.6rem;
  font-size: 1.4rem;

  label {
    display: grid;
    min-width: 0;
    gap: 0.8rem;
    font-weight: 500;
  }

  input {
    width: 100%;
    min-width: 0;
    min-height: 4.4rem;
    padding: 0.8rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font: inherit;
  }

  p {
    grid-column: 1 / -1;
    margin: 0;
    color: var(--text-primary);
  }

  footer {
    grid-column: 1 / -1;
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.8rem;
  }

  button { ${pillStyle} }
  button[type='submit'] { background: var(--bg-inverse); color: var(--text-inverse); }
  button.clear { margin-right: auto; background: transparent; color: var(--accent); }
`

/** Dates stay in the draft until Apply. Cancel and Escape leave both the URL and saved filters alone. */
export const SearchDatesDialog = ({ params, close }: { params: URLSearchParams, close: () => void }) => {
  const dates = searchDates(params)
  const [from, setFrom] = useState(dates?.from ?? '')
  const [to, setTo] = useState(dates?.to ?? '')
  const [error, setError] = useState('')
  const errorId = useId()
  const [, navigate] = useLocation()
  const apply = (next: URLSearchParams) => {
    writeSavedSearchFilters(next)
    navigate(`/results?${next}`)
    close()
  }
  const submit = (event: TargetedSubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!validSearchDates(from, to)) {
      setError(from && to && from > to ? 'End date must be on or after start date.' : 'Enter a valid start and end date.')
      return
    }
    apply(dateRangeSearch(params, { from, to }))
  }
  const edit = (set: (value: string) => void) => (event: TargetedInputEvent<HTMLInputElement>) => {
    set(event.currentTarget.value)
    setError('')
  }
  return (
    <Dialog title='Custom upload dates' onClose={close}>
      <form css={form} onSubmit={submit} noValidate>
        <label>
          Start date
          <input type='date' value={from} onInput={edit(setFrom)} required aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} />
        </label>
        <label>
          End date
          <input type='date' value={to} onInput={edit(setTo)} required aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} />
        </label>
        {error && <p role='alert' id={errorId}>{error}</p>}
        <footer>
          {dates && <button type='button' className='clear' onClick={() => apply(dateRangeSearch(params))}>Clear dates</button>}
          <button type='button' onClick={close}>Cancel</button>
          <button type='submit'>Apply</button>
        </footer>
      </form>
    </Dialog>
  )
}
