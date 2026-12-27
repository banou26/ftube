import type { TargetedEvent } from 'preact'
import type { PreferenceProps } from '../../components/settings-fields'
import type { Settings } from '../../settings'

import { css } from '@emotion/react'
import { ArrowUpRight, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'preact/hooks'

import { formatCommentLanguageName } from '../../comments/translate'
import { AmbientPreview } from '../../components/ambient-preview'
import { SegmentSettings } from '../../components/segment-settings'
import { CheckboxRow, Disclosure, SelectRow, SettingsGroup } from '../../components/settings-fields'
import { showToast } from '../../components/ui/toast'
import { COMMON_CAPTION_LANGUAGES, languageMatches, normalizeLanguageCode, ORIGINAL_VOICE } from '../../frame/captions'
import {
  AMBIENT_AREA_OPTIONS, AMBIENT_FILL_MODE_OPTIONS, AMBIENT_SPREAD_MAX, AMBIENT_SPREAD_MIN, AMBIENT_SPREAD_PRESETS,
} from '../../player/ambient-options'
import { CAPTION_OPTIONS, captionDeclarations } from '../../player/caption-style'
import { DEARROW_URL } from '../../player/dearrow'
import { FRAME_GEN_TARGET_FPS, frameGenSupported } from '../../player/frame-gen'
import { asksForPip } from '../../player/pip-on-leave'
import { MAX_RATE_OPTIONS, rateDetail } from '../../player/rates'
import { getSleepTimer, setSleepTimer, SLEEP_MINUTES, sleepDuration, subscribeSleepTimer } from '../../player/sleep-timer'
import { SpeedPicker } from '../../player/speed-picker'
import { SPONSORBLOCK_URL } from '../../player/sponsorblock'
import { THEATER_MODES } from '../../player/theater'
import { DEFAULT_SETTINGS } from '../../settings'

const playback = css`
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2.4rem;
  align-items: start;
  .playback-controls-col, .playback-preview-rail { min-width: 0; }
  .playback-preview-rail { width: min(100%, 48rem); justify-self: center; }
  .spread { display: flex; align-items: center; gap: 1.4rem; }
  .spread input { min-width: 0; flex: 1; margin: 0; cursor: pointer; accent-color: var(--accent); }
  .spread output { text-align: right; min-width: 4.8rem; font-variant-numeric: tabular-nums; }
  .presets { gap: 0.5rem; justify-content: flex-end; padding: 0.6rem 0; }
  .presets button { font-size: 1.3rem; padding-inline: 1.2rem; }
  .speed { min-width: 0; max-width: 42rem; margin: auto; }
  @container settings (min-width: 68rem) {
    grid-template-columns: minmax(0, 1.14fr) minmax(28rem, 1fr);
    gap: clamp(2rem, 4cqw, 4rem);
    .playback-preview-rail { position: sticky; top: calc(var(--header-bottom) + 2.4rem); }
  }
  @media(max-height: 500px) {
    .playback-preview-rail { position: static; }
  }
`

const qualities = ['auto', 2160, 1440, 1080, 720, 480, 360, 240] as const
const qualityOptions = qualities.map(value => ({ value, label: value === 'auto' ? 'Auto' : value + 'p' }))
const limits = MAX_RATE_OPTIONS.map(value => ({ value, label: value + 'x' }))
const timers = [
  { label: 'Off', value: 'off' as const },
  ...SLEEP_MINUTES.map(value => ({ label: value + ' min', value })),
  { label: 'End of video', value: 'end' as const },
]

const Timer = ({ settings, onUpdate }: PreferenceProps) => {
  const [timer, setTimer] = useState(getSleepTimer)
  const [, tick] = useState(0)
  useEffect(() => subscribeSleepTimer(() => setTimer(getSleepTimer())), [])
  useEffect(() => {
    if (!timer || timer === 'end') return
    const interval = window.setInterval(() => tick(value => value + 1), 30_000)
    return () => window.clearInterval(interval)
  }, [timer])
  return (
    <SettingsGroup title='Sleep timer'>
      <CheckboxRow targetId='sleep-timer-enabled' label='Enable sleep timer' checked={settings.sleepTimerEnabled}
        onChange={() => onUpdate({ sleepTimerEnabled: !settings.sleepTimerEnabled })} />
      {settings.sleepTimerEnabled && (
        <SelectRow id='sleep-timer-presets' label='Pause after' options={timers}
          value={typeof timer === 'object' ? timer.minutes : timer ?? 'off'}
          hint={typeof timer === 'object' ? sleepDuration((timer.endsAt - Date.now()) / 1000) + ' remaining' : undefined}
          onChange={(choice: number | 'off' | 'end') => setSleepTimer(choice === 'off' ? undefined : choice)} />
      )}
    </SettingsGroup>
  )
}

/** The preview uses the same quality, ambient, playback and caption preferences as Watch. */
const Preview = ({ settings }: { settings: Settings }) => (
  <aside className='playback-preview-rail' aria-label='Playback live preview'>
    <AmbientPreview
      ambientMode={settings.ambientMode}
      area={settings.ambientArea}
      spread={settings.ambientSpread}
      fillMode={settings.ambientFillMode}
      theater={settings.theater}
      quality={settings.quality}
      autoplay={settings.autoplay}
      stableVolume={settings.stableVolume}
      annotations={settings.annotations}
      showDislikes={settings.showDislikes}
      skipSponsors={settings.skipSponsors}
      sponsorColor={settings.sponsorColor}
      logoClosesMiniplayer={settings.logoClosesMiniplayer}
      playbackRate={settings.playbackRate}
      maxPlaybackRate={settings.maxPlaybackRate}
      captionsEnabled={settings.captionsEnabled}
      captionsLanguage={settings.captionsLanguage}
      captionsSkipLanguages={settings.captionsSkipLanguages}
      captionLook={settings}
      seekHandle={settings.seekHandle}
    />
  </aside>
)

/** Playback defaults are independent of the layout and visibility of individual player controls. */
export const PlaybackSettings = ({ settings, onUpdate }: PreferenceProps) => {
  const available = frameGenSupported()
  return (
    <div css={playback} className='playback-workspace'>
      <div className='playback-controls-col'>
        <SettingsGroup title='Video & audio'>
          <SelectRow id='playback-quality' label='Default quality' options={qualityOptions} value={settings.quality}
            onChange={(quality: Settings['quality']) => onUpdate({ quality })} />
          <SelectRow id='theater-mode' label='Theater mode' options={THEATER_MODES} value={settings.theater}
            onChange={(theater: Settings['theater']) => onUpdate({ theater })} />
          <CheckboxRow targetId='autoplay' label='Autoplay' checked={settings.autoplay}
            onChange={() => onUpdate({ autoplay: !settings.autoplay })} />
          <CheckboxRow targetId='resume-videos' label='Resume where you left off' checked={settings.resumeVideos}
            onChange={() => onUpdate({ resumeVideos: !settings.resumeVideos })} />
          <CheckboxRow targetId='stable-volume' label='Stable Volume' checked={settings.stableVolume}
            onChange={() => onUpdate({ stableVolume: !settings.stableVolume })} />
          <CheckboxRow label={`Interpolate videos to ${FRAME_GEN_TARGET_FPS} fps`} targetId='frame-generation'
            disabled={!available && !settings.frameGeneration} hint={available ? 'FlyHigh Engine' : 'Needs WebGPU'}
            checked={settings.frameGeneration} onChange={() => onUpdate({ frameGeneration: !settings.frameGeneration })} />
          <Disclosure title='Playback speed' value={settings.playbackRate === 1 ? 'Normal' : rateDetail(settings.playbackRate) + 'x'} id='speed'>
            <div className='speed'>
              <SpeedPicker rate={settings.playbackRate} maxRate={settings.maxPlaybackRate}
                onRate={(playbackRate: Settings['playbackRate']) => onUpdate({ playbackRate })} />
            </div>
            <SelectRow id='max-playback-speed' label='Maximum playback speed' options={limits}
              value={settings.maxPlaybackRate} onChange={(maxPlaybackRate: Settings['maxPlaybackRate']) => onUpdate({ maxPlaybackRate })} />
            <CheckboxRow targetId='channel-speeds' label='Remember speed for each channel' checked={settings.channelSpeeds !== undefined}
              onChange={() => onUpdate({ channelSpeeds: settings.channelSpeeds ? undefined : {} })} />
          </Disclosure>
        </SettingsGroup>
        <SettingsGroup title='While watching'>
          <CheckboxRow targetId='auto-chapters' label='Automatic chapters' checked={settings.autoChapters}
            onChange={() => onUpdate({ autoChapters: !settings.autoChapters })} />
          <CheckboxRow targetId='annotations' label='Annotations' checked={settings.annotations}
            onChange={() => onUpdate({ annotations: !settings.annotations })} />
          <CheckboxRow targetId='sticky-on-scroll' label='Keep the player in view while scrolling' checked={settings.stickyOnScroll}
            onChange={() => onUpdate({ stickyOnScroll: !settings.stickyOnScroll })} />
          <CheckboxRow targetId='logo-closes-miniplayer' label='Close the miniplayer when navigating' checked={settings.logoClosesMiniplayer}
            onChange={() => onUpdate({ logoClosesMiniplayer: !settings.logoClosesMiniplayer })} />
          <CheckboxRow targetId='pip-on-leave' label='Picture in picture when leaving the tab' checked={settings.pipOnLeave}
            disabled={!asksForPip() && !settings.pipOnLeave} hint={asksForPip() ? undefined : 'Needs Chrome or Edge'}
            onChange={() => onUpdate({ pipOnLeave: !settings.pipOnLeave })} />
        </SettingsGroup>
        <SettingsGroup title='Ambient mode'>
          <CheckboxRow targetId='ambient-mode' label='Enable ambient glow' checked={settings.ambientMode}
            onChange={() => onUpdate({ ambientMode: !settings.ambientMode })} />
          {settings.ambientMode && (
            <>
              <SelectRow id='ambient-area' label='Ambient area' options={AMBIENT_AREA_OPTIONS} value={settings.ambientArea}
                onChange={(ambientArea: Settings['ambientArea']) => onUpdate({ ambientArea })} />
              <SelectRow id='ambient-fill-mode' label='Filling mode' options={AMBIENT_FILL_MODE_OPTIONS} value={settings.ambientFillMode}
                onChange={(ambientFillMode: Settings['ambientFillMode']) => onUpdate({ ambientFillMode })} />
              <label className='row spread'>
                <span className='row-label'>Spread</span>
                <input type='range' min={AMBIENT_SPREAD_MIN} max={AMBIENT_SPREAD_MAX} step={5} aria-label='Ambient spread'
                  data-setting-target='ambient-spread' value={settings.ambientSpread}
                  onInput={(event: TargetedEvent<HTMLInputElement>) => onUpdate({ ambientSpread: event.currentTarget.valueAsNumber })} />
                <output data-ambient-spread-value='true'>{settings.ambientSpread}%</output>
              </label>
              <div className='choices presets' role='group' aria-label='Ambient spread presets'>
                {AMBIENT_SPREAD_PRESETS.map(value => (
                  <button type='button' key={value} className={settings.ambientSpread === value ? 'choice active' : 'choice'}
                    aria-pressed={settings.ambientSpread === value} onClick={() => onUpdate({ ambientSpread: value })}>{value}%</button>
                ))}
              </div>
            </>
          )}
        </SettingsGroup>
        <Timer settings={settings} onUpdate={onUpdate} />
      </div>
      <Preview settings={settings} />
    </div>
  )
}

const subtitles = css`
  .language-form, .lang-chips { display: flex; flex-wrap: wrap; gap: 0.7rem; align-items: center; padding: 0.8rem 0; }
  .language-form input { width: 11rem; flex: 1 1 10rem; }
  .sample {
    display: grid;
    min-height: 12rem;
    padding: 2rem 1rem;
    place-items: center;
    text-align: center;
    background: linear-gradient(135deg, #505860, #24282d);
    font-size: 2rem;
    border-radius: 1.2rem;
    margin: 1.4rem 0;
    overflow-wrap: anywhere;
  }
  .sample span { padding-inline: 0.25em; }
  .caption-choices { display: grid; align-items: start; gap: 0 3rem; }
  @container settings (min-width: 67rem) { .caption-choices { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
`

const languages = COMMON_CAPTION_LANGUAGES.map(item => ({ value: item.code, label: `${item.label} (${item.code})` }))
const custom = { value: '__custom__', label: 'Custom code…' }
const voices = [{ value: ORIGINAL_VOICE, label: 'Original' }, ...languages]

const Language = ({ kind, settings, onUpdate }: PreferenceProps & { kind?: 'skip' | 'second' }) => {
  const skip = kind === 'skip'
  const second = kind === 'second'
  const preferred = second ? settings.captionsSecondLanguage : settings.captionsLanguage
  const skipped = settings.captionsSkipLanguages
  const [draft, setDraft] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  const select = useRef<HTMLSelectElement>(null)
  const options = languages.filter(({ value }) =>
    skip ? !skipped.includes(value) : !second || !languageMatches(value, settings.captionsLanguage))
  if (!skip && preferred && !options.some(item => item.value === preferred)) {
    options.push({ label: preferred, value: preferred })
  }
  const closeEditor = () => {
    setDraft(undefined)
    select.current?.focus()
  }
  const save = (value: string) => {
    if (value === custom.value) {
      setDraft(skip ? '' : preferred ?? '')
      return
    }
    if (skip) {
      if (value && !skipped.includes(value)) onUpdate({ captionsSkipLanguages: [...skipped, value] })
    } else if (second) {
      if (value && languageMatches(value, settings.captionsLanguage)) return showToast('Choose a different second language.')
      onUpdate(value ? { captionsSecondLanguage: value, captionsEnabled: true } : { captionsSecondLanguage: undefined })
    } else {
      onUpdate({
        captionsLanguage: value || undefined,
        ...(languageMatches(value, settings.captionsSecondLanguage) ? { captionsSecondLanguage: undefined } : {}),
      })
    }
    if (draft !== undefined) closeEditor()
  }
  useEffect(() => { if (draft !== undefined) input.current?.focus() }, [draft !== undefined])
  return (
    <>
      <SelectRow selectRef={select} id={skip ? 'captions-skip-languages' : second ? 'captions-second-language' : 'captions-language'}
        label={skip ? 'Skip automatic captions for' : second ? 'Second language' : 'Preferred subtitle language'}
        options={[{ value: '', label: skip ? 'Add language…' : second ? 'Off' : 'Auto (browser language)' }, ...options, custom]}
        hint={skip ? 'You can still turn captions on manually.' : undefined}
        value={draft !== undefined ? custom.value : skip ? '' : preferred ?? ''} onChange={save} />
      {draft !== undefined && (
        <form className='language-form' onSubmit={(event: Event) => {
          event.preventDefault()
          const code = normalizeLanguageCode(draft)
          if (code) save(code)
          else showToast('Enter a language code like en or pt-BR.')
        }}>
          <input ref={input} type='text' aria-describedby={skip ? 'captions-skip-languages-hint' : undefined} aria-label={skip ? 'Custom skipped language code' : second ? 'Custom second language code' : 'Custom preferred subtitle language code'}
            value={draft} placeholder='pt-BR' onInput={(event: TargetedEvent<HTMLInputElement>) => setDraft(event.currentTarget.value)}
            onKeyDown={(event: KeyboardEvent) => { if (event.key === 'Escape') closeEditor() }} />
          <button type='submit' className='choice'>{skip ? 'Add' : 'Apply'}</button>
          <button type='button' className='choice' onClick={closeEditor}>Cancel</button>
        </form>
      )}
      {skip && skipped.length > 0 && (
        <div className='lang-chips' role='group' aria-label='Skipped video languages'>
          {skipped.map(code => {
            const label = languages.find(lang => lang.value === code)?.label ?? code
            return (
              <button type='button' className='choice' key={code} aria-label={`Remove ${label} from skipped subtitle languages`}
                onClick={() => {
                  select.current?.focus()
                  onUpdate({ captionsSkipLanguages: skipped.filter(entry => entry !== code) })
                }}>
                {label} <X size={15} aria-hidden='true' />
              </button>
            )
          })}
        </div>
      )}
    </>
  )
}

/** Use the player's own typography and opacity choices for the persistent subtitle preview. */
export const SubtitleSettings = (props: PreferenceProps) => {
  const { settings, onUpdate } = props
  const voice = settings.audioLanguage ?? ORIGINAL_VOICE
  const voiceOptions = voices.some(({ value }) => value === voice) ? voices : [...voices, { value: voice, label: formatCommentLanguageName(voice) }]
  return (
    <div css={subtitles}>
      <SettingsGroup title='Languages'>
        <CheckboxRow label='Always show captions' targetId='captions-enabled' checked={settings.captionsEnabled}
          onChange={() => onUpdate({ captionsEnabled: !settings.captionsEnabled })} />
        <Language {...props} />
        <Language {...props} kind='second' />
        <Language {...props} kind='skip' />
        <SelectRow id='audio-language' label='Preferred audio language' options={voiceOptions} value={voice}
          onChange={(audioLanguage: string) => onUpdate({ audioLanguage })} />
      </SettingsGroup>
      <SettingsGroup title='Subtitle appearance' action={
        <button className='text-action' type='button' data-setting-target='caption-reset' onClick={() => {
          onUpdate(Object.fromEntries(CAPTION_OPTIONS.map(({ key }) => [key, DEFAULT_SETTINGS[key]])))
        }}>Reset style</button>
      }>
        <div className='sample' aria-label='Subtitle preview'>
          <span style={captionDeclarations(settings, 20)}>This is how subtitles will look.</span>
        </div>
        <div className='caption-choices' data-setting-target='caption-style'>
          {CAPTION_OPTIONS.map(option => (
            <SelectRow key={option.key} id={option.key} label={option.label} value={settings[option.key]}
              options={option.choices} onChange={(value: string | number) => onUpdate({ [option.key]: value })} />
          ))}
        </div>
      </SettingsGroup>
    </div>
  )
}

const provider = (name: string, href: string) => (
  <a className='link' href={href} target='_blank' rel='noreferrer' aria-label={`Visit ${name}`}>
    <ArrowUpRight size={18} aria-hidden='true' />
  </a>
)

/** Each integration has one master switch and one set of dependent controls. */
export const AddOnSettings = (props: PreferenceProps) => {
  const { settings, onUpdate } = props
  return (
    <>
      <SettingsGroup title='SponsorBlock' action={provider('SponsorBlock', SPONSORBLOCK_URL)}>
        <CheckboxRow label='Skip sponsors' targetId='skip-sponsors' checked={settings.skipSponsors}
          onChange={() => onUpdate({ skipSponsors: !settings.skipSponsors })} />
        {settings.skipSponsors && <SegmentSettings {...props} />}
      </SettingsGroup>
      <SettingsGroup title='DeArrow' action={provider('DeArrow', DEARROW_URL)}>
        <CheckboxRow label='Better titles and thumbnails' targetId='dearrow' checked={settings.deArrow}
          onChange={() => onUpdate({ deArrow: !settings.deArrow })} />
        {settings.deArrow && (
          <>
            <CheckboxRow label='Replace titles' targetId='dearrow-titles' className='sub-row' checked={settings.deArrowTitles}
              onChange={() => onUpdate({ deArrowTitles: !settings.deArrowTitles })} />
            <CheckboxRow label='Replace thumbnails' targetId='dearrow-thumbnails' className='sub-row' checked={settings.deArrowThumbnails}
              onChange={() => onUpdate({ deArrowThumbnails: !settings.deArrowThumbnails })} />
          </>
        )}
      </SettingsGroup>
      <SettingsGroup title='Return YouTube Dislike' action={provider('Return YouTube Dislike', 'https://returnyoutubedislike.com')}>
        <CheckboxRow label='Show dislike counts' targetId='show-dislikes' checked={settings.showDislikes}
          onChange={() => onUpdate({ showDislikes: !settings.showDislikes })} />
      </SettingsGroup>
    </>
  )
}
