import type { FilterGroup } from './search-filters'

import { css } from '@emotion/react'
import { useCallback, useEffect, useState } from 'preact/hooks'
import { Link } from 'wouter'

import { useMediaQuery } from '../app'
import { FeedViewButtons } from './feed-view-controls'
import { chipSearch, chipSelected, SEARCH_CHIPS } from './search-chips'
import { SearchDatesDialog } from './search-dates'
import { searchDates } from './search-ranges'
import {
  chosen, clearFilterSearch, clearSavedSearchFilters, FILTER_GROUPS, filterSearch,
  hasActiveSearchFilters, LEGACY_DURATIONS, removable, writeSavedSearchFilters,
} from './search-filters'
import { Check, Close, ExpandMore, Filter } from './symbols'
import { useBackCloses } from './ui/back-closes'
import { chipStyle, pillStyle } from './ui/choice-styles'
import { Dialog, openDialogFromButton } from './ui/dialog'
import { Menu, MenuItem } from './ui/menu'

const style = css`
  display: grid;
  gap: 1.2rem;
  grid-template-columns: minmax(0, 1fr);
  padding-bottom: 1.2rem;

  .filter-groups {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 0.8rem;
  }

  .filter-groups > div { min-width: 0; align-items: stretch; }

  .filter-group {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.4rem;
    width: 100%;
    min-width: 0;
    padding: 0.8rem 1.2rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: transparent;
    font-size: 1.4rem;
    color: var(--text-primary);
    text-align: left;
    cursor: pointer;
  }

  .filter-group:hover,
  .filter-group[aria-expanded='true'] { background: var(--bg-hover); }
  .filter-group.active { border-color: var(--text-primary); }
  .filter-group svg { flex: none; }
  .filter-group span { min-width: 0; }
  .filter-group small {
    display: block;
    margin-bottom: 0.2rem;
    color: var(--text-secondary);
    font-size: 1.2rem;
  }

  .filter-group strong {
    display: block;
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .toolbar,
  .filter-chips {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 0.8rem;
  }

  .filter-chips {
    flex: 1;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .filter-chips::-webkit-scrollbar { display: none; }
  .filter-chip {
    ${chipStyle}
    display: inline-flex;
    align-items: center;
    text-decoration: none;
  }

  .filter-group strong.date-range {
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .filter-chip:focus-visible { outline-offset: -2px; }
  .filter-chip.active { color: var(--text-inverse); background: var(--bg-inverse); }
  .filter-chip.active:hover { background: var(--bg-inverse-hover); }

  .filter-toggle, .filter-clear {
    ${pillStyle}
    flex: none;
    padding: 0 1.2rem;
    text-decoration: none;
  }

  .filter-toggle.active { color: var(--text-inverse); background: var(--bg-inverse); }
  .filter-clear { background: transparent; color: var(--accent); }

  @media (max-width: 760px) {
    .toolbar { gap: 0.4rem; }
    .filter-toggle, .filter-clear { width: 3.6rem; padding: 0; }
    .filter-clear span { display: none; }
  }

  /* a phone with the browser's text at double size: the buttons alone fill the row */
  @media (max-width: 15em) {
    .toolbar { flex-wrap: wrap; }
    .filter-chips { order: 1; flex-basis: 100%; }
  }
`

const sheet = css`
  .filters {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(15rem, 100%), 1fr));
    gap: 1.6rem;
  }

  h3 {
    margin: 0 0 0.4rem;
    padding-bottom: 0.8rem;
    border-bottom: 1px solid var(--border-subtle);
    color: var(--text-primary);
    font-size: 1.4rem;
  }

  .option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 4rem;
    font-size: 1.4rem;
    color: var(--text-secondary);
    text-decoration: none;
  }

  button.option {
    width: 100%;
    padding: 0;
    border: none;
    background: transparent;
    text-align: left;
    cursor: pointer;
  }
  .option.active, .option:hover { color: var(--text-primary); font-weight: 500; }
  .option svg { flex: none; }

  footer {
    position: sticky;
    bottom: -2.4rem;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    padding: 1.2rem 0;
    background: var(--bg-menu);
    border-top: 1px solid var(--border-subtle);
    font-size: 1.4rem;
  }

  footer button { ${pillStyle} margin-left: auto; }
  footer a { color: var(--accent); }
`

const filterOptions = (params: URLSearchParams, group: FilterGroup, hideShorts: boolean) => {
  const values = chosen(params, group)
  const legacy = group.param === 'duration' ? LEGACY_DURATIONS.filter(option => values.includes(option.value)) : []
  return [...legacy, ...group.options]
    .filter(option => !(hideShorts && group.param === 'type' && option.value === 'SHORTS'))
    .map(option => {
      const active = values.includes(option.value)
      const fixed = active && !removable(group)
      const query = fixed ? params.toString() : filterSearch(params, group, option.value)
      return {
        ...option,
        active,
        fixed,
        href: `/results?${query}`,
        save: () => writeSavedSearchFilters(new URLSearchParams(query)),
      }
    })
}

