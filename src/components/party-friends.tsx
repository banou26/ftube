import { css } from '@emotion/react'
import { useEffect } from 'preact/hooks'

import { watchFriends } from '../social/friends'
import { useSocial } from '../social/use-social'

export const FRIENDS = { friends: true } as const

// the attribute outweighs the card's own style for its buttons
const style = css`
  &[data-party-friends] {
    display: block;
    height: auto;
    margin-top: 0.6rem;
    padding: 0.6rem 0;
    border: 0;
    background: none;
    color: var(--accent);
    font-size: 1.3rem;
    font-weight: 500;
    cursor: pointer;

    &:hover {
      text-decoration: underline;
    }
  }
`

/** Asks Social which people in the party are the viewer's friends. Its popup signs in and picks a name first where that is missing. */
export const PartyFriends = () => {
  const { social, access } = useSocial()
  useEffect(() => { if (access?.ready && access.friends) watchFriends() }, [access])
  if (!access || (access.ready ? access.friends : access.reason === 'unavailable')) return null
  return <button type='button' data-party-friends css={style} onClick={() => void social?.ask(FRIENDS)}>Show friends from Social</button>
}
