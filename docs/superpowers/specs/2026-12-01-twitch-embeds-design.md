# Twitch channel and video previews

Status: implemented. Paths are repo-relative.

## What existed before

- `TRUSTED_EMBED_DOMAINS` in `src/lib/mediaUtils.ts` lists the embed services (YouTube, Vimeo, SoundCloud,
  Spotify). At the Trusted Sources media level a link to one of them gets a preview card; `isEmbeddablePath`
  decides which paths are players (a YouTube watch link, a Vimeo video) and which are ordinary pages.
- A link on any other site is a plain link at Trusted Sources: no preview and no request. Twitch was one of
  them.
- `EmbedPlayer` plays every embed through `react-player` 3.4. Its bundled `twitch-video-element` already
  plays Twitch channels and videos: it frames `https://player.twitch.tv/` with `parent` set to the page's
  host name, in a sandboxed iframe, and only accepts player messages from that iframe's window.
- The three copies of the content security policy (`docker/nginx.conf`, `public/_headers`,
  `src-tauri/tauri.conf.json`) list each embed service's player in `frame-src`;
  `tests/lib/contentSecurityPolicy.test.ts` requires that for every service in `TRUSTED_EMBED_DOMAINS`.

## Where Twitch's player runs

The Twitch player answers with `Content-Security-Policy: frame-ancestors https://<parent>`, which names no
port, so only the default https port matches (for `localhost` and `127.0.0.1`: `http://` and `https://` on
any port). Browsers check that directive against every page above the player, not only the one that frames
it. So the player runs:

| Page that shows the chat                               | Player                             |
| ------------------------------------------------------ | ---------------------------------- |
| Web build served over https on the default port        | runs (`parent` is the page's host) |
| Web build served over https on any other port          | refused by Twitch                  |
| Web build on `localhost` or `127.0.0.1`, http or https | runs                               |
| Web build over plain http on any other host            | refused by Twitch                  |
| Windows and Android apps (`http://tauri.localhost`)    | refused by Twitch                  |
| macOS, iOS and Linux apps (`tauri://localhost`)        | refused by Twitch                  |

A page between the app and the player (such as the loopback page the iOS and macOS apps use for YouTube) does
not help, because the app's own page is still an ancestor.

## Behaviour

1. **Which links preview.** Where the player runs, Twitch is a trusted embed service:
   - a channel: `twitch.tv/<name>` (3 to 25 letters, digits or `_`; site sections such as `directory`,
     `videos`, `settings` or `search` are not channels);
   - a past broadcast: `twitch.tv/videos/<digits>`;
   - on `www.`, `m.` and `go.twitch.tv`, with or without a query or trailing slash.
     Clips, collections and every other Twitch page stay plain links.
2. **Only player links are trusted.** Every other Twitch page (clips, directories, `/<name>/videos`,
   `player.twitch.tv` itself) is a plain link with no request, also where the player runs: it is never
   probed. Twitch is never trusted as an avatar host.
3. **Where the player does not run, Twitch is not a trusted service at all.** Twitch links stay plain links
   with no thumbnail and no request, as before. This covers the native apps and web hosts on plain http or
   on a non-default https port.
4. **The card.** A 300px tall tile with a play button (Twitch asks for a player at least 400×300; the card is
   up to 448px wide). A channel shows Twitch's preview image of the stream
   (`static-cdn.jtvnw.net/previews-ttv/live_user_<name>-640x360.jpg`; Twitch's grey offline image when the
   channel is not live). A past broadcast shows the play button on the plain tile. No player loads until the
   play button is pressed.
5. **The player.** Pressing play mounts the Twitch player through `EmbedPlayer`, given the link in the form
   `react-player` recognises (`https://www.twitch.tv/<name>` or `https://www.twitch.tv/videos/<id>`).
   - Twitch's player has no frame to take a command until it reports ready, so `EmbedPlayer` holds play and
     pause until the element fires `loadedmetadata`, then applies the latest request.
   - Twitch's player also ignores a play that arrives right after it reports ready, so a player mounted to
     play (the card's play button, a hand-over from another player) is created with Twitch's `autoplay`.
     The choice is made once at mount; a player mounted without a play request (the media viewer, a tile
     reset after stop) never starts itself.
   - Once the element has left the page, `EmbedPlayer` clears its source, which makes it drop its window
     `message` listener. A remount that keeps the element in place (React's StrictMode) leaves it alone.
6. **Shared media controls.** One embed plays at a time, and the mini player shows the stream with its play
   and pause button. Twitch's player pauses itself whenever it is out of sight, and an inline tile stays
   mounted while it is scrolled away or its chat is in the background, so the mini player mounts no hidden
   copy of a Twitch stream and its play button opens the stream in the media viewer. Its pause button pauses
   the stream in place. The viewer's player starts on the user's click, as for every embed.
   When any inline embed's player ends, its tile resets; it pauses the shared media state only when it is
   the active item, so a tile that ends while another item plays leaves that one playing.

7. **Mini player label.** Twitch has no oEmbed title endpoint, so the mini player names a channel by its
   name and a past broadcast "Twitch", with Twitch's icon where there is no thumbnail.
8. **Content security policy.** `https://player.twitch.tv` is added to `frame-src` in the Docker and static
   hosting policies. The app's policy leaves it out: the native apps never frame it (rule 3), and the app
   window may navigate to any `frame-src` source.
9. **Provider checks use the host.** SoundCloud and Spotify links are recognised by their host name, so a
   link that only mentions `soundcloud.com` in its query or path no longer gets the SoundCloud widget.

## Threat model of the Twitch iframe

- The iframe is Twitch's own player page, loaded only from `https://player.twitch.tv` (`frame-src`), only
  after the user presses play on a link they chose to open at the Trusted Sources level.
- `twitch-video-element` gives it `sandbox="allow-modals allow-scripts allow-same-origin allow-popups
allow-popups-to-escape-sandbox"`. Twitch's origin is separate from the app's, so the player cannot read
  the app's storage, DOM or IRC connection.
- Messages from the page are read only when `event.source` is that iframe's window, and they only move the
  player's play state.
- Like the other embed services' players, it is a streaming page that needs the network, so it gets no
  child policy with `connect-src 'none'`; what it reaches is Twitch's business, on Twitch's origin.
- Before play, the card loads one image from Twitch's CDN; that request reveals the user's address to Twitch,
  which is what the Trusted Sources level allows for every embed service.

## Not covered

- Native apps and plain-http web hosts (see the table).
- Twitch clips (`clips.twitch.tv`, `twitch.tv/<name>/clip/<slug>`): the bundled player does not play them.
- Titles in the card: Twitch offers no keyless lookup, so the card shows the image only.
- A start time in a past broadcast link (`?t=`): the broadcast starts where Twitch's player resumes it.
