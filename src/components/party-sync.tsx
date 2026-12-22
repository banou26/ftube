import { useEffect, useRef } from 'preact/hooks'
import { useLocation, useSearch } from 'wouter'

import { party } from '../party'
import { normalizePartyPath } from '../party/path'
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
  useEffect(() => { void party.resume() }, [])

  return null
}

export default PartySync
