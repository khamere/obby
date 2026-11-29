import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";

// A line about us is stored as a whole sentence with "You" as its subject, so
// it reads right whatever nick we hold when it is shown.
let serverId = "";
let counter = 0;
const TIME = "2026-10-20T07:21:00.000Z";

function seed() {
  serverId = `own-srv-${++counter}`;
  useStore.setState({
    servers: [
      {
        id: serverId,
        name: "test",
        host: "irc.test",
        port: 6697,
        channels: [
          {
            id: `${serverId}-chan`,
            name: "#help",
            isPrivate: false,
            serverId,
            unreadCount: 0,
            isMentioned: false,
            messages: [],
            users: [
              { id: "u1", username: "me", isOnline: true, status: "@" },
              { id: "u2", username: "op", isOnline: true, status: "@" },
            ],
          },
        ],
        privateChats: [],
        isConnected: true,
        users: [],
      },
    ],
    messages: {},
    activeBatches: {
      [serverId]: {
        hist1: {
          type: "chathistory",
          parameters: ["#help"],
          events: [],
          startTime: new Date(),
        },
      },
    },
    globalSettings: {
      showEvents: true,
      showJoinsParts: true,
      showQuits: true,
      showKicks: true,
      showNickChanges: true,
      showModeChanges: true,
    },
  } as unknown as Partial<AppState>);
  ircClient.nicks.set(serverId, "me");
}

function lines(type: string) {
  return (
    useStore.getState().messages[`${serverId}-${serverId}-chan`] ?? []
  ).filter((m) => m.type === type);
}

function handle(line: string) {
  (
    ircClient as unknown as {
      handleMessage(data: string, serverId: string): void;
    }
  ).handleMessage(`${line}\r\n`, serverId);
}

beforeEach(() => {
  vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
  seed();
});
afterEach(() => {
  vi.restoreAllMocks();
  ircClient.nicks.delete(serverId);
});

describe("our own nick change", () => {
  test("reads as ours live", () => {
    handle(`@time=${TIME} :me!~u@host NICK newme`);
    const [row] = lines("nick");
    expect(row.content).toBe("You are now known as **newme**");
    expect(row.isOwnEvent).toBe(true);
    expect(row.userId).toBe("me");
  });

  test("reads as ours when history replays it, and is shown once", () => {
    handle(`@time=${TIME} :me!~u@host NICK newme`);
    handle(`@batch=hist1;time=${TIME} :me!~u@host NICK newme`);
    const rows = lines("nick");
    expect(rows).toHaveLength(1);
    expect(rows[0].isOwnEvent).toBe(true);
  });

  test("another user's nick change keeps their nick as the subject", () => {
    handle(`@time=${TIME} :op!~u@host NICK op2`);
    const [row] = lines("nick");
    expect(row.content).toBe("is now known as **op2**");
    expect(row.isOwnEvent).toBeUndefined();
  });
});

describe("our own mode, kick, join, part and quit", () => {
  test("a mode we set reads as ours", () => {
    handle(`@time=${TIME} :me!~u@host MODE #help +v op`);
    const [row] = lines("mode");
    expect(row.content).toBe("You set mode: +v op");
    expect(row.isOwnEvent).toBe(true);
  });

  test("a mode someone else sets keeps their nick as the subject", () => {
    handle(`@time=${TIME} :op!~u@host MODE #help +v me`);
    const [row] = lines("mode");
    expect(row.content).toBe("sets mode: +v me");
    expect(row.isOwnEvent).toBeUndefined();
  });

  test("a kick of us reads as ours", () => {
    handle(`@time=${TIME} :op!~u@host KICK #help me :out you go`);
    expect(lines("kick")[0].content).toBe(
      "You were kicked from #help by op (out you go)",
    );
    expect(lines("kick")[0].isOwnEvent).toBe(true);
  });

  test("a kick of someone else names them", () => {
    handle(`@time=${TIME} :me!~u@host KICK #help op`);
    expect(lines("kick")[0].content).toBe("was kicked from #help by me");
    expect(lines("kick")[0].isOwnEvent).toBeUndefined();
  });

  test("our own join reads as ours", () => {
    handle(`@time=${TIME} :me!~u@host JOIN #help`);
    const [row] = lines("join");
    expect(row.content).toBe("You joined #help");
    expect(row.isOwnEvent).toBe(true);
  });

  test("our own part reads as ours", () => {
    handle(`@time=${TIME} :me!~u@host PART #help :later`);
    expect(lines("part")[0].content).toBe("You left #help (later)");
    expect(lines("part")[0].isOwnEvent).toBe(true);
  });

  test("our own quit reads as ours", () => {
    handle(`@time=${TIME} :me!~u@host QUIT :bye`);
    const [row] = lines("quit");
    expect(row.content).toBe("You quit (bye)");
    expect(row.isOwnEvent).toBe(true);
  });

  test("another user's part keeps their nick as the subject", () => {
    handle(`@time=${TIME} :op!~u@host PART #help`);
    expect(lines("part")[0].content).toBe("left #help");
    expect(lines("part")[0].isOwnEvent).toBeUndefined();
  });
});

