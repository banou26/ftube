import type { TargetedEvent } from 'preact'
import type { CustomizationTabId, SettingsSectionId } from './settings-sections'

import {
  Bell, Captions, Cloud, LayoutPanelTop, MonitorPlay, Palette, Settings2, ShieldCheck, SkipForward, SlidersHorizontal, Timer,
} from 'lucide-react'
import { Link, useLocation } from 'wouter'

import { settingsTopicHref } from './settings-sections'

/** The narrow navigation uses the same links, icons and accessible names as the sidebar. */
export const sectionIcons = {
  general: SlidersHorizontal,
  notifications: Bell,
  customization: Palette,
  'time-management': Timer,
  playback: MonitorPlay,
  privacy: ShieldCheck,
  advanced: Settings2,
}

const shortcuts = [
  { label: 'Player layout', section: 'customization', tab: 'player', group: 'bar', Icon: LayoutPanelTop },
  { label: 'Subtitles', section: 'playback', group: 'captions', Icon: Captions },
  { label: 'SponsorBlock & DeArrow', section: 'playback', group: 'addons', Icon: SkipForward },
  { label: 'Settings sync', section: 'privacy', group: 'sync', Icon: Cloud },
] as const

/** Direct links into the longer sections, with ordinary browser navigation and open-in-new-tab behavior. */
export const SettingsShortcuts = ({ onChoose }: {
  onChoose: (section: SettingsSectionId, tab?: CustomizationTabId) => void
}) => (
  <nav className='quick-access' id='quick-settings' aria-label='Quick access'>
    <h2>Quick access</h2>
    {shortcuts.map(item => {
      const { label, section, group, Icon } = item
      const tab = 'tab' in item ? item.tab : undefined
      return (
        <Link key={group} href={settingsTopicHref(section, group, tab)}
          onClick={(event: MouseEvent) => {
            if (event.button === 0 && !event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey) onChoose(section, tab)
          }}>
          <Icon size={16} strokeWidth={1.7} aria-hidden='true' />
          {label}
        </Link>
      )
    })}
  </nav>
)

/** Show one topic or return to the whole section. The URL is the only state, including Back and Forward. */
export const SettingsTopics = ({ section, tab, topics, active }: {
  section: SettingsSectionId
  tab: CustomizationTabId
  topics: readonly (readonly [string, string])[]
  active?: string
}) => {
  const [, navigate] = useLocation()
  if (!topics.length) return null
  const choices = [['', 'All'] as const, ...topics]
  const href = (id: string) => settingsTopicHref(section, id, tab)
  return (
    <div className='topic-picker'>
      <nav className='topics' aria-label='Filter by topic'>
        {choices.map(([id, label]) => (
          <Link key={id} href={href(id)} replace={id === (active ?? '')}
            aria-current={id === (active ?? '') ? 'location' : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <label className='topic-select'>
        <span>Topic</span>
        <select aria-label='Filter by topic' value={active ?? ''} onChange={(event: TargetedEvent<HTMLSelectElement>) =>
          navigate(href(event.currentTarget.value))}>
          {choices.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
    </div>
  )
}
