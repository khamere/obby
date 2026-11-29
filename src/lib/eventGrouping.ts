import { plural, t } from "@lingui/core/macro";
import { messageTime } from "../store/helpers";
import type { Message } from "../types";

// A flood is a chain of joins, parts and quits, each at most FLOOD_MAX_GAP_MS
// after the one before, with at least FLOOD_MIN_EVENTS rows from at least
// FLOOD_MIN_USERS nicks.
export const FLOOD_MIN_EVENTS = 10;
export const FLOOD_MIN_USERS = 5;
export const FLOOD_MAX_GAP_MS = 5000;

export type FloodCount = { type: "join" | "part" | "quit"; users: number };

export interface FloodOptions {
  // The stored rows above the displayed ones, oldest first.
  earlier: Message[];
  // Lower-cased nicks whose rows never fold: our own and our private-chat partners.
  keptNicks: ReadonlySet<string>;
}

export interface UserEventSummary {
  username: string;
  summary: string;
  timestamp: Date;
  // Ordered sequence of event types for this user in the group, e.g. ["quit","join","quit","join"]
  eventSequence: string[];
}

export interface EventGroup {
  type: "message" | "eventGroup" | "eventFlood";
  messages: Message[];
  eventType?: string;
  usernames?: string[];
  userSummaries?: UserEventSummary[];
  // A flood: the id of its first event, hidden ones included, and the
  // number of nicks per kind. Its messages are the displayed events only.
  floodId?: string;
  floodCounts?: FloodCount[];
  timestamp: Date;
}

const COLLAPSIBLE_EVENT_TYPES = ["join", "part", "quit"];

function computeUserSummary(types: string[]): string {
  // Final departure always wins so the summary is never misleading about current presence.
  const last = types[types.length - 1];
  if (last === "quit")
    return types.length === 2 && types[0] === "join"
      ? t`joined and quit`
      : t`quit`;
  if (last === "part") return t`left`;

  // Last event is join — check for quit→join reconnect cycles.
  let reconnectCount = 0;
  for (let i = 0; i < types.length - 1; i++) {
    if (types[i] === "quit" && types[i + 1] === "join") reconnectCount++;
  }
  if (reconnectCount > 0)
    return plural(reconnectCount, {
      one: "reconnected",
      other: `reconnected ${reconnectCount} times`,
    });

  const joinCount = types.filter((type) => type === "join").length;
  if (joinCount > 0)
    return plural(joinCount, {
      one: "joined",
      other: `joined ${joinCount} times`,
    });

  return t`quit`;
}

/**
 * Groups consecutive same-user events (join, part, quit) into collapsed rows.
 *
 * A run accumulates only while the same user produces back-to-back collapsible
 * events. Any chat message or a different user's event flushes the current run.
 * Single-event runs are emitted as individual messages (no collapse).
 *
 * A same-user run folds only when it was replayed from history. A flood of
 * many users (see FLOOD_MIN_EVENTS) folds live and replayed rows alike, so the
 * same events look the same live and after a reload.
 */
export function groupConsecutiveEvents(
  messages: Message[],
  floods?: FloodOptions,
): EventGroup[] {
  const floodAt = floods && findFloods(messages, floods);
  const result: EventGroup[] = [];
  let currentUserId: string | null = null;
  let currentRun: Message[] = [];

  const flushRun = () => {
    if (currentRun.length === 0) return;
    // Only aggregate runs where every event came from chathistory replay.
    // Live events always render as individual rows.
    const canAggregate = currentRun.every((m) => m.fromHistory === true);
    if (currentRun.length === 1 || !canAggregate) {
      for (const msg of currentRun) {
        result.push({
          type: "message",
          messages: [msg],
          timestamp: new Date(msg.timestamp),
        });
      }
    } else {
      const username = currentRun[0].userId;
      const types = currentRun.map((m) => m.type);
      const lastTimestamp = new Date(
        currentRun[currentRun.length - 1].timestamp,
      );
      result.push({
        type: "eventGroup",
        messages: currentRun,
        userSummaries: [
          {
            username,
            summary: computeUserSummary(types),
            timestamp: lastTimestamp,
            eventSequence: types,
          },
        ],
        usernames: [username],
        timestamp: lastTimestamp,
      });
    }
    currentUserId = null;
    currentRun = [];
  };

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    const flood = floodAt?.get(i);
    if (flood) {
      flushRun();
      result.push(flood.group);
      i = flood.end - 1;
    } else if (!COLLAPSIBLE_EVENT_TYPES.includes(msg.type)) {
      flushRun();
      result.push({
        type: "message",
        messages: [msg],
        timestamp: new Date(msg.timestamp),
      });
    } else if (msg.userId === currentUserId) {
      currentRun.push(msg);
    } else {
      flushRun();
      currentUserId = msg.userId;
      currentRun = [msg];
    }
  }

  flushRun();
  return result;
}

const isLinked = (prev: Message, row: Message) =>
  messageTime(row) - messageTime(prev) <= FLOOD_MAX_GAP_MS;

