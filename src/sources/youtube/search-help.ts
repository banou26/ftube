import type { SourceSearchHelp, SourceSearchHelpLink } from '../types'

import { outboundUrl, presentText } from './normalize'

type Text = { text?: string }
type Words = { content?: string }
type UrlEndpoint = { payload?: { url?: string } }

// the results held back: youtubei.js has no class for the panel, and keeps its fields as they come
type FrictionNode = {
  type: 'SearchFrictionView'
  title?: Words
  body_text?: Words[]
  actions?: { icon_name?: string, title_formatted?: Words, on_tap?: UrlEndpoint }[]
  disclaimer?: Words
}

// the panel over ordinary results
type OneboxNode = {
  type: 'EmergencyOnebox'
  first_option?: {
    title?: Text
    nav_text?: Text
    endpoint?: UrlEndpoint
    details?: Text
    action_button?: { text?: string, icon_type?: string, endpoint?: UrlEndpoint } | null
    contacts?: Text[]
  }
}

type NoticeNode = {
  type: 'InfoPanelContent'
  attributed_paragraphs?: { runs?: { text: string, endpoint?: unknown }[] }[]
}

const KINDS: Record<string, SourceSearchHelpLink['kind']> = { MESSAGE: 'CHAT', PHONE: 'PHONE' }

// Upstream prints a number without a link. Only a label with one number in it is dialled: 'Call 1 (866) 662-1235', or
// 'Call 1-800-799-SAFE (7233)', whose letters are the keys of the digits after them
const dialled = (label: string) => {
  const [number, ...others] = label.replace(/-[A-Z]+ (?=\(\d+\))/, '').match(/\+?\d[\d\s().-]*/g) ?? []
  return number && others.length === 0 ? `tel:${number.replace(/[^+\d]/g, '')}` : undefined
}

const helpLink = (label: string | undefined, icon: string | undefined, endpoint?: UrlEndpoint): SourceSearchHelpLink[] => {
  if (!label) return []
  const kind = KINDS[icon ?? ''] ?? 'WEBSITE'
  return [{ kind, label, url: outboundUrl(endpoint?.payload?.url) ?? (kind === 'PHONE' ? dialled(label) : undefined) }]
}

/** The panel with a helpline, in the words upstream has for the country it is asked from. */
export const normalizeSearchHelp = (results: readonly unknown[]): SourceSearchHelp | undefined => {
  const nodes = results as (FrictionNode | OneboxNode | NoticeNode)[]
  const over = nodes.find(node => node.type === 'EmergencyOnebox')?.first_option
  const overTitle = presentText(over?.title)
  if (over && overTitle) {
    return {
      title: overTitle,
      links: [
        ...helpLink(presentText(over.nav_text), undefined, over.endpoint),
        ...helpLink(over.action_button?.text, over.action_button?.icon_type, over.action_button?.endpoint),
        ...(over.contacts ?? []).flatMap(contact => helpLink(presentText(contact), 'PHONE')),
      ],
      details: presentText(over.details),
    }
  }
  const held = nodes.find(node => node.type === 'SearchFrictionView')
  if (!held?.title?.content) return undefined
  const notice = nodes.find(node => node.type === 'InfoPanelContent')?.attributed_paragraphs?.[0]?.runs ?? []
  return {
    title: held.title.content,
    body: held.body_text?.map(line => line.content).join('\n'),
    links: (held.actions ?? []).flatMap(action => helpLink(action.title_formatted?.content, action.icon_name, action.on_tap)),
    details: held.disclaimer?.content,
    notice: notice.filter(run => !run.endpoint).map(run => run.text).join('').trim(),
    showLabel: notice.find(run => run.endpoint)?.text,
  }
}
