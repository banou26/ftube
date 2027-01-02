import { css } from '@emotion/react'
import { Link } from 'wouter'

import { useDocumentTitle } from '../app'
import { interfacesEnabled } from '../interfaces/entry'
import { DEARROW_URL } from '../player/dearrow'
import { SPONSORBLOCK_URL } from '../player/sponsorblock'
import { DIRECT_HOSTS, FKN_DOMAINS } from '../privacy-hosts'

const FKN_PRIVACY_URL = 'https://fkn.app/privacy'
const EXTENSION_PRIVACY_URL = 'https://fkn.app/extension/privacy'
const SOCIAL_PRIVACY_URL = 'https://social.fkn.app/privacy'

const KEPT: { title: string, what: string }[] = [
  {
    title: 'Settings',
    what: 'Your theme, custom theme color, page background preferences, seek bar handle, web app icon, autoplay, volume and mute, quality, speed, the speed you picked for each channel with its ID while FTube remembers it, the audio language you picked, captions, their language, skipped video languages, look and position, theater mode, ambient mode and its area, spread and filling style, whether sleep timer is enabled, whether to show dislike counts, skip sponsors, and use DeArrow titles and thumbnails, whether to hide Shorts, whether the guide is collapsed, comment translation preferences, whether to show tips in the header, whether the FKN extension was present on your last visit, whether you signed in to YouTube, and which parts of what you are watching Social may show. Kept until you change them.',
  },
  {
    title: 'Uploaded background image',
    what: 'If you pick a custom background image in Appearance settings, that image file is cached locally in this browser\'s IndexedDB storage. When signed in to FKN with unlocked storage, FTube also encrypts and syncs it to your FKN account so other devices show the same background. Kept until you replace it, reset your background, or delete everything in this browser.',
  },
  {
    title: 'Remembered search filters',
    what: 'Your active Search filter choices (type, upload date, duration, sort order, features, and unwatched status), stored in this browser and synced in encrypted form when signed in to FKN so subsequent searches keep your filters until you clear them.',
  },
  {
    title: 'Fresh recommendations',
    what: 'This tab keeps the IDs of up to 96 recommendations from Home. FTube keeps a separate list of up to 96 recently played Short IDs in memory. It clears this list when you reload the page, clear watch history or change YouTube accounts. Two numbers stored in this browser rotate the public Shorts grid and Explore rows on Home. Your existing watch history helps put recently watched videos later in these lists.',
  },
  {
    title: 'Hidden recommendations',
    what: 'Up to 500 videos you marked "Not interested" and up to 500 channels you marked "Don\'t recommend channel", stored in this browser and synced in encrypted form when signed in to FKN so they stay hidden across visits and devices. Kept until you undo them or reset them in Settings.',
  },
  {
    title: 'Where you left videos',
    what: 'The IDs of up to 500 videos you started and did not finish, with the second you left each one at and when, stored locally in this browser so a video opened again goes on there. A video leaves the list when you finish it or remove it from your watch history. One in FTube\'s own watch history stays with second 0 when you finish it. All of them go when you clear your watch history, turn off Resume where you left off in Settings, or sign out of YouTube.',
  },
  {
    title: 'Recommendation categories',
    what: 'Your choices for the “In case you missed it” rows, Home topic groups and dismissed topics stay in feed settings until you restore them. Dismissing a whole row saves a display preference without storing the videos in it.',
  },
  {
    title: 'Download history',
    what: 'Up to 100 download records (video ID, title, channel name, thumbnail address, mode, container format, quality label, filename, file size, creation and completion times, status, and any error message) stored locally in this browser for the Downloads page. Kept until you remove them or choose Clear history on the Downloads page.',
  },
  {
    title: 'Videos you keep in FTube',
    what: 'For each video you choose to keep: its ID, its picture and sound, or its sound alone, with their quality, size and length, captions in your languages and its own, its page (title, description, chapters, hashtags, dates, counts, music, summary, how it was made, most replayed parts, channel and pictures), and when you kept it. A video stays until you remove it on the Downloads page or delete everything in this browser, and the browser may delete it when this device runs out of room or after weeks without a visit.',
  },
  {
    title: 'Videos you keep in FKN',
    what: 'While FTube is signed in to FKN, the list of the videos you chose to keep on your FKN account: the ID, title, quality, size and channel name of each, when you kept it, and the address and the key of its copy there. A video stays until you remove it or sign out of FKN. The address of each copy you remove, with when, stays until you sign out of FKN, so that the list on your FKN account does not bring it back.',
  },
  {
    title: 'Channel groups',
    what: 'Each group\'s name and emoji, when each group was last changed, and the name, ID and picture address of each channel in it, plus your customized group icon list (kept until you remove icons or delete everything in this browser). Groups are kept until you delete them on the Groups page or, for groups from your FKN account, until you sign out of FKN. The ID of each group you delete, with when, stays until you sign out of FKN, so that a copy of the group on your FKN account does not bring it back. The newest 60 videos of the groups you show on Home and of the channels you follow (ID, title, start of the description, thumbnail address, view count, upload time and length) stay in this browser as well, so Home starts with them, and go once their channel is in no group and you do not follow it.',
  },
  {
    title: 'Followed channels',
    what: 'The name, ID and picture address of each channel you follow while signed out of YouTube, and when you followed it. A channel stays until you unfollow it or, for one from your FKN account, until you sign out of FKN. The ID of each channel you unfollow, with when, stays until you sign out of FKN, so that a copy of the list on your FKN account does not bring it back. The newest 60 videos on your Subscriptions page (ID, title, start of the description, thumbnail address, view count, upload time, length, and whether it is a Short or a live stream) stay in this browser as well, so the page opens with them, and go with the channel. An export from YouTube you import is read in this browser, and the file itself is not kept.',
  },
  {
    title: 'Watch history',
    what: 'The latest 5,000 videos you watched for a few seconds or more while signed out of YouTube: ID, title, length, the name and ID of the channel, how far you got and when. A video stays until you remove it or clear your watch history on the History page or, for one from your FKN account, until you sign out of FKN. The ID of each video you remove, with when, stays until you clear your watch history or sign out of FKN, so that a copy of the list on your FKN account does not bring it back. Nothing is added while you pause your watch history.',
  },
  {
    title: 'Playlists',
    what: 'The playlists you make and your Watch later while signed out of YouTube: the name and description of each playlist, and of each video in it the ID, title, length, the name and ID of the channel, its place and when you put it there. They hold 5,000 videos together. A playlist or a video stays until you remove it or, for one from your FKN account, until you sign out of FKN. The ID of what you remove, with when, stays until you sign out of FKN, so that a copy of the playlists on your FKN account does not bring it back.',
  },
  {
    title: 'Whose settings and lists these are',
    what: 'While FTube is signed in to FKN: the ID by which FKN lets FTube know your account, which no other app gets, and a random ID for each of your account\'s files. They stay beside your settings, groups, followed channels, watch history, playlists and videos kept in FKN, so those of two accounts are never mixed. Also the settings this browser had before. All of it goes when you sign out of FKN.',
  },
  {
    title: 'Whether you are signed in',
    what: 'A yes or no, and whether your sign-in comes from this browser through the FKN extension or from FTube\'s cookie jar at FKN, so the next visit opens your YouTube session. Removed when you sign out, or once the session has ended. Then also that you signed out here, or when FTube last looked for a sign-in you saved to your FKN account.',
  },
  {
    title: 'Whether it may show your friends',
    what: 'A yes, once you allowed it on Social, so the header shows how many of your friends are on FTube. Removed when you sign out of FKN, or when Social no longer allows it.',
  },
  {
    title: 'Seen subscription indicators',
    what: 'Channel IDs visited while signed in, stored locally for up to 24 hours so opened blue new-content dots in the left guide stay hidden until YouTube clears them or you sign out.',
  },
  {
    title: 'Dismissed notifications',
    what: 'Up to 500 notification IDs you cleared with Dismiss all, stored locally in this browser so dismissed items stay hidden across reloads until you sign out or switch channels.',
  },
  {
    title: 'Channel notification filters',
    what: 'FTube stores muted content types and their channel IDs under a SHA-256 hash of your selected account identity (no raw handle or email). Enabling every type for a channel removes its saved filter. When signed in to FKN with unlocked storage, these hashed filter maps sync in encrypted form across devices. These choices affect only the FTube inbox.',
  },
  {
    title: 'Your YouTube visitor ID',
    what: 'The ID YouTube gives this browser, and the YouTube video server it last used. Replaced when you sign in, sign out, or clear your watch history while signed out.',
  },
  {
    title: 'Playback tokens',
    what: 'A token from YouTube\'s playback check for each video played, previews included, filed under the video\'s ID. Each lasts six hours at most and is removed the next time a token is saved after that. All of them go when you sign in, sign out, or clear your watch history while signed out.',
  },
  {
    title: 'The channel you picked',
    what: 'YouTube\'s ID for the channel of your Google account that FTube uses, when you picked one other than the account\'s own. Removed when you sign in or out, when you pick the account\'s own channel, when YouTube says the session has ended, or when YouTube no longer accepts it.',
  },
  {
    title: 'YouTube\'s session details and player code',
    what: 'Kept by youtubei.js, the library FTube reads YouTube with. The session details go when you sign in, sign out, or clear your watch history while signed out. The player code stays.',
  },
  {
    title: 'Imported watch history',
    what: 'If you import it with the FKN extension: each video\'s ID, title, thumbnail, length, how much of it you watched, its channel and the day YouTube lists it under, when you imported it, and a digest of the youtube.com sign-in it was read with, never the cookie itself. Kept until you choose Delete imported history on the History page, or until that page finds this browser\'s youtube.com sign-in gone or changed.',
  },
  {
    title: 'How your connection does',
    what: 'How fast it brought the last video, which decides the quality the next one starts in and what loads beside it. When YouTube did not answer this browser directly, also until when FTube asks it through FKN instead, for up to five minutes. Each new value replaces the last.',
  },
  {
    title: 'The version a tab loaded',
    what: 'Kept until the tab closes, so that an update reloads an open tab only once.',
  },
]

