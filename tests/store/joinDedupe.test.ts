import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import { readyProcessedServers } from "../../src/store/handlers/connection";
import type { Channel } from "../../src/types";
import {
  installLocalStorageBacking,
  lsBacking,
} from "../fixtures/localStorageBacking";

const SERVER = "dedupe-srv";
let sendRaw: ReturnType<typeof vi.spyOn>;

const clientServers = () =>
  (ircClient as unknown as { servers: Map<string, unknown> }).servers;
const capsDone = () =>
  (ircClient as unknown as { capNegotiationComplete: Map<string, boolean> })
    .capNegotiationComplete;
const sentJoins = () =>
  sendRaw.mock.calls
    .map((call: unknown[]) => call[1] as string)
    .filter((line: string) => line.startsWith("JOIN"));

const channelNamed = (name: string) =>
  useStore
    .getState()
    .servers.find((s) => s.id === SERVER)
    ?.channels.find((c) => c.name.toLowerCase() === name.toLowerCase());

function saveServer(channels: string[]) {
  lsBacking.set(
    "savedServers",
    JSON.stringify([
      { id: SERVER, host: "irc.test", port: 6697, nickname: "me", channels },
    ]),
  );
}

function seed({
  server = {},
  savedChannels = [],
  heldChannels = [],
}: {
  server?: Record<string, unknown>;
  savedChannels?: string[];
  heldChannels?: Channel[];
} = {}) {
  saveServer(savedChannels);
  useStore.setState(
    (state) =>
      ({
        servers: [
          {
            id: SERVER,
            name: "test",
            host: "irc.test",
            port: 6697,
            channels: heldChannels,
            privateChats: [],
            isConnected: true,
            users: [],
            ...server,
          },
        ],
        messages: {},
        activeBatches: {},
        channelOrder: {},
        ui: { ...state.ui, selectedServerId: SERVER, perServerSelections: {} },
      }) as unknown as Partial<AppState>,
  );
  ircClient.nicks.set(SERVER, "me");
  capsDone().set(SERVER, true);
  clientServers().set(SERVER, {
    id: SERVER,
    channels: heldChannels.map((c) => ({ ...c })),
    capabilities: [],
  });
}

// Joins the way the channel list, the channel browser and quick actions do.
function joinAndSelect(name: string) {
  useStore.getState().joinChannel(SERVER, name);
  const channel = channelNamed(name);
  if (channel)
    useStore.getState().selectChannel(channel.id, { navigate: true });
}

// Hands the client the line that ends registration, as every new connection does.
function welcome() {
  readyProcessedServers.delete(SERVER);
  (
    ircClient as unknown as {
      handleMessage: (data: string, serverId: string) => void;
    }
  ).handleMessage(":irc.test 001 me :Welcome\r\n", SERVER);
  (
    ircClient as unknown as { stopWebSocketPing: (serverId: string) => void }
  ).stopWebSocketPing(SERVER);
}

beforeEach(() => {
  installLocalStorageBacking();
  sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  ircClient.nicks.delete(SERVER);
  capsDone().delete(SERVER);
  clientServers().delete(SERVER);
  readyProcessedServers.delete(SERVER);
});

describe("joining a channel from the UI", () => {
  test("sends one JOIN on a direct connection", () => {
    seed();
    joinAndSelect("#new");
    expect(sentJoins()).toEqual(["JOIN #new"]);
  });

  test("sends one JOIN on a bouncer network", () => {
    seed({ server: { bouncerNetid: "1" } });
    joinAndSelect("#new");
    expect(sentJoins()).toEqual(["JOIN #new"]);
  });

  test("selecting the channel again after the server refused it sends JOIN once more", () => {
    seed({ savedChannels: ["#closed"] });
    useStore.getState().joinChannel(SERVER, "#closed");
    ircClient.triggerEvent("JOIN_REFUSED", {
      serverId: SERVER,
      channelName: "#closed",
      isThrottled: false,
      numeric: "473",
    });
    sendRaw.mockClear();
    const channel = channelNamed("#closed");
    if (channel) useStore.getState().selectChannel(channel.id);
    expect(sentJoins()).toEqual(["JOIN #closed"]);
  });
});

describe("restoring the open channel at connect", () => {
  test("sends one JOIN for a saved channel restored by name", () => {
    seed({ savedChannels: ["#saved"] });
    useStore.setState((state) => ({
      ui: {
        ...state.ui,
        perServerSelections: {
          [SERVER]: {
            selectedChannelId: "stale",
            selectedChannelName: "#saved",
            selectedPrivateChatId: null,
          },
        },
      },
    }));
    welcome();
    expect(sentJoins()).toEqual(["JOIN #saved"]);
  });

  test("sends one JOIN per channel on a reconnect", () => {
    const held: Channel = {
      id: "held",
      name: "#saved",
      isPrivate: false,
      serverId: SERVER,
      unreadCount: 0,
      isMentioned: false,
      messages: [],
      users: [],
    };
    seed({ savedChannels: ["#saved"], heldChannels: [held] });
    welcome();
    expect(sentJoins()).toEqual(["JOIN #saved"]);
  });
});
