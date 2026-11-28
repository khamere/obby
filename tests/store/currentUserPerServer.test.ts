import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import { readyProcessedServers } from "../../src/store/handlers/connection";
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

describe("events from a server other than the selected one", () => {
  beforeEach(() => {
    vi.spyOn(ircClient, "getNick").mockReturnValue("Me");
    seed("srv-a");
  });

  afterEach(() => vi.restoreAllMocks());

  it("keep our user when that server registers", () => {
    vi.spyOn(ircClient, "getCurrentUser").mockImplementation((id) =>
      id === "srv-b" ? { id: "me-b", username: "MeOnB", isOnline: true } : null,
    );
    ircClient.triggerEvent("ready", {
      serverId: "srv-b",
      serverName: "srv-b",
      nickname: "MeOnB",
    });

    expect(useStore.getState().currentUser?.username).toBe("Me");
  });

  it("give the selected server's registration none of another server's profile", () => {
    readyProcessedServers.delete("srv-b");
    useStore.setState((state) => ({
      currentUser: {
        id: "me-a",
        username: "Me",
        isOnline: true,
        metadata: {
          avatar: { value: "https://a.example/me.png", visibility: "*" },
        },
      },
      ui: { ...state.ui, selectedServerId: "srv-b" },
    }));
    vi.spyOn(ircClient, "getCurrentUser").mockImplementation((id) =>
      id === "srv-b" ? { id: "me-b", username: "Me", isOnline: true } : null,
    );
    ircClient.triggerEvent("ready", {
      serverId: "srv-b",
      serverName: "srv-b",
      nickname: "Me",
    });

    const me = useStore.getState().currentUser;
    expect(me?.id).toBe("me-b");
    expect(me?.metadata?.avatar).toBeUndefined();
  });

  it("leave our modes, away state, real name and host alone", () => {
    ircClient.triggerEvent("MODE", {
      serverId: "srv-b",
      sender: "Me",
      target: "Me",
      modestring: "+o",
      modeargs: [],
      mtags: undefined,
    });
    ircClient.triggerEvent("AWAY", {
      serverId: "srv-b",
      username: "Me",
      awayMessage: "elsewhere",
    });
    ircClient.triggerEvent("SETNAME", {
      serverId: "srv-b",
      user: "Me",
      realname: "Other name",
    });
    ircClient.triggerEvent("CHGHOST", {
      serverId: "srv-b",
      username: "Me",
      newUser: "me",
      newHost: "other.host",
    });

    const me = useStore.getState().currentUser;
    expect(me?.isIrcOp).toBeFalsy();
    expect(me?.isAway).toBeFalsy();
    expect(me?.realname).toBeUndefined();
    expect(me?.hostname).toBeUndefined();
  });

  it("still update our user when they come from the selected server", () => {
    ircClient.triggerEvent("MODE", {
      serverId: "srv-a",
      sender: "Me",
      target: "Me",
      modestring: "+o",
      modeargs: [],
      mtags: undefined,
    });
    ircClient.triggerEvent("AWAY", {
      serverId: "srv-a",
      username: "Me",
      awayMessage: "brb",
    });
    ircClient.triggerEvent("SETNAME", {
      serverId: "srv-a",
      user: "Me",
      realname: "New name",
    });
    ircClient.triggerEvent("CHGHOST", {
      serverId: "srv-a",
      username: "Me",
      newUser: "me",
      newHost: "new.host",
    });

    const me = useStore.getState().currentUser;
    expect(me?.isIrcOp).toBe(true);
    expect(me?.isAway).toBe(true);
    expect(me?.realname).toBe("New name");
    expect(me?.hostname).toBe("new.host");
  });
});