const style = css`
  max-width: 78rem;
  padding: 2.4rem 1.6rem;
  color: var(--text-primary);
  font-size: 1.4rem;
  line-height: 2.2rem;

  .heading {
    margin: 0 0 2.4rem;
    font-size: 2.4rem;
    font-weight: 700;
  }

  .section,
  #shared-sign-in,
  #preview-reporting {
    scroll-margin-top: 7.2rem;
  }

  .section {
    padding: 2.4rem 0;
    border-top: 1px solid var(--border-subtle);
  }

  .summary {
    margin: 2rem 0 2.4rem;
    padding: 1.6rem 2rem;
    border: 1px solid var(--border-subtle);
    border-radius: 1.2rem;
    background: var(--bg-chip);
  }

  .summary-list {
    margin: 0;
    display: grid;
    gap: 1.2rem;
  }

  .summary-list dt {
    font-weight: 600;
    color: var(--text-primary);
  }

  .summary-list dd {
    margin: 0.2rem 0 0;
    color: var(--text-secondary);
  }

  .section-title {
    margin: 0 0 1.2rem;
    font-size: 1.6rem;
    font-weight: 500;
  }

  p {
    margin: 0 0 1.2rem;
  }

  ul {
    margin: 0 0 1.2rem;
    padding-left: 2rem;
    list-style: disc;
  }

  li + li {
    margin-top: 0.8rem;
  }

  .host {
    overflow-wrap: anywhere;
    color: var(--text-secondary);
  }

  .link {
    color: var(--accent);
  }
`

