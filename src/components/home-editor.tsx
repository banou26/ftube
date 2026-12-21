import type { TargetedEvent, TargetedKeyboardEvent } from 'preact'
import type { HomePreferences, HomeTag } from '../feeds/home-tags'
import type { FeedViewSettings } from '../feeds/settings'
import type { Group } from '../groups/store'

import { css } from '@emotion/react'
import { useRef, useState } from 'preact/hooks'

import { addTags, HOME_FORMATS, homeEdit, labelForTag, parseHomeTags, tagKey } from '../feeds/home-tags'
import { getFeedViewSettings } from '../feeds/settings'
import { groupTreeOrder } from '../groups/store'
import { Check, Close } from './symbols'
import { chipStyle, pillStyle } from './ui/choice-styles'
import { Dialog } from './ui/dialog'

const style = css`
  display: grid;
  gap: 2rem;
  min-width: 0;
  font-size: 1.4rem;

  section { min-width: 0; }
  h3 { font-size: 1.5rem; font-weight: 500; margin: 0 0 1rem; }
  .entry {
    display: flex;
    align-items: center;
    background: var(--bg-input);
    border: 1px solid var(--border-subtle);
    border-radius: 0.8rem;
    padding: 0.4rem;
    min-width: 0;
  }

  .entry:focus-within { border-color: var(--accent); }
  .entry input, select {
    min-width: 0;
    padding: 0 0.8rem;
    height: 3.6rem;
    color: var(--text-primary);
    border: none;
    background: transparent;
    font: inherit;
  }

  select { cursor: pointer; max-width: 12rem; }
  option { color: var(--text-primary); background: var(--bg-menu); }
  .entry input { flex: 1; }
  .entry button, .choices button { ${chipStyle} }
  .choices, .tags {
    display: flex;
    gap: 0.6rem;
    flex-wrap: wrap;
    max-height: 17rem;
    overflow: auto;
    margin: 1rem -0.3rem 0;
    padding: 0.3rem;
    scrollbar-width: thin;
  }

  .choices button, .tag, .suggestion {
    display: inline-flex;
    align-items: center;
    min-width: 0;
    max-width: 100%;
    border-radius: 0.8rem;
    min-height: 3.4rem;
    gap: 0.2rem;
    font-size: 1.3rem;
  }

  .choices button {
    flex: 0 1 auto;
    white-space: normal;
    overflow-wrap: anywhere;
    height: auto;
  }

  .tag {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .tag.excluded { background: var(--bg-chip); color: var(--text-primary); }
  .tag button, .suggestion button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: inherit;
    background: transparent;
    color: inherit;
    min-height: 3.4rem;
    padding: 0 0.7rem;
    font: inherit;
    font-weight: 500;
    cursor: pointer;
  }

  .tag .value, .suggestion .value {
    padding-left: 1rem;
    min-width: 0;
    overflow-wrap: anywhere;
    gap: 0.6rem;
    text-align: left;
  }

  .tag .value:hover, .suggestion .value:hover { text-decoration: underline; }
  .tag .remove:hover, .suggestion .remove:hover { background: color-mix(in srgb, currentColor 15%, transparent); }
  .tag button:focus-visible { outline: 2px solid currentColor; outline-offset: -4px; }
  .suggestion {
    background: color-mix(in srgb, var(--brand-red) 10%, var(--bg-chip));
    color: var(--text-primary);
  }

  .suggestion svg { flex: none; }
  .muted { color: var(--text-secondary); font-size: 1.25rem; margin: 0.8rem 0 0; overflow-wrap: anywhere; }
  .more { ${chipStyle} }
  footer {
    display: flex;
    justify-content: flex-end;
    gap: 0.8rem;
    position: sticky;
    bottom: 0;
    background: var(--bg-menu);
    padding-top: 1rem;
    border-top: 1px solid var(--border-subtle);
  }

  footer button { ${pillStyle} }
  footer .save, footer .save:hover { color: var(--action-ink); background: var(--action-fill); }
  @media (max-width: 540px) {
    gap: 1.4rem;
    .entry { display: grid; grid-template-columns: minmax(0, 1fr) auto; }
    .entry input { grid-row: 2; grid-column: 1 / -1; }
    .entry select { width: 100%; max-width: none; }
  }
`

