import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";

vi.mock("../../src/lib/notificationSounds", () => ({
  playNotificationSound: vi.fn(),
  shouldPlayNotificationSound: vi.fn(() => false),
}));

// A line to `@#chan` reaches only the channel's operators (STATUSMSG), and it
// belongs in the channel, marked with the rank it was sent to.
const serverId = "statusmsg-srv";
const channelKey = `${serverId}-chan-1`;

const feed = (...lines: string[]) =>
  (
    ircClient as unknown as {
      handleMessage: (data: string, serverId: string) => void;
    }
  ).handleMessage(`${lines.join("\r\n")}\r\n`, serverId);

function seed() {
  useStore.setState({
    servers: [
      {
        id: serverId,
        name: "test",
        host: "irc.example.com",
        port: 6697,
        isConnected: true,
        users: [],
        privateChats: [],
        channels: [
          {
            id: "chan-1",
            name: "#chan",
            serverId,
            users: [{ id: "alice", username: "alice", isOnline: true }],
            messages: [],
            unreadCount: 0,
            isMentioned: false,
            isPrivate: false,
          },
          {
            id: "chan-plus",
            name: "+chan",
            serverId,
            users: [],
            messages: [],
            unreadCount: 0,
            isMentioned: false,
            isPrivate: false,
          },
        ],
      },
    ],
    messages: {},
    activeBatches: {},
    processedMessageIds: new Set<string>(),
    typingUsers: {},
    typingTimers: {},
  } as unknown as Partial<AppState>);
}

const rows = (key = channelKey) => useStore.getState().messages[key] ?? [];
const privateChats = () => useStore.getState().servers[0].privateChats ?? [];

function setIsupport(values: Record<string, string>) {
  ircClient.isupportValues.set(serverId, new Map(Object.entries(values)));
}

describe("a line sent to a channel's ranks", () => {
  beforeEach(() => {
    seed();
    setIsupport({ CHANTYPES: "#+", STATUSMSG: "~&@%+" });
    const internals = ircClient as unknown as {
      currentUsers: Map<string, { id: string; username: string }>;
    };
    internals.currentUsers.set(serverId, { id: "me", username: "me" });
    ircClient.nicks.set(serverId, "me");
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    ircClient.nicks.delete(serverId);
    ircClient.isupportValues.delete(serverId);
    ircClient.activeBatches.delete(serverId);
    (
      ircClient as unknown as { currentUsers: Map<string, unknown> }
    ).currentUsers.delete(serverId);
  });

  it("shows a message to the operators in the channel and opens no private chat", () => {
    feed(":alice!u@h PRIVMSG @#chan :ops only");
    expect(rows()).toMatchObject([
      { type: "message", content: "ops only", statusPrefix: "@" },
    ]);
    expect(privateChats()).toEqual([]);
  });

  it("shows a notice to the operators in the channel", () => {
    feed(":alice!u@h NOTICE @#chan :ops notice");
    expect(rows()).toMatchObject([
      { type: "notice", content: "ops notice", statusPrefix: "@" },
    ]);
    expect(privateChats()).toEqual([]);
    expect(rows(`${serverId}-server-notices`)).toEqual([]);
  });

  it("shows our own line to the operators in the channel", () => {
    feed(":me!u@h PRIVMSG @#chan :sent from another session");
    expect(rows()).toMatchObject([
      { userId: "me", content: "sent from another session" },
    ]);
  });

  it("shows a multiline message to the operators in the channel", () => {
    feed(
      ":alice!u@h BATCH +ml draft/multiline @#chan",
      "@batch=ml :alice!u@h PRIVMSG @#chan :first",
      "@batch=ml :alice!u@h PRIVMSG @#chan :second",
      ":alice!u@h BATCH -ml",
    );
    expect(rows()).toMatchObject([
      { content: "first\nsecond", statusPrefix: "@" },
    ]);
    expect(privateChats()).toEqual([]);
  });

  it("shows a channel member typing to the operators", () => {
    feed("@+typing=active :alice!u@h TAGMSG @#chan");
    expect(
      useStore.getState().typingUsers[channelKey]?.map((u) => u.username),
    ).toEqual(["alice"]);
  });

  it("keeps a channel whose own name starts with a rank sign", () => {
    feed(":alice!u@h PRIVMSG +chan :hello");
    expect(rows(`${serverId}-chan-plus`)).toMatchObject([{ content: "hello" }]);
    expect(rows(`${serverId}-chan-plus`)[0].statusPrefix).toBeUndefined();
  });

  it("files a saved line to the operators under the channel while disconnected", () => {
    ircClient.isupportValues.delete(serverId);
    feed(
      "BATCH +obby-local-1 chathistory #chan",
      "@batch=obby-local-1;time=2026-01-01T12:00:00.000Z;msgid=s1 :alice!u@h PRIVMSG @#chan :saved ops line",
      "@batch=obby-local-1;time=2026-01-01T12:00:01.000Z;msgid=s2 :alice!u@h NOTICE @#chan :saved ops notice",
      "BATCH -obby-local-1",
    );
    expect(rows()).toMatchObject([
      { type: "message", content: "saved ops line", statusPrefix: "@" },
      { type: "notice", content: "saved ops notice", statusPrefix: "@" },
    ]);
    expect(privateChats()).toEqual([]);
  });

  it("reads the rank before a channel when the server names no channel types", () => {
    setIsupport({ STATUSMSG: "@+" });
    feed(":alice!u@h PRIVMSG +#chan :voiced and up");
    expect(rows()).toMatchObject([
      { content: "voiced and up", statusPrefix: "+" },
    ]);
  });
});
