import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  getEventRunSummary,
  groupConsecutiveEvents,
} from "../../src/lib/eventGrouping";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";

// Rows a show switch hides are never stored, so a run neither counts nor names them.
let serverId = "";
let counter = 0;

function seed(settings: Record<string, boolean>) {
  serverId = `runs-srv-${++counter}`;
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
            users: [{ id: "u1", username: "me", isOnline: true, status: "" }],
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
      showJoinsParts: true,
      showQuits: true,
      showModeChanges: true,
      ...settings,
    },
  } as unknown as Partial<AppState>);
  ircClient.nicks.set(serverId, "me");
}

function handle(line: string) {
  (
    ircClient as unknown as {
      handleMessage(data: string, serverId: string): void;
    }
  ).handleMessage(`${line}\r\n`, serverId);
}

function groups() {
  const rows =
    useStore.getState().messages[`${serverId}-${serverId}-chan`] ?? [];
  return groupConsecutiveEvents(rows.slice(1), {
    earlier: rows.slice(0, 1),
    keptNicks: new Set(["me"]),
  });
}

describe("runs and the show switches", () => {
  beforeEach(() => vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {}));
  afterEach(() => {
    vi.restoreAllMocks();
    ircClient.nicks.delete(serverId);
  });

  const deliver = () => {
    handle(":someone!u@h PRIVMSG #help :hi");
    handle(":alice!u@h JOIN #help");
    handle(":ChanServ!s@services MODE #help +v alice");
    handle(":bob!u@h JOIN #help");
    handle(":zed!u@h QUIT :gone");
    handle(":carol!u@h JOIN #help");
  };

  test("with every switch on, the line names the mode change and the quit", () => {
    seed({});
    handle(":zed!u@h JOIN #help");
    deliver();
    const [run] = groups().filter((g) => g.type === "eventRun");
    expect(getEventRunSummary(run.runParts ?? [])).toBe(
      "alice, bob, and carol joined · ChanServ gave +v to alice · zed quit",
    );
  });

  test("hidden mode changes are left out of the line", () => {
    seed({ showModeChanges: false });
    handle(":zed!u@h JOIN #help");
    deliver();
    const [run] = groups().filter((g) => g.type === "eventRun");
    expect(run.messages).toHaveLength(4);
    expect(getEventRunSummary(run.runParts ?? [])).toBe(
      "alice, bob, and carol joined · zed quit",
    );
  });

  test("hidden rows do not count toward the three a line needs", () => {
    seed({ showModeChanges: false, showQuits: false });
    handle(":zed!u@h JOIN #help");
    handle(":someone!u@h PRIVMSG #help :hi");
    handle(":alice!u@h JOIN #help");
    handle(":ChanServ!s@services MODE #help +v alice");
    handle(":zed!u@h QUIT :gone");
    handle(":bob!u@h JOIN #help");
    expect(groups().map((g) => `${g.type}:${g.messages[0].type}`)).toEqual([
      "message:message",
      "message:join",
      "message:join",
    ]);
  });
});