/** Search values stay in the address bar. Only actual picks update preferences for the next query. */
export const SearchTools = ({ params, hideShorts, unwatched, watched }: {
  params: URLSearchParams
  hideShorts: boolean
  unwatched: boolean
  watched: boolean
}) => {
  const mobile = useMediaQuery('(max-width: 760px)')
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const [editingDates, setEditingDates] = useState(false)
  const closeDates = useCallback(() => setEditingDates(false), [])
  useBackCloses(mobile && open && editingDates, closeDates)
  const dates = searchDates(params)
  const dateLabel = dates && (dates.from === dates.to ? dates.from : `${dates.from} to ${dates.to}`)
  useEffect(() => {
    if (!mobile) setOpen(false)
  }, [mobile])
  const active = hasActiveSearchFilters(params)
  const reset = `/results?${clearFilterSearch(params)}`
  const groups = FILTER_GROUPS.map(group => ({ group, options: filterOptions(params, group, hideShorts) }))
  return (
    <section css={style} aria-label='Search tools'>
      {!mobile && (
        <div className='filter-groups' role='group' aria-label='Search filters'>
          {groups.map(({ group, options }) => {
            const custom = group.param === 'upload_date' && dateLabel
            const detail = custom || options.filter(option => option.active).map(option => option.label).join(', ') || 'All'
            const multiple = group.param === 'features'
            return (
              <Menu
                key={group.param}
                label={group.label}
                align='start'
                trigger={
                  <button
                    type='button'
                    className={custom || params.has(group.param) ? 'filter-group active' : 'filter-group'}
                    title={`${group.label} · ${detail}`}
                  >
                    <span><small>{group.label}</small><strong className={custom ? 'date-range' : undefined}>{detail}</strong></span>
                    <ExpandMore size={20} />
                  </button>
                }
              >
                {options.map(option => (
                  <MenuItem
                    key={option.value}
                    label={option.label}
                    role={multiple ? 'menuitemcheckbox' : 'menuitemradio'}
                    checked={option.active}
                    initialFocus={option.active}
                    closeOnSelect={!multiple}
                    href={option.fixed ? undefined : option.href}
                    onSelect={option.fixed ? undefined : option.save}
                  />
                ))}
                {group.param === 'upload_date' && (
                  <MenuItem label='Custom range' icon={dates ? Check : undefined} onSelect={() => setEditingDates(true)} />
                )}
                {group.param === 'type' && hideShorts && <MenuItem href='/settings?section=home&setting=hide-shorts' label='Hide Shorts settings' />}
              </Menu>
            )
          })}
        </div>
      )}
      <div className='toolbar'>
        {mobile && (
          <button
            type='button'
            aria-label='Filters'
            aria-haspopup='dialog'
            aria-expanded={open}
            className={active ? 'filter-toggle active' : 'filter-toggle'}
            onClick={openDialogFromButton(() => setOpen(true))}
          >
            <Filter size={21} />
          </button>
        )}
        <div className='filter-chips'>
          {SEARCH_CHIPS.map(entry => {
            if ((entry.id === 'shorts' && hideShorts) || (entry.id === 'unwatched' && !unwatched)
              || (entry.id === 'watched' && !watched)) return null
            const query = chipSearch(params, entry)
            const selected = chipSelected(params, entry)
            return (
              <Link
                key={entry.id}
                href={`/results?${query}`}
                className={selected ? 'filter-chip active' : 'filter-chip'}
                aria-current={selected ? 'true' : undefined}
                onClick={() => writeSavedSearchFilters(new URLSearchParams(query))}
              >
                {entry.label}
              </Link>
            )
          })}
        </div>
        {active && (
          <Link href={reset} className='filter-clear' aria-label='Clear filters' onClick={clearSavedSearchFilters}>
            <Close size={18} /><span>Clear filters</span>
          </Link>
        )}
        <FeedViewButtons surface='search' />
      </div>
      {editingDates && <SearchDatesDialog params={params} close={closeDates} />}
      {mobile && open && !editingDates && (
        <Dialog title='Search filters' onClose={close}>
          <div css={sheet}>
            <div className='filters'>
              {groups.map(({ group, options }) => (
                <div key={group.param}>
                  <h3>{group.label}</h3>
                  {options.map(option => (
                    <Link
                      key={option.value}
                      className={option.active ? 'option active' : 'option'}
                      aria-current={option.active ? 'true' : undefined}
                      href={option.href}
                      onClick={(event: MouseEvent) => {
                        if (option.fixed) event.preventDefault()
                        else option.save()
                      }}
                    >
                      {option.label}
                      {option.active && <Check size={20} />}
                    </Link>
                  ))}
                  {group.param === 'upload_date' && (
                    <button
                      type='button'
                      className={dates ? 'option active' : 'option'}
                      onClick={() => setEditingDates(true)}
                    >
                      {dateLabel ?? 'Custom range'}
                      {dates && <Check size={20} />}
                    </button>
                  )}
                </div>
              ))}
            </div>
            <footer>
              {hideShorts && <Link href='/settings?section=home&setting=hide-shorts' onClick={close}>Hide Shorts settings</Link>}
              {active && <Link href={reset} onClick={clearSavedSearchFilters}>Clear filters</Link>}
              <button type='button' onClick={close}>Done</button>
            </footer>
          </div>
        </Dialog>
      )}
    </section>
  )
}
