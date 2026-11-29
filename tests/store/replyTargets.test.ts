import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore, { type AppState } from "../../src/store";
import type { Message, Server } from "../../src/types";
import { installLocalStorageBacking } from "../fixtures/localStorageBacking";

const serverId = "s1";

const message = (id: string, channelId: string) =>
  ({
    id,
    msgid: id,
    type: "message",
    content: "hello",
    timestamp: new Date("2026-01-01T12:00:00Z"),
    userId: "bob",
    channelId,
    serverId,
    reactions: [],
    replyMessage: null,
    mentioned: [],
  }) as Message;

const replies = () => Object.keys(useStore.getState().replyTargets);

describe("the reply each chat's composer holds", () => {
  beforeEach(() => {
    installLocalStorageBacking();
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    useStore.setState({
      servers: [
        {
          id: serverId,
          name: "Example",
          host: "irc.example.org",
          port: 6697,
          isConnected: true,
          users: [],
          channels: [{ id: "c1", name: "#chan", users: [] }],
          privateChats: [{ id: "p1", username: "Bob", serverId }],
        } as unknown as Server,
      ],
      replyTargets: {
        [`${serverId}-c1`]: message("m1", "c1"),
        [`${serverId}-p1`]: message("m2", "p1"),
      },
    } as Partial<AppState>);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useStore.setState({ servers: [], replyTargets: {} } as Partial<AppState>);
  });

  it("keeps one reply per chat and drops it when it is cleared", () => {
    const next = message("m3", "c1");
    useStore.getState().setReplyTarget(`${serverId}-c1`, next);
    expect(useStore.getState().replyTargets[`${serverId}-c1`]).toBe(next);
    expect(replies()).toEqual([`${serverId}-p1`, `${serverId}-c1`]);

    useStore.getState().setReplyTarget(`${serverId}-c1`, null);
    expect(replies()).toEqual([`${serverId}-p1`]);
  });

  it("drops the reply of a channel the user left", () => {
    useStore.getState().forgetChannel(serverId, "#Chan");
    expect(replies()).toEqual([`${serverId}-p1`]);
  });

  it("drops the reply of a private chat the user closed", () => {
    useStore.getState().deletePrivateChat(serverId, "p1");
    expect(replies()).toEqual([`${serverId}-c1`]);
  });
});