type Section = 'tags' | 'excluded'
type EditorProps = {
  settings: FeedViewSettings
  groups: readonly Group[]
  topics: readonly string[]
  channels: readonly string[]
  onSave: (draft: HomePreferences) => void
  onClose: () => void
}

const TagSection = ({ field, draft, onChange, groups, topics, channels, settings }: Omit<EditorProps, 'onSave' | 'onClose'> & {
  field: Section
  draft: HomePreferences
  onChange: (next: HomePreferences) => void
}) => {
  const [kind, setKind] = useState<HomeTag['kind']>('keyword')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<HomeTag>()
  const [expanded, setExpanded] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const positive = field === 'tags'
  const heading = positive ? 'Your tags' : 'Excluded content'
  const section = draft[field]
  const label = (tag: HomeTag) => labelForTag(tag, groups)
  const matches = (value: string) => value.toLowerCase().includes(query.trim().toLowerCase())
  const remove = (tag: HomeTag) => ({ ...draft, [field]: section.filter(item => tagKey(item) !== tagKey(tag)) })
  const apply = (tags: HomeTag[], rest = '') => {
    if (!tags.length) {
      setInvalid(true)
      return
    }
    onChange(addTags(editing ? remove(editing) : draft, field, tags))
    setEditing(undefined)
    setInvalid(false)
    setQuery(rest)
    input.current?.focus()
  }
  const submit = (text: string, rest = '') => {
    const additions = parseHomeTags(kind, text, groups)
    if (additions.length !== text.split(',').filter(part => part.trim()).length) {
      setInvalid(true)
      return
    }
    apply(additions, rest)
  }
  const change = (event: TargetedEvent<HTMLInputElement>) => {
    const value = event.currentTarget.value
    setInvalid(false)
    const comma = value.lastIndexOf(',')
    if (comma < 0 || ('isComposing' in event && event.isComposing)) setQuery(value)
    else {
      setQuery(value)
      submit(value.slice(0, comma), value.slice(comma + 1).trimStart())
    }
  }

  const saved = new Set(section.map(tagKey))
  const options: HomeTag[] = kind === 'group'
    ? groupTreeOrder(groups).map(({ group }) => ({ kind, value: group.id }))
    : (kind === 'format' ? HOME_FORMATS : kind === 'channel' ? channels : topics).map(value => ({ kind, value }))
  const choices = options.filter(option => !saved.has(tagKey(option)) && matches(label(option)))
  const limit = expanded ? choices.length : kind === 'keyword' && positive ? 3 : 8
  const suggestions = positive && kind === 'keyword' && !query
  const available = suggestions ? choices.filter(tag =>
    !draft.hiddenTopics.includes(tag.value.toLowerCase())
    && !draft.excluded.some(rule => tagKey(rule) === tagKey(tag))
    && !settings.blockedKeywords.some(word => tag.value.toLowerCase().includes(word.toLowerCase()))) : choices
  const current = section.filter(tag => matches(label(tag)))
  const global = [...settings.blockedKeywords, ...settings.blockedChannels].filter(matches)
  return (
    <section aria-label={heading}>
      <h3>{heading}</h3>
      <div className='entry'>
        <select
          aria-label={positive ? 'Tag type' : 'Exclusion type'}
          value={kind}
          onChange={(event: TargetedEvent<HTMLSelectElement>) => {
            setKind(event.currentTarget.value as HomeTag['kind'])
            setQuery('')
            setEditing(undefined)
            setExpanded(false)
            setInvalid(false)
          }}
        >
          <option value='keyword'>Keyword</option>
          <option value='channel'>Channel</option>
          <option value='format'>Format</option>
          <option value='group'>Group</option>
        </select>
        <input
          type='search'
          ref={input}
          value={query}
          aria-label={positive ? 'Search or add tags' : 'Search or add exclusions'}
          placeholder={positive ? 'Search or add tags' : 'Search or add exclusions'}
          aria-invalid={invalid}
          onInput={change}
          onKeyDown={(event: TargetedKeyboardEvent<HTMLInputElement>) => {
            if (event.key === 'Enter' && !event.isComposing) {
              event.preventDefault()
              submit(query)
            }
          }}
        />
        <button type='button' disabled={!query.trim()} onClick={() => submit(query)}>{editing ? 'Replace' : 'Add'}</button>
      </div>
      {invalid && <p className='muted' role='alert'>{kind === 'group' || kind === 'format' ? 'Choose an available option.' : 'Use up to 120 characters per entry.'}</p>}
      {current.length > 0 && (
        <div className='tags'>
          {current.map(tag => (
            <span className={positive ? 'tag' : 'tag excluded'} key={tagKey(tag)}>
              <button
                type='button' className='value' aria-label={`Edit ${tag.kind} ${label(tag)}`}
                onClick={() => {
                  setKind(tag.kind)
                  setEditing(tag)
                  setInvalid(false)
                  setQuery(tag.kind === 'group' ? '' : tag.value)
                  input.current?.focus()
                  requestAnimationFrame(() => input.current?.select())
                }}
              >{label(tag)}</button>
              <button type='button' className='remove' aria-label={`Remove ${label(tag)}`} onClick={() => {
                onChange(remove(tag))
                if (editing && tagKey(editing) === tagKey(tag)) {
                  setEditing(undefined)
                  setQuery('')
                }
              }}><Close size={16} /></button>
            </span>
          ))}
        </div>
      )}
      {available.length > 0 && (
        <div className='choices' aria-label={suggestions ? 'Suggested tags' : 'Available options'}>
          {available.slice(0, limit).map(tag => suggestions
            ? (
              <span className='suggestion' key={tagKey(tag)}>
                <button type='button' className='value' aria-label={`Accept ${tag.value}`} onClick={() => apply([tag])}>
                  <Check size={16} />{tag.value}
                </button>
                <button type='button' className='remove' aria-label={`Dismiss ${tag.value}`} onClick={() =>
                  onChange({ ...draft, hiddenTopics: [...draft.hiddenTopics, tag.value.toLowerCase()] })}>
                  <Close size={16} />
                </button>
              </span>
              )
            : <button type='button' key={tagKey(tag)} onClick={() => apply([tag])}>{label(tag)}</button>)}
          {available.length > (suggestions ? 3 : 8) && (
            <button type='button' className='more' aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? 'Show fewer' : 'Show more'}
            </button>
          )}
        </div>
      )}
      {!positive && global.length > 0 && <p className='muted'>Hidden across YouTube · {global.join(', ')}</p>}
    </section>
  )
}

/** Keep edits in the dialog until Save, including changes to suggestions and group membership filters. */
export const HomeEditor = ({ settings, onSave, onClose, ...rest }: EditorProps) => {
  const [opened] = useState(settings.home)
  const [draft, setDraft] = useState(opened)
  return (
    <Dialog title='Personalized feed' onClose={onClose} wide>
      <div css={style}>
        {(['tags', 'excluded'] as const).map(field =>
          <TagSection key={field} field={field} draft={draft} onChange={setDraft} settings={settings} {...rest} />)}
        <footer>
          <button type='button' onClick={onClose}>Cancel</button>
          <button type='button' className='save' onClick={() => onSave(homeEdit(getFeedViewSettings().home, opened, draft))}>Save</button>
        </footer>
      </div>
    </Dialog>
  )
}

export default HomeEditor
