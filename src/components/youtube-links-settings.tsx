import { onUrlHandlersChange } from '@fkn/lib/extension'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'

import { promptExtensionInstall } from '../engine/platform'
import { FTUBE_ORIGIN } from '../origins'
import {
  describeYoutubeLinkActionOutcome,
  detectYoutubeLinkSupport,
  EMPTY_YOUTUBE_LINK_SUMMARY,
  readYoutubeLinkHandlers,
  removeYoutubeLinkHandlers,
  requestYoutubeLinkHandlers,
  summarizeYoutubeLinkState,
  useCanRegisterUrlHandler,
  YOUTUBE_LINK_HOSTS,
  YOUTUBE_LINK_HOSTS_EVER,
  type YoutubeLinkFeedback,
  type YoutubeLinkHost,
  type YoutubeLinkRow,
  type YoutubeLinkSummary,
} from '../url-handlers'
import { EXTENSION_URL } from './extension-notice'
import { Disclosure } from './settings-fields'

const OPEN_WEB_SETTINGS_URL = `${FTUBE_ORIGIN}/settings?section=account&setting=open-youtube-links`

const STATE_LABELS: Record<YoutubeLinkRow['state'], string> = {
  enabled: 'Enabled',
  old: 'Opens youtube.fkn.app',
  off: 'Off',
  denied: 'Declined',
  revoked: 'Revoked',
  unavailable: 'Unavailable',
}

const statusNote = (supported: boolean, loading: boolean, summary: YoutubeLinkSummary): string => {
  if (!supported) return 'Off. Browser-only; not synced with FKN.'
  if (loading) return 'Checking link handling...'
  if (summary.anyUnavailable) return 'Could not read current link status from the extension.'
  if (summary.oldHosts.length > 0) return 'YouTube links open youtube.fkn.app, the old address.'
  if (summary.allEnabled) return 'Enabled. Browser-only.'
  if (summary.someEnabled) return `Enabled for ${summary.enabledCount} of ${YOUTUBE_LINK_HOSTS.length} sites. Browser-only.`
  return 'Off. Browser-only; not synced with FKN.'
}

/**
 * Off-by-default browser-local setting for opening approved YouTube hosts in FTube
 * via `@fkn/lib/extension` (`urlHandlers` on extension ABI 9). Never writes grants to localStorage or
 * FKN cloud settings sync.
 */
