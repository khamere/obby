import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import {
  chathistoryBuffers,
  historyEditBuffers,
} from "../../src/store/handlers/batches";
import { markChatRead } from "../../src/store/handlers/readMarker";
import { countUnread, firstUnreadMessageId } from "../../src/store/helpers";
import type { Message } from "../../src/types";

vi.mock("../../src/lib/notificationSounds", () => ({
  playNotificationSound: vi.fn(),
  shouldPlayNotificationSound: vi.fn(() => false),
}));

// A bot or a member can send a NOTICE to a channel, and everyone reading the
// channel should see it there.
const serverId = "notice-srv";
const channelKey = `${serverId}-chan-1`;
const noticesKey = `${serverId}-server-notices`;
const marker = "2026-11-20T09:00:00.000Z";

const feed = (...lines: string[]) =>
  (
    ircClient as unknown as {
      handleMessage: (data: string, serverId: string) => void;
    }
  ).handleMessage(`${lines.join("\r\n")}\r\n`, serverId);

function seed() {
  useStore.setState(
    (state) =>
      ({
        servers: [
          {
            id: serverId,
            name: "test",
            host: "irc.example.com",
            port: 6697,
            isConnected: true,
            isRegistered: true,
            users: [],
            privateChats: [],
            capabilities: ["draft/chathistory"],
            channels: [
              {
                id: "chan-1",
                name: "#chan",
                serverId,
                users: [],
                messages: [],
                unreadCount: 0,
                isMentioned: false,
                isPrivate: false,
                readMarker: marker,
              },
            ],
          },
        ],
        messages: {},
        activeBatches: {},
        processedMessageIds: new Set<string>(),
        ui: {
          ...state.ui,
          isNarrowView: false,
          selectedServerId: null,
          perServerSelections: {},
        },
      }) as unknown as Partial<AppState>,
  );
}

const rows = (key: string) => useStore.getState().messages[key] ?? [];
const channel = () => useStore.getState().servers[0].channels[0];

describe("a NOTICE sent to a channel", () => {
  beforeEach(() => {
    seed();
    chathistoryBuffers.clear();
    historyEditBuffers.clear();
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
    ircClient.activeBatches.delete(serverId);
    (
      ircClient as unknown as { currentUsers: Map<string, unknown> }
    ).currentUsers.delete(serverId);
  });

  it("shows in the channel as a notice and stays out of Server Notices", () => {
    feed(
      "@msgid=n1;time=2026-11-20T10:00:00.000Z :bot!u@h NOTICE #chan :build passed",
    );
    expect(rows(channelKey)).toMatchObject([
      {
        type: "notice",
        content: "build passed",
        userId: "bot",
        msgid: "n1",
        channelId: "chan-1",
      },
    ]);
    expect(rows(noticesKey)).toEqual([]);
  });

  it("finds the channel whatever the case of its name", () => {
    feed(":bot!u@h NOTICE #CHAN :hello");
    expect(rows(channelKey)).toHaveLength(1);
  });

  it("counts as unread in the channel but never as a mention", () => {
    feed(
      "@msgid=n1;time=2026-11-20T10:00:00.000Z :bot!u@h NOTICE #chan :me, build passed",
    );
    expect(channel()).toMatchObject({
      unreadCount: 1,
      mentionCount: 0,
      isMentioned: false,
    });
    expect(useStore.getState().mentionLog ?? []).toHaveLength(0);
  });

  it("gets the new messages line when it is the first unread line", () => {
    feed(
      "@msgid=n1;time=2026-11-20T10:00:00.000Z :bot!u@h NOTICE #chan :build passed",
    );
    const [notice] = rows(channelKey);
    expect(
      firstUnreadMessageId(rows(channelKey), Date.parse(marker), "me", false),
    ).toBe(notice.id);
  });

  it("stays read once the channel is read up to it", () => {
    feed(
      "@msgid=n1;time=2026-11-20T10:00:00.000Z :bot!u@h NOTICE #chan :build passed",
    );
    markChatRead(useStore, serverId, "chan-1");
    expect(channel().readMarker).toBe("2026-11-20T10:00:00.000Z");
    expect(channel().unreadCount).toBe(0);
  });

  it("goes to the channel at the end of a history page, once however often it is replayed", () => {
    const page = (id: string, source = "") => [
      `${source}BATCH +${id} chathistory #chan`,
      `@batch=${id};msgid=n1;time=2026-11-20T10:00:00.000Z :bot!u@h NOTICE #chan :build passed`,
      `${source}BATCH -${id}`,
    ];
    feed(...page("b1", ":irc.example.com "));
    feed(...page("obby-local-b2"));
    expect(rows(channelKey).map((m) => m.content)).toEqual(["build passed"]);
    expect(rows(noticesKey)).toEqual([]);
  });

  it("counts toward a history page, so older history can still be asked for", () => {
    feed(
      ":irc.example.com BATCH +b1 chathistory #chan",
      "@batch=b1;msgid=n1;time=2026-11-20T10:00:00.000Z :bot!u@h NOTICE #chan :build passed",
      ":irc.example.com BATCH -b1",
    );
    expect(channel().hasMoreHistory).toBe(true);
  });

  it("stays out of Server Notices when a history page replays the server's own notice", () => {
    feed(
      ":irc.example.com BATCH +b1 chathistory #chan",
      "@batch=b1;time=2026-11-20T10:00:00.000Z :irc.example.com NOTICE #chan :channel created",
      ":irc.example.com BATCH -b1",
    );
    expect(rows(noticesKey)).toEqual([]);
  });

  it("goes to Server Notices for a channel we are not in", () => {
    feed(":bot!u@h NOTICE #elsewhere :hello");
    expect(rows(noticesKey).map((m) => m.content)).toEqual(["hello"]);
    expect(rows(channelKey)).toEqual([]);
  });

  it("goes to Server Notices when the server itself sends it", () => {
    feed(":irc.example.com NOTICE #chan :channel created");
    expect(rows(noticesKey).map((m) => m.content)).toEqual(["channel created"]);
    expect(rows(channelKey)).toEqual([]);
  });

  it("goes to Server Notices when it carries a server log entry", () => {
    feed(
      '@unrealircd.org/json-log={"msg":"x"} :bot!u@h NOTICE #chan :log line',
    );
    expect(rows(noticesKey).map((m) => m.content)).toEqual(["log line"]);
    expect(rows(channelKey)).toEqual([]);
  });
});

describe("unread notices in a private chat", () => {
  it("leave the count alone, since services answer there", () => {
    const notice = {
      id: "n",
      type: "notice",
      content: "You are now identified",
      timestamp: new Date("2026-11-20T10:00:00.000Z"),
      userId: "NickServ",
      channelId: "pm",
      serverId,
      reactions: [],
      replyMessage: null,
      mentioned: [],
    } as Message;
    expect(countUnread([notice], 0, "me", true).unreadCount).toBe(0);
    expect(countUnread([notice], 0, "me", false).unreadCount).toBe(1);
  });
});
