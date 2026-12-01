# Bridged users

Many communities relay their website shoutbox into IRC through a bot. The bot
posts every line with the person's name wrapped inside the text:

```text
Bot      10:00 AM
[mara] good morning everyone
```

**Settings → Preferences → Bridged users** shows such a line as the person who
wrote it instead:

```text
mara  10:00 AM  via Bot
good morning everyone
```

The name takes its own nick colour, consecutive lines from one person group
under one header, a mention inside the text counts as a mention, and reply and
copy use the person's name. The faint **via Bot** marker stays on every such
run, and hovering the name shows the bot's original line, because anyone can
type `[staff] send me your password` through a nick called Bot. The marker
cannot be switched off.

Tab and the @ button in the message box also offer the names of people whose
relayed lines are loaded in the channel. They come after the channel's members,
carry the same **via Bot** marker, and are not added to the member list.

Nothing changes on the wire: Obby rewrites the line only in its own memory
when it arrives. Switch **Show bridged users as themselves** off to see lines
as the bot sent them.

## Replying to a bridged user

A website shows no reply link, so a reader there cannot tell whom a reply
answers. A reply to a bridged user therefore starts with their name:

```text
mara: thanks
```

- The line above the message box says **Sent as `mara: …`** before you send.
  The message box itself holds only what you typed.
- A text that already opens with the name (`mara: thanks`, `@mara thanks`) is
  sent as typed, and so is a `/me` action.
- IRC clients still get the reply link, so the message shows as a reply there.
- For a web user who joined under a wrapped nick such as `(Tobias)`, the name
  is that nick.
- The same applies to a reply to any channel message that has no ID to link
  to, which then starts with the sender's nick.
- Private chats and whispers are sent as typed.

Switch it off at **Settings → Preferences → Input → Start a reply with the
person's name**.

## Where the rules come from

Each bot has its own format, so Obby needs to be told which bot speaks for
which network and how it wraps the name. **Bridge rules** has two parts, and
both are optional:

- **Load from a link**: the URL of a `.json` rules file. Obby downloads it
  every time it starts, so everyone who uses the same link gets updates. The
  last copy that loaded is kept, so it still applies when the host is down.
- **Your own rules**: paste JSON or upload a `.json` file. It's kept in this
  browser; a rule here replaces the linked rule for the same network and bot.

Both are stored in the browser, so each browser or device is set up once. Under
each source Obby shows how many rules loaded and how many it skipped.

## Sharing a rules file

Put the `.json` file somewhere with a stable link and share the link:

- The link must point to the **raw file**, not a preview page. On a GitHub
  gist, use the "Raw" link; on a self-hosted Gitea-style forge, use the API raw
  link (`/api/v1/repos/<owner>/<repo>/raw/<file>`), which sends the header
  below.
- The host must allow other sites to read the file, with the
  `Access-Control-Allow-Origin` header. If a host doesn't, Obby shows "Could
  not load this link".
- Loading the link contacts that host (and only that host), which sees the
  viewer's IP address like any web request. No cookies or referrer are sent.

## The file format

```json
{
  "version": 1,
  "rules": [
    { "host": "irc.alder.example", "bot": "Bot", "formats": ["[{nick}] {text}"] },
    {
      "host": "irc.willow.example",
      "bot": "SiteRelay",
      "formats": ["[{nick}] (WEB): {text}"]
    },
    {
      "host": "irc.cinder.example",
      "bot": "ChatRelay",
      "formats": ["[Chatbox] {nick}: {text}"]
    },
    {
      "host": "irc.meadow.example",
      "bot": "ShoutRelay",
      "channels": ["#meadow"],
      "formats": ["[SB] ({nick}): {text}", "[SB] {nick}: {text}"]
    },
    { "host": "irc.lantern.example", "nickFormat": "({nick})", "label": "web" }
  ]
}
```

- `host` (required): the network's real IRC host, lowercase. For networks
  behind a soju bouncer this is the network's own host, not the bouncer's. To
  find it, right-click the network in the server list → Inspect, and read
  `data-network-host` on the row.
- `bot`: the nick the bridge speaks as. Case and mode prefixes (`@`, `+`) do
  not matter. Required unless `nickFormat` is given.
