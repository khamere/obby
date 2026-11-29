import { beforeEach, describe, expect, it } from "vitest";
import { buildUnreadResults } from "../../../src/components/ui/QuickActions/recentResults";
import {
  muteChat,
  muteServer,
  resetMutesForTests,
} from "../../../src/lib/mutes";
import type { Server } from "../../../src/types";

const chat = (
  id: string,
  name: string,
  unreadCount: number,
  mentioned = false,
) => ({
  id,
  name,
  isPrivate: false,
  unreadCount,
  isMentioned: mentioned,
  mentionCount: mentioned ? 1 : 0,
  messages: [],
  users: [],
});
const server = (id: string, channels: object[], privateChats: object[] = []) =>
  ({
    id,
    name: id,
    host: `${id}.example`,
    channels,
    privateChats,
  }) as unknown as Server;

describe("unread results in the quick switcher", () => {
  beforeEach(() => resetMutesForTests());

  it("leaves out muted chats and the chats of a muted server", () => {
    const servers = [
      server(
        "s1",
        [chat("c1", "#ops", 4, true), chat("c2", "#dev", 2)],
        [
          {
            id: "p1",
            username: "mara",
            unreadCount: 1,
            isMentioned: true,
            mentionCount: 1,
          },
        ],
      ),
      server("s2", [chat("c3", "#x", 5)]),
    ];
    const before = buildUnreadResults(servers, null, null).map((r) => [
      r.id,
      r.score,
    ]);
    muteChat("s1", { kind: "channel", name: "#ops" }, null);
    muteServer("s2", null);
    const after = buildUnreadResults(servers, null, null).map((r) => [
      r.id,
      r.score,
    ]);
    const chats = (rows: (string | number)[][]) =>
      rows.filter(([id]) => !String(id).startsWith("server-"));
    expect(chats(after)).toEqual(
      chats(before).filter(
        ([id]) => id !== "channel-s1-c1" && id !== "channel-s2-c3",
      ),
    );
    // The server result counts only what its chats show.
    expect(after.find(([id]) => id === "server-s1")?.[1]).toBe(801);
  });
});
