import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import { hasUnreadMention, serverUnread } from "../../src/lib/unreadMentions";
import useStore from "../../src/store";
import type { MentionEntry } from "../../src/store/mentionLog";
import type { Channel, Message, PrivateChat, Server } from "../../src/types";

vi.mock("../../src/lib/notificationSounds", () => ({
  playNotificationSound: vi.fn(),
  shouldPlayNotificationSound: () => false,
}));

const chat = (): PrivateChat => ({
  id: "bob",
  username: "bob",
  serverId: "s1",
  unreadCount: 0,
  isMentioned: false,
});
const channel = (): Channel => ({
  id: "c1",
  name: "#test",
  isPrivate: false,
  serverId: "s1",
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users: [],
});
const message = (id: string, time: string): Message => ({
  id,
  msgid: id,
  type: "message",
  content: id,
  timestamp: new Date(time),
  userId: "bob",
  channelId: "c1",
  serverId: "s1",
  reactions: [],
  replyMessage: null,
  mentioned: [],
});

const server = () => useStore.getState().servers[0];
const pm = () => server().privateChats?.[0] as PrivateChat;
const chan = () => server().channels[0];

function feed(...lines: string[]) {
  (
    ircClient as unknown as {
      handleMessage(data: string, serverId: string): void;
    }
  ).handleMessage(lines.join("\r\n"), "s1");
}

function select(selection: {
  selectedChannelId: string | null;
  selectedPrivateChatId: string | null;
}) {
  useStore.setState((state) => ({
    ui: {
      ...state.ui,
      selectedServerId: "s1",
      perServerSelections: { s1: selection },
    },
  }));
}

