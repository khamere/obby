import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type GameSnapshot,
  makeGame,
  TTT_TAG,
} from "../../src/lib/games/tictactoe";
import ircClient from "../../src/lib/ircClient";
import { parseMessageTags } from "../../src/lib/ircUtils";
import useStore from "../../src/store";

const serverId = "ttt-srv";

function frame(sender: string, payload: unknown) {
  ircClient.triggerEvent("TAGMSG", {
    serverId,
    mtags: {
      [TTT_TAG]:
        typeof payload === "string" ? payload : JSON.stringify(payload),
    },
    sender,
    channelName: "me",
    timestamp: new Date(),
  });
}

// What the peer reads from each TAGMSG we sent: the tag value after IRCv3 unescaping.
function sentPayloads(): unknown[] {
  return vi
    .mocked(ircClient.sendRaw)
    .mock.calls.filter(([id]) => id === serverId)
    .map(([, line]) => {
      const tags = line.slice(0, line.indexOf(" "));
      return JSON.parse(parseMessageTags(tags)[TTT_TAG]);
    });
}

const game = (opponent = "alice") =>
  useStore.getState().tictactoe.games[serverId]?.[opponent];

function putGame(g: GameSnapshot) {
  useStore.setState((s) => ({
    tictactoe: {
      ...s.tictactoe,
      games: { [serverId]: { [g.remotePlayer.toLowerCase()]: g } },
    },
  }));
}

function activeGame(startPlayer: string): GameSnapshot {
  return {
    ...makeGame(serverId, "me", "alice"),
    active: true,
    startPlayer,
  };
}

describe("tic-tac-toe frames from the peer", () => {
  beforeEach(() => {
    ircClient.nicks.set(serverId, "me");
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    useStore.setState((s) => ({
      tictactoe: { ...s.tictactoe, games: {}, open: null },
      activeBatches: {},
      globalSettings: { ...s.globalSettings, ignoreList: [] },
    }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    ircClient.nicks.delete(serverId);
  });

  it("acknowledges an invite with a tag the peer can read", () => {
    frame("alice", { cmd: "invite" });
    expect(sentPayloads()).toEqual([{ cmd: "invite_received" }]);
  });

  it("reports an out-of-sync move with a tag the peer can read", () => {
    putGame(activeGame("alice"));
    frame("alice", { cmd: "action", clicked: [0, 0], turn: 5 });
    expect(game()?.gameOver).toBe(true);
    expect(sentPayloads()).toEqual([{ cmd: "error", message: "out of sync" }]);
  });
});
