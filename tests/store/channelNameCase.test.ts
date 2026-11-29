import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import * as storage from "../../src/store/localStorage";
import type { Channel } from "../../src/types";
import { installLocalStorageBacking } from "../fixtures/localStorageBacking";

// The user joined "#chan" while the server names the channel "#Chan", so
// every line about it arrives under the server's spelling.
const SERVER = "case-srv";
const TYPED = "#chan";
const SERVER_NAME = "#Chan";

const clientServers = () =>
  (ircClient as unknown as { servers: Map<string, unknown> }).servers;

function heldChannel(users: string[] = []): Channel {
  return {
    id: "chan-id",
    name: TYPED,
    topic: "",
    isPrivate: false,
    serverId: SERVER,
    unreadCount: 0,
    isMentioned: false,
    messages: [],
    users: users.map((username) => ({
      id: username,
      username,
      isOnline: true,
    })),
  } as Channel;
}

function seed(users: string[] = []) {
  const channel = heldChannel(users);
  useStore.setState(
    (state) =>
      ({
        servers: [
          {
            id: SERVER,
            name: "test",
            host: "irc.test",
            port: 6697,
            channels: [channel],
            privateChats: [],
            isConnected: true,
            users: [],
          },
        ],
        messages: {},
        activeBatches: {},
        channelOrder: { [SERVER]: [TYPED] },
        typingUsers: {},
        typingTimers: {},
        globalSettings: {
          ...state.globalSettings,
          showEvents: true,
          showJoinsParts: true,
          showKicks: true,
        },
        ui: { ...state.ui, selectedServerId: SERVER, perServerSelections: {} },
      }) as unknown as Partial<AppState>,
  );
  ircClient.nicks.set(SERVER, "me");
  clientServers().set(SERVER, {
    id: SERVER,
    channels: [{ ...channel }],
    capabilities: [],
  });
}

function receive(line: string) {
  (
    ircClient as unknown as {
      handleMessage: (data: string, serverId: string) => void;
    }
  ).handleMessage(`${line}\r\n`, SERVER);
}

const channel = () =>
  useStore.getState().servers.find((s) => s.id === SERVER)?.channels[0];

beforeEach(() => {
  installLocalStorageBacking();
  vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  ircClient.nicks.delete(SERVER);
  clientServers().delete(SERVER);
});

describe("ban, invite and exception lists", () => {
  test("list entries for the channel under the server's spelling are kept", () => {
    seed();
    receive(`:irc.test 367 me ${SERVER_NAME} bad!*@* op!u@h 1795968138`);
    receive(`:irc.test 346 me ${SERVER_NAME} friend!*@* op!u@h 1795968138`);
    receive(`:irc.test 348 me ${SERVER_NAME} good!*@* op!u@h 1795968138`);
    expect(channel()?.bans?.map((b) => b.mask)).toEqual(["bad!*@*"]);
    expect(channel()?.invites?.map((i) => i.mask)).toEqual(["friend!*@*"]);
    expect(channel()?.exceptions?.map((e) => e.mask)).toEqual(["good!*@*"]);
  });
});

describe("metadata", () => {
  test("a pushed value reaches the channel and member under the server's spelling", () => {
    seed(["friend"]);
    receive(`:irc.test METADATA ${SERVER_NAME} display-name * :Case Room`);
    receive(":irc.test METADATA Friend display-name * :Friendly");
    expect(channel()?.metadata?.["display-name"]?.value).toBe("Case Room");
    expect(channel()?.users[0].metadata?.["display-name"]?.value).toBe(
      "Friendly",
    );
  });

  test("an answered value reaches the channel and member under the server's spelling", () => {
    seed(["friend"]);
    receive(`:irc.test 761 me ${SERVER_NAME} avatar * :https://img.test/a.png`);
    receive(":irc.test 761 me Friend avatar * :https://img.test/f.png");
    expect(channel()?.metadata?.avatar?.value).toBe("https://img.test/a.png");
    expect(channel()?.users[0].metadata?.avatar?.value).toBe(
      "https://img.test/f.png",
    );
    receive(`:irc.test 766 me ${SERVER_NAME} avatar :Key is not set`);
    receive(":irc.test 766 me Friend avatar :Key is not set");
    expect(channel()?.metadata?.avatar).toBeUndefined();
    expect(channel()?.users[0].metadata?.avatar).toBeUndefined();
  });

  // The value was saved while the member was "friend", and the removal names the member "Friend" after a nick change.
  test.each([
    ["an unset reply", ":irc.test 766 me Friend avatar :Key is not set"],
    ["a pushed removal", ":irc.test METADATA Friend avatar *"],
  ])(
    "a value removed under another spelling stays removed after a rejoin (%s)",
    (_, removal) => {
      seed();
      storage.metadata.save({});
      receive(":irc.test METADATA friend avatar * :https://img.test/f.png");
      receive(removal);
      receive(`:Friend!u@h JOIN ${SERVER_NAME}`);
      const member = channel()?.users.find((u) => u.username === "Friend");
      expect(member).toBeDefined();
      expect(member?.metadata?.avatar).toBeUndefined();
    },
  );

  // The member was "friend" when the first values were saved and is "Friend" when the avatar changes.
  test.each([
    ["a pushed value", ":irc.test METADATA Friend avatar * :new.png"],
    ["an answered value", ":irc.test 761 me Friend avatar * :new.png"],
  ])(
    "a value changed under another spelling survives a rejoin (%s)",
    (_, change) => {
      seed();
      storage.metadata.save({});
      receive(":irc.test METADATA friend avatar * :old.png");
      receive(":irc.test METADATA friend display-name * :Friendly");
      receive(change);
      receive(`:Friend!u@h JOIN ${SERVER_NAME}`);
      const member = channel()?.users.find((u) => u.username === "Friend");
      expect(member?.metadata?.avatar?.value).toBe("new.png");
      expect(member?.metadata?.["display-name"]?.value).toBe("Friendly");
      expect(Object.keys(storage.metadata.load()[SERVER])).toEqual(["Friend"]);
    },
  );
});

