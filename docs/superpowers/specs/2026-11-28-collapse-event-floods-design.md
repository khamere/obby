# Collapse join, part and quit floods into one expandable row

## Why

When a server splits or many people reconnect at once, the chat fills with a wall of join and quit rows.
`groupConsecutiveEvents` folded only back-to-back events of one user, and only when they were replayed from
history. A flood of joins, parts and quits from many users now shows as one row such as `142 quit · 138 joined`,
which expands to the single lines. It is decided at render time only: stored messages, saved history and the
member list do not change.

## What existed before

- `src/lib/eventGrouping.ts` `groupConsecutiveEvents(messages)` folds back-to-back join/part/quit rows of one
  user when every row has `fromHistory === true`. Live rows stay single. Its one caller is the `eventGroups`
  memo in `ChannelMessageList.tsx`.
- `ChannelMessageList` renders `withoutRepeatedGapMarkers(channelMessages.slice(-visibleMessageCount))`
  (default 100 rows) without virtualisation. Event rows carry no `data-message-id`, so they are never a jump
  target, a view anchor or the row above the "New" line.
- The switches `showEvents`, `showJoinsParts`, `showQuits`, `showKicks` and `showNickChanges` act when an event
  arrives (`src/store/handlers/users.ts`). A hidden kind is never stored.
- Join, part and quit rows go to channels only. History replay (`draft/event-playback`) stores the same row types
  with `fromHistory: true` and the server's time, without our own JOIN and QUIT. The local saved history keeps
  chat lines only.
- An IRCv3 `netsplit` batch becomes one stored message; the joins of a `netjoin` batch fire again one by one.
  That path does not change.

## Behaviour

### What counts as a flood

A flood is a chain of rows in one channel where:

1. every row is foldable: a join, part or quit by someone other than the user or a private-chat partner, and not
   the first row of a day or the oldest stored row (those draw a date separator);
2. each row is at most 5 s after the row before it (`FLOOD_MAX_GAP_MS`); a time that cannot be read ends the
   chain;
3. the chain holds at least 10 rows (`FLOOD_MIN_EVENTS`) from at least 5 nicks, compared case-insensitively
   (`FLOOD_MIN_USERS`).

The rule reads only the type, the nick and the time, never `fromHistory`, so the same events look the same live,
after a reload and in a second session. A chain that does not qualify renders as before: single rows live,
per-user rows from history. Inside a flood the flood row takes precedence over the per-user history rows.

A new event at the tail can only make a chain longer, so a folded row keeps folding while it grows. A row that
lands inside a chain (a chat line or kick from an older page), a nick change of ours or a new private chat can
split it; each piece is then judged again.

### Rows that are never folded

- The user's own join, part or quit, and those of anyone the user has an open private chat with on that server.
- Kicks, nick changes, modes, chat lines, notices, system rows, netsplit messages and history-gap markers.
- Everything in a private chat.

Each of these ends the chain and keeps its own row, so a flood can be split in two.

### The row

- Text: one count per kind, in the order the kinds first appear, joined with `·`. A count is the number of
  different nicks that did that thing, so a flapping client counts once and a replayed duplicate cannot raise it.
- Time: the chain's newest event.
- The row is one full-width `<button data-event-flood aria-expanded>`, the outermost element of the row, with a
  chevron, the summary, "Show more" or "Show less" and the time. It is at least 44 px high with touch input, and
  the summary wraps on a narrow window.
- Expanding shows the displayed events of the chain under the button through the same code path as single rows.
  Enter on the focused button toggles it. Space goes to the composer, as it does from every focused button,
  because the app sends stray typing there.

### Expanded state

View state only: one `Set` of message ids per list, collapsed by default, gone after a reload or unmount.
Expanding adds the id of the flood's newest displayed event; a flood is expanded when any of its displayed ids is
in the set, so it stays expanded when it grows at the tail or an older page chains onto its head.

### Scroll position

- A growing chain is always the tail of the list. A reader at the bottom stays there; a reader scrolled up keeps
  `scrollTop` (a reader scrolled up by less than the nine folding rows sees the browser clamp it).
- Expanding and collapsing hold the clicked row in place with `holdRow(row, { keepsOffset: true })`. When the
  list is at the bottom after the toggle, the hold is released and the chat follows new messages again.
  A collapse that leaves less content below the row than the view is tall moves the row down to the bottom of
  the view, since the browser clamps `scrollTop`.

### The 100-row window

The grouping also gets the stored rows above the window and walks back from the first displayed row while the
chain continues, so the counts do not depend on how many rows are mounted. An expanded flood renders only its
displayed rows; the existing older-page path fills a short list.

### Switches, history, servers

- No new setting and no storage. With joins and parts hidden a netsplit reads `142 quit`; with all events hidden
  there is no row.
- History replay gives the same row for the events it holds. A flood cut by the edge of the loaded history counts
  what is loaded and grows when the older page lands.
- Known differences between live and history: history leaves out our own JOIN, and a live quit is stored only
  for channels where our member list had that user.

## Code

- `src/lib/eventGrouping.ts`: the constants, `FloodCount`, `FloodOptions { earlier, keptNicks }`, the
  `eventFlood` group type with `floodId` (the chain's first event, hidden ones included) and `floodCounts`, and
  `getEventFloodSummary`. Without the second argument `groupConsecutiveEvents` behaves as before.
- `src/components/message/CollapsedEventMessage.tsx`: `EventFloodRow`.
- `src/components/layout/ChannelMessageList.tsx`: `keptNicks` from our nick and the private chats, the rows above
  the window passed as `earlier` in channels, the expanded set, `toggleFlood`, and the row rendering moved into
  `renderRow` so expanded floods reuse it.
- Three new plural strings (`# quit`, `# joined`, `# left`), translated in every locale; "Show more" and
  "Show less" are reused.

## Store cost of a flood

Per live QUIT the store makes one member update, one `addMessage` and one typing clean-up per shared channel.
Two of those were candidates for a local fix: rebuilding every channel object on a QUIT, and writing the typing
state when the user was not typing. Measured on a production build with 100 users joining and quitting in two
shared channels, 1500 stored rows and the member list open, keeping the channel objects and the typing state
when nothing changed cut store notifications per quit burst from 623 to 423 but did not cut script time by 10%,
so neither change was kept. Long tasks during a burst stayed rare and under 100 ms, and composer keystrokes
stayed under 50 ms.

## Decisions

- Threshold: 10 rows, 5 nicks, at most 5 s apart. A sliding window from the first event was rejected because it
  depends on what is loaded.
- Counts are people, not events.
- No setting to turn folding off, and no remembered expanded state.
- Nick changes, modes and kicks are neither folded nor moved out of a run, so the order on screen matches time.
- `·` between counts, as the file already uses; reused "Show more" and "Show less" next to a chevron.
- One control at the head of an expanded flood.
- The netsplit batch message stays as it is.
