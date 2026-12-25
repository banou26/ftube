import type { SearchResultsQuery } from '../generated/graphql'

import { css } from '@emotion/react'
import { ArrowUpRight, MessageSquareText, Phone } from 'lucide-react'
import { useId } from 'preact/hooks'
import { Link } from 'wouter'

type Help = NonNullable<SearchResultsQuery['search']['help']>

const style = css`
  margin-bottom: 1.6rem;
  /* upstream breaks its Japanese lines by hand */
  white-space: pre-line;
  overflow-wrap: anywhere;
  color: var(--text-primary);

  .panel {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1.6rem 3.2rem;
    padding: 2rem 2.4rem;
    border-radius: 1.2rem;
    background: var(--accent-tint);
  }

  .words {
    flex: 1 1 32rem;
    min-width: 0;
    font-size: 1.6rem;
    line-height: 2.4rem;
  }

  h2 {
    font-size: 2.2rem;
    font-weight: 700;
    line-height: 3rem;
  }

  a:hover {
    text-decoration: underline;
  }

  a:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  .website,
  .action {
    display: inline-flex;
    align-items: center;
    gap: 0.8rem;
    min-height: 4.4rem;
    font-size: 1.6rem;
    font-weight: 500;
  }

  svg {
    flex: none;
  }

  .details {
    font-size: 1.4rem;
    line-height: 2rem;
  }

  .actions {
    flex: 0 1 auto;
    display: flex;
    flex-wrap: wrap;
    gap: 0.8rem;
    min-width: 0;
  }

  .action {
    flex: 1 1 auto;
    justify-content: center;
    padding: 0.6rem 2rem;
  }

  a.action {
    border: 1px solid var(--text-primary);
    border-radius: 2.4rem;
  }

  a.action.chat {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .held {
    padding: 1.6rem 2.4rem;
    font-size: 1.6rem;
    line-height: 2.4rem;
  }

  .show {
    display: inline-flex;
    align-items: center;
    min-height: 4.4rem;
    color: var(--accent);
    font-weight: 500;
  }

  @media (max-width: 599px) {
    .panel {
      padding: 1.6rem;
    }

    .actions {
      flex-basis: 100%;
    }

    .held {
      padding: 1.6rem;
    }
  }
`

const ICONS = { WEBSITE: ArrowUpRight, CHAT: MessageSquareText, PHONE: Phone }

const HelpLink = ({ link: { kind, label, url } }: { link: Help['links'][number] }) => {
  const Icon = ICONS[kind]
  const icon = <Icon size={20} strokeWidth={1.5} aria-hidden='true' />
  const className = kind === 'WEBSITE' ? 'website' : `action ${kind.toLowerCase()}`
  const content = kind === 'WEBSITE' ? <>{label}{icon}</> : <>{icon}{label}</>
  if (!url) return <span className={className}>{content}</span>
  return <a className={className} href={url} target={kind === 'PHONE' ? undefined : '_blank'} rel='noreferrer noopener'>{content}</a>
}

/** YouTube's panel with a helpline, all in its own words. `showHref` brings the results it holds back. */
export const SearchHelp = ({ help, showHref }: { help: Help, showHref: string }) => {
  const titleId = useId()
  const websites = help.links.filter(link => link.kind === 'WEBSITE')
  const actions = help.links.filter(link => link.kind !== 'WEBSITE')
  return (
    <section css={style} aria-labelledby={titleId}>
      <div className='panel'>
        <div className='words'>
          <h2 id={titleId}>{help.title}</h2>
          {help.body ? <p>{help.body}</p> : undefined}
          {websites.map(link => <HelpLink key={link.label} link={link} />)}
          {help.details ? <p className='details'>{help.details}</p> : undefined}
        </div>
        {actions.length > 0 ? <div className='actions'>{actions.map(link => <HelpLink key={link.label} link={link} />)}</div> : undefined}
      </div>
      {help.showLabel
        ? (
          <div className='held'>
            <p>{help.notice}</p>
            <Link className='show' href={showHref}>{help.showLabel}</Link>
          </div>
        )
        : undefined}
    </section>
  )
}
