import { beforeEach, describe, expect, it } from "vitest";
import { muteServer, resetMutesForTests } from "../../src/lib/mutes";
import {
  serverUnread,
  unreadLevel,
  unreadTotals,
} from "../../src/lib/unreadMentions";
import type { Server } from "../../src/types";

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
        channels: [{ unreadCount: 3, mentionCount: 1 }, { unreadCount: 2 }],
        privateChats: [{ unreadCount: 1, mentionCount: 1 }],
      },
      { channels: [{ unreadCount: 5, mentionCount: 0 }] },
    ] as unknown as Server[];
    expect(unreadTotals(servers)).toEqual({ unread: 11, mentions: 2 });
  });
});
