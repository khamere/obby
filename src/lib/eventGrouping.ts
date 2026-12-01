import { i18n } from "@lingui/core";
import { plural, t } from "@lingui/core/macro";
import type { Message } from "../types";

// A run of at least this many status rows with nothing else between them
// shows as one line.
export const MIN_RUN_ROWS = 3;

const STATUS_TYPES: ReadonlySet<string> = new Set([
  "join",
  "part",
  "quit",
  "nick",
  "kick",
  "mode",
]);

// What one run did, in the order each part first happened. Nicks are listed
// once each, in the spelling of their first row.
export type RunPart =
  | { kind: "join" | "part" | "quit" | "nick" | "kick"; nicks: string[] }
  | {
      kind: "give" | "take";
      setter: string;
      mode: string;
      nicks: string[];
    }
  | { kind: "set"; setter: string; changes: string[] };

export interface RunOptions {
  // The stored rows above the displayed ones, oldest first.
  earlier: Message[];
  // Lower-cased nicks whose rows never fold: our own and our private-chat partners.
  keptNicks: ReadonlySet<string>;
}

export interface EventGroup {
  type: "message" | "eventRun";
  // A run: the displayed rows of it, which its line expands to.
  messages: Message[];
  // A run: the id of its first row, rows above the window included.
  runId?: string;
  runParts?: RunPart[];
  timestamp: Date;
}

/**
 * Turns every run of MIN_RUN_ROWS or more status rows (joins, parts, quits,
 * nick changes, kicks and mode changes) with nothing else between them into
 * one group. Without options every row stays single.
 */
export function groupConsecutiveEvents(
  messages: Message[],
  runs?: RunOptions,
): EventGroup[] {
  const runAt = runs ? findRuns(messages, runs) : undefined;
  const result: EventGroup[] = [];
  for (let i = 0; i < messages.length; i++) {
    const run = runAt?.get(i);
    if (run) {
      result.push(run.group);
      i = run.end - 1;
    } else {
      result.push({
        type: "message",
        messages: [messages[i]],
        timestamp: new Date(messages[i].timestamp),
      });
    }
  }
  return result;
}

const lower = (nick: string) => nick.toLowerCase();

function isKeptRow(row: Message, keptNicks: ReadonlySet<string>): boolean {
  if (row.isOwnEvent || row.involvesUs) return true;
  // A mode line is about the nicks it changes, not the one who set it, so a
  // partner who hands out voices or ops still folds into the run.
  if (row.type !== "mode" && keptNicks.has(lower(row.userId))) return true;
  if (row.actor && keptNicks.has(lower(row.actor))) return true;
  return !!row.modeChanges?.some(
    (change) =>
      change.isStatus && !!change.arg && keptNicks.has(lower(change.arg)),
  );
}

// The runs among the displayed rows, by the index of their first displayed
// row. A run that starts above the displayed rows is counted from its start.
function findRuns(
  messages: Message[],
  { earlier, keptNicks }: RunOptions,
): Map<number, { end: number; group: EventGroup }> {
  const seq = [...earlier, ...messages];
  const offset = earlier.length;
  // The first row of a day, and the oldest stored row, draw a date separator, so they stay single.
  const isFoldable = (j: number) => {
    const row = seq[j];
    const prev = seq[j - 1];
    return (
      STATUS_TYPES.has(row.type) &&
      !!row.userId &&
      (row.type !== "mode" || !!row.modeChanges) &&
      !isKeptRow(row, keptNicks) &&
      prev !== undefined &&
      new Date(prev.timestamp).toDateString() ===
        new Date(row.timestamp).toDateString()
    );
  };

  let start = offset;
  if (messages.length > 0 && isFoldable(offset)) {
    while (start > 0 && isFoldable(start - 1)) start--;
  }

  const found = new Map<number, { end: number; group: EventGroup }>();
  let j = start;
  while (j < seq.length) {
    if (!isFoldable(j)) {
      j++;
      continue;
    }
    let end = j + 1;
    while (end < seq.length && isFoldable(end)) end++;
    if (end - j >= MIN_RUN_ROWS) {
      const chain = seq.slice(j, end);
      const first = Math.max(j, offset);
      found.set(first - offset, {
        end: end - offset,
        group: {
          type: "eventRun",
          messages: seq.slice(first, end),
          runId: chain[0].id,
          runParts: summarizeRun(chain),
          timestamp: new Date(chain[chain.length - 1].timestamp),
        },
      });
    }
    j = end;
  }
  return found;
}

