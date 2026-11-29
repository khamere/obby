import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import { readyProcessedServers } from "../../src/store/handlers/connection";
import * as storage from "../../src/store/localStorage";
import type { Server, User } from "../../src/types";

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

// Each connection has a user of its own; we carry the same nick on both.
function mockConnections() {
  const users: Record<string, User> = {
    "srv-a": { id: "me-a", username: "Me", isOnline: true },
    "srv-b": { id: "me-b", username: "Me", isOnline: true },
  };
  vi.spyOn(ircClient, "getCurrentUser").mockImplementation((id) =>
    id ? (users[id] ?? null) : null,
  );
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
    mockConnections();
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
    mockConnections();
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

function ownEvents(serverId: string) {
  ircClient.triggerEvent("MODE", {
    serverId,
    sender: "Me",
    target: "Me",
    modestring: "+o",
    modeargs: [],
    mtags: undefined,
  });
  ircClient.triggerEvent("AWAY", {
    serverId,
    username: "Me",
    awayMessage: "elsewhere",
  });
  ircClient.triggerEvent("SETNAME", {
    serverId,
    user: "Me",
    realname: "Other name",
  });
  ircClient.triggerEvent("CHGHOST", {
    serverId,
    username: "Me",
    newUser: "me",
    newHost: "other.host",
  });
}

describe("our user after we switch to another server with the same nick", () => {
  beforeEach(() => {
    vi.spyOn(ircClient, "getNick").mockReturnValue("Me");
    mockConnections();
    storage.metadata.save({});
    seed("srv-b");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    storage.metadata.save({});
  });

  it("takes no modes, away state, real name, host or nick from the newly selected server", () => {
    ownEvents("srv-b");
    ircClient.triggerEvent("NICK", {
      serverId: "srv-b",
      mtags: undefined,
      batchTag: undefined,
      oldNick: "Me",
      newNick: "MeToo",
    });

    const me = useStore.getState().currentUser;
    expect(me?.id).toBe("me-a");
    expect(me?.username).toBe("Me");
    expect(me?.isIrcOp).toBeFalsy();
    expect(me?.isAway).toBeFalsy();
    expect(me?.realname).toBeUndefined();
    expect(me?.hostname).toBeUndefined();
  });

  it("still follows the server it was built from", () => {
    ownEvents("srv-a");

    const me = useStore.getState().currentUser;
    expect(me?.isIrcOp).toBe(true);
    expect(me?.isAway).toBe(true);
    expect(me?.hostname).toBe("other.host");
  });

  it("rebuilds from the selected server's metadata without the other server's modes", () => {
    useStore.setState((state) => ({
      currentUser: state.currentUser && {
        ...state.currentUser,
        modes: "o",
        isIrcOp: true,
        metadata: {
          avatar: { value: "https://a.example/me.png", visibility: "*" },
        },
      },
    }));
    ircClient.triggerEvent("METADATA", {
      serverId: "srv-b",
      target: "Me",
      key: "display-name",
      visibility: "*",
      value: "On B",
    });

    const me = useStore.getState().currentUser;
    expect(me?.id).toBe("me-b");
    expect(me?.isIrcOp).toBeFalsy();
    expect(me?.modes).toBeFalsy();
    expect(me?.metadata?.avatar).toBeUndefined();
    expect(me?.metadata?.["display-name"]?.value).toBe("On B");
  });

  it("takes no metadata from a server that neither built it nor is selected", () => {
    useStore.setState((state) => ({
      ui: { ...state.ui, selectedServerId: "srv-a" },
    }));
    ircClient.triggerEvent("METADATA", {
      serverId: "srv-b",
      target: "Me",
      key: "display-name",
      visibility: "*",
      value: "On B",
    });
    ircClient.triggerEvent("METADATA_KEYVALUE", {
      serverId: "srv-b",
      target: "Me",
      key: "pronouns",
      visibility: "*",
      value: "they",
    });

    const me = useStore.getState().currentUser;
    expect(me?.id).toBe("me-a");
    expect(me?.metadata).toBeUndefined();
  });

  it("takes no away state from the newly selected server's away replies", () => {
    ircClient.triggerEvent("RPL_NOWAWAY", {
      serverId: "srv-b",
      message: "You have been marked as being away",
    });
    expect(useStore.getState().currentUser?.isAway).toBeFalsy();

    ircClient.triggerEvent("RPL_NOWAWAY", {
      serverId: "srv-a",
      message: "You have been marked as being away",
    });
    ircClient.triggerEvent("RPL_UNAWAY", {
      serverId: "srv-b",
      message: "You are no longer marked as being away",
    });
    expect(useStore.getState().currentUser?.isAway).toBe(true);
  });

  it("keeps a key that another server reports as not set", () => {
    useStore.setState((state) => ({
      currentUser: state.currentUser && {
        ...state.currentUser,
        metadata: {
          avatar: { value: "https://a.example/me.png", visibility: "*" },
        },
      },
    }));
    ircClient.triggerEvent("METADATA_KEYNOTSET", {
      serverId: "srv-b",
      target: "Me",
      key: "avatar",
    });

    expect(useStore.getState().currentUser?.metadata?.avatar?.value).toBe(
      "https://a.example/me.png",
    );
  });

  it("takes no saved metadata when another server registers", () => {
    storage.metadata.save({
      "srv-b": {
        Me: { avatar: { value: "https://b.example/me.png", visibility: "*" } },
      },
    });
    useStore.setState((state) => ({
      ui: { ...state.ui, selectedServerId: "srv-a" },
    }));
    readyProcessedServers.delete("srv-b");
    ircClient.triggerEvent("ready", {
      serverId: "srv-b",
      serverName: "srv-b",
      nickname: "Me",
    });

    const me = useStore.getState().currentUser;
    expect(me?.id).toBe("me-a");
    expect(me?.metadata?.avatar).toBeUndefined();
  });

  it("is rebuilt when the server it was built from registers again in the background", () => {
    useStore.setState((state) => ({
      currentUser: {
        id: "me-a",
        username: "Me",
        isOnline: true,
        modes: "o",
        isIrcOp: true,
        isAway: true,
      },
      ui: { ...state.ui, selectedServerId: "srv-b" },
    }));
    readyProcessedServers.delete("srv-a");
    ircClient.triggerEvent("ready", {
      serverId: "srv-a",
      serverName: "srv-a",
      nickname: "Me",
    });

    const me = useStore.getState().currentUser;
    expect(me?.id).toBe("me-a");
    expect(me?.isIrcOp).toBeUndefined();
    expect(me?.isAway).toBeUndefined();
  });

  it("is built from the first server to register while we have none", () => {
    useStore.setState((state) => ({
      currentUser: null,
      ui: { ...state.ui, selectedServerId: "srv-a" },
    }));
    readyProcessedServers.delete("srv-b");
    ircClient.triggerEvent("ready", {
      serverId: "srv-b",
      serverName: "srv-b",
      nickname: "Me",
    });

    expect(useStore.getState().currentUser?.id).toBe("me-b");
  });
});