const KEY = `${SERVER}-chan-id`;
const typingNames = () =>
  (useStore.getState().typingUsers[KEY] ?? []).map((u) => u.username);
const eventLines = () =>
  (useStore.getState().messages[KEY] ?? []).map((m) => `${m.type} ${m.userId}`);

function typing(nick: string) {
  receive(`@+typing=active :${nick}!u@h TAGMSG ${SERVER_NAME}`);
}

describe("members leaving", () => {
  test("a part under the server's spelling shows the left line and ends the typing", () => {
    seed(["friend"]);
    typing("friend");
    expect(typingNames()).toEqual(["friend"]);
    receive(`:friend!u@h PART ${SERVER_NAME} :bye`);
    expect(eventLines()).toContain("part friend");
    expect(typingNames()).toEqual([]);
  });
});

describe("members kicked", () => {
  test("a kick under the server's spelling ends the typing", () => {
    seed(["friend", "op"]);
    typing("friend");
    receive(`:op!u@h KICK ${SERVER_NAME} friend :out`);
    expect(eventLines()).toContain("kick friend");
    expect(typingNames()).toEqual([]);
  });
});

describe("joining a channel we are in under other letter case", () => {
  test("keeps one channel and one order entry", () => {
    seed();
    useStore.getState().joinChannel(SERVER, "#CHAN");
    const held = (
      clientServers().get(SERVER) as { channels: Channel[] }
    ).channels.map((c) => c.name);
    expect(held).toEqual([TYPED]);
    expect(useStore.getState().channelOrder[SERVER]).toEqual([TYPED]);
    expect(
      useStore.getState().servers.find((s) => s.id === SERVER)?.channels,
    ).toHaveLength(1);
  });

  test("keeps one order entry when the order holds the server's spelling", () => {
    seed();
    useStore.setState({ channelOrder: { [SERVER]: [SERVER_NAME] } });
    useStore.getState().joinChannel(SERVER, "#CHAN");
    expect(useStore.getState().channelOrder[SERVER]).toEqual([SERVER_NAME]);
  });
});

describe("pinned private chats", () => {
  // The chat was pinned as "friend" and then took the server's spelling "Friend" from a nick change or a WHO reply.
  function seedPinned() {
    seed();
    useStore.setState((state) => ({
      servers: state.servers.map((s) =>
        s.id === SERVER
          ? {
              ...s,
              privateChats: [
                {
                  id: "pm-id",
                  username: "Friend",
                  serverId: SERVER,
                  unreadCount: 0,
                  isMentioned: false,
                  isPinned: true,
                  order: 1,
                },
              ],
            }
          : s,
      ),
    }));
    storage.pinnedChats.save({ [SERVER]: [{ username: "friend", order: 1 }] });
  }

  test("unpinning drops the saved pin", () => {
    seedPinned();
    useStore.getState().unpinPrivateChat(SERVER, "pm-id");
    expect(storage.pinnedChats.load()[SERVER]).toEqual([]);
  });

  test("closing the chat drops the saved pin", () => {
    seedPinned();
    useStore.getState().deletePrivateChat(SERVER, "pm-id");
    expect(storage.pinnedChats.load()[SERVER]).toEqual([]);
  });

  test("reordering saves the new place", () => {
    seedPinned();
    useStore.getState().reorderPrivateChats(SERVER, ["pm-id"]);
    expect(storage.pinnedChats.load()[SERVER]).toEqual([
      { username: "friend", order: 0 },
    ]);
  });
});
