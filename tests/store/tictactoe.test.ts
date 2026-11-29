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

  it("ignores an invite from an ignored nick", () => {
    useStore.setState((s) => ({
      globalSettings: { ...s.globalSettings, ignoreList: ["alice!*@*"] },
    }));
    frame("alice", { cmd: "invite" });
    expect(game()).toBeUndefined();
    expect(useStore.getState().tictactoe.open).toBeNull();
    expect(sentPayloads()).toEqual([]);
  });

  it("refuses a move from the peer on our turn", () => {
    putGame(activeGame("me"));
    frame("alice", { cmd: "action", clicked: [1, 1], turn: 1 });
    expect(game()?.board[1][1]).toBe("");
  });

  it("refuses a move whose cell is not a pair of board indices", () => {
    putGame(activeGame("alice"));
    // A throw here would also keep the frame from the TAGMSG listeners after ours.
    for (const clicked of [5, "ab", [0.5, 1], [1], null])
      expect(() =>
        frame("alice", { cmd: "action", clicked, turn: 1 }),
      ).not.toThrow();
    expect(game()?.board.flat()).toEqual(Array(9).fill(""));
    expect(game()?.turn).toBe(1);
  });

  it("ignores an acceptance of an invite we never sent", () => {
    const played = activeGame("alice");
    played.board[0][0] = "X";
    played.turn = 2;
    putGame(played);
    frame("alice", { cmd: "invite_accepted", startPlayer: "alice" });
    expect(game()?.board[0][0]).toBe("X");
    expect(game()?.turn).toBe(2);
  });

  it("starts the game the peer accepted, with a start player who is one of us", () => {
    putGame({ ...makeGame(serverId, "me", "alice"), invitePending: true });
    frame("alice", { cmd: "invite_accepted", startPlayer: "mallory" });
    expect(game()?.active).toBe(false);

    frame("alice", { cmd: "invite_accepted", startPlayer: "ME" });
    expect(game()).toMatchObject({ active: true, startPlayer: "me" });
    expect(game()?.statusMessage).toBe("Your turn!");
  });

  it("starts the game when the peer accepts while our invites crossed", () => {
    putGame({ ...makeGame(serverId, "me", "alice"), invitePending: true });
    frame("alice", { cmd: "invite" });
    frame("alice", { cmd: "invite_accepted", startPlayer: "alice" });
    expect(game()).toMatchObject({
      active: true,
      inviteIncoming: false,
      startPlayer: "alice",
    });
  });

  it("reports an out-of-sync move with a tag the peer can read", () => {
    putGame(activeGame("alice"));
    frame("alice", { cmd: "action", clicked: [0, 0], turn: 5 });
    expect(game()?.gameOver).toBe(true);
    expect(sentPayloads()).toEqual([{ cmd: "error", message: "out of sync" }]);
  });
});
