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
