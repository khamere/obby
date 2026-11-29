import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import type { Channel, Message, PrivateChat } from "../../src/types";

// A peer or bot can send the same text several times within one millisecond,
// and each line the server names with its own msgid is a line of its own.
const serverId = "identical-lines-srv";
const time = "2026-11-20T10:00:00.000Z";

const feed = (...lines: string[]) =>
  (
    ircClient as unknown as {
      handleMessage: (data: string, serverId: string) => void;
    }
  ).handleMessage(`${lines.join("\r\n")}\r\n`, serverId);

const channel: Channel = {
  id: "chan-1",
  name: "#chan",
  isPrivate: false,
  serverId,
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users: [],
};

const privateChat: PrivateChat = {
  id: "pm-bob",
  username: "bob",
  serverId,
  unreadCount: 0,
  isMentioned: false,
};

function seed() {
  useStore.setState({
    servers: [
      {
        id: serverId,
        name: "test",
        host: "irc.example.com",
        port: 6697,
        channels: [channel],
        privateChats: [privateChat],
        isConnected: true,
        users: [],
      },
    ],
    messages: {},
    processedMessageIds: new Set<string>(),
  } as unknown as Partial<AppState>);
}

const rows = (chatId: string) =>
  useStore.getState().messages[`${serverId}-${chatId}`] ?? [];

function row(overrides: Partial<Message>): Message {
  return {
    id: "row",
    type: "message",
    content: "    }",
    timestamp: new Date(time),
    userId: "bob",
    channelId: privateChat.id,
    serverId,
    reactions: [],
    replyMessage: null,
    mentioned: [],
    ...overrides,
  };
}

describe("identical lines", () => {
  beforeEach(() => {
    seed();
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
    (
      ircClient as unknown as { currentUsers: Map<string, unknown> }
    ).currentUsers.delete(serverId);
  });

  it("keeps every private line the server named apart in one millisecond", () => {
    feed(
      ...[1, 2, 3, 4, 5, 6].map(
        (n) => `@msgid=m${n};time=${time} :bob!u@h PRIVMSG me :    }`,
      ),
    );
    expect(rows(privateChat.id).map((m) => m.msgid)).toEqual([
      "m1",
      "m2",
      "m3",
      "m4",
      "m5",
      "m6",
    ]);
  });

  it("keeps every private notice the server named apart in one millisecond", () => {
    feed(
      ...[1, 2, 3].map(
        (n) => `@msgid=n${n};time=${time} :bob!u@h NOTICE me :ping`,
      ),
    );
    expect(rows(privateChat.id)).toHaveLength(3);
  });

  it("keeps one row for a line added twice under the same msgid", () => {
    const { addMessage } = useStore.getState();
    addMessage(row({ id: "a", msgid: "same" }));
    addMessage(row({ id: "b", msgid: "same" }));
    expect(rows(privateChat.id).map((m) => m.id)).toEqual(["a"]);
  });

  it("keeps one row for a line without a msgid added twice at the same time", () => {
    const { addMessage } = useStore.getState();
    addMessage(row({ id: "a" }));
    addMessage(row({ id: "b", timestamp: new Date(time) }));
    expect(rows(privateChat.id).map((m) => m.id)).toEqual(["a"]);
  });

  it("keeps every channel line the server named apart in one millisecond", () => {
    feed(
      ...[1, 2, 3].map(
        (n) => `@msgid=c${n};time=${time} :bob!u@h PRIVMSG #chan :    }`,
      ),
    );
    expect(rows(channel.id)).toHaveLength(3);
  });

  it("keeps every channel line without a msgid, however alike", () => {
    feed(
      `@time=${time} :bob!u@h PRIVMSG #chan :    }`,
      `@time=${time} :bob!u@h PRIVMSG #chan :    }`,
      ":bob!u@h PRIVMSG #chan :    }",
      ":bob!u@h PRIVMSG #chan :    }",
    );
    expect(rows(channel.id)).toHaveLength(4);
  });

  it("keeps one row for a channel line that comes again under the same msgid", () => {
    feed(
      `@msgid=c1;time=${time} :bob!u@h PRIVMSG #chan :hello`,
      `@msgid=c1;time=${time} :bob!u@h PRIVMSG #chan :hello`,
    );
    expect(rows(channel.id)).toHaveLength(1);
  });
});
