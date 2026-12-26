import type { TargetedEvent, TargetedKeyboardEvent } from 'preact'
import type { SettingsSectionId } from './settings-sections'

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Link, useLocation, useSearch } from 'wouter'

import { useDocumentTitle, useMediaQuery } from '../app'
import { CustomAppearance } from '../components/custom-appearance'
import { useExtensionExposed } from '../components/extension-notice'
import { PlayerCustomization } from '../components/player-customization'
import { Back, Close, Search } from '../components/symbols'
import { ErrorBoundary } from '../components/ui/error-boundary'
import { usesAccount } from '../engine/signed-in'
import { useSession } from '../session'
import { updateSettings, useSettings } from '../settings'
import { AccountSettings, NotificationSettings, PrivacySettings } from './settings/account'
import { CommentSettings, HomeSettings } from './settings/browsing'
import { AddOnSettings, PlaybackSettings, SubtitleSettings } from './settings/watching'
import { SettingsNavigation, SettingsResults } from './settings-navigation'
import { searchSettings, SETTINGS_SEARCH_ITEMS } from './settings-search'
import { readSettingsSection, readSettingsTarget, SETTINGS_SECTIONS, settingsHref } from './settings-sections'
import { settingsStyle } from './settings/style'

const compactWidth = '(max-width: 840px)'

/** Follow only known search targets. Some YouTube controls arrive after the local preferences. */
const revealSetting = (panel: HTMLElement, section: SettingsSectionId, key: string) => {
  const item = SETTINGS_SEARCH_ITEMS.find(entry => entry.id === key && entry.section === section)
  if (!item) return
  let cleanup: (() => void) | undefined
  const reveal = () => {
    const primary = panel.querySelector<HTMLElement>(item.targetSelector)
    const fallback = item.fallbackSelector ? panel.querySelector<HTMLElement>(item.fallbackSelector) : undefined
    if (fallback?.hasAttribute('data-setting-loading') || primary?.hasAttribute('data-setting-loading')) return false
    const field = [primary, fallback].find(found => found && !found.matches(':disabled'))
    if (!field) return false
    for (let node: HTMLElement | null = field; node; node = node.parentElement) {
      if (node instanceof HTMLDetailsElement) node.open = true
    }
    const target = field.matches('button, input, select, a, summary, [tabindex]') ? field
      : field.querySelector<HTMLElement>('button:enabled, input:enabled, select:enabled, a, summary') ?? field
    if (target.tabIndex < 0 && !target.hasAttribute('tabindex')) target.tabIndex = -1
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'center', behavior: 'instant' })
    const row = target.closest('.row, .setting-result-target') ?? target
    row.classList.add('search-highlight')
    const timer = window.setTimeout(() => row.classList.remove('search-highlight'), 1800)
    cleanup = () => {
      window.clearTimeout(timer)
      row.classList.remove('search-highlight')
    }
    return true
  }
  const observer = new MutationObserver(() => { if (reveal()) observer.disconnect() })
  if (!reveal()) observer.observe(panel, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled', 'data-setting-target'] })
  const stop = () => observer.disconnect()
  const timeout = window.setTimeout(stop, 15_000)
  // A delayed account reply must not take focus back after the user moved on.
  document.addEventListener('pointerdown', stop, { once: true })
  document.addEventListener('keydown', stop, { once: true })
  return () => {
    stop()
    window.clearTimeout(timeout)
    document.removeEventListener('pointerdown', stop)
    document.removeEventListener('keydown', stop)
    cleanup?.()
  }
}

