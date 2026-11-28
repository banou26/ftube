import { css } from '@emotion/react'

import { Dialog } from '../components/ui/dialog'
import { GLOBAL_SHORTCUTS, KEYBOARD_NAV_CHORDS } from '../navigation/spatial'

const chordHint = (key: string) => KEYBOARD_NAV_CHORDS.find(item => item.key === key)?.shortcut ?? `g ${key}`

const SECTIONS: { title: string, rows: [string, string][] }[] = [
  {
    title: 'Playback',
    rows: [
      ['Toggle play/pause', 'k'],
      ['Rewind 10 seconds', 'j'],
      ['Fast forward 10 seconds', 'l'],
      ['Previous frame (while paused)', ','],
      ['Next frame (while paused)', '.'],
      ['Decrease playback rate', '<'],
      ['Increase playback rate', '>'],
      ['Seek to a point in the video', '0 to 9'],
      ['Seek to previous chapter', 'Ctrl+←'],
      ['Seek to next chapter', 'Ctrl+→'],
      ['Seek backward 5 seconds', '←'],
      ['Seek forward 5 seconds', '→'],
      ['Increase volume 5%', '↑'],
      ['Decrease volume 5%', '↓'],
      ['Toggle mute', 'm'],
      ['Previous video', 'Shift+P'],
      ['Next video', 'Shift+N'],
    ],
  },
  {
    title: 'General',
    rows: [
      ['Toggle full screen', 'f'],
      ['Toggle theater mode', 't'],
      ['Toggle miniplayer', 'i'],
      [GLOBAL_SHORTCUTS.search.label, GLOBAL_SHORTCUTS.search.shortcut],
      ['Undo last action', 'Ctrl+Z'],
      [GLOBAL_SHORTCUTS.shortcutsDialog.label, GLOBAL_SHORTCUTS.shortcutsDialog.shortcut],
    ],
  },
  {
    title: 'Subtitles and closed captions',
    rows: [
      ['Toggle subtitles', 'c'],
      ['Rotate through font sizes (increasing)', '+'],
      ['Rotate through font sizes (decreasing)', '-'],
    ],
  },
  {
    title: 'Keyboard navigation (opt-in)',
    rows: [
      [GLOBAL_SHORTCUTS.moveCards.label, GLOBAL_SHORTCUTS.moveCards.shortcut],
      [GLOBAL_SHORTCUTS.openCard.label, GLOBAL_SHORTCUTS.openCard.shortcut],
      [GLOBAL_SHORTCUTS.cardActions.label, GLOBAL_SHORTCUTS.cardActions.shortcut],
      [GLOBAL_SHORTCUTS.leavePlayer.label, GLOBAL_SHORTCUTS.leavePlayer.shortcut],
      ['Go to Home', chordHint('h')],
      ['Go to Subscriptions / Shorts / You / History', `${chordHint('s')} / ${chordHint('r')} / ${chordHint('y')} / ${chordHint('i')}`],
      ['Go to All subscriptions / Downloads / Settings', `${chordHint('c')} / ${chordHint('d')} / ${chordHint(',')}`],
      ['Focus left Guide / video player / Search', `${chordHint('g')} / ${chordHint('p')} / ${chordHint('/')}`],
    ],
  },
]

const style = css`
  .section + .section {
    margin-top: 2.4rem;
  }

  .section-title {
    margin: 0 0 0.8rem;
    font-size: 1.6rem;
    font-weight: 500;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem 1.6rem;
    padding: 0.6rem 0;
    font-size: 1.4rem;
  }

  kbd {
    flex: none;
    max-width: 100%;
    font: inherit;
    font-weight: 500;
    white-space: normal;
    word-break: break-word;
  }
`

export const ShortcutsDialog = ({ onClose }: { onClose: () => void }) => (
  <Dialog title='Keyboard shortcuts' onClose={onClose}>
    <div css={style}>
      {SECTIONS.map(section => (
        <section className='section' key={section.title}>
          <h3 className='section-title'>{section.title}</h3>
          {section.rows.map(([label, key]) => (
            <div className='row' key={label}>
              <span>{label}</span>
              <kbd>{key}</kbd>
            </div>
          ))}
        </section>
      ))}
    </div>
  </Dialog>
)
