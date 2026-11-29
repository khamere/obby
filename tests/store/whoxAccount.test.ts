import { beforeEach, describe, expect, it } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore from "../../src/store";

const serverId = "s1";
const alice = () =>
  useStore
    .getState()
    .servers[0].channels[0].users.find((u) => u.username === "alice");

describe("the account in a channel WHOX reply", () => {
  beforeEach(() => {
    useStore.setState({
      servers: [
        {
          id: serverId,
          name: "Test",
          host: "irc.test",
          port: 6667,
          channels: [
            {
              id: "c1",
              name: "#chan",
              topic: "",
              isPrivate: false,
              serverId,
              unreadCount: 0,
              isMentioned: false,
              messages: [],
              users: [
                {
                  id: "u-alice",
                  username: "alice",
                  account: "alice",
                  isOnline: true,
                  metadata: {},
                },
              ],
            },
          ],
          users: [],
          privateChats: [],
          isConnected: true,
          connectionState: "connected",
        },
      ],
    } as never);
  });

  it("keeps the account when the reply has no account field", () => {
    ircClient.replayLines(serverId, [
      ":irc.test 354 me #chan al host.example alice H",
      ":irc.test 315 me #chan :End of WHO list",
    ]);

    expect(alice()?.hostname).toBe("host.example");
    expect(alice()?.account).toBe("alice");
  });

  it("clears the account when the reply says 0", () => {
    ircClient.replayLines(serverId, [
      ":irc.test 354 me #chan al host.example alice H 0",
      ":irc.test 315 me #chan :End of WHO list",
    ]);

    expect(alice()?.account).toBeUndefined();
  });
});
