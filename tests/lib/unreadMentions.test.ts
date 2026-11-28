import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as mutes from "../../src/lib/mutes";
import {
  muteChat,
  muteServer,
  resetMutesForTests,
  unmuteChat,
} from "../../src/lib/mutes";
import {
  chatUnread,
  serverUnread,
  unreadLevel,
  unreadTotals,
} from "../../src/lib/unreadMentions";
import type { Server } from "../../src/types";

vi.mock("../../src/lib/mutes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/lib/mutes")>();
  return { ...actual, isSilenced: vi.fn(actual.isSilenced) };
});

const s1 = (channels: object[], privateChats: object[] = []) =>
  ({ id: "s1", channels, privateChats }) as unknown as Server;

describe("what a server shows as unread", () => {
  beforeEach(() => {
    localStorage.clear();
    resetMutesForTests();
  });

  it("adds up the channels and private chats of the server", () => {
    const server = s1(
      [
        {
          id: "c1",
          name: "#a",
          unreadCount: 3,
          mentionCount: 1,
          isMentioned: true,
        },
        { id: "c2", name: "#b", unreadCount: 2, isMentioned: false },
      ],
      [
        {
          id: "p1",
          username: "mara",
          unreadCount: 1,
          mentionCount: 1,
          isMentioned: true,
        },
      ],
    );
    expect(serverUnread(server)).toEqual({ unread: 6, mentions: 2 });
  });

  it("counts no mention for a flag without a count", () => {
    const server = s1([
      {
        id: "c1",
        name: "#a",
        unreadCount: 2,
        mentionCount: 0,
        isMentioned: true,
      },
    ]);
    expect(serverUnread(server)).toEqual({ unread: 2, mentions: 0 });
  });

  it("shows nothing for a muted server", () => {
    muteServer("s1", null);
    const server = s1([
      {
        id: "c1",
        name: "#a",
        unreadCount: 3,
        mentionCount: 1,
        isMentioned: true,
      },
    ]);
    expect(serverUnread(server)).toEqual({ unread: 0, mentions: 0 });
  });

  it("prefers mentions over plain unread messages", () => {
    expect(unreadLevel(0, 0)).toBe("none");
    expect(unreadLevel(4, 0)).toBe("unread");
    expect(unreadLevel(4, 1)).toBe("mention");
  });

  it("adds up channels and private chats on every server", () => {
    const servers = [
      {
        id: "s1",
        channels: [
          {
            id: "c1",
            name: "#a",
            unreadCount: 3,
            mentionCount: 1,
            isMentioned: true,
          },
          { id: "c2", name: "#b", unreadCount: 2, isMentioned: false },
        ],
        privateChats: [
          {
            id: "p1",
            username: "mara",
            unreadCount: 1,
            mentionCount: 1,
            isMentioned: true,
          },
        ],
      },
      {
        id: "s2",
        channels: [
          {
            id: "c3",
            name: "#c",
            unreadCount: 5,
            mentionCount: 0,
            isMentioned: false,
          },
        ],
      },
    ] as unknown as Server[];
    expect(unreadTotals(servers)).toEqual({ unread: 11, mentions: 2 });
  });
});

describe("what a muted chat shows as unread", () => {
  const ops = {
    id: "c1",
    name: "#ops",
    unreadCount: 5,
    isMentioned: true,
    mentionCount: 1,
  };

  beforeEach(() => {
    localStorage.clear();
    resetMutesForTests();
    vi.mocked(mutes.isSilenced).mockClear();
  });
  afterEach(() => {
    resetMutesForTests();
    vi.useRealTimers();
  });

  it("shows nothing while the channel is muted, in any spelling", () => {
    muteChat("s1", { kind: "channel", name: "#Ops" }, null);
    expect(chatUnread("s1", ops)).toEqual({ unread: 0, mentions: 0 });
    unmuteChat("s1", { kind: "channel", name: "#Ops" });
    expect(chatUnread("s1", ops)).toEqual({ unread: 5, mentions: 1 });
  });

  it("shows nothing for a muted private chat", () => {
    muteChat("s1", { kind: "dm", name: "mara" }, null);
    const mara = {
      id: "p1",
      username: "Mara",
      unreadCount: 2,
      isMentioned: true,
      mentionCount: 2,
    };
    expect(chatUnread("s1", mara)).toEqual({ unread: 0, mentions: 0 });
  });

  it("finds a mute stored under the chat id", () => {
    vi.mocked(localStorage.getItem).mockReturnValueOnce(
      JSON.stringify({
        servers: {},
        chats: { "s1/c1": { until: null, kind: "channel" } },
      }),
    );
    expect(chatUnread("s1", ops)).toEqual({ unread: 0, mentions: 0 });
  });

  it("shows the counts again once a timed mute has run out", () => {
    vi.useFakeTimers();
    vi.setSystemTime("2026-01-01T00:00:00Z");
    const now = Date.now();
    muteChat("s1", { kind: "channel", name: "#ops" }, now + 60_000);
    vi.setSystemTime(now + 59_999);
    expect(chatUnread("s1", ops)).toEqual({ unread: 0, mentions: 0 });
    vi.setSystemTime(now + 60_001);
    expect(chatUnread("s1", ops)).toEqual({ unread: 5, mentions: 1 });
  });

  it("counts only the unmuted chats of a server, and no muted server", () => {
    muteChat("s1", { kind: "channel", name: "#ops" }, null);
    const server = s1([
      ops,
      { id: "c2", name: "#dev", unreadCount: 2, isMentioned: false },
    ]);
    expect(serverUnread(server)).toEqual({ unread: 2, mentions: 0 });
    const other = {
      ...s1([{ id: "c3", name: "#x", unreadCount: 4, isMentioned: false }]),
      id: "s2",
    } as Server;
    muteServer("s2", null);
    expect(unreadTotals([server, other])).toEqual({ unread: 2, mentions: 0 });
  });

  it("looks up no mute for a chat with nothing unread", () => {
    chatUnread("s1", {
      ...ops,
      unreadCount: 0,
      isMentioned: false,
      mentionCount: 0,
    });
    expect(mutes.isSilenced).not.toHaveBeenCalled();
  });
});
