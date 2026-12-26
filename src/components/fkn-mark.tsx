import { css } from '@emotion/react'

// FKN's favicon paths and the darker shades its Powered by FKN mark uses on light surfaces.
const style = css`
  flex: none;
  html[data-theme='light'] &:not(.inverse),
  html[data-theme='dark'] &.inverse {
    path:nth-of-type(1) { fill: #8f5a0e; }
    path:nth-of-type(2) { fill: #3a629e; }
    path:nth-of-type(3) { fill: #2a7c58; }
  }
`

export const FknMark = ({ size = 20, inverse }: { size?: number, inverse?: boolean }) => (
  <svg css={style} className={inverse ? 'inverse' : undefined} width={size} height={size} viewBox='0 -30.9 461.9 461.9' aria-hidden='true' focusable='false'>
    <path d='M198.4,0.1L365,288.6H162.3l-31.8,55l331.4-0.2L263.6,0L198.4,0.1z' fill='#f9aa40' />
    <path d='M198.3,0L0,343.6l32.6,56.5l165.1-285.9l100.7,174.4h66.5L198.3,0z' fill='#4572b5' />
    <path d='M197.7,114.2l32.6,56.5l-99.8,172.9h331.4l-32.6,56.5H32.6L197.7,114.2z' fill='#51bb8d' />
  </svg>
)
