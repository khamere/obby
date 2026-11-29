import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";

// A bouncer with draft/event-playback replays KICK and TOPIC through
// chathistory on every reconnect. They must show at the server's time, once,
// and a replayed KICK must not remove anyone from the live member list.
let serverId = "";
let counter = 0;
const HIST_TIME = "2026-10-20T07:21:00.000Z";

function seed() {
  serverId = `replay-srv-${++counter}`;
  useStore.setState({
    servers: [
      {
        id: serverId,
        name: "test",
        host: "irc.test",
        port: 6697,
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
              { id: "u1", username: "brindle", isOnline: true, status: "" },
              { id: "u2", username: "op", isOnline: true, status: "@" },
            ],
          },
        ],
        privateChats: [],
        isConnected: true,
        users: [],
      },
    ],
    messages: {},
    activeBatches: {
      [serverId]: {
        hist1: {
          type: "chathistory",
          parameters: ["#help"],
          events: [],
          startTime: new Date(),
        },
      },
    },
    globalSettings: { showEvents: true, showKicks: true },
  } as unknown as Partial<AppState>);
}

function lines(type: string) {
  return (
    useStore.getState().messages[`${serverId}-${serverId}-chan`] ?? []
  ).filter((m) => m.type === type);
}

function members(): string[] {
  return useStore
    .getState()
    .servers[0].channels[0].users.map((u) => u.username);
}

function kick(mtags?: Record<string, string>) {
  ircClient.triggerEvent("KICK", {
    serverId,
    mtags,
    username: "op",
    channelName: "#help",
    target: "brindle",
    reason: "bye for now",
  });
}

function topic(mtags?: Record<string, string>) {
  ircClient.triggerEvent("TOPIC", {
    serverId,
    mtags,
    channelName: "#help",
    topic: "If you do not require help please stay out or leave!",
    sender: "op",
  });
}

describe("KICK replayed from chathistory", () => {
  beforeEach(() => {
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    seed();
  });
  afterEach(() => vi.restoreAllMocks());

  test("is shown once at its own time and leaves the member list alone", () => {
    const replay = { batch: "hist1", time: HIST_TIME };
    kick(replay);
    kick(replay); // replayed again on the next reconnect

    const kicks = lines("kick");
    expect(kicks).toHaveLength(1);
    expect(new Date(kicks[0].timestamp).toISOString()).toBe(HIST_TIME);
    expect(kicks[0].fromHistory).toBe(true);
    expect(members()).toContain("brindle");
  });

  test("a live KICK uses the server time and removes the user", () => {
    kick({ time: HIST_TIME });

    const kicks = lines("kick");
    expect(kicks).toHaveLength(1);
    expect(new Date(kicks[0].timestamp).toISOString()).toBe(HIST_TIME);
    expect(members()).not.toContain("brindle");
  });

  test("a live KICK without a time tag is stamped now", () => {
    const before = Date.now();
    kick();
    const ts = new Date(lines("kick")[0].timestamp).getTime();
    expect(ts).toBeGreaterThanOrEqual(before);
  });
});

describe("TOPIC replayed from chathistory", () => {
  beforeEach(() => {
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    seed();
  });
  afterEach(() => vi.restoreAllMocks());

  test("is shown once at its own time and does not overwrite the live topic", () => {
    useStore.setState((s) => ({
      servers: s.servers.map((srv) => ({
        ...srv,
        channels: srv.channels.map((c) => ({ ...c, topic: "current topic" })),
      })),
    }));
    // Replayed TOPICs carry a msgid and are held until the batch ends; the
    // next reconnect replays the same one in a new batch.
    const replay = { batch: "hist1", time: HIST_TIME, msgid: "topic-1" };
    const batches = useStore.getState().activeBatches;
    topic(replay);
    expect(lines("system")).toHaveLength(0);
    ircClient.triggerEvent("BATCH_END", { serverId, batchId: "hist1" });
    useStore.setState({ activeBatches: batches });
    topic(replay);
    ircClient.triggerEvent("BATCH_END", { serverId, batchId: "hist1" });

    const topics = lines("system");
    expect(topics).toHaveLength(1);
    expect(new Date(topics[0].timestamp).toISOString()).toBe(HIST_TIME);
    expect(useStore.getState().servers[0].channels[0].topic).toBe(
      "current topic",
    );
  });

  test("a live TOPIC uses the server time and sets the topic", () => {
    topic({ time: HIST_TIME });

    const topics = lines("system");
    expect(topics).toHaveLength(1);
    expect(new Date(topics[0].timestamp).toISOString()).toBe(HIST_TIME);
    expect(useStore.getState().servers[0].channels[0].topic).toBe(
      "If you do not require help please stay out or leave!",
    );
  });
});

