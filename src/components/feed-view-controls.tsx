import type { FeedLayoutSurface } from '../feeds/settings'
import type { SubscriptionType } from '../subscriptions/timeline'

import { css } from '@emotion/react'

import { Grid, List, Settings } from './symbols'
import { chipStyle } from './ui/choice-styles'
import { setFeedLayout, toggleCustomFeedFilter, useFeedViewSettings } from '../feeds/settings'

const buttonsStyle = css`
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  margin-left: auto;

  .view-btn {
    width: 3.6rem;
    height: 3.6rem;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .view-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .view-btn.active {
    background: var(--bg-chip);
    color: var(--text-primary);
  }
`

const filterChipsStyle = css`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.8rem;

  .custom-chip {
    ${chipStyle}
  }
`

const contentTypesStyle = css`
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.8rem;
  min-width: 0;

  button { ${chipStyle} }

  @media (max-width: 820px) {
    gap: 0.5rem;

    button { padding-inline: 0.8rem; }
  }
`

/** The kinds of uploads that a page can show alone, without Shorts where they are hidden. */
export const ContentTypeButtons = ({ types, type, hideShorts, onChange }: {
  types: readonly SubscriptionType[]
  type: SubscriptionType
  hideShorts: boolean
  onChange: (type: SubscriptionType) => void
}) => (
  <div css={contentTypesStyle} role='group' aria-label='Content type'>
    {types.filter(label => !hideShorts || label !== 'Shorts').map(label => (
      <button key={label} type='button' aria-pressed={type === label} onClick={() => onChange(label)}>
        {label}
      </button>
    ))}
  </div>
)

/** Posts use the layout switch without the video display settings. */
export const FeedViewButtons = (
  { surface, panelOpen, onTogglePanel }: {
    surface: FeedLayoutSurface
    panelOpen?: boolean
    onTogglePanel?: () => void
  },
) => {
  const settings = useFeedViewSettings()
  const layout = settings.layouts[surface]

  return (
    <div css={buttonsStyle} className='feed-view-buttons' role='group' aria-label='Feed view controls'>
      <button
        type='button'
        className={layout === 'grid' ? 'view-btn active' : 'view-btn'}
        aria-label='Grid view'
        aria-pressed={layout === 'grid'}
        title='Grid view'
        onClick={() => setFeedLayout(surface, 'grid')}
      >
        <Grid size={20} filled={layout === 'grid'} />
      </button>
      <button
        type='button'
        className={layout === 'list' ? 'view-btn active' : 'view-btn'}
        aria-label='List view'
        aria-pressed={layout === 'list'}
        title='List view'
        onClick={() => setFeedLayout(surface, 'list')}
      >
        <List size={20} filled={layout === 'list'} />
      </button>
      {onTogglePanel && (
        <button
          type='button'
          className={panelOpen ? 'view-btn active' : 'view-btn'}
          aria-label='Feed display settings'
          aria-expanded={panelOpen}
          title='Feed display settings'
          onClick={onTogglePanel}
        >
          <Settings size={20} filled={panelOpen} />
        </button>
      )}
    </div>
  )
}

/** Custom filter chips created by the user in the Feed Settings side panel. */
export const FeedFilterChips = () => {
  const settings = useFeedViewSettings()
  if (settings.customFilters.length === 0) return null

  return (
    <div css={filterChipsStyle} className='feed-custom-chips' role='group' aria-label='Custom filters'>
      {settings.customFilters.map((filter) => {
        const active = settings.activeCustomFilterIds.includes(filter.id)
        return (
          <button
            key={filter.id}
            type='button'
            className='custom-chip'
            aria-pressed={active}
            onClick={() => toggleCustomFeedFilter(filter.id)}
          >
            {filter.name}
          </button>
        )
      })}
    </div>
  )
}
