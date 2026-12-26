import type { TargetedKeyboardEvent } from 'preact'
import type { SettingsSectionId } from './settings-sections'
import type { SettingsSearchItem } from './settings-search'

import { ArrowUpRight, Puzzle, ShieldCheck } from 'lucide-react'
import { Link } from 'wouter'

import { Account, AddOns, Bell, Captions, ChevronRight, Comments, Filter, Home, Palette, Videos } from '../components/symbols'
import { SETTINGS_SECTIONS, settingsHref } from './settings-sections'
import { settingsSearchHref } from './settings-search'

const icons = {
  home: Home,
  appearance: Palette,
  comments: Comments,
  extension: Puzzle,
  playback: Videos,
  player: Filter,
  subtitles: Captions,
  addons: AddOns,
  account: Account,
  notifications: Bell,
  privacy: ShieldCheck,
}

const groups = [...new Set(SETTINGS_SECTIONS.map(section => section.group))]
type Select = (section: SettingsSectionId, target?: string, keepFocus?: boolean) => void
const follow = (event: MouseEvent, action: () => void) => {
  if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  event.preventDefault()
  action()
}

/** The directory is a permanent sidebar on desktop and a single list of named destinations on phones. */
export const SettingsNavigation = ({ active, select, compact }: {
  active?: SettingsSectionId
  select: Select
  compact: boolean
}) => {
  const step = (id: SettingsSectionId, event: TargetedKeyboardEvent<HTMLAnchorElement>) => {
    const index = SETTINGS_SECTIONS.findIndex(item => item.id === id)
    const length = SETTINGS_SECTIONS.length
    const to = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? (index - 1 + length) % length
      : event.key === 'ArrowDown' || event.key === 'ArrowRight' ? (index + 1) % length
      : event.key === 'Home' ? 0 : event.key === 'End' ? length - 1 : undefined
    if (to === undefined || event.metaKey || event.altKey || event.ctrlKey) return
    event.preventDefault()
    const next = SETTINGS_SECTIONS[to]!.id
    if (!compact) select(next, undefined, true)
    document.getElementById('settings-nav-' + next)?.focus()
  }
  return (
    <nav className='settings-nav' aria-label='Settings'>
      {groups.map(group => (
        <div key={group} className='nav-group'>
          <h2>{group}</h2>
          {SETTINGS_SECTIONS.filter(section => section.group === group).map(({ id, label, hint }) => {
            const Icon = icons[id]
            return (
              <Link key={id} id={'settings-nav-' + id} href={settingsHref(id)} aria-label={label}
                aria-current={id === active ? 'page' : undefined}
                onClick={(event: MouseEvent) => follow(event, () => select(id, undefined, !compact))}
                onKeyDown={(event: TargetedKeyboardEvent<HTMLAnchorElement>) => step(id, event)}>
                <Icon size={22} aria-hidden='true' />
                <span>{label}{compact && <small>{hint}</small>}</span>
                {compact && <ChevronRight size={18} aria-hidden='true' />}
              </Link>
            )
          })}
        </div>
      ))}
    </nav>
  )
}

/** Result links can be copied or opened independently, including a control inside a closed disclosure. */
export const SettingsResults = ({ items, index, select }: {
  items: SettingsSearchItem[]
  index: number
  select: Select
}) => (
  <ul className='settings-results' id='settings-search-results' role='listbox' aria-label='Matching settings'>
    {items.map((item, i) => {
      const Icon = icons[item.section]
      return (
        <li role='none' key={item.id}>
          <Link role='option' id={'settings-option-' + item.id} aria-selected={index === i} href={settingsSearchHref(item)}
            onClick={(event: MouseEvent) => follow(event, () => select(item.section, item.id))}>
            <Icon size={22} aria-hidden='true' />
            <span>{item.label}<small>{item.breadcrumb}</small></span>
            <ArrowUpRight size={17} aria-hidden='true' />
          </Link>
        </li>
      )
    })}
  </ul>
)
