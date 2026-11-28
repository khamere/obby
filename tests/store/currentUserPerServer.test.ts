import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import type { Server } from "../../src/types";

function server(id: string): Server {
  return {
    id,
    name: id,
    host: `${id}.example.com`,
    port: 6697,
    channels: [
      {
        id: `${id}-chan`,
        name: "#test",
        serverId: id,
        isPrivate: false,
        unreadCount: 0,
        isMentioned: false,
        messages: [],
        users: [],
      },
    ],
    privateChats: [],
    users: [],
    isConnected: true,
  } as Server;
}

function seed(selectedServerId: string) {
  const state = useStore.getState();
  useStore.setState({
    servers: [server("srv-a"), server("srv-b")],
    currentUser: { id: "me-a", username: "Me", isOnline: true, modes: "" },
    ui: { ...state.ui, selectedServerId },
  } as Partial<AppState>);
}

describe("our own user modes", () => {
  beforeEach(() => {
    vi.spyOn(ircClient, "getNick").mockReturnValue("Me");
    seed("srv-a");
  });

  afterEach(() => vi.restoreAllMocks());

  it("keeps channel operator status out of our user modes", () => {
    ircClient.triggerEvent("NAMES", {
      serverId: "srv-a",
      channelName: "#test",
      users: [{ id: "x", username: "Me", status: "@", isOnline: true }],
    });
    ircClient.triggerEvent("MODE", {
      serverId: "srv-a",
      sender: "Me",
      target: "Me",
      modestring: "+r",
      modeargs: [],
      mtags: undefined,
    });

    const me = useStore.getState().currentUser;
    expect(me?.modes).toBe("r");
    expect(me?.isIrcOp).toBe(false);
  });
});
