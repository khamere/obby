import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import {
  isServerMuted,
  isSilenced,
  muteChat,
  muteServer,
  resetMutesForTests,
} from "../../src/lib/mutes";
import useStore from "../../src/store";
import { useChannelFolders } from "../../src/store/channelFolders";
import * as history from "../../src/store/handlers/history";
import { generateDeterministicId } from "../../src/store/helpers";
import * as storage from "../../src/store/localStorage";
import type { MentionEntry } from "../../src/store/mentionLog";
import { appendRawLog, getRawLog } from "../../src/store/rawLog";
import type { Message } from "../../src/types";
import {
  installLocalStorageBacking,
  lsBacking,
} from "../fixtures/localStorageBacking";

const BOUNCER = "bnc";
const NETID = "7";
const NETWORK = generateDeterministicId(BOUNCER, NETID);
// An id that starts with the removed network's id, as a test of the chat keys.
const KEPT = `${NETWORK}-kept`;

const saved = (key: string) => JSON.parse(lsBacking.get(key) ?? "null");

const mention = (serverId: string): MentionEntry => ({
  messageId: `m-${serverId}`,
  serverId,
  channelId: "chan",
  channelName: "#chan",
  sender: "bob",
  content: "alice: hi",
  timestamp: "2026-01-01T00:00:00.000Z",
  seen: false,
});

const reply = (serverId: string) =>
  ({
    id: `r-${serverId}`,
    type: "message",
    content: "hi",
    timestamp: new Date("2026-01-01T00:00:00.000Z"),
    userId: "bob",
    channelId: "chan",
    serverId,
    reactions: [],
    replyMessage: null,
    mentioned: [],
  }) as Message;

const server = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  host: "irc.example",
  port: 6697,
  channels: [],
  privateChats: [],
  users: [],
  isConnected: true,
  connectionState: "connected" as const,
  ...extra,
});

function seed() {
  installLocalStorageBacking();
  const perServer = <T>(value: T) => ({ [NETWORK]: value, [KEPT]: value });
  lsBacking.set(
    "savedServers",
    JSON.stringify([
      { id: BOUNCER, isBouncerControl: true },
      { id: NETWORK, bouncerServerId: BOUNCER, bouncerNetid: NETID },
      { id: KEPT },
    ]),
  );
  storage.channelOrder.save(perServer(["#b", "#a"]));
  storage.pinnedChats.save(perServer([{ username: "bob", order: 1 }]));
  storage.closedChats.save(perServer({ carol: "2026-01-01T00:00:00.000Z" }));
  const folders = perServer([
    { id: "f", name: "Work", channels: ["#a"], collapsed: false },
  ]);
  storage.channelFolders.save(folders);
  useChannelFolders.setState({ folders });
  const selection = {
    selectedChannelId: "chan",
    selectedPrivateChatId: null,
  };
  storage.uiSelections.save({
    selectedServerId: KEPT,
    perServerSelections: perServer(selection),
  });
  useStore.setState((state) => ({
    ...state,
    servers: [
      server(BOUNCER, { isBouncerControl: true }),
      server(NETWORK, { bouncerServerId: BOUNCER, bouncerNetid: NETID }),
      server(KEPT),
    ],
    bouncers: {
      [BOUNCER]: {
        serverId: BOUNCER,
        supported: true,
        notifyEnabled: true,
        listed: true,
        networks: { [NETID]: { netid: NETID, attributes: { name: "Net" } } },
      },
    },
    pendingNetworkDeletes: {},
    channelOrder: perServer(["#b", "#a"]),
    mentionLog: [mention(NETWORK), mention(KEPT)],
    messages: {
      [`${NETWORK}-chan`]: [],
      [`${KEPT}-chan`]: [],
    },
    replyTargets: {
      [`${NETWORK}-chan`]: reply(NETWORK),
      [`${KEPT}-chan`]: reply(KEPT),
    },
    scrollPositions: {
      [`${NETWORK}-chan`]: { scrollTop: 100, visibleCount: 50 },
      [`${KEPT}-chan`]: null,
    },
    whoisData: perServer({}),
    ui: {
      ...state.ui,
      selectedServerId: KEPT,
      perServerSelections: perServer(selection),
      disconnectNetworkConfirmTarget: null,
    },
  }));
}

