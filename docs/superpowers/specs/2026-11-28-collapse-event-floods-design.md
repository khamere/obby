# Collapse runs of status rows into one expandable line

## Why

When a server splits, many people reconnect at once or a service hands out voice, the chat fills with a wall of
join, quit and mode rows. Any run of three or more status rows with no chat message between them now shows as one
line such as `alice, bob and 4 others joined · carol quit · ChanServ gave +v to dan and erin`, which expands to
the single rows. It is decided at render time only: stored messages, saved history and the member list do not
change.

## Where it sits

- `groupConsecutiveEvents(messages, runs?)` in `src/lib/eventGrouping.ts` groups the rows. Its one caller is the
  `eventGroups` memo in `ChannelMessageList.tsx`. Without the second argument every row stays single.
- `ChannelMessageList` renders `withoutRepeatedGapMarkers(channelMessages.slice(-visibleMessageCount))`
  (default 100 rows) without virtualisation. Status rows carry no `data-message-id`, so they are never a jump
  target, a view anchor or the row above the "New" line.
- The switches `showEvents`, `showJoinsParts`, `showQuits`, `showKicks`, `showNickChanges` and `showModeChanges`
  act when an event arrives (`src/store/handlers/users.ts`, `src/protocol/mode.ts`). A hidden kind is never
  stored, so it never counts toward a run.
- History replay (`draft/event-playback`) stores the same row types with `fromHistory: true` and the server's
  time, without our own JOIN and QUIT. The local saved history keeps chat lines only.
- An IRCv3 `netsplit` batch becomes one stored message of its own type; the joins of a `netjoin` batch fire
  again one by one.

## Behaviour

### What counts as a run

A run is a chain of rows in one channel where every row is foldable, and it holds at least 3 rows
(`MIN_RUN_ROWS`). A row is foldable when:

1. it is a join, part, quit, nick change, kick or mode change with a nick, and a mode row carries its parsed
   changes (`modeChanges`);
2. it is not a kept row (below);
3. it is not the first row of a day or the oldest stored row, since those draw a date separator.

Any other row ends the chain: a chat message, a notice, a topic change or other system row, a netsplit message or
a history-gap marker. The time between rows does not matter, and the rule never reads `fromHistory`, so the same
events look the same live, after a reload and in a second session. A chain of one or two rows renders as single
rows.

A new status row at the tail can only make a chain longer, so a folded line keeps folding while it grows. A row
that lands inside a chain (a chat line from an older page), a nick change of ours or a new private chat can split
it; each piece is then judged again.

### Rows that stay single

- Rows about us (`isOwnEvent`): our own join, part, quit, nick change, kick and mode change.
- Rows that name us besides their subject (`involvesUs`): a kick we made, a mode change that sets our status.
- Rows of anyone the user has an open private chat with on that server, whether as the subject, the kicker or the
  member whose status a mode change sets. Nicks compare case-insensitively.
- Everything in a private chat.

Each of these ends the chain and keeps its own row, so a run can be split in two.

### The line

- Text: one part per kind, in the order the kinds first appear in the run, joined with `·`.
  - Joins, parts, quits, nick changes and kicks name the nicks the row is about: `alice and bob joined`,
    `carol quit`, `dan was kicked`.
  - A mode change that gives or takes a member's status names the setter, the mode and the members:
    `ChanServ gave +v to dan and erin`, `bob took +o from carol`. Each setter and mode gets its own part.
  - Other mode changes are listed per setter: `alice set +m, +t`; past three changes, a count: `alice set 5 modes`.
- Each nick is named once per part, in the spelling of its first row, so a flapping client counts once and a
  replayed duplicate cannot add a name. Up to three nicks are named; past that, two names and a count of the rest
  (`alice, bob and 4 others`). The list is joined with `Intl.ListFormat` in the app's language.
- Time: the run's newest row.
- The line is one full-width `<button data-event-run aria-expanded>`, the outermost element of the row, with a
  chevron, the summary, "Show more" or "Show less" and the time. The summary stays on one line and is cut short
  with an ellipsis; hovering shows all of it. "Show more" and "Show less" are hidden on a narrow window. The
  button is at least 44 px high with touch input.
- Expanding shows the displayed rows of the run under the button through the same code path as single rows.
  Enter on the focused button toggles it. Space goes to the composer, as it does from every focused button,
  because the app sends stray typing there.

### Expanded state

View state only: one `Set` of message ids per list, collapsed by default, gone after a reload or unmount.
Expanding adds the id of the run's newest displayed row; a run is expanded when any of its displayed ids is in
the set, so it stays expanded when it grows at the tail or an older page chains onto its head. An expanded run is
keyed by that row, so an older page leaves its button, focus and hold in place.

### Scroll position

- A growing chain is always the tail of the list. A reader at the bottom stays there; a reader scrolled up keeps
  `scrollTop`.
- Expanding and collapsing hold the clicked row in place with `holdRow(row, { keepsOffset: true })`. When the
  list is at the bottom after the toggle, the hold is released and the chat follows new messages again.
  A collapse that leaves less content below the row than the view is tall moves the row down to the bottom of
  the view, since the browser clamps `scrollTop`.

### The 100-row window

The grouping also gets the stored rows above the window and walks back from the first displayed row while the
chain continues, so the line does not depend on how many rows are mounted. An expanded run renders only its
displayed rows; the existing older-page path fills a short list.

### Switches, history, servers

- Chat → Events has two switches, both on by default and shown only while "Show Events" is on:
  - "Show Mode Changes" (`showModeChanges`): when off, channel mode changes, status changes such as +o or +v
    included, are not shown and not stored. The channel's modes and the member list still update.
  - "Collapse Status Rows" (`collapseEvents`): when off, every status row shows on its own. Turning it back on
    folds the runs again at once.
- With joins and parts hidden a run of quits reads `alice, bob and 4 others quit`; with all events hidden there
  is no line.
- History replay gives the same line for the rows it holds. A run cut by the edge of the loaded history names
  what is loaded and grows when the older page lands.
- Known differences between live and history: history leaves out our own JOIN, and a live quit is stored only for
  channels where our member list had that user.

## Code

- `src/lib/eventGrouping.ts`: `MIN_RUN_ROWS`, `RunPart`, `RunOptions { earlier, keptNicks }`, the `eventRun`
  group type with `runId` (the run's first row, rows above the window included) and `runParts`,
  `summarizeRun` and `getEventRunSummary`.
- `src/components/message/EventRunRow.tsx`: the line.
- `src/components/layout/ChannelMessageList.tsx`: `keptNicks` from our nick and the private chats, the rows above
  the window passed as `earlier` in channels while `collapseEvents` is on, the expanded set, `toggleRun`, and
  `renderRow`, which expanded runs reuse.
- `src/protocol/mode.ts`: mode rows carry `modeChanges`, each marked `isStatus` when it sets a member's status,
  and are not stored while `showEvents` or `showModeChanges` is off.
- `src/lib/settings/definitions/allSettings.ts`: the two switches. All strings are translated in every locale.
