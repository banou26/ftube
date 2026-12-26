import type { ComponentChildren } from 'preact'

import { css } from '@emotion/react'

const style = css`
  max-width: 56rem;
  margin: 4.8rem auto 0;
  padding: 2.4rem;
  border-radius: 1.2rem;
  background: var(--bg-subtle);
  text-align: center;

  h2 {
    margin: 0;
    font-size: 2rem;
    font-weight: 700;
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }
`

/** What a page says in place of a list that has nothing to show, over the buttons for it. */
export const MessageCard = ({ title, children }: { title: string, children?: ComponentChildren }) => (
  <div css={style}>
    <h2>{title}</h2>
    {children}
  </div>
)