describe("JOIN, PART and QUIT replayed from chathistory", () => {
  beforeEach(() => {
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    seed();
    useStore.setState({
      globalSettings: {
        showEvents: true,
        showJoinsParts: true,
        showQuits: true,
        showNickChanges: true,
      },
    } as unknown as Partial<AppState>);
    ircClient.nicks.set(serverId, "me");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    ircClient.nicks.delete(serverId);
  });

  test("are shown once each across two deliveries", () => {
    for (let i = 0; i < 2; i++) {
      ircClient.triggerEvent("JOIN", {
        serverId,
        username: "bob",
        channelName: "#help",
        batchTag: "hist1",
        time: HIST_TIME,
      });
      ircClient.triggerEvent("PART", {
        serverId,
        username: "bob",
        channelName: "#help",
        reason: "",
        batchTag: "hist1",
        time: "2026-10-20T07:22:00.000Z",
      });
      ircClient.triggerEvent("QUIT", {
        serverId,
        username: "brindle",
        reason: "bye",
        batchTag: "hist1",
        time: "2026-10-20T07:23:00.000Z",
      });
    }
    expect(lines("join")).toHaveLength(1);
    expect(lines("part")).toHaveLength(1);
    expect(lines("quit")).toHaveLength(1);
  });

  // The history a server keeps holds the QUIT of each connection of ours that
  // ended and the JOIN of the one that replaced it. The JOIN is left out, so
  // the QUIT alone would read as if we had gone and never come back.
  function quit(username: string, batchTag?: string) {
    ircClient.triggerEvent("QUIT", {
      serverId,
      username,
      reason: "Quit: bye",
      batchTag,
      time: "2026-10-20T07:23:00.000Z",
    });
  }

  test("our own QUIT from history posts no quit line", () => {
    quit("me", "hist1");
    expect(lines("quit")).toHaveLength(0);
  });

  test("our own QUIT from history is ours in any letter case", () => {
    quit("ME", "hist1");
    expect(lines("quit")).toHaveLength(0);
  });

  test("our own JOIN from history is ours in any letter case", () => {
    for (const username of ["me", "ME"]) {
      ircClient.triggerEvent("JOIN", {
        serverId,
        username,
        channelName: "#help",
        batchTag: "hist1",
        time: HIST_TIME,
      });
    }
    expect(lines("join")).toHaveLength(0);
  });

  test("another user's QUIT beside ours in history is still shown", () => {
    quit("me", "hist1");
    quit("brindle", "hist1");
    expect(lines("quit").map((m) => m.userId)).toEqual(["brindle"]);
  });

  test("our own QUIT that arrives live is still shown", () => {
    ircClient.nicks.set(serverId, "brindle");
    quit("brindle");
    expect(lines("quit").map((m) => m.userId)).toEqual(["brindle"]);
  });

  test("a history page that spans our reconnect shows no line about us", () => {
    useStore.setState({ activeBatches: {} });
    const page = [
      ":irc.test BATCH +7 chathistory #help",
      "@batch=7;msgid=a;time=2026-10-20T07:20:00.000Z :me!~u@host JOIN #help * me",
      "@batch=7;msgid=b;time=2026-10-20T07:21:00.000Z :me!~u@host QUIT :Quit: bye",
      "@batch=7;msgid=c;time=2026-10-20T07:21:02.000Z :me!~u@host JOIN #help * me",
      "@batch=7;msgid=d;time=2026-10-20T07:22:00.000Z :bob!~u@host QUIT :Quit: bye",
      ":irc.test BATCH -7",
    ];
    (
      ircClient as unknown as {
        handleMessage(data: string, serverId: string): void;
      }
    ).handleMessage(`${page.join("\r\n")}\r\n`, serverId);

    expect(lines("join")).toHaveLength(0);
    expect(lines("quit").map((m) => m.userId)).toEqual(["bob"]);
  });

  // History keeps the nick we had when we joined or quit, which can be one we
  // have changed from since; the account the server tags the line with is ours.
  function replayPage(page: string[]) {
    useStore.setState({ activeBatches: {} });
    (
      ircClient as unknown as {
        handleMessage(data: string, serverId: string): void;
      }
    ).handleMessage(
      `${[
        ":irc.test BATCH +9 chathistory #help",
        ...page.map((line) => `@batch=9;${line}`),
        ":irc.test BATCH -9",
      ].join("\r\n")}\r\n`,
      serverId,
    );
  }
  const logIn = (account: string | undefined) =>
    useStore.setState((s) => ({
      servers: s.servers.map((srv) => ({ ...srv, account })),
    }));

  test("our JOIN and QUIT under an earlier nick of our account post no line", () => {
    logIn("me");
    replayPage([
      "msgid=a;time=2026-10-20T07:20:00.000Z;account=me :oldnick!~u@host JOIN #help me :Me",
      "msgid=b;time=2026-10-20T07:21:00.000Z;account=me :oldnick!~u@host QUIT :Quit: bye",
      "msgid=c;time=2026-10-20T07:22:00.000Z;account=bob :bob!~u@host QUIT :Quit: bye",
    ]);
    expect(lines("join")).toHaveLength(0);
    expect(lines("quit").map((m) => m.userId)).toEqual(["bob"]);
  });

  test("our account matches in any letter case", () => {
    logIn("Me");
    replayPage([
      "msgid=b;time=2026-10-20T07:21:00.000Z;account=me :oldnick!~u@host QUIT :Quit: bye",
    ]);
    expect(lines("quit")).toHaveLength(0);
  });

  test("lines of an account under another nick are shown while we are logged out", () => {
    logIn(undefined);
    replayPage([
      "msgid=a;time=2026-10-20T07:20:00.000Z;account=me :oldnick!~u@host JOIN #help me :Me",
      "msgid=b;time=2026-10-20T07:21:00.000Z;account=me :oldnick!~u@host QUIT :Quit: bye",
    ]);
    expect(lines("join")).toHaveLength(1);
    expect(lines("quit")).toHaveLength(1);
  });

  test("the JOIN and QUIT of an earlier holder of our nick under another account are shown", () => {
    logIn("me");
    replayPage([
      "msgid=a;time=2026-10-20T07:20:00.000Z;account=bob :me!~u@host JOIN #help bob :Bob",
      "msgid=b;time=2026-10-20T07:21:00.000Z;account=bob :me!~u@host QUIT :Quit: bye",
      "msgid=c;time=2026-10-20T07:22:00.000Z;account=me :me!~u@host QUIT :Quit: bye",
      "msgid=d;time=2026-10-20T07:23:00.000Z :me!~u@host QUIT :Quit: bye",
    ]);
    expect(lines("join").map((m) => m.timestamp.toISOString())).toEqual([
      "2026-10-20T07:20:00.000Z",
    ]);
    expect(lines("quit").map((m) => m.timestamp.toISOString())).toEqual([
      "2026-10-20T07:21:00.000Z",
    ]);
  });

  // A bouncer network carries the bouncer's login, while the server behind it
  // tags each line with the account on that network, which can be someone else's.
  test("on a bouncer network the lines of an account named like our bouncer login are shown", () => {
    useStore.setState((s) => ({
      servers: s.servers.map((srv) => ({
        ...srv,
        account: "me",
        bouncerServerId: "bouncer-control",
      })),
    }));
    replayPage([
      "msgid=a;time=2026-10-20T07:20:00.000Z;account=me :other!~u@host JOIN #help me :Other",
      "msgid=b;time=2026-10-20T07:21:00.000Z;account=me :other!~u@host QUIT :Quit: bye",
      "msgid=c;time=2026-10-20T07:22:00.000Z :me!~u@host QUIT :Quit: bye",
    ]);
    expect(lines("join").map((m) => m.userId)).toEqual(["other"]);
    expect(lines("quit").map((m) => m.userId)).toEqual(["other"]);
  });

  // The nick we hold now may have belonged to someone who renamed away from
  // it. Their replayed NICK is about them, so it must leave our nick alone
  // and their later QUIT must still be told apart from ours.
  test("a NICK replayed from history leaves our own nick as it is", () => {
    useStore.setState({ activeBatches: {} });
    const page = [
      ":irc.test BATCH +8 chathistory #help",
      "@batch=8;msgid=e;time=2026-10-20T07:20:00.000Z :me!~u@host NICK elsewhere",
      "@batch=8;msgid=f;time=2026-10-20T07:21:00.000Z :elsewhere!~u@host QUIT :Quit: bye",
      "@batch=8;msgid=g;time=2026-10-20T07:22:00.000Z :me!~u@host QUIT :Quit: bye",
      ":irc.test BATCH -8",
    ];
    (
      ircClient as unknown as {
        handleMessage(data: string, serverId: string): void;
      }
    ).handleMessage(`${page.join("\r\n")}\r\n`, serverId);

    expect(ircClient.getNick(serverId)).toBe("me");
    expect(lines("quit").map((m) => m.userId)).toEqual(["elsewhere"]);
  });

  test("a NICK that arrives live still changes our own nick", () => {
    (
      ircClient as unknown as {
        handleMessage(data: string, serverId: string): void;
      }
    ).handleMessage(":me!~u@host NICK elsewhere\r\n", serverId);

    expect(ircClient.getNick(serverId)).toBe("elsewhere");
  });

  test("a live PART, QUIT and NICK are shown once when the server replays them", () => {
    const times = {
      nick: "2026-10-20T07:21:00.000Z",
      part: "2026-10-20T07:22:00.000Z",
      quit: "2026-10-20T07:23:00.000Z",
    };
    const deliver = (batch?: string) => {
      ircClient.triggerEvent("NICK", {
        serverId,
        mtags: batch ? { batch, time: times.nick } : { time: times.nick },
        oldNick: "op",
        newNick: "op2",
        batchTag: batch,
      });
      ircClient.triggerEvent("PART", {
        serverId,
        username: "brindle",
        channelName: "#help",
        reason: "",
        batchTag: batch,
        time: times.part,
      });
      ircClient.triggerEvent("QUIT", {
        serverId,
        username: "op2",
        reason: "bye",
        batchTag: batch,
        time: times.quit,
      });
    };

    useStore.setState((s) => ({
      servers: s.servers.map((srv) => ({
        ...srv,
        privateChats: [
          {
            id: "pm-op",
            username: "op",
            serverId,
            unreadCount: 0,
            isMentioned: false,
          },
        ],
      })),
    }));

    deliver();
    expect(members()).toEqual([]);
    deliver("hist1");

    const inPm = useStore.getState().messages[`${serverId}-pm-op`] ?? [];
    expect(inPm.map((m) => new Date(m.timestamp).toISOString())).toEqual([
      times.nick,
    ]);

    for (const type of ["nick", "part", "quit"] as const) {
      expect(lines(type)).toHaveLength(1);
      expect(new Date(lines(type)[0].timestamp).toISOString()).toBe(
        times[type],
      );
    }
  });
});