describe("our own rows replayed after a nick change", () => {
  const LATER = "2026-10-20T07:22:00.000Z";

  test("a nick change history replays under a nick we no longer hold is shown once", () => {
    handle(`@time=${TIME} :me!~u@host NICK newme`);
    handle(`@time=${LATER} :newme!~u@host NICK third`);
    handle(`@batch=hist1;time=${TIME} :me!~u@host NICK newme`);
    expect(lines("nick")).toHaveLength(2);
  });

  test("a join history replays after we changed nick is shown once", () => {
    handle(`@time=${TIME} :me!~u@host JOIN #help`);
    handle(`@time=${LATER} :me!~u@host NICK newme`);
    handle(`@batch=hist1;time=${TIME} :me!~u@host JOIN #help`);
    expect(lines("join")).toHaveLength(1);
  });
});

describe("topic changes", () => {
  function topicLines() {
    return lines("system").filter((m) => m.id.startsWith("topic-"));
  }

  test("someone else's topic change names them", () => {
    handle(`@time=${TIME};msgid=t1 :op!~u@host TOPIC #help :welcome`);
    const [row] = topicLines();
    expect(row.actor).toBe("op");
    expect(row.content).toBe("changed the topic to: welcome");
  });

  test("our own topic change reads as ours", () => {
    handle(`@time=${TIME};msgid=t2 :me!~u@host TOPIC #help :welcome`);
    const [row] = topicLines();
    expect(row.content).toBe("You changed the topic to: welcome");
    expect(row.isOwnEvent).toBe(true);
    expect(row.actor).toBeUndefined();
  });
});

describe("a kick of our nick", () => {
  beforeEach(() => useStore.setState({ globalNotifications: [] }));

  function notes() {
    return useStore.getState().globalNotifications.map((n) => n.message);
  }

  test("raises a notification naming who kicked us and why", () => {
    handle(`@time=${TIME} :op!~u@host KICK #help me :out you go`);
    expect(notes()).toEqual(["op kicked you from #help: out you go"]);
  });

  test("raises a notification without a reason too", () => {
    handle(`@time=${TIME} :op!~u@host KICK #help me`);
    expect(notes()).toEqual(["op kicked you from #help"]);
  });

  test("raises none for a kick replayed from history", () => {
    handle(`@batch=hist1;time=${TIME} :op!~u@host KICK #help me :old`);
    expect(notes()).toEqual([]);
  });

  test("raises none when someone else is kicked", () => {
    handle(`@time=${TIME} :me!~u@host KICK #help op :bye`);
    expect(notes()).toEqual([]);
  });
});

describe("lines that name us", () => {
  test("a mode change on our nick is marked as ours to keep", () => {
    handle(`@time=${TIME} :ChanServ!s@services MODE #help +o me`);
    expect(lines("mode")[0].involvesUs).toBe(true);
  });

  test("a mode change on someone else is not", () => {
    handle(`@time=${TIME} :ChanServ!s@services MODE #help +o op`);
    expect(lines("mode")[0].involvesUs).toBeUndefined();
  });

  test("a kick we made is marked as ours to keep", () => {
    handle(`@time=${TIME} :me!~u@host KICK #help op :bye`);
    expect(lines("kick")[0].involvesUs).toBe(true);
    expect(lines("kick")[0].actor).toBe("me");
  });
});