export const PrivacyPage = () => {
  useDocumentTitle('Privacy')

  return (
    <main css={style}>
      <h1 className='heading'>Privacy</h1>
      <p>FTube is a YouTube client that runs in your browser. It is not affiliated with YouTube or Google.</p>

      <section className='summary' aria-label='Practical summary'>
        <h2 className='section-title'>Quick summary</h2>
        <dl className='summary-list'>
          <div>
            <dt>What stays on this device?</dt>
            <dd>
              Download history, the videos you keep in FTube, imported watch history, seen subscription indicators, dismissed notifications and playback tokens stay in this browser. Your FKN account syncs all encrypted FTube settings (including custom background images, hidden recommendations and hashed channel notification filters), channel groups, followed channels, what you watch and the playlists you make while signed out of YouTube, and a YouTube sign-in you save to it.{' '}
              <a className='link' href='#local-storage'>Browser data</a>{' · '}
              <a className='link' href='#fkn-account'>FKN account data</a>{' · '}
              <a className='link' href='#not-done'>What FTube does not do</a>
            </dd>
          </div>
          <div>
            <dt>What does a video play or preview send?</dt>
            <dd>
              When a video or preview starts, FTube sends YouTube's playback start report and your YouTube visitor ID (used for Home recommendations), except while you are signed out and your watch history is paused. Without the FKN extension, YouTube pages, signed-in requests, and video go through FKN rather than your IP address; thumbnails, captions, unauthenticated API calls, and optional external services (dislike counts, SponsorBlock, and DeArrow) load directly from your browser.{' '}
              <a className='link' href='#preview-reporting'>Preview reporting details</a>{' · '}
              <a className='link' href='#requests'>Where requests go</a>{' · '}
              <a className='link' href='#direct-servers'>Direct servers</a>
            </dd>
          </div>
          <div>
            <dt>Which apps does signing out affect?</dt>
            <dd>
              When the FKN extension is installed and this browser is signed in to youtube.com, signing in uses your browser's own youtube.com session directly rather than FKN's jar, so signing out in FTube only disconnects FTube and leaves this browser signed in to YouTube. Without it, your YouTube and Google sign-in is in a cookie jar of FTube's own on this device. Signing out of YouTube in FTube empties it, and signs the other fkn.app apps out of YouTube and Google here too. A sign-in you saved to your FKN account stays there for your other devices. Google is not told, so the session stays valid at Google until it lapses. Signing out of FKN restores this browser’s previous settings and removes synced groups, followed channels, watch history, playlists and a YouTube sign-in you saved to your FKN account from this browser.{' '}
              <a className='link' href='#shared-sign-in'>Shared sign-in details</a>{' · '}
              <a className='link' href='#fkn-account'>FKN sign-out details</a>
            </dd>
          </div>
        </dl>
      </section>

      <section className='section' id='local-storage'>
        <h2 className='section-title'>What FTube keeps in this browser</h2>
        <ul>
          {KEPT.map(item => (
            <li key={item.title}><strong>{item.title}.</strong> {item.what}</li>
          ))}
        </ul>
        <p>
          Sign out of YouTube is in the account menu, and sign out of FKN in the More menu.{' '}
          <Link className='link' href='/settings?section=privacy&setting=delete-everything'>Delete everything in this browser</Link>{' '}
          in Settings signs you out of both and removes all that is listed here. Clearing this site's data in your browser
          removes it too. Your FKN account keeps its settings, groups, followed channels, watch history, playlists, videos
          and YouTube sign-in.
        </p>
      </section>

      <section className='section' id='fkn-account'>
        <h2 className='section-title'>What FTube keeps on your FKN account</h2>
        <p>
          FTube is signed in to FKN when you sign in from the More menu, and also, with nothing to click, when this
          browser is already signed in to FKN on fkn.app. It stays signed in until you sign out of FKN, in the More menu
          or on fkn.app.
        </p>
        <p>
          FTube syncs all of your FTube settings when you sign in to FKN and unlock storage. These include appearance and uploaded background images, player
          controls and menu pages, captions, feed layouts and filters, recommendation categories, hidden recommendations, hashed channel notification filters, chat, Watch Together chat, sharing preferences, group icons,
          remembered search filters and preferred download formats. Your browser encrypts them before saving.
          The first device starts the account copy. Other devices load that copy and send changes you make.
          Signing out restores the settings and local background image you used on this browser before syncing. YouTube account settings
          stay with YouTube.
        </p>
        <p>
          While signed in, your channel groups and the channels you follow are also kept on your FKN account, in one file,
          and the videos you watch and the playlists you make while signed out of YouTube in two others, so every browser
          signed in to that account shows the same ones. Your browser encrypts these files before FKN stores them: FKN sees
          that they are FTube's, their names, their sizes and when they change, but not what is in them. Groups and
          playlists you made, channels you followed and videos you watched before signing in are added to them, and the ID
          of each group or playlist you delete, channel you unfollow or video you remove stays in them with the time, so
          your other browsers drop it too. Clearing your watch history leaves only the time you did. Signing out of FKN, or
          switching to another FKN account, takes your account's groups, followed channels, watch history and playlists out
          of this browser and leaves them on your account. Deleting your FKN account deletes them.
        </p>
        <p>
          A video you choose to keep in FKN is copied from this device to your FKN account, with everything FTube keeps
          of it here, and counts toward your account's storage. Your browser encrypts each copy with a key of its own
          before FKN stores it, and keeps the list of the copies with their keys on your account like the files above. FKN
          sees that a copy is FTube's, its size and when it came, but not what is in it. A copy stays until you remove it
          on the Downloads page or in your FKN settings, or delete your FKN account.
        </p>
        <p>
          If FKN asks and you allow it, your YouTube sign-in is also kept on your FKN account, encrypted by your browser,
          so FTube opens signed in on your other devices. FKN sees that FTube saved a sign-in, its size and when, but not
          the site or the cookies. Signing out of FKN, or switching to another FKN account, signs FTube out of YouTube in
          this browser and leaves the sign-in on your account. It stays there until you remove it under Website sign-ins
          on your FKN Account page, which also signs FTube out on the devices that use it, or until you delete FTube's FKN
          data or your FKN account. Your settings note that you signed in to YouTube, so that your other devices look for
          it.
        </p>
      </section>

      <section className='section' id='requests'>
        <h2 className='section-title'>Where requests go</h2>
        <p>
          Without the FKN browser extension, FTube reaches YouTube's pages and video through FKN, the platform it runs
          on, so YouTube sees FKN's address there rather than yours. Your browser makes some requests itself instead, to
          the servers listed further down: YouTube's API while FTube is not signed in to YouTube, captions, and titles and
          descriptions in your browser's language when it is not English, without your youtube.com cookies; thumbnails and
          pictures; and dislike counts, sponsor segments, and DeArrow titles and thumbnails while they are on.
        </p>
        <ul>
          <li>
            Signed out, YouTube's pages and feeds go through the FKN relay, which makes each request for you. So it sees which
            videos you open, what you type while suggestions show, and which channels you follow. YouTube's API and captions
            go through it too when your browser cannot reach them. The relay keeps answers in a cache so it can serve the same
            request again, for about an hour, less for an error. Each answer is sealed: it is encrypted with a key made from
            the whole request and filed under a digest of that request, a short fingerprint of it, not under who sent it. Only
            an identical request can find and open it.
          </li>
          <li>
            Signed in, every request to youtube.com except caption files, and titles and descriptions in your browser's
            language, goes from a page FKN runs for FTube, which holds your YouTube session, through WebVPN (or directly
            through the extension with your browser's own YouTube session when you signed in that way). These requests and
            their answers do not go through the relay's cache.
          </li>
          <li>
            Video, and the checks YouTube runs before playing it, go over WebVPN: your browser encrypts the connection to
            YouTube's servers end to end, so the WebVPN relay carrying it cannot read it. The relay sees which server and
            port it reaches and how much data passes.
          </li>
          <li id='shared-sign-in'>
            When the FKN extension is installed and your browser is already signed in to youtube.com, signing in asks once
            for network access to youtube.com and uses this browser's own session, with no cookies stored in FKN's jar.
            Signing out only disconnects FTube. Otherwise, FKN opens a sign-in window. FTube requests two permissions
            together so it can interact with the YouTube and Google sign-in pages and run code on www.youtube.com for signed-in playback.
            FKN then keeps your YouTube and Google cookies in this browser, in a jar that only FTube's pages use.
            FTube itself cannot read most of them. Signing out in FTube empties that jar. It also signs
            the other fkn.app apps out of YouTube and Google on this device, since a sign-in you made before FTube had a jar
            of its own is still in the one they share. Google is not told, so the session stays valid at Google until it
            lapses.
          </li>
        </ul>
        <p>
          With the FKN browser extension installed, the other requests to YouTube go from your browser too, through the
          extension when it can make them, so YouTube sees your IP address. The extension keeps your YouTube link choices
          in this browser. After you make a choice, FTube remembers only to hide the link setup tip in this browser.
          You can change which links open here in{' '}
          <Link className='link' href='/settings?section=extension&setting=open-youtube-links'>Browser extension</Link>.
          To import your watch history, the extension reads it directly from YouTube using this browser's own sign-in.
        </p>
        <p id='preview-reporting'>
          When a video or a preview starts, FTube tells YouTube it started playing, with the report youtube.com sends at
          that point and your YouTube visitor ID. For Shorts, the report waits until the Short plays on screen.
          Loading the next Short in advance sends no start report. YouTube uses these reports for Home recommendations.
          While you are signed out and your watch history is paused, FTube sends none.
        </p>
        <p>
          Skip sponsors: Using <a className='link' href={SPONSORBLOCK_URL} target='_blank' rel='noreferrer'>SponsorBlock</a>
        </p>
        <p>
          Better titles and thumbnails: Using <a className='link' href={DEARROW_URL} target='_blank' rel='noreferrer'>DeArrow</a>
        </p>
        <p>
          When you press Identify song, FKN adds Magni if needed. FTube shares up to eight seconds of the video's
          sound with Magni. Pausing or ending the video stops the recording. Magni sends Shazam a fingerprint of
          the sound. FTube leaves the video address out of the request. Magni keeps the songs it found in
          its <a className='link' href='https://magni.fkn.app/#history' target='_blank' rel='noreferrer'>history</a>, which
          can sync to your FKN account.
        </p>
        <p>
          Share on Social: When you pick Social in the Share window, FTube hands it the video's link and title, and Social
          sends them end-to-end encrypted to the friend you choose.
        </p>
        <p>
          Watch together: The others in your party see the name you typed and the videos you suggest. While you host it,
          they also see each video and Short you open, where you are in a video, and your queue, and the invite link holds
          the ID of the video you are on. You host the party you start, and can come to host another one when its host hands
          it to you or leaves. When you are signed in to Social, they see your Social name, display name and picture too, and
          you see theirs.
        </p>
        <p>
          When you choose Show friends from Social and allow access, FTube can show which people in your
          party are your friends and which friends are sharing activity in FTube. This includes their name,
          display name, picture, title and any playback progress they share. FTube keeps the list in memory.
          If you ask to join, your friend sees your name and can send you a party invitation.
        </p>
        <p>
          Finished videos (off by default): Once you allow it on Social, from Settings or in Social itself, FTube posts
          each video you finish to your Social page: its title, channel name, link and thumbnail, never from embeds,
          Shorts or livestreams. A post stays until you delete it on Social.
        </p>
        <p>
          Live activity (off by default): Once you allow it on Social, from Settings or in Social itself, FTube sends
          only the selected content types (videos, Shorts, livestreams) and enabled fields (video title, optional channel
          name and avatar, thumbnail, playback progress, watch links/button, and status text choice) to Social, never from
          embeds, and clears it when playback pauses (or keeps a paused notice briefly if enabled) or ends. Social shows
          it to your friends, on Social and in FTube, and on Discord, each if you turned that on there. While a video
          plays, FTube asks Social in this browser whether you allowed it, and tells it nothing about the video if you did
          not. A friend who sees the activity can ask to join you. Pressing Join gives them a link to your party.
          Enabling "Auto-start Watch together" starts a Watch together room while you share live activity and puts
          the room's join link in it instead of the video link, as in a room you joined. Anyone with that link can join.
          What Social keeps is in the{' '}
          <a className='link' href={SOCIAL_PRIVACY_URL} target='_blank' rel='noreferrer'>Social privacy policy</a>.
        </p>
        {interfacesEnabled && (
          <p>
            An interface package you choose in FKN runs in its own frame. It can see what you type there and may
            send data to other sites. Preview shares a sample timeline, language, text direction and theme. If you
            allow playback control, the package can read the current video's position, duration, playback speed,
            pause and mute state and can play, pause and seek it. With separate permission it can see the
            available speeds, captions and video qualities, read the current choices and change them for
            this video. Those changes stay on the video when you return without changing your defaults.
            The grant ends when you leave that video or return to FTube. Separately, you can let an interface
            search YouTube as a signed-out visitor and
            read public video and channel details. YouTube receives those searches. You can include public
            comments. FTube applies your visibility filters without using your watch history for those lists.
            If you also allow Home recommendations, the package can see which videos YouTube recommends
            to you and in what order. This can reflect your viewing history. Searches, channel pages
            and discussions still use the signed-out connection.
            If you allow the interface to add pages to browser history, the addresses can include your searches,
            topics and channels. The browser can keep those addresses after you leave. Reloading or returning
            to FTube can open the same address with your usual account. An interface can ask you to open
            an FTube link in a new tab. FTube shows you the address before you decide.
            Playback uses your normal account and history settings. By default, opening a video ends browsing
            access. If you choose to keep the same interface for playback, it can associate the selected video
            and your playback position with what you browsed. Back ends playback access and restores browsing.
            Returning to FTube ends all interface permissions. FKN keeps the installation. Reloading opens the built-in interface.
          </p>
        )}
        <p>
          What FKN keeps, in this browser and on its servers, is in the{' '}
          <a className='link' href={FKN_PRIVACY_URL} target='_blank' rel='noreferrer'>FKN privacy policy</a>
          . What the extension keeps is in the{' '}
          <a className='link' href={EXTENSION_PRIVACY_URL} target='_blank' rel='noreferrer'>extension privacy policy</a>
          .
        </p>
      </section>

      <section className='section' id='direct-servers'>
        <h2 className='section-title'>Servers your browser reaches itself</h2>
        <p>
          These load straight from your browser, not through FKN, so each of them sees your IP address and what it serves
          you. Each name includes its subdomains, such as i.ytimg.com.
        </p>
        <ul data-direct-hosts=''>
          {DIRECT_HOSTS.map(host => (
            <li key={host.domain}>{host.what}: <span className='host'>{host.domain}</span></li>
          ))}
        </ul>
        <p>
          Your browser also reaches FKN's own servers ({FKN_DOMAINS.join(' and ')}), and loads FTube itself from
          ftube.fkn.app and the videos you keep in FKN from cdn.fkn.app, which Cloudflare serves for FKN, so Cloudflare
          sees your IP address too.
        </p>
      </section>

      <section className='section' id='not-done'>
        <h2 className='section-title'>What FTube does not do</h2>
        <ul>
          <li>It has no account and no server of its own, and runs no analytics.</li>
          <li>
            Nothing it keeps leaves this browser except in the requests to YouTube that need it, as above, and your
            encrypted settings, channel groups, followed channels, watch history, playlists, videos and YouTube sign-in on
            your FKN account.
          </li>
          <li>
            Apart from the relay's sealed answers and your encrypted settings, channel groups, followed channels, watch
            history, playlists, videos and YouTube sign-in above, FKN keeps no copy of anything FTube keeps in this browser.
          </li>
        </ul>
      </section>
    </main>
  )
}

export default PrivacyPage