/** One routed settings page. Desktop keeps its sidebar and phones start at the section directory. */
export const SettingsPage = () => {
  useDocumentTitle('Settings')
  const compact = useMediaQuery(compactWidth)
  const [, navigate] = useLocation()
  const search = useSearch()
  const [hash, setHash] = useState(location.hash)
  const section = readSettingsSection(search, hash)
  const target = readSettingsTarget(search, hash)
  const meta = SETTINGS_SECTIONS.find(item => item.id === section)!
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(0)
  const settings = useSettings()
  const input = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const panel = useRef<HTMLElement>(null)
  const returnTo = useRef<SettingsSectionId | undefined>(undefined)
  const [navigation, setNavigation] = useState(0)
  const lastNavigation = useRef<number | undefined>(undefined)
  const preserveFocus = useRef(false)
  const session = useSession()
  const extension = useExtensionExposed()
  const directory = compact && !search && !hash
  const searching = Boolean(query.trim())
  const Heading = compact && !directory ? 'h1' : 'h2'
  const results = searching ? searchSettings(query, {
    hasChannelHandle: Boolean(session.signedIn && session.handle),
    signedIn: usesAccount(),
  }) : []
  const index = Math.min(highlight, results.length - 1)
  const selected = results[index]
  const optionId = selected && 'settings-option-' + selected.id
  const props = { settings, onUpdate: updateSettings }

  useEffect(() => {
    const sync = () => {
      setHash(location.hash)
      setQuery('')
      setHighlight(0)
      setNavigation(value => value + 1)
    }
    // Header links can change the target while Settings stays mounted. Opening a dialog adds only a history layer.
    const onPush = () => {
      if (location.pathname === '/settings' && !history.state?.layers) sync()
    }
    window.addEventListener('pushState', onPush)
    window.addEventListener('hashchange', sync)
    window.addEventListener('popstate', sync)
    return () => {
      window.removeEventListener('pushState', onPush)
      window.removeEventListener('hashchange', sync)
      window.removeEventListener('popstate', sync)
    }
  }, [])

  const select = (next: SettingsSectionId, key?: string, keepFocus = false) => {
    const href = settingsHref(next, key)
    if (directory) returnTo.current = next
    preserveFocus.current = keepFocus
    setQuery('')
    setHighlight(0)
    setHash('')
    if (directory || hash || section !== next || target !== key) {
      navigate(href, { state: { fromSettingsList: directory } })
    }
    setNavigation(value => value + 1)
  }

  useLayoutEffect(() => {
    // Clearing a query remounts the page. Only a navigation may take focus from Search.
    if (searching || lastNavigation.current === navigation) return
    lastNavigation.current = navigation
    const keep = preserveFocus.current
    preserveFocus.current = false
    if (directory) {
      const link = returnTo.current && document.getElementById('settings-nav-' + returnTo.current)
      if (!link) return
      link.focus({ preventScroll: true })
      // History can restore its scroll position after focus. Once it does,
      // reveal the whole row between the fixed header and phone navigation.
      const frame = requestAnimationFrame(() => {
        if (document.activeElement === link) link.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      })
      return () => cancelAnimationFrame(frame)
    }
    if (navigation) {
      window.scrollTo({ top: 0, behavior: 'instant' })
      if (!keep) heading.current?.focus({ preventScroll: true })
    }
    if (target && panel.current) return revealSetting(panel.current, section, target)
  }, [navigation, section, target, directory, searching])

  useEffect(() => {
    if (optionId) document.getElementById(optionId)?.scrollIntoView({ block: 'nearest' })
  }, [optionId])

  const clear = () => {
    setQuery('')
    setHighlight(0)
    input.current?.focus()
  }
  const onSearchKey = (event: TargetedKeyboardEvent<HTMLInputElement>) => {
    if (event.isComposing) return
    if (event.key === 'Escape' && query) {
      event.preventDefault()
      clear()
    } else if (selected && event.key === 'Enter') {
      event.preventDefault()
      select(selected.section, selected.id)
    } else if (selected && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      setHighlight((index + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
    }
  }

  const content = () => {
    switch (section) {
      case 'home': return <HomeSettings {...props} />
      case 'appearance': return <CustomAppearance {...props} />
      case 'comments': return <CommentSettings {...props} />
      case 'playback': return <PlaybackSettings {...props} />
      case 'player': return <PlayerCustomization {...props} />
      case 'subtitles': return <SubtitleSettings {...props} />
      case 'addons': return <AddOnSettings {...props} />
      case 'account': return <AccountSettings {...props} session={session} extension={extension} />
      case 'notifications': return <NotificationSettings session={session} />
      case 'privacy': return <PrivacySettings {...props} session={session} />
    }
  }

  return (
    <main css={settingsStyle} data-settings-page={directory ? 'directory' : section}>
      <div className='settings-sidebar'>
        <div className='settings-tools'>
          {compact && !directory ? (
            <Link href='/settings' className='settings-back' aria-label='Back to Settings'
              onClick={(event: MouseEvent) => {
                if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
                event.preventDefault()
                returnTo.current = section
                clear()
                if (history.state?.fromSettingsList) history.back()
                else {
                  setHash('')
                  navigate('/settings', { replace: true })
                  setNavigation(value => value + 1)
                }
              }}>
              <Back size={22} aria-hidden='true' />
            </Link>
          ) : <h1>Settings</h1>}
          <div className='settings-search'>
            <Search size={20} aria-hidden='true' />
            <input
              ref={input}
              type='search'
              role='combobox'
              aria-autocomplete='list'
              aria-expanded={Boolean(results.length)}
              aria-controls={results.length ? 'settings-search-results' : undefined}
              aria-activedescendant={optionId}
              aria-label='Search settings'
              placeholder='Search settings'
              value={query}
              onInput={(event: TargetedEvent<HTMLInputElement>) => {
                setQuery(event.currentTarget.value)
                setHighlight(0)
              }}
              onKeyDown={onSearchKey}
            />
            {query && <button type='button' aria-label='Clear settings search' onClick={clear}><Close size={18} /></button>}
            <span className='sr-only' role='status'>
              {searching && (results.length ? `Matching settings: ${results.length}` : 'No matching settings')}
            </span>
          </div>
        </div>
        {(!compact || (directory && !searching)) && (
          <SettingsNavigation active={searching || directory ? undefined : section} select={select} compact={compact} />
        )}
      </div>
      {(!directory || searching) && (
        <section className='settings-panel' ref={panel} aria-labelledby='settings-section-heading'>
          <Heading id='settings-section-heading' tabIndex={-1} ref={heading} className='headline'>
            {searching ? 'Search results' : meta.label}
          </Heading>
          {searching ? (
            results.length ? <SettingsResults items={results} index={index} select={select} />
              : <div className='search-empty'><p>No matching settings</p><button className='choice' type='button' onClick={clear}>Clear search</button></div>
          ) : <ErrorBoundary key={section}>{content()}</ErrorBoundary>}
        </section>
      )}
    </main>
  )
}

export default SettingsPage
