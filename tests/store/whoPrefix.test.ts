import { afterEach, beforeEach, describe, expect, test } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import { _resetWhoReplyBatcher } from "../../src/store/whoReplyBatcher";

const serverId = "who-prefix-srv";
const PREFIX = "(Yqaohv)!~&@%+";

function receive(...lines: string[]) {
  (
    ircClient as unknown as {
      handleMessage: (data: string, serverId: string) => void;
    }
  ).handleMessage(lines.map((line) => `${line}\r\n`).join(""), serverId);
}

function statusOf(nick: string): string | undefined {
  return useStore
    .getState()
    .servers.find((s) => s.id === serverId)
    ?.channels[0].users.find((u) => u.username === nick)?.status;
}

describe("a WHO reply on a server with a custom member rank", () => {
  beforeEach(() => {
    _resetWhoReplyBatcher();
    ircClient.isupportValues.set(serverId, new Map([["PREFIX", PREFIX]]));
    useStore.setState({
      servers: [
        {
          id: serverId,
          name: "test",
          host: "irc.test",
          port: 6697,
          prefix: PREFIX,
          channels: [
            {
              id: "who-prefix-chan",
              name: "#chan",
              isPrivate: false,
              serverId,
              unreadCount: 0,
              isMentioned: false,
              messages: [],
              users: [
                { id: "alice", username: "alice", isOnline: true, status: "" },
                { id: "bob", username: "bob", isOnline: true, status: "" },
              ],
            },
          ],
          privateChats: [],
          isConnected: true,
          connectionState: "connected",
          users: [],
        },
      ],
    } as unknown as Partial<AppState>);
  });

  afterEach(() => {
    _resetWhoReplyBatcher();
    ircClient.isupportValues.delete(serverId);
  });

  test("keeps the rank symbol the server's PREFIX names", () => {
    receive(
      ":irc.test 352 me #chan u h irc.test alice H!@ :0 alice",
      ":irc.test 354 me #chan u h bob H*! 0 0 :bob",
      ":irc.test 315 me #chan :End of WHO list",
    );
    expect(statusOf("alice")).toBe("!@");
    expect(statusOf("bob")).toBe("!");
  });
});
