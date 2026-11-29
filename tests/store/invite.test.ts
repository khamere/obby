import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import { muteServer, unmuteServer } from "../../src/lib/mutes";
import { playNotificationSound } from "../../src/lib/notificationSounds";
import useStore from "../../src/store";

vi.mock("../../src/lib/notificationSounds", () => ({
  playNotificationSound: vi.fn(),
  shouldPlayNotificationSound: vi.fn(() => false),
}));

const SERVER = "srv-1";

const channel = (name: string) => ({
  id: `id-${name}`,
  name,
  topic: "",
  isPrivate: false,
  serverId: SERVER,
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users: [],
});

function seed(channels: ReturnType<typeof channel>[]) {
  useStore.setState((state) => ({
    servers: [
      {
        id: SERVER,
        name: "Test",
        host: "irc.example.com",
        port: 6697,
        channels,
        privateChats: [],
        users: [],
        isConnected: true,
      } as never,
    ],
    messages: {},
    globalNotifications: [],
    ui: {
      ...state.ui,
      selectedServerId: SERVER,
      perServerSelections: {
        [SERVER]: {
          selectedChannelId: channels[0]?.id ?? null,
          selectedPrivateChatId: null,
        },
      },
    },
  }));
}

const invite = (target: string, channelName: string) =>
  ircClient.triggerEvent("INVITE", {
    serverId: SERVER,
    mtags: undefined,
    inviter: "alice",
    target,
    channel: channelName,
  });

const rowsIn = (chatId: string) =>
  useStore.getState().messages[`${SERVER}-${chatId}`] ?? [];

describe("an invite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(ircClient, "getCurrentUser").mockReturnValue({
      id: "me",
      username: "me",
    } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    unmuteServer(SERVER);
  });

  it("waits in Server Notices when we hold no channel", () => {
    seed([]);
    invite("me", "#secret");

    expect(rowsIn("server-notices")).toEqual([
      expect.objectContaining({ type: "invite", inviteChannel: "#secret" }),
    ]);
  });

  it("goes to Server Notices, not the channel on screen", () => {
    seed([channel("#lobby")]);
    invite("me", "#secret");

    expect(rowsIn("id-#lobby")).toEqual([]);
    expect(rowsIn("server-notices")).toHaveLength(1);
  });

  it("tells the user with a toast and the notification sound", () => {
    seed([channel("#lobby")]);
    invite("Me", "#secret");

    expect(useStore.getState().globalNotifications).toEqual([
      expect.objectContaining({
        message: expect.stringContaining("#secret"),
        target: "#secret",
      }),
    ]);
    expect(playNotificationSound).toHaveBeenCalledTimes(1);
  });

  it("stays quiet on a muted server and still files the invite", () => {
    seed([]);
    muteServer(SERVER, null);
    invite("me", "#secret");

    expect(rowsIn("server-notices")).toHaveLength(1);
    expect(useStore.getState().globalNotifications).toEqual([]);
    expect(playNotificationSound).not.toHaveBeenCalled();
  });

  it("stays quiet for an invite from someone the user ignores", () => {
    seed([]);
    useStore.setState((state) => ({
      globalSettings: { ...state.globalSettings, ignoreList: ["alice!*@*"] },
    }));
    invite("me", "#secret");

    expect(rowsIn("server-notices")).toHaveLength(1);
    expect(useStore.getState().globalNotifications).toEqual([]);
    expect(playNotificationSound).not.toHaveBeenCalled();
    useStore.setState((state) => ({
      globalSettings: { ...state.globalSettings, ignoreList: [] },
    }));
  });

  it("files an invite for someone else in the channel it names, quietly", () => {
    seed([channel("#lobby"), channel("#ops")]);
    invite("bob", "#ops");

    expect(rowsIn("id-#ops")).toEqual([
      expect.objectContaining({ type: "invite", inviteTarget: "bob" }),
    ]);
    expect(rowsIn("id-#lobby")).toEqual([]);
    expect(useStore.getState().globalNotifications).toEqual([]);
    expect(playNotificationSound).not.toHaveBeenCalled();
  });
});
