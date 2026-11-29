import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import type { PrivateChat } from "../../src/types";

// A private chat opens in the background when someone writes to us, so it must
// leave alone what each server remembers as its open channel.
const AWAY = "away-srv";
const VIEWED = "viewed-srv";

const remembered = {
  selectedChannelId: "away-second",
  selectedChannelName: "#second",
  selectedPrivateChatId: null,
};

const peerChat: PrivateChat = {
  id: "peer-chat",
  username: "peer",
  serverId: AWAY,
  unreadCount: 0,
  isMentioned: false,
};

function seed(privateChats: PrivateChat[]) {
  const server = (id: string, channels: string[], chats: PrivateChat[]) => ({
    id,
    name: id,
    host: `${id}.test`,
    port: 6697,
    channels: channels.map((name, at) => ({
      id: `${id}-${at === 0 ? "first" : "second"}`,
      name,
      serverId: id,
      users: [],
      messages: [],
      unreadCount: 0,
      isMentioned: false,
    })),
    privateChats: chats,
    isConnected: true,
    users: [],
  });
  useStore.setState(
    (state) =>
      ({
        servers: [
          server(AWAY, ["#first", "#second"], privateChats),
          server(VIEWED, ["#here"], []),
        ],
        messages: {},
        ui: {
          ...state.ui,
          selectedServerId: VIEWED,
          perServerSelections: {
            [AWAY]: remembered,
            [VIEWED]: {
              selectedChannelId: `${VIEWED}-first`,
              selectedPrivateChatId: null,
            },
          },
        },
      }) as unknown as Partial<AppState>,
  );
}

describe("opening a private chat on a server we are not viewing", () => {
  beforeEach(() => {
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    ircClient.nicks.set(AWAY, "me");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    ircClient.nicks.delete(AWAY);
  });

  test("a new chat keeps the channel that server remembers", () => {
    seed([]);
    useStore.getState().openPrivateChat(AWAY, "peer");

    const state = useStore.getState();
    expect(
      state.servers.find((s) => s.id === AWAY)?.privateChats?.[0]?.username,
    ).toBe("peer");
    expect(state.ui.perServerSelections[AWAY]).toEqual(remembered);
    expect(state.ui.selectedServerId).toBe(VIEWED);
  });

  test("an existing chat keeps the channel that server remembers", () => {
    seed([peerChat]);
    useStore.getState().openPrivateChat(AWAY, "Peer");

    expect(useStore.getState().ui.perServerSelections[AWAY]).toEqual(
      remembered,
    );
  });
});
