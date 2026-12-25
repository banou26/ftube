import { drawAppIcon } from '../theme/app-icon'

const mark = drawAppIcon({ tile: 'var(--app-icon-fill)', sign: 'var(--app-icon-ink)', edge: 'var(--app-icon-stroke)' })

/** FTube's logo mark, the app icon in the colors that `applyAppIcon` sets on the page. */
export const BrandMark = ({ className, size }: { className?: string, size: number }) => (
  <svg className={className} width={size} height={size} viewBox='0 0 32 32' aria-hidden='true' dangerouslySetInnerHTML={{ __html: mark }} />
)
