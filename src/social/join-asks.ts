import type { JoinAsk } from './index'
import type { LiveActivitySocial } from './live-activity-bridge'

import { failMessage } from '../components/party-widget'
import { dismissToast, showToast } from '../components/ui/toast'
import { party } from '../party'
import { partyLinkNow } from '../party/join'

type AskedSocial = Pick<LiveActivitySocial, 'onJoinAsks' | 'answerJoin'>

let social: AskedSocial | undefined
let asks: readonly JoinAsk[] = []
/** The notice of each friend who asks, by name. It keeps its place here once pressed, until Social's list drops the ask. */
const notices = new Map<string, number>()

const letIn = async ({ name, displayName }: JoinAsk) => {
  const notice = notices.get(name)
  const link = await partyLinkNow()
  // A new request from the same name still needs its own approval.
  if (notice !== notices.get(name)) return
  if (!link) {
    const state = party.getState()
    showToast(failMessage(state.status === 'failed' ? state.code : 'unknown'))
    notices.delete(name)
    return draw()
  }
  if (!await social!.answerJoin(name, link)) showToast(`${displayName} no longer asks to join`)
}

const draw = () => {
  for (const [name, notice] of notices) {
    if (asks.some(ask => ask.name === name)) continue
    dismissToast(notice)
    notices.delete(name)
  }
  for (const ask of asks) {
    if (notices.has(ask.name)) continue
    notices.set(ask.name, showToast(`${ask.displayName} asks to join you`, [
      { label: 'Join', onAction: () => void letIn(ask) },
      { label: 'Not now', onAction: () => void social!.answerJoin(ask.name, null) },
    ], { durationMs: Number.POSITIVE_INFINITY }))
  }
}

/** Shows each friend who asks to join what plays here, with Join and Not now, from the first call until the page closes. */
export const showJoinAsks = (from: AskedSocial) => {
  if (social) return
  social = from
  from.onJoinAsks((next) => {
    asks = next
    draw()
  })
}
