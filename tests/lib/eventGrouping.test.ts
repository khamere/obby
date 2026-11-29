import { describe, expect, it } from "vitest";
import {
  getEventFloodSummary,
  getEventGroupSummary,
  getEventGroupTooltip,
  groupConsecutiveEvents,
} from "../../src/lib/eventGrouping";
import type { Message } from "../../src/types";

function makeEvent(
  type: "join" | "part" | "quit",
  userId: string,
  timestamp: string,
  overrides: Partial<Message> = {},
): Message {
  return {
    id: `${userId}-${type}-${timestamp}`,
    type,
    content: "",
    timestamp: new Date(timestamp),
    userId,
    channelId: "chan-1",
    serverId: "srv-1",
    reactions: [],
    replyMessage: null,
    mentioned: [],
    fromHistory: true, // tests exercise the chathistory aggregation path
    ...overrides,
  };
}

function makeMsg(timestamp: string): Message {
  return {
    id: `msg-${timestamp}`,
    type: "message",
    content: "hello",
    timestamp: new Date(timestamp),
    userId: "alice",
    channelId: "chan-1",
    serverId: "srv-1",
    reactions: [],
    replyMessage: null,
    mentioned: [],
  };
}

// ────────────────────────────────────────────────────────────────────────────
// computeUserSummary (via groupConsecutiveEvents)
// ────────────────────────────────────────────────────────────────────────────