export const YoutubeLinksSettings = () => {
  const supported = useCanRegisterUrlHandler()
  const [summary, setSummary] = useState<YoutubeLinkSummary>(EMPTY_YOUTUBE_LINK_SUMMARY)
  const [loading, setLoading] = useState(() => supported)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<YoutubeLinkFeedback | undefined>()
  const revisionRef = useRef(0)

  const refresh = useCallback(async () => {
    const pending = ++revisionRef.current
    try {
      const result = await readYoutubeLinkHandlers()
      if (pending !== revisionRef.current) return
      setSummary(summarizeYoutubeLinkState(result))
    } catch {
      if (pending !== revisionRef.current) return
      setSummary(summarizeYoutubeLinkState({ status: 'unavailable', hosts: [] }))
    } finally {
      if (pending === revisionRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!supported) {
      revisionRef.current++
      setSummary(EMPTY_YOUTUBE_LINK_SUMMARY)
      setLoading(false)
      return
    }
    setLoading(true)
    setFeedback(undefined)
    const unsubscribe = onUrlHandlersChange(() => {
      setFeedback(undefined)
      void refresh()
    })
    void refresh()
    return () => {
      unsubscribe()
      revisionRef.current++
    }
  }, [supported, refresh])

  const runAction = (
    action: 'enable' | 'disable',
    hosts: readonly typeof YOUTUBE_LINK_HOSTS_EVER[number][],
    targetHost?: YoutubeLinkHost,
  ) => {
    if (busy) return
    const support = detectYoutubeLinkSupport()
    // Invoke registerUrlHandler / unregisterUrlHandler synchronously inside the click handler before any await.
    const request = action === 'enable'
      ? requestYoutubeLinkHandlers(hosts)
      : removeYoutubeLinkHandlers(hosts)
    setBusy(true)
    setFeedback(undefined)
    void request.then(
      async (result) => {
        const nextFeedback = describeYoutubeLinkActionOutcome(action, result, support, targetHost)
        setFeedback(nextFeedback.message ? nextFeedback : undefined)
        if (result.status !== 'dismissed' && supported) {
          await refresh()
        }
      },
      () => {
        setFeedback({ message: 'The FKN extension did not answer. Try again.' })
      },
    ).finally(() => {
      setBusy(false)
    })
  }

  const installExtension = () => {
    void promptExtensionInstall('Open YouTube links in FTube').catch(() => {
      window.open(EXTENSION_URL, '_blank', 'noreferrer')
    })
  }

  const old = summary.oldHosts.length > 0
  const summaryValue = !supported || loading
    ? undefined
    : old ? 'Old address'
    : summary.allEnabled ? 'All enabled'
    : summary.someEnabled ? `${summary.enabledCount} of ${YOUTUBE_LINK_HOSTS.length}`
    : 'Off'

  return (
    <>
      <div className='row' data-setting-row='open-youtube-links'>
        <span className='row-label'>
          Open YouTube links in FTube
          <span
            className='sub-note'
            role='status'
            data-youtube-links-status={
              !supported ? 'off'
                : loading ? 'checking'
                : summary.anyUnavailable ? 'unavailable'
                : old ? 'old'
                : summary.allEnabled ? 'enabled'
                : summary.someEnabled ? 'partial'
                : 'off'
            }
          >
            {statusNote(supported, loading, summary)}
          </span>
        </span>
        <div className='inline-fields'>
          {!summary.allEnabled && (
            <button
              type='button'
              className='choice'
              data-setting-target='open-youtube-links'
              disabled={busy}
              onClick={() => runAction('enable', old ? summary.oldHosts : summary.missingHosts)}
            >
              {old ? 'Update' : summary.someEnabled ? 'Enable all' : 'Enable'}
            </button>
          )}
          {(summary.someEnabled || old) && (
            <button
              type='button'
              className='choice'
              data-setting-target={summary.allEnabled ? 'open-youtube-links' : undefined}
              disabled={busy}
              onClick={() => runAction('disable', YOUTUBE_LINK_HOSTS_EVER)}
            >
              Turn off
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div className='row' data-youtube-links-feedback='true'>
          <span className='sub-note' role='status'>{feedback.message}</span>
          {feedback.action === 'install' && (
            <button type='button' className='choice' onClick={installExtension}>
              Install extension
            </button>
          )}
          {feedback.action === 'open-web' && (
            <a className='action-pill' href={OPEN_WEB_SETTINGS_URL} target='_blank' rel='noreferrer'>
              Open ftube.fkn.app
            </a>
          )}
        </div>
      )}

      <Disclosure
        title='Websites'
        value={summaryValue}
        id='youtube-link-hosts'
        open={summary.someEnabled || old}
      >
        {summary.rows.map(row => (
          <div
            className='row sub-row'
            key={row.host}
            data-youtube-link-host={row.host}
            data-youtube-link-state={row.state}
          >
            <span className='row-label'>
              {row.host}
              <span className='sub-note'>{STATE_LABELS[row.state]}</span>
            </span>
            {row.state === 'enabled' ? (
              <button
                type='button'
                className='choice'
                aria-label={`Turn off ${row.host}`}
                disabled={busy}
                onClick={() => runAction('disable', [row.host], row.host)}
              >
                Turn off
              </button>
            ) : (
              <button
                type='button'
                className='choice'
                aria-label={`${row.state === 'old' ? 'Update' : 'Enable'} ${row.host}`}
                disabled={busy}
                onClick={() => runAction('enable', [row.host], row.host)}
              >
                {row.state === 'old' ? 'Update' : 'Enable'}
              </button>
            )}
          </div>
        ))}
        <span className='sub-note'>
          Choices stay in this browser and are never synced with FKN. You can also manage them in the FKN extension dashboard.
        </span>
      </Disclosure>
    </>
  )
}

export default YoutubeLinksSettings