// The floods among the displayed rows, by the index of their first displayed
// row. A flood that starts above the displayed rows is counted from its start.
function findFloods(
  messages: Message[],
  { earlier, keptNicks }: FloodOptions,
): Map<number, { end: number; group: EventGroup }> {
  const seq = [...earlier, ...messages];
  const offset = earlier.length;
  // The first row of a day, and the oldest stored row, draw a date separator, so they stay single.
  const isFoldable = (j: number) => {
    const row = seq[j];
    const prev = seq[j - 1];
    return (
      COLLAPSIBLE_EVENT_TYPES.includes(row.type) &&
      !!row.userId &&
      !keptNicks.has(row.userId.toLowerCase()) &&
      prev !== undefined &&
      new Date(prev.timestamp).toDateString() ===
        new Date(row.timestamp).toDateString()
    );
  };

  let start = offset;
  if (messages.length > 0 && isFoldable(offset)) {
    while (
      start > 0 &&
      isFoldable(start - 1) &&
      isLinked(seq[start - 1], seq[start])
    )
      start--;
  }

  const found = new Map<number, { end: number; group: EventGroup }>();
  let j = start;
  while (j < seq.length) {
    if (!isFoldable(j)) {
      j++;
      continue;
    }
    let end = j + 1;
    while (
      end < seq.length &&
      isFoldable(end) &&
      isLinked(seq[end - 1], seq[end])
    )
      end++;
    const chain = seq.slice(j, end);
    const nicksByType = new Map<FloodCount["type"], Set<string>>();
    for (const row of chain) {
      const type = row.type as FloodCount["type"];
      const nicks = nicksByType.get(type) ?? new Set<string>();
      nicks.add(row.userId.toLowerCase());
      nicksByType.set(type, nicks);
    }
    const users = new Set(chain.map((row) => row.userId.toLowerCase()));
    if (chain.length >= FLOOD_MIN_EVENTS && users.size >= FLOOD_MIN_USERS) {
      const first = Math.max(j, offset);
      found.set(first - offset, {
        end: end - offset,
        group: {
          type: "eventFlood",
          messages: seq.slice(first, end),
          floodId: chain[0].id,
          floodCounts: [...nicksByType].map(([type, nicks]) => ({
            type,
            users: nicks.size,
          })),
          timestamp: new Date(chain[chain.length - 1].timestamp),
        },
      });
    }
    j = end;
  }
  return found;
}

/**
 * The summary of a flood: one count per kind, such as "142 quit · 138 joined".
 */
export function getEventFloodSummary(counts: FloodCount[]): string {
  return counts
    .map((entry) => {
      const count = entry.users;
      if (entry.type === "quit")
        return plural(count, { one: "# quit", other: "# quit" });
      if (entry.type === "join")
        return plural(count, { one: "# joined", other: "# joined" });
      return plural(count, { one: "# left", other: "# left" });
    })
    .join(" · ");
}

/**
 * Returns a compact single-line summary for an event group.
 * Used as fallback text (e.g., in accessibility contexts).
 */
export function getEventGroupSummary(
  eventGroup: EventGroup,
  currentUsername?: string,
): string {
  if (eventGroup.type !== "eventGroup") return "";

  if (eventGroup.userSummaries) {
    return eventGroup.userSummaries
      .map((us) => {
        const name = us.username === currentUsername ? "You" : us.username;
        return `${name} ${us.summary}`;
      })
      .join(" · ");
  }

  // Legacy fallback
  const { usernames, eventType } = eventGroup;
  if (!usernames || !eventType) return "";
  const unique = Array.from(new Set(usernames));
  const displayNames = unique.map((u) => (u === currentUsername ? "You" : u));
  const action =
    eventType === "join" ? "joined" : eventType === "part" ? "left" : "quit";
  if (displayNames.length === 1) {
    const count = usernames.filter((u) => u === unique[0]).length;
    return count > 1
      ? `${displayNames[0]} ${action} ${count} times`
      : `${displayNames[0]} ${action}`;
  }
  if (displayNames.length === 2)
    return `${displayNames[0]} and ${displayNames[1]} ${action}`;
  if (displayNames.length === 3)
    return `${displayNames[0]}, ${displayNames[1]} and ${displayNames[2]} ${action}`;
  return `${displayNames[0]}, ${displayNames[1]} and ${displayNames.length - 2} others ${action}`;
}

/**
 * Returns tooltip text showing the detailed event sequence per user.
 */
export function getEventGroupTooltip(eventGroup: EventGroup): string {
  if (eventGroup.type !== "eventGroup") return "";

  if (eventGroup.userSummaries) {
    return eventGroup.userSummaries
      .map((us) => {
        const seq = us.eventSequence;
        const formatted =
          seq.length > 4
            ? `${seq.slice(0, 2).join(" → ")} → ... → ${seq.slice(-2).join(" → ")}`
            : seq.join(" → ");
        return `${us.username}: ${formatted}`;
      })
      .join("\n");
  }

  // Legacy fallback
  const { usernames } = eventGroup;
  if (!usernames) return "";
  const counts = usernames.reduce(
    (acc, u) => {
      acc[u] = (acc[u] || 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );
  return Object.entries(counts)
    .map(
      ([u, c]) => `${u}: ${plural(c, { one: "1 time", other: `${c} times` })}`,
    )
    .join("\n");
}
