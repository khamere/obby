import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import { readyProcessedServers } from "../../src/store/handlers/connection";
import { generateDeterministicId } from "../../src/store/helpers";
import * as storage from "../../src/store/localStorage";
import type { PrivateChat } from "../../src/types";
import {
  installLocalStorageBacking,
  lsBacking,
} from "../fixtures/localStorageBacking";

// We save the open private chat and the pinned ones by the peer's nick. When
// the peer changes nick, the next page load must reopen the chat under the
// nick the peer has now, where its draft waits.
const serverId = "nick-reload-srv";
const host = "irc.example.org";
const daveId = generateDeterministicId(serverId, "dave");

const daveChat: PrivateChat = {
  id: daveId,
  username: "dave",
  serverId,
  unreadCount: 0,
  isMentioned: false,
  isPinned: true,
  order: 0,
};

function seed(privateChats: PrivateChat[]) {
  ircClient.nicks.set(serverId, "me");
  useStore.setState(
    (state) =>
      ({
        servers: [
          {
            id: serverId,
            name: "Example",
            host,
            port: 6697,
            channels: [],
            privateChats,
            users: [],
            isConnected: true,
          },
        ],
        messages: {},
        activeBatches: {},
        ui: {
          ...state.ui,
          selectedServerId: serverId,
          perServerSelections: {},
        },
      }) as Partial<AppState>,
  );
}

function feed(line: string) {
  (
    ircClient as unknown as {
      handleMessage(data: string, serverId: string): void;
    }
  ).handleMessage(`${line}\r\n`, serverId);
}

describe("a private chat whose peer changed nick", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installLocalStorageBacking();
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    lsBacking.set(
      "savedServers",
      JSON.stringify([
        { id: serverId, host, port: 6697, nickname: "me", channels: [] },
      ]),
    );
    storage.pinnedChats.save({
      [serverId]: [{ username: "dave", order: 0 }],
    });
    seed([daveChat]);
    useStore.getState().selectPrivateChat(daveId);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    readyProcessedServers.delete(serverId);
  });

  test("the open chat is saved under the peer's new nick", () => {
    feed(":dave!u@host.example NICK erin");

    expect(useStore.getState().ui.perServerSelections[serverId]).toMatchObject({
      selectedPrivateChatId: daveId,
      selectedPrivateChatUsername: "erin",
    });
    const saved = storage.uiSelections.load();
    expect(saved.perServerSelections[serverId]).toMatchObject({
      selectedPrivateChatUsername: "erin",
    });
    expect(saved.lastSelection?.privateChatUsername).toBe("erin");
  });

  test("the pin follows the peer's new nick", () => {
    feed(":dave!u@host.example NICK erin");
    expect(storage.pinnedChats.load()[serverId]).toEqual([
      { username: "erin", order: 0 },
    ]);
  });

  test("a nick change of someone we have no chat with leaves the saved chat alone", () => {
    feed(":frank!u@host.example NICK gina");
    expect(
      storage.uiSelections.load().perServerSelections[serverId],
    ).toMatchObject({ selectedPrivateChatUsername: "dave" });
    expect(storage.pinnedChats.load()[serverId]).toEqual([
      { username: "dave", order: 0 },
    ]);
  });

  test("the next page load reopens and selects the chat under the new nick", () => {
    feed(":dave!u@host.example NICK erin");
    storage.pinnedChats.save({});

    // A fresh page: the saved selection is read back, and no chat exists yet.
    seed([]);
    useStore.setState((state) => ({
      ui: {
        ...state.ui,
        perServerSelections: storage.uiSelections.load().perServerSelections,
      },
    }));
    ircClient.triggerEvent("ready", {
      serverId,
      serverName: host,
      nickname: "me",
    });

    const state = useStore.getState();
    const chats = state.servers[0].privateChats ?? [];
    const selectedId =
      state.ui.perServerSelections[serverId]?.selectedPrivateChatId;
    expect(chats.map((pc) => pc.username)).toEqual(["erin"]);
    expect(chats.find((pc) => pc.id === selectedId)?.username).toBe("erin");
  });

  test("a network loaded in the background selects the pinned chat under the new nick when the user switches to it", () => {
    feed(":dave!u@host.example NICK erin");

    // A fresh page with another network in front.
    seed([]);
    useStore.setState((state) => ({
      ui: {
        ...state.ui,
        selectedServerId: "other-srv",
        perServerSelections: storage.uiSelections.load().perServerSelections,
      },
    }));
    ircClient.triggerEvent("ready", {
      serverId,
      serverName: host,
      nickname: "me",
    });
    // Someone else takes the old nick and writes to us.
    feed(":dave!u@other.example PRIVMSG me :hi");
    useStore.getState().selectServer(serverId);

    const state = useStore.getState();
    const selectedId =
      state.ui.perServerSelections[serverId]?.selectedPrivateChatId;
    expect(
      state.servers[0].privateChats?.find((pc) => pc.id === selectedId)
        ?.username,
    ).toBe("erin");
  });
});
