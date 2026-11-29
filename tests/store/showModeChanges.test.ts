import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";

let serverId = "";
let counter = 0;

function seed(settings: Record<string, boolean>) {
  serverId = `modes-srv-${++counter}`;
  useStore.setState({
    servers: [
      {
        id: serverId,
        name: "test",
        host: "irc.test",
        port: 6697,
        prefix: "(ov)@+",
        channels: [
          {
            id: `${serverId}-chan`,
            name: "#help",
            isPrivate: false,
            serverId,
            unreadCount: 0,
            isMentioned: false,
            messages: [],
            users: [
              { id: "u1", username: "me", isOnline: true, status: "" },
              { id: "u2", username: "alice", isOnline: true, status: "" },
            ],
          },
        ],
        privateChats: [],
        isConnected: true,
        users: [],
      },
    ],
    messages: {},
    activeBatches: {},
    globalSettings: {
      ...useStore.getState().globalSettings,
      showEvents: true,
      ...settings,
    },
  } as unknown as Partial<AppState>);
  ircClient.nicks.set(serverId, "me");
}

function modeLines() {
  return (
    useStore.getState().messages[`${serverId}-${serverId}-chan`] ?? []
  ).filter((m) => m.type === "mode");
}

function handle(line: string) {
  (
    ircClient as unknown as {
      handleMessage(data: string, serverId: string): void;
    }
  ).handleMessage(`${line}\r\n`, serverId);
}

function alice() {
  return useStore
    .getState()
    .servers[0].channels[0].users.find((u) => u.username === "alice");
}

describe("Show mode changes", () => {
  beforeEach(() => vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {}));
  afterEach(() => {
    vi.restoreAllMocks();
    ircClient.nicks.delete(serverId);
  });

  test("is on by default", () => {
    seed({});
    expect(useStore.getState().globalSettings.showModeChanges).toBe(true);
    handle(":ChanServ!s@services MODE #help +o alice");
    expect(modeLines().map((m) => m.content)).toEqual(["sets mode: +o alice"]);
  });

  test("when off, shows no mode line from a service, from us or from anyone", () => {
    seed({ showModeChanges: false });
    handle(":ChanServ!s@services MODE #help +o alice");
    handle(":me!u@host MODE #help +v alice");
    handle(":alice!u@host MODE #help +m");
    expect(modeLines()).toEqual([]);
  });

  test("when off, still applies the change to the member list", () => {
    seed({ showModeChanges: false });
    handle(":ChanServ!s@services MODE #help +o alice");
    expect(alice()?.status).toContain("@");
  });

  test("shows no mode line when all events are hidden", () => {
    seed({ showEvents: false });
    handle(":ChanServ!s@services MODE #help +o alice");
    expect(modeLines()).toEqual([]);
  });
});