describe("computeUserSummary — via groupConsecutiveEvents", () => {
  it("join → join = 'joined 2 times'", () => {
    const msgs = [
      makeEvent("join", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:34:30Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups[0].userSummaries?.[0].summary).toBe("joined 2 times");
  });

  it("part → part = 'left' (last event wins)", () => {
    const msgs = [
      makeEvent("part", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("part", "berry", "2026-01-01T08:34:30Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups[0].userSummaries?.[0].summary).toBe("left");
  });

  it("quit → quit = 'quit' (last event wins)", () => {
    const msgs = [
      makeEvent("quit", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("quit", "berry", "2026-01-01T08:34:30Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups[0].userSummaries?.[0].summary).toBe("quit");
  });

  it("quit → join = 'reconnected'", () => {
    const msgs = [
      makeEvent("quit", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:34:30Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups).toHaveLength(1);
    expect(groups[0].userSummaries).toHaveLength(1);
    expect(groups[0].userSummaries?.[0].summary).toBe("reconnected");
  });

  it("quit → join → quit → join = 'reconnected 2 times'", () => {
    const msgs = [
      makeEvent("quit", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:34:10Z"),
      makeEvent("quit", "berry", "2026-01-01T08:35:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:35:10Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups[0].userSummaries?.[0].summary).toBe("reconnected 2 times");
  });

  it("quit → join × 3 = 'reconnected 3 times'", () => {
    const base = new Date("2026-01-01T08:00:00Z").getTime();
    const msgs = Array.from({ length: 6 }, (_, k) =>
      makeEvent(
        k % 2 === 0 ? "quit" : "join",
        "berry",
        new Date(base + k * 30_000).toISOString(),
      ),
    );
    const groups = groupConsecutiveEvents(msgs);
    expect(groups[0].userSummaries?.[0].summary).toBe("reconnected 3 times");
  });

  // Part→join is a voluntary rejoin, not a network reconnect
  it("part → join = 'joined' (not 'reconnected')", () => {
    const msgs = [
      makeEvent("part", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:34:30Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups[0].userSummaries?.[0].summary).toBe("joined");
  });

  it("join → quit = 'joined and quit' (single join immediately followed by quit)", () => {
    const msgs = [
      makeEvent("join", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("quit", "berry", "2026-01-01T08:35:00Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups[0].userSummaries?.[0].summary).toBe("joined and quit");
  });

  it("quit → quit = 'quit' (was already in channel, not a fresh join)", () => {
    const msgs = [
      makeEvent("quit", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("quit", "berry", "2026-01-01T08:35:00Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups[0].userSummaries?.[0].summary).toBe("quit");
  });

  it("join → quit → quit = 'quit' (more than 2 events, falls back to last-wins)", () => {
    const msgs = [
      makeEvent("join", "berry", "2026-01-01T08:33:00Z"),
      makeEvent("quit", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("quit", "berry", "2026-01-01T08:35:00Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups[0].userSummaries?.[0].summary).toBe("quit");
  });

  it("join → part = 'left' (last event wins, user is gone)", () => {
    const msgs = [
      makeEvent("join", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("part", "berry", "2026-01-01T08:35:00Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups[0].userSummaries?.[0].summary).toBe("left");
  });

  it("join → quit → join = 'reconnected' (quit→join cycle present)", () => {
    const msgs = [
      makeEvent("join", "berry", "2026-01-01T08:33:00Z"),
      makeEvent("quit", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:34:30Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups[0].userSummaries?.[0].summary).toBe("reconnected");
  });

  it("quit → join → part = 'left' (last event wins, user departed)", () => {
    const msgs = [
      makeEvent("quit", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:34:10Z"),
      makeEvent("part", "berry", "2026-01-01T08:35:00Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups[0].userSummaries?.[0].summary).toBe("left");
  });

  it("> 9 reconnects → 'reconnected 10 times'", () => {
    const base = new Date("2026-01-01T08:00:00Z").getTime();
    // 10 quit→join cycles = 20 events
    const msgs = Array.from({ length: 20 }, (_, k) =>
      makeEvent(
        k % 2 === 0 ? "quit" : "join",
        "berry",
        new Date(base + k * 10_000).toISOString(),
      ),
    );
    const groups = groupConsecutiveEvents(msgs);
    expect(groups[0].userSummaries?.[0].summary).toBe("reconnected 10 times");
  });

  it("> 9 joins → 'joined 10 times'", () => {
    const base = new Date("2026-01-01T08:00:00Z").getTime();
    const msgs = Array.from({ length: 10 }, (_, k) =>
      makeEvent("join", "berry", new Date(base + k * 10_000).toISOString()),
    );
    const groups = groupConsecutiveEvents(msgs);
    expect(groups[0].userSummaries?.[0].summary).toBe("joined 10 times");
  });

  it("exactly 9 reconnects still shows count", () => {
    const base = new Date("2026-01-01T08:00:00Z").getTime();
    const msgs = Array.from({ length: 18 }, (_, k) =>
      makeEvent(
        k % 2 === 0 ? "quit" : "join",
        "berry",
        new Date(base + k * 10_000).toISOString(),
      ),
    );
    const groups = groupConsecutiveEvents(msgs);
    expect(groups[0].userSummaries?.[0].summary).toBe("reconnected 9 times");
  });
});

// ────────────────────────────────────────────────────────────────────────────
// groupConsecutiveEvents — run boundaries
// ────────────────────────────────────────────────────────────────────────────

describe("groupConsecutiveEvents — run boundaries", () => {
  it("regular message between events breaks the group into two", () => {
    const msgs = [
      makeEvent("join", "berry", "2026-01-01T08:00:00Z"),
      makeMsg("2026-01-01T08:01:00Z"),
      makeEvent("quit", "berry", "2026-01-01T08:02:00Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    // first join is alone (length 1) → individual message
    // regular message → individual
    // last quit is alone → individual
    expect(groups).toHaveLength(3);
    expect(groups[0].type).toBe("message");
    expect(groups[1].type).toBe("message");
    expect(groups[2].type).toBe("message");
  });

  it("any time gap between events does not break the run", () => {
    const msgs = [
      makeEvent("quit", "berry", "2026-01-01T08:00:00Z"),
      makeEvent("join", "berry", "2026-01-01T10:00:00Z"), // 2 hour gap — still same group
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups).toHaveLength(1);
    expect(groups[0].type).toBe("eventGroup");
    expect(groups[0].userSummaries?.[0].summary).toBe("reconnected");
  });

  it("single event is not collapsed", () => {
    const msgs = [makeEvent("join", "berry", "2026-01-01T08:00:00Z")];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups).toHaveLength(1);
    expect(groups[0].type).toBe("message");
  });

  it("events separated by a message form two groups regardless of time gap", () => {
    const msgs = [
      makeEvent("quit", "berry", "2026-01-01T08:00:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:01:00Z"),
      makeMsg("2026-01-01T08:02:00Z"),
      makeEvent("quit", "berry", "2026-01-01T08:03:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:04:00Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups).toHaveLength(3);
    expect(groups[0].type).toBe("eventGroup");
    expect(groups[1].type).toBe("message");
    expect(groups[2].type).toBe("eventGroup");
  });
});

// ────────────────────────────────────────────────────────────────────────────
// Intermingled multi-user runs
// ────────────────────────────────────────────────────────────────────────────

describe("groupConsecutiveEvents — intermingled multi-user", () => {
  it("berry and mita both quit→join → two independent groups, both 'reconnected'", () => {
    const msgs = [
      makeEvent("quit", "mita", "2026-01-01T05:19:00Z"),
      makeEvent("join", "mita", "2026-01-01T05:20:00Z"),
      makeEvent("quit", "berry", "2026-01-01T05:20:30Z"),
      makeEvent("join", "berry", "2026-01-01T05:20:40Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    // Each user gets their own EventGroup, sorted by last event timestamp
    expect(groups).toHaveLength(2);
    expect(groups[0].type).toBe("eventGroup");
    expect(groups[1].type).toBe("eventGroup");

    const mitaGroup = groups.find(
      (g) => g.userSummaries?.[0].username === "mita",
    );
    const berryGroup = groups.find(
      (g) => g.userSummaries?.[0].username === "berry",
    );
    expect(mitaGroup?.userSummaries?.[0].summary).toBe("reconnected");
    expect(berryGroup?.userSummaries?.[0].summary).toBe("reconnected");
  });

  it("berry reconnects 2 times while mita joins once — mita interrupted, becomes individual message", () => {
    const msgs = [
      makeEvent("join", "mita", "2026-01-01T08:33:00Z"),
      makeEvent("quit", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:34:10Z"),
      makeEvent("quit", "berry", "2026-01-01T08:35:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:35:10Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    // mita's single join is interrupted by berry → emitted as individual message
    // berry's 4 consecutive events form an eventGroup
    expect(groups).toHaveLength(2);
    expect(groups[0].type).toBe("message");
    expect(groups[0].messages[0].userId).toBe("mita");
    expect(groups[1].type).toBe("eventGroup");
    expect(groups[1].userSummaries?.[0].summary).toBe("reconnected 2 times");
  });

  it("each user's group timestamp is their own last event timestamp", () => {
    const msgs = [
      makeEvent("quit", "mita", "2026-01-01T05:19:00Z"),
      makeEvent("join", "mita", "2026-01-01T05:20:00Z"),
      makeEvent("join", "berry", "2026-01-01T05:20:30Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    // mita: 2 consecutive events → eventGroup; berry: single event → individual message
    expect(groups).toHaveLength(2);
    expect(groups[0].type).toBe("eventGroup");
    expect(groups[0].userSummaries?.[0].username).toBe("mita");
    expect(groups[0].timestamp).toEqual(new Date("2026-01-01T05:20:00Z"));
    expect(groups[1].type).toBe("message");
    expect(groups[1].timestamp).toEqual(new Date("2026-01-01T05:20:30Z"));
  });

  it("per-user timestamp is the last event for that user", () => {
    const msgs = [
      makeEvent("quit", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:34:30Z"),
      makeEvent("quit", "mita", "2026-01-01T08:35:00Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    // berry: 2 consecutive events → eventGroup; mita: single quit → individual message
    expect(groups).toHaveLength(2);
    expect(groups[0].type).toBe("eventGroup");
    expect(groups[0].userSummaries?.[0].username).toBe("berry");
    expect(groups[0].userSummaries?.[0].timestamp).toEqual(
      new Date("2026-01-01T08:34:30Z"),
    );
    expect(groups[1].type).toBe("message");
    expect(groups[1].timestamp).toEqual(new Date("2026-01-01T08:35:00Z"));
  });
});

// ────────────────────────────────────────────────────────────────────────────
// eventSequence is preserved
// ────────────────────────────────────────────────────────────────────────────

describe("eventSequence in UserEventSummary", () => {
  it("records the ordered sequence of event types per user", () => {
    const msgs = [
      makeEvent("quit", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:34:10Z"),
      makeEvent("quit", "berry", "2026-01-01T08:35:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:35:10Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups[0].userSummaries?.[0].eventSequence).toEqual([
      "quit",
      "join",
      "quit",
      "join",
    ]);
  });
});

// ────────────────────────────────────────────────────────────────────────────
// getEventGroupSummary
// ────────────────────────────────────────────────────────────────────────────

describe("getEventGroupSummary", () => {
  it("returns empty string for non-group items", () => {
    const msgs = [makeEvent("join", "berry", "2026-01-01T08:00:00Z")];
    const groups = groupConsecutiveEvents(msgs);
    expect(getEventGroupSummary(groups[0])).toBe("");
  });

  it("formats single user summary", () => {
    const msgs = [
      makeEvent("quit", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:34:30Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(getEventGroupSummary(groups[0])).toBe("berry reconnected");
  });

  it("replaces current user with 'You'", () => {
    const msgs = [
      makeEvent("quit", "alice", "2026-01-01T08:34:00Z"),
      makeEvent("join", "alice", "2026-01-01T08:34:30Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(getEventGroupSummary(groups[0], "alice")).toBe("You reconnected");
  });

  it("each user's independent group produces its own summary", () => {
    const msgs = [
      makeEvent("quit", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:34:10Z"),
      makeEvent("quit", "mita", "2026-01-01T08:34:20Z"),
      makeEvent("join", "mita", "2026-01-01T08:34:30Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups).toHaveLength(2);
    const berryGroup = groups.find(
      (g) => g.userSummaries?.[0].username === "berry",
    );
    const mitaGroup = groups.find(
      (g) => g.userSummaries?.[0].username === "mita",
    );
    expect(berryGroup).toBeDefined();
    expect(mitaGroup).toBeDefined();
    // biome-ignore lint/style/noNonNullAssertion: guarded by toBeDefined assertions above
    expect(getEventGroupSummary(berryGroup!)).toBe("berry reconnected");
    // biome-ignore lint/style/noNonNullAssertion: guarded by toBeDefined assertions above
    expect(getEventGroupSummary(mitaGroup!)).toBe("mita reconnected");
  });
});

// ────────────────────────────────────────────────────────────────────────────
// getEventGroupTooltip
// ────────────────────────────────────────────────────────────────────────────

describe("getEventGroupTooltip", () => {
  it("shows event sequence per user", () => {
    const msgs = [
      makeEvent("quit", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:34:10Z"),
      makeEvent("quit", "berry", "2026-01-01T08:35:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:35:10Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(getEventGroupTooltip(groups[0])).toBe(
      "berry: quit → join → quit → join",
    );
  });

  it("each user has their own independent tooltip", () => {
    // Sequential runs — each user has 2+ events, no interleaving
    const msgs = [
      makeEvent("quit", "berry", "2026-01-01T08:34:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:34:10Z"),
      makeEvent("quit", "mita", "2026-01-01T08:34:20Z"),
      makeEvent("join", "mita", "2026-01-01T08:34:30Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups).toHaveLength(2);
    const berryGroup = groups.find(
      (g) => g.userSummaries?.[0].username === "berry",
    );
    const mitaGroup = groups.find(
      (g) => g.userSummaries?.[0].username === "mita",
    );
    expect(berryGroup).toBeDefined();
    expect(mitaGroup).toBeDefined();
    // biome-ignore lint/style/noNonNullAssertion: guarded by toBeDefined assertions above
    expect(getEventGroupTooltip(berryGroup!)).toBe("berry: quit → join");
    // biome-ignore lint/style/noNonNullAssertion: guarded by toBeDefined assertions above
    expect(getEventGroupTooltip(mitaGroup!)).toBe("mita: quit → join");
  });

  it("sequence > 4 events is truncated: first 2 → ... → last 2", () => {
    const base = new Date("2026-01-01T08:00:00Z").getTime();
    // 10 quit→join cycles = 20 events
    const msgs = Array.from({ length: 20 }, (_, k) =>
      makeEvent(
        k % 2 === 0 ? "quit" : "join",
        "berry",
        new Date(base + k * 10_000).toISOString(),
      ),
    );
    const groups = groupConsecutiveEvents(msgs);
    expect(getEventGroupTooltip(groups[0])).toBe(
      "berry: quit → join → ... → quit → join",
    );
  });

  it("sequence of exactly 4 events is shown in full", () => {
    const base = new Date("2026-01-01T08:00:00Z").getTime();
    const msgs = Array.from({ length: 4 }, (_, k) =>
      makeEvent(
        k % 2 === 0 ? "quit" : "join",
        "berry",
        new Date(base + k * 10_000).toISOString(),
      ),
    );
    const groups = groupConsecutiveEvents(msgs);
    expect(getEventGroupTooltip(groups[0])).toBe(
      "berry: quit → join → quit → join",
    );
  });
});

// ────────────────────────────────────────────────────────────────────────────
// Mixed messages and events
// ────────────────────────────────────────────────────────────────────────────

describe("groupConsecutiveEvents — mixed messages and events", () => {
  it("preserves message order and type across a mixed list", () => {
    const msgs = [
      makeEvent("join", "berry", "2026-01-01T08:00:00Z"),
      makeEvent("join", "mita", "2026-01-01T08:00:30Z"),
      makeMsg("2026-01-01T08:01:00Z"),
      makeEvent("quit", "berry", "2026-01-01T08:02:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:02:05Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    // berry's first join is interrupted by mita → individual message
    // mita's join is interrupted by chat message → individual message
    // berry's quit→join after the chat message forms an eventGroup
    expect(groups).toHaveLength(4);
    expect(groups[0].type).toBe("message"); // berry's individual join
    expect(groups[0].messages[0].userId).toBe("berry");
    expect(groups[1].type).toBe("message"); // mita's individual join
    expect(groups[1].messages[0].userId).toBe("mita");
    expect(groups[2].type).toBe("message"); // regular message
    expect(groups[3].type).toBe("eventGroup"); // berry reconnected
    expect(groups[3].userSummaries?.[0].username).toBe("berry");
  });

  it("event run before and after a message form separate groups", () => {
    const msgs = [
      makeEvent("quit", "berry", "2026-01-01T08:00:00Z"),
      makeEvent("join", "berry", "2026-01-01T08:00:10Z"),
      makeMsg("2026-01-01T08:01:00Z"),
      makeEvent("quit", "mita", "2026-01-01T08:02:00Z"),
      makeEvent("join", "mita", "2026-01-01T08:02:10Z"),
    ];
    const groups = groupConsecutiveEvents(msgs);
    expect(groups).toHaveLength(3);
    const [g0, g1, g2] = groups;
    expect(g0.type).toBe("eventGroup");
    expect(g0.userSummaries?.[0].username).toBe("berry");
    expect(g1.type).toBe("message");
    expect(g2.type).toBe("eventGroup");
    expect(g2.userSummaries?.[0].username).toBe("mita");
  });
});

// ────────────────────────────────────────────────────────────────────────────
// Floods of many users
// ────────────────────────────────────────────────────────────────────────────

describe("groupConsecutiveEvents — floods", () => {
  // Local-time dates, so the day rule does not depend on the time zone.
  const at = (sec: number) => new Date(2026, 0, 10, 12, 0, 0, sec * 1000);
  const ev = (
    type: Message["type"],
    nick: string,
    sec: number,
    extra: Partial<Message> = {},
  ): Message => ({
    id: `${nick}-${type}-${sec}`,
    type,
    content: "",
    timestamp: at(sec),
    userId: nick,
    channelId: "chan-1",
    serverId: "srv-1",
    reactions: [],
    replyMessage: null,
    mentioned: [],
    ...extra,
  });
  const chat = (sec: number) => ev("message", "alice", sec);
  const base = { earlier: [chat(-60)], keptNicks: new Set(["me"]) };
  const quits = (n: number, from = 0, step = 1, prefix = "u") =>
    Array.from({ length: n }, (_, i) =>
      ev("quit", `${prefix}${i}`, from + i * step),
    );
  const shape = (groups: ReturnType<typeof groupConsecutiveEvents>) =>
    groups.map((g) =>
      g.type === "eventFlood"
        ? g.floodCounts
        : `${g.type}:${g.messages.length}`,
    );

  it("folds ten quits by ten nicks into one flood", () => {
    const rows = quits(10);
    const groups = groupConsecutiveEvents(rows, base);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      type: "eventFlood",
      floodCounts: [{ type: "quit", users: 10 }],
      floodId: rows[0].id,
      timestamp: rows[9].timestamp,
    });
    expect(groups[0].messages).toHaveLength(10);
  });

  it("folds the same rows replayed from history alike", () => {
    const rows = quits(10).map((m) => ({ ...m, fromHistory: true }));
    const [group] = groupConsecutiveEvents(rows, base);
    expect(group).toMatchObject({
      type: "eventFlood",
      floodCounts: [{ type: "quit", users: 10 }],
      floodId: rows[0].id,
    });
  });

  it("leaves nine quits as single rows", () => {
    const groups = groupConsecutiveEvents(quits(9), base);
    expect(groups.map((g) => g.type)).toEqual(Array(9).fill("message"));
  });

  it("needs five different nicks", () => {
    const rows = Array.from({ length: 10 }, (_, i) =>
      ev(i % 2 ? "join" : "quit", `u${Math.floor(i / 2) % 4}`, i),
    );
    expect(groupConsecutiveEvents(rows, base).map((g) => g.type)).toEqual(
      Array(10).fill("message"),
    );
    const replayed = rows.map((m) => ({ ...m, fromHistory: true }));
    const groups = groupConsecutiveEvents(replayed, base);
    expect(groups.map((g) => g.type)).toEqual(Array(5).fill("eventGroup"));
    const five = Array.from({ length: 10 }, (_, i) =>
      ev(i % 2 ? "join" : "quit", `u${Math.floor(i / 2) % 5}`, i),
    );
    expect(groupConsecutiveEvents(five, base)).toMatchObject([
      {
        type: "eventFlood",
        floodCounts: [
          { type: "quit", users: 5 },
          { type: "join", users: 5 },
        ],
      },
    ]);
  });

  it("links rows at most 5000 ms apart", () => {
    const rows = (gap: number) =>
      quits(10).map((m, i) =>
        i >= 5 ? { ...m, timestamp: new Date(at(i - 1).getTime() + gap) } : m,
      );
    expect(groupConsecutiveEvents(rows(5000), base)).toHaveLength(1);
    expect(groupConsecutiveEvents(rows(5001), base).map((g) => g.type)).toEqual(
      Array(10).fill("message"),
    );
  });

  it("counts kinds in the order they first appear", () => {
    const q = quits(6);
    const j = Array.from({ length: 5 }, (_, i) => ev("join", `j${i}`, 6 + i));
    expect(shape(groupConsecutiveEvents([...q, ...j], base))).toEqual([
      [
        { type: "quit", users: 6 },
        { type: "join", users: 5 },
      ],
    ]);
    const jFirst = Array.from({ length: 5 }, (_, i) => ev("join", `j${i}`, i));
    expect(
      shape(groupConsecutiveEvents([...jFirst, ...quits(6, 5)], base)),
    ).toEqual([
      [
        { type: "join", users: 5 },
        { type: "quit", users: 6 },
      ],
    ]);
    const p = Array.from({ length: 3 }, (_, i) => ev("part", `p${i}`, 6 + i));
    const j2 = Array.from({ length: 5 }, (_, i) => ev("join", `j${i}`, 9 + i));
    expect(shape(groupConsecutiveEvents([...q, ...p, ...j2], base))).toEqual([
      [
        { type: "quit", users: 6 },
        { type: "part", users: 3 },
        { type: "join", users: 5 },
      ],
    ]);
  });

  it("counts people, not events", () => {
    const kinds = ["quit", "join", "quit"] as const;
    const rows = kinds.flatMap((type, round) =>
      Array.from({ length: 12 }, (_, i) =>
        ev(type, `u${i}`, (round * 12 + i) * 0.5),
      ),
    );
    expect(shape(groupConsecutiveEvents(rows, base))).toEqual([
      [
        { type: "quit", users: 12 },
        { type: "join", users: 12 },
      ],
    ]);
    const cased = [
      ...Array.from({ length: 9 }, (_, i) => ev("quit", `u${i + 1}`, i)),
      ev("quit", "Bob", 9),
      ev("quit", "bob", 10),
    ];
    expect(shape(groupConsecutiveEvents(cased, base))).toEqual([
      [{ type: "quit", users: 10 }],
    ]);
  });

  it("is cut by a chat line", () => {
    const joins = Array.from({ length: 10 }, (_, i) =>
      ev("join", `j${i}`, 11 + i),
    );
    expect(
      shape(groupConsecutiveEvents([...quits(10), chat(10), ...joins], base)),
    ).toEqual([
      [{ type: "quit", users: 10 }],
      "message:1",
      [{ type: "join", users: 10 }],
    ]);
    const rows = [...quits(6), chat(6), ...quits(6, 7, 1, "v")];
    const groups = groupConsecutiveEvents(rows, base);
    expect(groups.map((g) => g.messages[0].id)).toEqual(rows.map((m) => m.id));
  });

  it.each(["kick", "nick", "mode", "system", "netsplit"] as const)(
    "is cut by a %s row",
    (type) => {
      const joins = Array.from({ length: 10 }, (_, i) =>
        ev("join", `j${i}`, 11 + i),
      );
      const x = ev(type, "x", 10);
      const groups = groupConsecutiveEvents([...quits(10), x, ...joins], base);
      expect(shape(groups)).toEqual([
        [{ type: "quit", users: 10 }],
        "message:1",
        [{ type: "join", users: 10 }],
      ]);
      expect(groups[1].messages[0]).toBe(x);
    },
  );

  it("never folds our own rows", () => {
    const split = [...quits(5), ev("join", "Me", 5), ...quits(5, 6, 1, "v")];
    expect(groupConsecutiveEvents(split, base).map((g) => g.type)).toEqual(
      Array(11).fill("message"),
    );
    const joins = Array.from({ length: 10 }, (_, i) =>
      ev("join", `j${i}`, 11 + i),
    );
    const rows = [...quits(10), ev("part", "me", 10), ...joins];
    expect(shape(groupConsecutiveEvents(rows, base))).toEqual([
      [{ type: "quit", users: 10 }],
      "message:1",
      [{ type: "join", users: 10 }],
    ]);
    expect(
      shape(groupConsecutiveEvents(rows, { ...base, keptNicks: new Set() })),
    ).toEqual([
      [
        { type: "quit", users: 10 },
        { type: "part", users: 1 },
        { type: "join", users: 10 },
      ],
    ]);
  });

  it("never folds a private-chat partner's rows", () => {
    const joins = Array.from({ length: 10 }, (_, i) =>
      ev("join", `j${i}`, 11 + i),
    );
    const rows = [...quits(10), ev("quit", "Alice", 10), ...joins];
    const groups = groupConsecutiveEvents(rows, {
      ...base,
      keptNicks: new Set(["me", "alice"]),
    });
    expect(shape(groups)).toEqual([
      [{ type: "quit", users: 10 }],
      "message:1",
      [{ type: "join", users: 10 }],
    ]);
  });

  it("folds nothing without flood options", () => {
    const groups = groupConsecutiveEvents(quits(30));
    expect(groups.map((g) => g.type)).toEqual(Array(30).fill("message"));
  });

  it("counts a head above the displayed rows", () => {
    const head = quits(7, 0, 1, "h");
    const groups = groupConsecutiveEvents(quits(5, 7), {
      ...base,
      earlier: [chat(-60), ...head],
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      type: "eventFlood",
      floodCounts: [{ type: "quit", users: 12 }],
      floodId: head[0].id,
    });
    expect(groups[0].messages).toHaveLength(5);

    const late = quits(5).map((m, i) => ({
      ...m,
      timestamp: new Date(at(12).getTime() + 1 + i * 1000),
    }));
    expect(
      groupConsecutiveEvents(late, {
        ...base,
        earlier: [chat(-60), ...head],
      }).map((g) => g.type),
    ).toEqual(Array(5).fill("message"));

    const short = groupConsecutiveEvents(quits(5, 3), {
      ...base,
      earlier: [chat(-60), ...quits(3, 0, 1, "h")],
    });
    expect(short.map((g) => g.type)).toEqual(Array(5).fill("message"));
    expect(short.flatMap((g) => g.messages.map((m) => m.userId))).toEqual([
      "u0",
      "u1",
      "u2",
      "u3",
      "u4",
    ]);
  });

  it("keeps the first row of a day single", () => {
    const day1 = Array.from({ length: 12 }, (_, i) => ({
      ...ev("quit", `q${i}`, 0),
      timestamp: new Date(2026, 0, 10, 23, 59, 48 + i),
    }));
    const day2 = Array.from({ length: 13 }, (_, i) => ({
      ...ev("join", `j${i}`, 0),
      timestamp: new Date(2026, 0, 11, 0, 0, i),
    }));
    const groups = groupConsecutiveEvents([...day1, ...day2], {
      ...base,
      earlier: [{ ...chat(0), timestamp: new Date(2026, 0, 10, 23, 50) }],
    });
    expect(shape(groups)).toEqual([
      [{ type: "quit", users: 12 }],
      "message:1",
      [{ type: "join", users: 12 }],
    ]);
    expect(groups[1].messages[0]).toBe(day2[0]);
  });

  it("keeps the oldest stored row single", () => {
    const groups = groupConsecutiveEvents(quits(11), {
      ...base,
      earlier: [],
    });
    expect(shape(groups)).toEqual(["message:1", [{ type: "quit", users: 10 }]]);
  });

  it("ends a chain at an unreadable time", () => {
    const rows = quits(20).map((m, i) =>
      i === 10 ? { ...m, timestamp: new Date("nope") } : m,
    );
    const groups = groupConsecutiveEvents(rows, base);
    expect(shape(groups)).toEqual([
      [{ type: "quit", users: 10 }],
      ...Array(10).fill("message:1"),
    ]);
  });

  it("summarises the counts per kind", () => {
    expect(
      getEventFloodSummary([
        { type: "quit", users: 142 },
        { type: "join", users: 138 },
      ]),
    ).toBe("142 quit · 138 joined");
    expect(getEventFloodSummary([{ type: "part", users: 1 }])).toBe("1 left");
  });
});
