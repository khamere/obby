import { describe, expect, it, vi } from "vitest";
import {
  type EventGroup,
  getEventRunSummary,
  groupConsecutiveEvents,
  type RunOptions,
} from "../../src/lib/eventGrouping";
import type { Message, ModeLineChange } from "../../src/types";

// Local-time dates, so the day rule does not depend on the time zone.
const at = (min: number) =>
  new Date(2026, 0, 10, 12, 0, 0).getTime() + min * 60_000;
const ev = (
  type: Message["type"],
  nick: string,
  min: number,
  extra: Partial<Message> = {},
): Message => ({
  id: `${nick}-${type}-${min}`,
  type,
  content: "",
  timestamp: new Date(at(min)),
  userId: nick,
  channelId: "chan-1",
  serverId: "srv-1",
  reactions: [],
  replyMessage: null,
  mentioned: [],
  ...extra,
});
const chat = (min: number) => ev("message", "alice", min);
const status = (
  action: "+" | "-",
  mode: string,
  arg: string,
): ModeLineChange => ({ action, mode, arg, isStatus: true });
const mode = (
  setter: string,
  min: number,
  changes: ModeLineChange[],
  extra: Partial<Message> = {},
) => ev("mode", setter, min, { modeChanges: changes, ...extra });
const base: RunOptions = { earlier: [chat(-60)], keptNicks: new Set(["me"]) };
const joins = (n: number, from = 0, prefix = "u") =>
  Array.from({ length: n }, (_, i) => ev("join", `${prefix}${i}`, from + i));
const shape = (groups: EventGroup[]) =>
  groups.map((g) =>
    g.type === "eventRun"
      ? `run:${g.messages.length}`
      : `${g.messages[0].type}:${g.messages[0].userId}`,
  );
const summary = (groups: EventGroup[], index = 0) =>
  getEventRunSummary(groups[index].runParts ?? []);

describe("groupConsecutiveEvents runs", () => {
  it("folds three status rows into one line", () => {
    const rows = joins(3);
    const groups = groupConsecutiveEvents(rows, base);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      type: "eventRun",
      runId: rows[0].id,
      timestamp: rows[2].timestamp,
    });
    expect(groups[0].messages).toEqual(rows);
    expect(summary(groups)).toBe("u0, u1, and u2 joined");
  });

  it("leaves two status rows single", () => {
    expect(shape(groupConsecutiveEvents(joins(2), base))).toEqual([
      "join:u0",
      "join:u1",
    ]);
  });

  it("folds rows however far apart in time", () => {
    const rows = [
      ev("join", "a", 0),
      ev("quit", "b", 90),
      ev("part", "c", 400),
    ];
    expect(shape(groupConsecutiveEvents(rows, base))).toEqual(["run:3"]);
  });

  it("folds live and replayed rows alike", () => {
    const live = joins(3);
    const replayed = live.map((m) => ({ ...m, fromHistory: true }));
    expect(shape(groupConsecutiveEvents(live, base))).toEqual(["run:3"]);
    expect(shape(groupConsecutiveEvents(replayed, base))).toEqual(["run:3"]);
  });

  it("is broken by a chat message", () => {
    const rows = [...joins(2), chat(5), ...joins(3, 6, "v")];
    expect(shape(groupConsecutiveEvents(rows, base))).toEqual([
      "join:u0",
      "join:u1",
      "message:alice",
      "run:3",
    ]);
  });

  it("is broken by a system line such as a topic change", () => {
    const rows = [
      ...joins(3),
      ev("system", "op", 4, { actor: "op" }),
      ...joins(3, 6, "v"),
    ];
    expect(shape(groupConsecutiveEvents(rows, base))).toEqual([
      "run:3",
      "system:op",
      "run:3",
    ]);
  });

  it("mixes every status type in one run and names them in order", () => {
    const rows = [
      ev("join", "alice", 0),
      ev("join", "bob", 1),
      ev("quit", "carol", 2),
      mode("ChanServ", 3, [status("+", "v", "alice")]),
      ev("nick", "dave", 4),
      ev("kick", "erin", 5, { actor: "op" }),
      ev("part", "frank", 6),
      mode("ChanServ", 7, [status("+", "v", "bob")]),
    ];
    const groups = groupConsecutiveEvents(rows, base);
    expect(shape(groups)).toEqual(["run:8"]);
    expect(summary(groups)).toBe(
      "alice and bob joined · carol quit · ChanServ gave +v to alice and bob · dave changed nick · erin was kicked · frank left",
    );
  });

  it("names three people and counts the rest past that", () => {
    const groups = groupConsecutiveEvents(joins(6), base);
    expect(summary(groups)).toBe("u0, u1, and 4 others joined");
  });

  it("counts people, not rows", () => {
    const rows = [
      ev("quit", "flap", 0),
      ev("join", "flap", 1),
      ev("quit", "flap", 2),
      ev("join", "FLAP", 3),
    ];
    expect(summary(groupConsecutiveEvents(rows, base))).toBe(
      "flap quit · flap joined",
    );
  });

  it("words taken status, set modes and many modes", () => {
    const rows = [
      mode("op", 0, [status("-", "o", "bob")]),
      mode("op", 1, [{ action: "+", mode: "m", isStatus: false }]),
      mode("op", 2, [
        { action: "+", mode: "b", arg: "*!*@a", isStatus: false },
      ]),
      mode("op2", 3, [
        { action: "+", mode: "b", arg: "*!*@1", isStatus: false },
        { action: "+", mode: "b", arg: "*!*@2", isStatus: false },
        { action: "+", mode: "b", arg: "*!*@3", isStatus: false },
        { action: "+", mode: "b", arg: "*!*@4", isStatus: false },
      ]),
    ];
    expect(summary(groupConsecutiveEvents(rows, base))).toBe(
      "op took +o from bob · op set +m, +b *!*@a · op2 set 4 modes",
    );
  });

  it("uses plural verbs for several people", () => {
    const rows = [
      ev("kick", "a", 0, { actor: "op" }),
      ev("kick", "b", 1, { actor: "op" }),
      ev("nick", "c", 2),
      ev("nick", "d", 3),
    ];
    expect(summary(groupConsecutiveEvents(rows, base))).toBe(
      "a and b were kicked · c and d changed nicks",
    );
  });
});