export function summarizeRun(rows: Message[]): RunPart[] {
  const parts = new Map<string, RunPart>();
  // A run can hold thousands of rows, so we keep what each part already names in a set.
  const seen = new Map<string, Set<string>>();
  const addNick = (key: string, make: () => RunPart, nick: string) => {
    const part = parts.get(key) ?? make();
    parts.set(key, part);
    const known = seen.get(key) ?? new Set<string>();
    seen.set(key, known);
    if ("nicks" in part && !known.has(lower(nick))) {
      known.add(lower(nick));
      part.nicks.push(nick);
    }
  };
  for (const row of rows) {
    if (row.type !== "mode") {
      const kind = row.type as "join" | "part" | "quit" | "nick" | "kick";
      addNick(kind, () => ({ kind, nicks: [] }), row.userId);
      continue;
    }
    const setter = row.userId;
    for (const change of row.modeChanges ?? []) {
      if (change.isStatus && change.arg) {
        const kind = change.action === "+" ? "give" : "take";
        addNick(
          `${kind}\0${lower(setter)}\0${change.mode}`,
          () => ({ kind, setter, mode: change.mode, nicks: [] }),
          change.arg,
        );
        continue;
      }
      const key = `set\0${lower(setter)}`;
      const part = parts.get(key) ?? { kind: "set", setter, changes: [] };
      parts.set(key, part);
      const known = seen.get(key) ?? new Set<string>();
      seen.set(key, known);
      const text = `${change.action}${change.mode}${change.arg ? ` ${change.arg}` : ""}`;
      if (part.kind === "set" && !known.has(text)) {
        known.add(text);
        part.changes.push(text);
      }
    }
  }
  return [...parts.values()];
}

// Up to three nicks by name; past that two names and a count of the rest.
// Engines without Intl.ListFormat get a plain comma list.
function nameList(nicks: string[]): string {
  const shown = nicks.length <= 3 ? nicks : nicks.slice(0, 2);
  const rest = nicks.length - shown.length;
  const items =
    rest > 0
      ? [...shown, plural(rest, { one: "# other", other: "# others" })]
      : shown;
  if (typeof Intl.ListFormat !== "function") return items.join(", ");
  return new Intl.ListFormat(i18n.locale, { type: "conjunction" }).format(
    items,
  );
}

function describePart(part: RunPart): string {
  if (part.kind === "set") {
    const { setter } = part;
    const count = part.changes.length;
    if (count > 3)
      return plural(count, {
        one: `${setter} set # mode`,
        other: `${setter} set # modes`,
      });
    const modes = part.changes.join(", ");
    return t`${setter} set ${modes}`;
  }
  const names = nameList(part.nicks);
  const count = part.nicks.length;
  switch (part.kind) {
    case "join":
      return plural(count, {
        one: `${names} joined`,
        other: `${names} joined`,
      });
    case "part":
      return plural(count, { one: `${names} left`, other: `${names} left` });
    case "quit":
      return plural(count, { one: `${names} quit`, other: `${names} quit` });
    case "nick":
      return plural(count, {
        one: `${names} changed nick`,
        other: `${names} changed nicks`,
      });
    case "kick":
      return plural(count, {
        one: `${names} was kicked`,
        other: `${names} were kicked`,
      });
    case "give": {
      const { setter } = part;
      const mode = `+${part.mode}`;
      return t`${setter} gave ${mode} to ${names}`;
    }
    case "take": {
      const { setter } = part;
      const mode = `+${part.mode}`;
      return t`${setter} took ${mode} from ${names}`;
    }
  }
}

/**
 * The one line for a run, such as
 * "alice, bob and 4 others joined · carol quit · ChanServ gave +v to dan, eve and 2 others".
 */
export function getEventRunSummary(parts: RunPart[]): string {
  return parts.map(describePart).join(" · ");
}