describe("mention indicators", () => {
  beforeEach(() => {
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    ircClient.nicks.set("s1", "me");
    useStore.setState({
      servers: [
        {
          id: "s1",
          name: "Test",
          host: "irc.example",
          port: 6697,
          isConnected: true,
          users: [],
          channels: [channel()],
          privateChats: [chat()],
          capabilities: [],
        } as Server,
      ],
      messages: {},
      historyWindows: {},
      mentionLog: [],
      activeBatches: {},
      processedMessageIds: new Set(),
    });
    // Unread counts are taken from the read marker, which starts at the
    // welcome on a server without markers.
    feed("@time=2026-10-31T09:00:00.000Z :irc.example 001 me :Welcome");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    ircClient.nicks.delete("s1");
  });

  it("does not flag the DM being read as a mention", () => {
    select({ selectedChannelId: null, selectedPrivateChatId: "bob" });
    feed("@msgid=a :bob!u@h PRIVMSG me :hi");
    expect(pm().isMentioned).toBe(false);
    expect(serverUnread(server()).mentions > 0).toBe(false);
  });

  it("still flags a DM that is not open", () => {
    select({ selectedChannelId: "c1", selectedPrivateChatId: null });
    feed("@msgid=a :bob!u@h PRIVMSG me :hi");
    expect(hasUnreadMention(pm())).toBe(true);
    expect(serverUnread(server()).mentions > 0).toBe(true);
  });

  it("ignores a mention flag without a count, as the badge does", () => {
    expect(hasUnreadMention({ isMentioned: true, mentionCount: 0 })).toBe(
      false,
    );
    expect(hasUnreadMention({ isMentioned: true })).toBe(false);
  });

  it("clears badges when another session marks everything read", () => {
    select({ selectedChannelId: null, selectedPrivateChatId: null });
    useStore.setState({
      messages: {
        "s1-c1": [
          { ...message("m1", "2026-10-31T10:00:00.000Z"), mentioned: ["me"] },
        ],
      },
    });

    feed(":server MARKREAD #test timestamp=2026-10-31T09:59:59.000Z");
    expect(chan().isMentioned).toBe(true);
    expect(chan().unreadCount).toBe(1);

    feed(":server MARKREAD #test timestamp=2026-10-31T10:00:00.000Z");
    expect(chan().readMarker).toBe("2026-10-31T10:00:00.000Z");
    expect(chan().unreadCount).toBe(0);
    expect(chan().mentionCount).toBe(0);
    expect(chan().isMentioned).toBe(false);
  });

  describe("with only the newest lines loaded", () => {
    const logged = (
      messageId: string,
      timestamp: string,
      seen = false,
    ): MentionEntry => ({
      messageId,
      msgid: messageId,
      serverId: "s1",
      channelId: "c1",
      channelName: "#test",
      sender: "bob",
      content: "me: look",
      timestamp,
      seen,
    });

    beforeEach(() => {
      select({ selectedChannelId: null, selectedPrivateChatId: null });
      feed(":server MARKREAD #test timestamp=2026-10-31T09:30:00.000Z");
    });

    // A history page of the size every server accepts, from 10:00 on.
    const pageOfLines = () =>
      Array.from({ length: 50 }, (_, i) =>
        message(`l${i}`, new Date(Date.UTC(2026, 9, 31, 10, i)).toISOString()),
      );

    it("keeps the mention badge of a channel for a logged mention older than the loaded lines", () => {
      useStore.setState({
        mentionLog: [
          logged("old-seen", "2026-10-31T09:40:00.000Z", true),
          logged("read", "2026-10-31T09:20:00.000Z"),
          logged("waiting", "2026-10-31T09:50:00.000Z"),
          logged("loaded", "2026-10-31T10:01:00.000Z"),
        ],
        messages: {
          "s1-c1": [
            message("m1", "2026-10-31T10:00:00.000Z"),
            {
              ...message("loaded", "2026-10-31T10:01:00.000Z"),
              mentioned: ["me"],
            },
          ],
        },
      });
      expect(chan()).toMatchObject({
        unreadCount: 2,
        mentionCount: 2,
        isMentioned: true,
      });

      useStore.getState().dismissMentions("s1-c1");
      expect(chan()).toMatchObject({ unreadCount: 2, mentionCount: 1 });
    });

    it("keeps counting a logged mention between a jump into older lines and the newest ones", () => {
      const present = [
        message("p1", "2026-10-31T10:00:00.000Z"),
        message("p2", "2026-10-31T10:01:00.000Z"),
      ];
      useStore.setState({
        mentionLog: [
          logged("shown", "2026-10-31T09:40:00.000Z"),
          logged("gap", "2026-10-31T09:50:00.000Z"),
        ],
        messages: {
          "s1-c1": [
            message("w1", "2026-10-31T09:20:00.000Z"),
            {
              ...message("shown", "2026-10-31T09:40:00.000Z"),
              mentioned: ["me"],
            },
            message("w2", "2026-10-31T09:45:00.000Z"),
          ],
        },
        historyWindows: {
          "s1-c1": { until: Date.parse("2026-10-31T09:45:00.000Z"), present },
        },
      });
      expect(chan()).toMatchObject({
        unreadCount: 4,
        mentionCount: 2,
        isMentioned: true,
      });
    });

    it("tells a count with a jump into older lines from a full one", () => {
      const present = pageOfLines();
      useStore.setState({
        messages: { "s1-bob": [message("w1", "2026-10-31T08:00:00.000Z")] },
        historyWindows: {
          "s1-bob": { until: Date.parse("2026-10-31T08:00:00.000Z"), present },
        },
      });
      expect(pm()).toMatchObject({
        unreadCount: 50,
        hasUnreadBeyondLoaded: true,
      });
    });

    it("counts the logged mention before the chat's lines arrive", () => {
      useStore.setState({
        mentionLog: [logged("waiting", "2026-10-31T09:50:00.000Z")],
      });
      expect(hasUnreadMention(chan())).toBe(true);
    });

    it("tells a count that stops at the loaded lines from a full one", () => {
      const lines = pageOfLines();
      useStore.setState((state) => ({
        servers: state.servers.map((s) => ({
          ...s,
          privateChats: s.privateChats?.map((pc) => ({
            ...pc,
            hasMoreHistory: true,
          })),
        })),
        messages: { "s1-bob": lines },
      }));
      expect(pm()).toMatchObject({
        unreadCount: 50,
        hasUnreadBeyondLoaded: true,
      });

      useStore.setState((state) => ({
        servers: state.servers.map((s) => ({
          ...s,
          privateChats: s.privateChats?.map((pc) => ({
            ...pc,
            hasMoreHistory: false,
          })),
        })),
      }));
      expect(pm().hasUnreadBeyondLoaded).toBe(false);

      useStore.setState({
        messages: {
          "s1-bob": [message("p0", "2026-10-31T08:00:00.000Z"), ...lines],
        },
      });
      useStore.setState((state) => ({
        servers: state.servers.map((s) => ({
          ...s,
          privateChats: s.privateChats?.map((pc) => ({
            ...pc,
            hasMoreHistory: true,
          })),
        })),
      }));
      expect(pm()).toMatchObject({
        unreadCount: 50,
        hasUnreadBeyondLoaded: false,
      });
    });

    it("shows the count of a chat whose few lines all arrived as complete", () => {
      useStore.setState((state) => ({
        servers: state.servers.map((s) => ({
          ...s,
          privateChats: s.privateChats?.map((pc) => ({
            ...pc,
            hasMoreHistory: true,
          })),
        })),
        messages: { "s1-bob": [message("p1", "2026-10-31T10:00:00.000Z")] },
      }));
      expect(pm()).toMatchObject({
        unreadCount: 1,
        hasUnreadBeyondLoaded: false,
      });
    });

    it("tells a full page with events among its lines from a short one", () => {
      const lines = pageOfLines();
      lines[0] = { ...lines[0], type: "quit" };
      useStore.setState((state) => ({
        servers: state.servers.map((s) => ({
          ...s,
          privateChats: s.privateChats?.map((pc) => ({
            ...pc,
            hasMoreHistory: true,
          })),
        })),
        messages: { "s1-bob": lines },
      }));
      expect(pm()).toMatchObject({
        unreadCount: 49,
        hasUnreadBeyondLoaded: true,
      });
    });
  });

  it("clears a DM read elsewhere", () => {
    select({ selectedChannelId: "c1", selectedPrivateChatId: null });
    feed("@msgid=a;time=2026-10-31T10:00:00.000Z :bob!u@h PRIVMSG me :hi");
    expect(hasUnreadMention(pm())).toBe(true);
    feed(":server MARKREAD bob timestamp=2026-10-31T10:00:01.000Z");
    expect(pm().isMentioned).toBe(false);
    expect(pm().unreadCount).toBe(0);
  });
});