describe("rows that never fold", () => {
  it("keeps our own rows single, splitting the run", () => {
    const rows = [
      ...joins(3),
      ev("join", "me", 4, { isOwnEvent: true }),
      ...joins(3, 5, "v"),
    ];
    expect(shape(groupConsecutiveEvents(rows, base))).toEqual([
      "run:3",
      "join:me",
      "run:3",
    ]);
  });

  it("keeps a private-chat partner's rows single", () => {
    const rows = [ev("join", "a", 0), ev("quit", "Pal", 1), ev("join", "b", 2)];
    const groups = groupConsecutiveEvents(rows, {
      ...base,
      keptNicks: new Set(["me", "pal"]),
    });
    expect(shape(groups)).toEqual(["join:a", "quit:Pal", "join:b"]);
  });

  it("folds the modes a private-chat partner sets on others, and keeps those set on the partner", () => {
    const options = { ...base, keptNicks: new Set(["me", "pal"]) };
    const rows = [
      ev("join", "a", 0),
      mode("Pal", 1, [status("+", "v", "a")]),
      ev("join", "b", 2),
      mode("Pal", 3, [status("+", "v", "b")]),
    ];
    expect(shape(groupConsecutiveEvents(rows, options))).toEqual(["run:4"]);
    const onPal = [
      ...joins(2),
      mode("ChanServ", 3, [status("+", "o", "pal")]),
      ev("join", "x", 4),
    ];
    expect(shape(groupConsecutiveEvents(onPal, options))).toEqual([
      "join:u0",
      "join:u1",
      "mode:ChanServ",
      "join:x",
    ]);
  });

  it("keeps a kick we made single", () => {
    const rows = [
      ...joins(2),
      ev("kick", "troll", 3, { actor: "me" }),
      ev("join", "x", 4),
    ];
    expect(shape(groupConsecutiveEvents(rows, base))).toEqual([
      "join:u0",
      "join:u1",
      "kick:troll",
      "join:x",
    ]);
  });

  it("keeps a mode change that gives us status single", () => {
    const rows = [
      ...joins(2),
      mode("ChanServ", 3, [status("+", "o", "me")]),
      ev("join", "x", 4),
    ];
    expect(shape(groupConsecutiveEvents(rows, base))).toEqual([
      "join:u0",
      "join:u1",
      "mode:ChanServ",
      "join:x",
    ]);
  });

  it("keeps a row that named our former nick single after we change nick", () => {
    const rows = [
      ...joins(2),
      mode("ChanServ", 3, [status("+", "o", "oldme")], { involvesUs: true }),
      ev("join", "x", 4),
    ];
    expect(shape(groupConsecutiveEvents(rows, base))).toEqual([
      "join:u0",
      "join:u1",
      "mode:ChanServ",
      "join:x",
    ]);
  });

  it("keeps our own nick change single", () => {
    const rows = [
      ...joins(2),
      ev("nick", "oldme", 3, { isOwnEvent: true }),
      ev("join", "x", 4),
    ];
    expect(shape(groupConsecutiveEvents(rows, base))).toEqual([
      "join:u0",
      "join:u1",
      "nick:oldme",
      "join:x",
    ]);
  });

  it("keeps the first row of a day single", () => {
    const day1 = joins(2, 0);
    const midnight = new Date(2026, 0, 11, 0, 0, 1).getTime();
    const day2 = Array.from({ length: 4 }, (_, i) => ({
      ...ev("join", `n${i}`, 0),
      timestamp: new Date(midnight + i * 1000),
    }));
    expect(shape(groupConsecutiveEvents([...day1, ...day2], base))).toEqual([
      "join:u0",
      "join:u1",
      "join:n0",
      "run:3",
    ]);
  });

  it("keeps the oldest stored row single", () => {
    expect(
      shape(groupConsecutiveEvents(joins(3), { ...base, earlier: [] })),
    ).toEqual(["join:u0", "join:u1", "join:u2"]);
  });

  it("folds nothing without options", () => {
    expect(shape(groupConsecutiveEvents(joins(5)))).toEqual([
      "join:u0",
      "join:u1",
      "join:u2",
      "join:u3",
      "join:u4",
    ]);
  });
});