function expectOnlyKeptLeft() {
  const state = useStore.getState();
  expect(Object.keys(state.channelOrder)).toEqual([KEPT]);
  expect(state.mentionLog.map((m) => m.serverId)).toEqual([KEPT]);
  expect(Object.keys(state.messages)).toEqual([`${KEPT}-chan`]);
  expect(Object.keys(state.replyTargets)).toEqual([`${KEPT}-chan`]);
  expect(Object.keys(state.scrollPositions)).toEqual([`${KEPT}-chan`]);
  expect(Object.keys(state.whoisData)).toEqual([KEPT]);
  expect(Object.keys(state.ui.perServerSelections)).toEqual([KEPT]);
  expect(Object.keys(useChannelFolders.getState().folders)).toEqual([KEPT]);
  for (const key of [
    "channelOrder",
    "pinnedPrivateChats",
    "closedPrivateChats",
    "channelFolders",
  ])
    expect(Object.keys(saved(key))).toEqual([KEPT]);
  expect(Object.keys(saved("uiSelections").perServerSelections)).toEqual([
    KEPT,
  ]);
  expect(saved("mentionLog").map((m: MentionEntry) => m.serverId)).toEqual([
    KEPT,
  ]);
}

describe("removing a server forgets what we kept for it", () => {
  beforeEach(() => {
    vi.spyOn(ircClient, "removeServer").mockImplementation(() => {});
    vi.spyOn(history, "settleSavedHistory").mockResolvedValue();
    seed();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    lsBacking.clear();
    useChannelFolders.setState({ folders: {} });
    useStore.setState((state) => ({
      servers: [],
      bouncers: {},
      channelOrder: {},
      mentionLog: [],
      messages: {},
      replyTargets: {},
      scrollPositions: {},
      whoisData: {},
      ui: { ...state.ui, perServerSelections: {} },
    }));
  });

  test("a removed server takes its order, pins, folders, selections, mentions and messages with it", () => {
    useStore.getState().deleteServer(NETWORK);

    expectOnlyKeptLeft();
  });

  test("a network deleted from another device leaves nothing for the next network with its id", () => {
    ircClient.triggerEvent("BOUNCER_NETWORK", {
      serverId: BOUNCER,
      netid: NETID,
      deleted: true,
      attributes: {},
    });

    expect(useStore.getState().servers.some((s) => s.id === NETWORK)).toBe(
      false,
    );
    expectOnlyKeptLeft();
  });

  test("a removed server's network log lines go with it and a kept server keeps its own", () => {
    appendRawLog(NETWORK, "rx", "PING :a");
    appendRawLog(KEPT, "rx", "PING :b");
    useStore.getState().deleteServer(NETWORK);

    expect(getRawLog(NETWORK)).toBeUndefined();
    expect(getRawLog(KEPT)?.map((e) => e.line)).toEqual(["PING :b"]);
  });

  test("a removed server's mutes leave the next network with its id unmuted", () => {
    resetMutesForTests();
    const channel = { kind: "channel" as const, name: "#a" };
    for (const id of [NETWORK, KEPT]) {
      muteServer(id, null);
      muteChat(id, channel, null);
    }

    useStore.getState().deleteServer(NETWORK);

    expect(isServerMuted(NETWORK)).toBe(false);
    expect(isSilenced(NETWORK, channel, false)).toBe(false);
    expect(isServerMuted(KEPT)).toBe(true);
    const mutes = saved("obby.mutes");
    expect(Object.keys(mutes.servers)).toEqual([KEPT]);
    expect(Object.keys(mutes.chats)).toEqual([`${KEPT}/channel:#a`]);
  });

  test("removing the bouncer takes the bouncer's own state with it", () => {
    useStore.getState().deleteServer(BOUNCER);

    expect(useStore.getState().bouncers).toEqual({});
    expect(Object.keys(useStore.getState().channelOrder)).toEqual([KEPT]);
  });

  test("a removed server's open game lets the next invite open its own", () => {
    useStore.setState({
      tictactoe: { games: {}, open: { serverId: NETWORK, opponent: "bob" } },
    });

    useStore.getState().deleteServer(NETWORK);

    expect(useStore.getState().tictactoe.open).toBeNull();
  });

  test("removing another server keeps the open game", () => {
    const open = { serverId: KEPT, opponent: "bob" };
    useStore.setState({ tictactoe: { games: {}, open } });

    useStore.getState().deleteServer(NETWORK);

    expect(useStore.getState().tictactoe.open).toEqual(open);
  });
});
