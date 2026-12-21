import type { PreferenceProps } from '../../components/settings-fields'
import type { SessionState } from '../../session'
import type { Access } from '../../social'
import type { LiveActivitySettings } from '../../social/live-activity-settings'

import { ArrowUpRight, ChevronRight, Copy } from 'lucide-react'
import { useEffect, useState } from 'preact/hooks'
import { Link } from 'wouter'

import { EXTENSION_URL } from '../../components/extension-notice'
import { CheckboxRow, Disclosure, SelectRow, SettingsGroup } from '../../components/settings-fields'
import { showToast } from '../../components/ui/toast'
import { YouTubeAccountSettings } from '../../components/youtube-account-settings'
import { YoutubeLinksSettings } from '../../components/youtube-links-settings'
import { checkGroups, useGroupSyncStatus } from '../../groups/sync-live'
import { atHandle } from '../../session'
import { getSettings } from '../../settings'
import { SOCIAL_SITE_URL } from '../../social/live-activity'
import { loadedLiveActivitySocial, loadLiveActivitySocial, type LiveActivitySocial } from '../../social/live-activity-bridge'
import { LIVE_ACTIVITY_STATUS_DISPLAY_OPTIONS } from '../../social/live-activity-settings'

const SettingsSync = () => {
  const { settingsState, lib } = useGroupSyncStatus()
  const [busy, setBusy] = useState(false)
  const sync = async () => {
    if (!lib || busy) return
    setBusy(true)
    try {
      if (settingsState === 'signed-out' && !await lib.account.login()) return
      if (settingsState === 'locked' && !await lib.fs.unlock()) return
      await checkGroups()
    } catch {
      showToast('Could not sync settings. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const status = settingsState === 'synced' ? 'Synced with FKN'
    : settingsState === 'signed-out' ? 'Signed out of FKN'
    : settingsState === 'locked' ? 'Storage locked'
    : settingsState === 'error' ? 'Sync failed. Changes saved locally.'
    : settingsState === 'unavailable' ? 'Sync unavailable' : 'Checking FKN…'
  return (
    <SettingsGroup title='Settings sync'>
      <div className='row' data-setting-target='settings-sync' tabIndex={-1}>
        <span className='row-label' role='status'>{busy ? 'Syncing…' : status}</span>
        {lib && settingsState && (
          <button type='button' className='choice' disabled={busy} onClick={() => void sync()}>
            {settingsState === 'signed-out' ? 'Sign in to FKN' : settingsState === 'locked' ? 'Unlock' : 'Sync now'}
          </button>
        )}
      </div>
    </SettingsGroup>
  )
}

type SessionProps = { session: SessionState }

/** Keep YouTube's active identity separate from the FKN account that syncs preferences. */
export const AccountSettings = ({ settings, onUpdate, session, extension }: PreferenceProps & SessionProps & {
  extension: boolean | undefined
}) => {
  const handle = session.signedIn && session.handle ? atHandle(session.handle) : undefined
  const copyHandle = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      showToast('Channel handle copied')
    } catch {
      showToast('Copy failed')
    }
  }
  return (
    <>
      <SettingsGroup title='YouTube account'>
        <div className='row'>
          <span className='row-label'>
            {session.signedIn ? session.name ?? handle ?? 'Signed in'
              : session.retry ? 'Account unavailable' : session.ready ? 'Signed out' : 'Checking account…'}
          </span>
          {session.retry ? (
            <button type='button' className='choice' data-setting-target='youtube-account' onClick={session.retry}>Retry account check</button>
          ) : (
            <Link className='action-pill' data-setting-target='youtube-account' href={session.signedIn ? '/account' : '/signin'}>
              {session.signedIn ? 'Manage account' : 'Sign in'}
            </Link>
          )}
        </div>
        {handle && (
          <div className='row'>
            <span className='row-label'>Channel handle</span>
            <button type='button' className='choice' data-setting-target='channel-handle' aria-label={`Copy channel handle ${handle}`}
              onClick={() => void copyHandle(handle)}>
              {handle}<Copy size={15} aria-hidden='true' />
            </button>
          </div>
        )}
      </SettingsGroup>
      <SettingsSync />
      <SettingsGroup title='Browser extension'>
        <div className='row'>
          <span className='row-label'>{extension === undefined ? 'Checking extension…' : extension ? 'FKN extension connected' : 'FKN relay'}</span>
          {extension === false && (
            <a className='action-pill' href={EXTENSION_URL} target='_blank' rel='noreferrer'>
              Get the extension <ArrowUpRight size={16} aria-hidden='true' />
            </a>
          )}
        </div>
        {extension === false && (
          <CheckboxRow label='Offer the extension in the header' targetId='offer-extension' checked={settings.suggestExtension}
            onChange={() => onUpdate({ suggestExtension: !settings.suggestExtension })} />
        )}
        <YoutubeLinksSettings />
      </SettingsGroup>
    </>
  )
}

/** Signed-out viewers have one sign-in action. Channel-specific preferences live in the subscription directory. */
export const NotificationSettings = ({ session }: SessionProps) => (
  <>
    {session.signedIn && (
      <SettingsGroup title='Subscriptions'>
        <Link className='settings-action' data-setting-target='channel-notifications' href='/feed/channels'>
          Manage channel notifications <ChevronRight size={18} aria-hidden='true' />
        </Link>
      </SettingsGroup>
    )}
    <YouTubeAccountSettings page='NOTIFICATIONS' signedIn={session.signedIn} />
  </>
)

const LIVE_ACTIVITY_STATUS_COPY = {
  checking: 'Checking Social...',
  allowed: 'Connected through Social.',
  asked: 'Approve FTube in Social.',
  off: 'Not approved in Social.',
  setup: 'Set up Social first.',
  locked: 'Unlock Social to share.',
  'signed-out': 'Sign in to FKN to share.',
  unavailable: 'Social unavailable.',
} as const

type LiveActivityStatusKey = keyof typeof LIVE_ACTIVITY_STATUS_COPY

const liveActivityStatusOf = (access: Access | undefined): LiveActivityStatusKey => {
  if (!access) return 'checking'
  if (!access.ready) return access.reason
  if (access.activity) return 'allowed'
  return access.asked.includes('activity') ? 'asked' : 'off'
}

const UNAVAILABLE: Access = { ready: false, reason: 'unavailable' }

/**
 * `@banou/social`, loaded with the broker frame as the page opens, and Social's access as it answers now and after
 * each change. Social's popup opens only from a call made inside the click, before any await, which a lazy import in
 * the click would come after.
 */
const useLiveActivitySocial = () => {
  const [social, setSocial] = useState<LiveActivitySocial | undefined>(loadedLiveActivitySocial)
  const [access, setAccess] = useState<Access>()
  useEffect(() => {
    let live = true
    void loadLiveActivitySocial().then((loaded) => {
      if (live) setSocial(loaded)
    }, () => {
      if (live) setAccess(UNAVAILABLE)
    })
    return () => {
      live = false
    }
  }, [])
  useEffect(() => social?.onAccess(setAccess), [social])
  return { social, access, setAccess }
}

const activityChoices = [
  ['videos', 'Share videos', 'videos'],
  ['shorts', 'Share Shorts', 'shorts'],
  ['livestreams', 'Share livestreams', 'livestreams'],
  ['showChannel', 'Show channel name and avatar', 'channel'],
  ['showThumbnail', 'Show video thumbnail', 'thumbnail'],
  ['showTimestamps', 'Show playback progress', 'timestamps'],
  ['showButtons', 'Show Watch on FTube button and links', 'buttons'],
  ['showWhilePaused', 'Keep showing while paused', 'paused'],
] as const

const LiveActivity = ({ settings, onUpdate }: PreferenceProps) => {
  const { social, access, setAccess } = useLiveActivitySocial()
  const [busy, setBusy] = useState(false)
  const state = liveActivityStatusOf(access)
  const enabled = settings.shareLiveActivity
  const options = settings.liveActivity
  const patch = (values: Partial<LiveActivitySettings>) => onUpdate({ liveActivity: { ...getSettings().liveActivity, ...values } })
  const sync = async (request: Promise<Access>, disconnect = false) => {
    setBusy(true)
    try {
      const next = await request
      setAccess(next)
      if (disconnect && next.ready && !next.activity) {
        onUpdate({ shareLiveActivity: false })
        showToast('Disconnected from Social live activity')
      }
    } catch {
      showToast('Could not reach Social. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const ask = () => { if (social) void sync(social.ask({ activity: true })) }
  const action = (label: string, onClick: () => void) => (
    <button type='button' className='choice' disabled={busy || !social} onClick={onClick}>{label}</button>
  )
  return (
    <SettingsGroup title='Live activity'>
      <CheckboxRow label='Share what I watch on Discord' targetId='share-live-activity' checked={enabled}
        onChange={() => {
          // before Social's first answer it may well allow this already, so Request access asks once it said no
          if (!enabled && access && state !== 'allowed') ask()
          onUpdate({ shareLiveActivity: !enabled })
        }} />
      {enabled && (
        <>
          <div className='row'>
            <span className='sub-note' data-live-activity-status={state}>{LIVE_ACTIVITY_STATUS_COPY[state]}</span>
            <div className='inline-fields'>
              {state === 'asked' && action('Approve in Social', () => social && void sync(social.setup('apps')))}
              {state === 'allowed' && action('Discord settings', () => social && void sync(social.setup('integrations')))}
              {(state === 'asked' || state === 'allowed') && action('Disconnect', () => social && void sync(social.stop('activity'), true))}
              {state === 'off' && action('Request access', ask)}
              {state === 'setup' && action('Set up Social', () => social && void sync(social.setup()))}
              {state === 'locked' && <a className='action-pill' href={SOCIAL_SITE_URL} target='_blank' rel='noreferrer'>Open Social</a>}
              {(state === 'locked' || state === 'signed-out' || state === 'unavailable')
                && action(state === 'unavailable' ? 'Try again' : 'Check status', () => social && void sync(social.access()))}
            </div>
          </div>
          <Disclosure title='What to share' id='activity-options' open>
            {activityChoices.map(([key, label, target]) => (
              <CheckboxRow key={key} label={label} targetId={'live-activity-' + target} checked={options[key]}
                onChange={() => patch({ [key]: !options[key] })} />
            ))}
            <CheckboxRow
              label='Auto-start Watch together'
              targetId='live-activity-watch-together'
              hint='Starts a Watch together room when Discord Rich Presence is active and shares the join link instead of the video link.'
              checked={options.autoWatchTogether}
              onChange={() => patch({ autoWatchTogether: !options.autoWatchTogether })}
            />
            <SelectRow id='live-activity-status-display' label='Status text' value={options.statusDisplay}
              options={LIVE_ACTIVITY_STATUS_DISPLAY_OPTIONS} onChange={(statusDisplay: LiveActivitySettings['statusDisplay']) => patch({ statusDisplay })} />
          </Disclosure>
        </>
      )}
    </SettingsGroup>
  )
}

/** History, sharing and YouTube privacy controls have independent consent and storage. */
export const PrivacySettings = ({ settings, onUpdate, session }: PreferenceProps & SessionProps) => (
  <>
    <SettingsGroup title='Sharing'>
      <CheckboxRow label='Quick share button' targetId='quick-share-button' checked={settings.quickShareButton}
        hint='Copy the link on click. Shift-click opens the share dialog.'
        onChange={() => onUpdate({ quickShareButton: !settings.quickShareButton })} />
    </SettingsGroup>
    <LiveActivity settings={settings} onUpdate={onUpdate} />
    <SettingsGroup title='History & data'>
      <Link className='settings-action' data-setting-target='watch-history' href='/feed/history'>
        Watch history <ChevronRight size={18} aria-hidden='true' />
      </Link>
      <Link className='settings-action' data-setting-target='privacy-policy' href='/privacy'>
        Privacy policy <ChevronRight size={18} aria-hidden='true' />
      </Link>
    </SettingsGroup>
    <YouTubeAccountSettings page='PRIVACY' signedIn={session.signedIn} />
  </>
)