describe("rows above the window", () => {
  it("counts a run's head above the displayed rows", () => {
    const head = joins(2, 0, "h");
    const shown = joins(2, 5, "s");
    const groups = groupConsecutiveEvents(shown, {
      ...base,
      earlier: [chat(-60), ...head],
    });
    expect(shape(groups)).toEqual(["run:2"]);
    expect(groups[0].runId).toBe(head[0].id);
    expect(summary(groups)).toBe("h0, h1, and 2 others joined");
  });

  it("leaves a run that ends above the window alone", () => {
    const groups = groupConsecutiveEvents([chat(10), ev("join", "x", 11)], {
      ...base,
      earlier: [chat(-60), ...joins(4)],
    });
    expect(shape(groups)).toEqual(["message:alice", "join:x"]);
  });
});

describe("long runs", () => {
  it("summarises a run of thousands of nicks in time linear in its rows", () => {
    const rows = Array.from({ length: 4000 }, (_, i) =>
      ev("join", `u${i}`, i / 100),
    );
    // A spy would keep every call, so we only count them.
    const original = String.prototype.toLowerCase;
    let calls = 0;
    String.prototype.toLowerCase = function (this: string) {
      calls++;
      return original.call(this);
    };
    let groups: EventGroup[];
    try {
      groups = groupConsecutiveEvents(rows, base);
    } finally {
      String.prototype.toLowerCase = original;
    }
    expect(shape(groups)).toEqual(["run:4000"]);
    expect(summary(groups)).toBe("u0, u1, and 3,998 others joined");
    expect(calls).toBeLessThan(rows.length * 20);
  });

  it("summarises thousands of distinct channel modes in time linear in its rows", () => {
    const rows = Array.from({ length: 4000 }, (_, i) =>
      mode("op", i / 100, [
        { action: "+", mode: "b", arg: `m${i}!*@*`, isStatus: false },
      ]),
    );
    // We count the entries each lookup scans, since a spy would keep every call.
    const original = Array.prototype.includes;
    let scanned = 0;
    Array.prototype.includes = function (
      this: unknown[],
      ...args: Parameters<typeof original>
    ) {
      scanned += this.length;
      return original.apply(this, args);
    };
    let groups: EventGroup[];
    try {
      groups = groupConsecutiveEvents(rows, base);
    } finally {
      Array.prototype.includes = original;
    }
    expect(shape(groups)).toEqual(["run:4000"]);
    expect(summary(groups)).toBe("op set 4,000 modes");
    expect(scanned).toBeLessThan(rows.length * 20);
  });
});

describe("engines without Intl.ListFormat", () => {
  it("still words a run summary as a comma list", () => {
    vi.stubGlobal(
      "Intl",
      Object.assign(Object.create(Intl), { ListFormat: undefined }),
    );
    try {
      const groups = groupConsecutiveEvents(joins(3), base);
      expect(summary(groups)).toBe("u0, u1, u2 joined");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
