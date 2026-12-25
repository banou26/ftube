/** Leads from a player on another site to the video's own page. */
export const WatchOnFTube = ({ href }: { href: string }) => (
  <a
    className='control embed-brand'
    data-control-id='embed-brand'
    href={href}
    target='_blank'
    rel='noopener noreferrer'
    aria-label='Watch on FTube'
    title='Watch on FTube'
  >
    FTube
  </a>
)
