import { defaultName } from '@banou/social/names'
import { useEffect, useRef } from 'preact/hooks'
import { useLocation, useSearch } from 'wouter'

import { party } from '../party'
import { normalizePartyPath } from '../party/path'
import { settle } from './party-suggestions'
import { showToast } from './ui/toast'

/** Takes this tab where the party's leader goes. Mounted once above the router, so it works from every page. */
export const PartySync = () => {
  const [location, navigate] = useLocation()
  const path = normalizePartyPath(location, useSearch())
  const current = useRef(path)
  current.current = path

  useEffect(() => party.follow.onPage((next) => { if (next !== current.current) navigate(next) }), [navigate])
  useEffect(() => party.follow.setPage(path), [path])
  useEffect(() => party.onLeaderChange(({ leaderId, reason }) => {
    if (leaderId === party.selfId() && ['handoff', 'owner-assign', 'fallback'].includes(reason)) showToast('You are the host now')
  }), [])
  useEffect(() => party.suggest.onAsked((suggestion) => {
    if (!party.isLeader()) return
    showToast(`${party.nameOf(suggestion.from) ?? defaultName(suggestion.from)} suggests ${suggestion.title}`, {
      label: 'Add to queue',
      onAction: () => settle(party, suggestion, 'queued', navigate),
    })
  }), [navigate])
  useEffect(() => party.suggest.onSettled(({ from, title }, verdict) => {
    if (from !== party.selfId() || verdict === 'played') return
    showToast(verdict === 'queued' ? `Added to the queue: ${title}` : `The host passed on ${title}`)
  }), [])
  useEffect(() => { void party.resume() }, [])

  return null
}

export default PartySync