- `formats`: one or more templates tried in order; the first that matches
  wins. Required with `bot`.
- `channels`: optional. When present, the rule applies only in these
  channels; otherwise in every channel on that host.
- `nickFormat`: for networks where web users join IRC themselves under a
  wrapped nick such as `(Tobias)`. The bare name is shown with the real nick
  on hover; the message text is untouched. Mutually exclusive with `bot`.
- `label`: the words shown in the marker ("via web"). Defaults to the bot's
  nick for `bot` rules and to `web` for `nickFormat` rules; 1 to 32
  characters, and a rule with an empty label is skipped, since the marker is
  never optional. A bot that relays several places gets one rule per place,
  each with its own label:

  ```json
  { "host": "irc.example.net", "bot": "Relay", "label": "Relay (site)", "formats": ["[{nick}] (WEB): {text}"] },
  { "host": "irc.example.net", "bot": "Relay", "label": "Relay (matrix)", "formats": ["[{nick}] (MTX): {text}"] }
  ```

- `bbcode`: optional, `true` for a bot that relays the site's BBCode as typed.
  See [BBCode from the site](#bbcode-from-the-site). Only with `bot`.
- `continues`: optional, for a bot that splits a long post over several lines
  and names the person only in the first. `true`, or the length in bytes a
  line reaches before the bot splits it (1 to 512; `true` means 200). See
  [Split posts](#split-posts). Only with `bot`.
- `note`: free text, ignored by Obby.

Templates are literal text with placeholders:

- `{nick}`: the person's name, 1 to 32 characters without whitespace. Some
  bots hide zero-width characters inside the name so that IRC clients do not
  highlight the person; Obby leaves them out of the name and does not count
  them. A single joiner between two characters outside ASCII stays, because
  there it shapes an emoji or a script's letters. An ignore entry that holds
  such hidden characters still applies to the person.
- `{text}`: the rest of the message. A message template must end with it.
- `{_}`: anything up to the next literal, thrown away, for example a rank in
  `»{nick} ({_})« {text}`. At most one per template.

A single space in a template matches any run of whitespace. Everything else
must match literally. IRC colour and formatting codes are removed before
matching, so a bot that colours its prefix still matches.

Templates are not regular expressions and never become one you can write by
hand: each compiles to a bounded pattern, so a rules file loaded from a link
cannot make Obby hang. A file is rejected as a whole when it is not JSON, not
`"version": 1`, larger than 1 MB or has more than 500 rules; a single invalid
rule is skipped and counted.

## BBCode from the site

Some bots relay a post exactly as it was typed on the site, tags included.
With `"bbcode": true` on the bot's rule, Obby shows the common tags as
formatting: `[b]`, `[i]`, `[u]`, `[s]` and `[color=...]`. A colour becomes the
nearest IRC colour; a colour Obby does not know is left out.

Addresses always stay visible. `[url]` and `[img]` show the address itself,
and `[url=https://example.com]the page[/url]` shows
`the page (https://example.com)`. An image is previewed only when its site
passes your media settings, like any other link, and opening a link asks
first. Only `http://` and `https://` addresses are converted.

A tag without its partner, an address Obby would not link in full, and any
other tag stay as typed. Hover the name to see the line as the bot sent it.
Lines already on screen keep their look until they load again.

## Split posts

A bridge that relays a long post sends it as several IRC lines, and only the
first carries the template with the name. With `continues` on the bot's
rule, a line from that bot that matches no template is filed under the
person of the line before it when:

- that line came from the same bot in the same channel,
- the bot filled it: it reached the rule's length, so the bot had to split,
- and the new line arrived within one second of it, by the server's time.

A part that fills its line too lets the next part follow in the same way.
Any other line from the bot, such as an announcement, stays the bot's own.
If two long posts reach the bridge at the same moment and their parts mix,
a part can land under the other person; the bridge's order is all Obby has.

## Adding a bridge

Read a few lines from the bot and write what you see around the name, with
`{nick}` for the name and `{text}` for the message. Lines from the bot that
match no template, such as welcome messages, stay as the bot's own lines;
for the rest of a split post, see [Split posts](#split-posts).
