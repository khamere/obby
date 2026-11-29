import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";

const member = () =>
  useStore
    .getState()
    .servers[0].channels[0].users.find((u) => u.username === "Bob");

describe("the away text in a WHOIS answer", () => {
  beforeEach(() => {
    vi.spyOn(ircClient, "getNick").mockReturnValue("me");
    // A WHO reply after a reload flags Bob as away without any text.
    useStore.setState({
      servers: [
        {
          id: "srv-1",
          name: "TestServer",
          host: "irc.example.com",
          port: 6667,
          channels: [
            {
              id: "chan-1",
              name: "#test",
              serverId: "srv-1",
              isPrivate: false,
              unreadCount: 0,
              isMentioned: false,
              messages: [],
              users: [
                { id: "bob-id", username: "Bob", isOnline: true, isAway: true },
              ],
            },
          ],
          privateChats: [],
          users: [],
          isConnected: true,
          isAway: false,
        },
      ],
    } as Partial<AppState>);
  });

  afterEach(() => vi.restoreAllMocks());

  it("reaches a channel member we have no private chat with", () => {
    ircClient.replayLines("srv-1", [":irc.test 301 me bob :gone fishing"]);

    expect(member()).toMatchObject({
      isAway: true,
      awayMessage: "gone fishing",
    });
  });

  it("leaves our own away state alone when it is about someone else", () => {
    ircClient.replayLines("srv-1", [":irc.test 301 me bob :gone fishing"]);

    expect(useStore.getState().servers[0].isAway).toBe(false);
  });
});
