import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppState } from "../../src/store";

vi.mock("../../src/lib/notificationSounds", () => ({
  playNotificationSound: vi.fn(),
  shouldPlayNotificationSound: vi.fn(() => true),
}));

vi.mock("../../src/store/handlers/otr", () => ({
  handleInboundOtr: (_serverId: string, _nick: string, body: string) =>
    body.startsWith("?OTR"),
  startOtrSession: vi.fn(),
  sendOtrMessage: vi.fn(),
  endOtrSession: vi.fn(),
  trustOtrChangedKey: vi.fn(),
  verifyOtrSession: vi.fn(),
}));

const SERVER = "srv";
const OWN_NICK = "tester";
const MESSAGES_KEY = `${SERVER}-chan-1`;
const BASE = Date.parse("2026-01-01T12:00:00.000Z");
const FAR_FUTURE = BASE + 86_400_000;
const FULL_CAPS = ["draft/chathistory", "echo-message", "message-tags"];

const at = (seconds: number) => new Date(BASE + seconds * 1000).toISOString();

const privmsg = (
  msgid: string,
  seconds: number,
  text: string,
  nick = "alice",
  target = "#chan",
) =>
  `@msgid=${msgid};time=${at(seconds)} :${nick}!u@h PRIVMSG ${target} :${text}`;

const reactionTag = (
  msgid: string,
  seconds: number,
  tag: string,
  emoji: string,
  replyTo: string,
) =>
  `@msgid=${msgid};time=${at(seconds)};${tag}=${emoji};+draft/reply=${replyTo} :bob!u@h TAGMSG #chan`;

const page = (count: number, firstSecond: number, idPrefix: string) =>
  Array.from({ length: count }, (_, index) =>
    privmsg(
      `${idPrefix}${index}`,
      firstSecond + index,
      `${idPrefix} line ${index}`,
    ),
  );

const inBatch = (batchId: string, target: string, lines: string[]) => [
  `:irc.test BATCH +${batchId} chathistory ${target}`,
  ...lines.map((line) => line.replace("@", `@batch=${batchId};`)),
  `:irc.test BATCH -${batchId}`,
];

async function boot(caps: string[], indexedDb: IDBFactory = new IDBFactory()) {
  globalThis.indexedDB = indexedDb;
  vi.resetModules();
  const { default: useStore } = await import("../../src/store");
  const { default: ircClient } = await import("../../src/lib/ircClient");
  const db = await import("../../src/lib/history/historyDb");
  const { loadOlderMessages, showSavedHistory } = await import(
    "../../src/store/handlers/history"
  );
  const sounds = await import("../../src/lib/notificationSounds");

  const sent: string[] = [];
  const socket = {
    readyState: WebSocket.OPEN as number,
    send: (line: string) => sent.push(line),
    close: () => {},
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
  };
  const client = ircClient as unknown as {
    sockets: Map<string, unknown>;
    handleMessage(data: string, serverId: string): void;
  };
  client.sockets.set(SERVER, socket);

  const user = (username: string) => ({
    id: `${username}-id`,
    username,
    isOnline: true,
  });
  const addServer = (
    id: string,
    host: string,
    port = 6667,
    extra: Record<string, unknown> = {},
  ) => {
    const server = {
      ...extra,
      id,
      name: "TestNet",
      host,
      port,
      ssl: false,
      isConnected: true,
      isConnecting: false,
      capabilities: caps,
      privateChats: [],
      channels: [
        {
          id: "chan-1",
          name: "#chan",
          isPrivate: false,
          serverId: id,
          unreadCount: 0,
          isMentioned: false,
          readMarker: new Date(BASE).toISOString(),
          messages: [],
          users: [user("alice"), user("bob"), user(OWN_NICK)],
        },
      ],
    };
    ircClient.servers.set(id, { ...server, channels: [] } as never);
    ircClient.nicks.set(id, OWN_NICK);
    (
      ircClient as unknown as { currentUsers: Map<string, unknown> }
    ).currentUsers.set(id, user(OWN_NICK));
    useStore.setState((state) => ({
      servers: [...state.servers, server] as unknown as AppState["servers"],
    }));
  };
  useStore.setState({ servers: [] } as unknown as AppState);
  addServer(SERVER, "irc.test");

  const feed = (...lines: string[]) =>
    client.handleMessage(`${lines.join("\r\n")}\r\n`, SERVER);
  const channelMessages = () =>
    useStore.getState().messages[MESSAGES_KEY] ?? [];
  const channel = () =>
    useStore.getState().servers[0].channels.find((c) => c.name === "#chan");
  const stored = (target = "#chan") => db.newestEventRows(SERVER, target, 1000);
  const drain = async () => {
    for (let pass = 0; pass < 8; pass++) await db.usageBytes();
  };
  const chathistoryRequests = () =>
    sent.filter((line) => line.startsWith("CHATHISTORY"));
  const restart = () => useStore.setState({ messages: {} });
  const loadOlderFor = (
    serverId: string,
    oldestTime = FAR_FUTURE,
    target = "#chan",
  ) => loadOlderMessages(useStore, serverId, target, oldestTime);
  const showSaved = (serverId = SERVER, target = "#chan") =>
    showSavedHistory(useStore, serverId, target);
  const addPrivateChat = (username: string) =>
    useStore.setState((state) => ({
      servers: state.servers.map((server) => ({
        ...server,
        privateChats: [
          ...(server.privateChats ?? []),
          {
            id: `pm-${username}`,
            username,
            serverId: server.id,
            unreadCount: 0,
            isMentioned: false,
          },
        ],
      })),
    }));
  const privateChat = (username: string) =>
    useStore
      .getState()
      .servers[0].privateChats?.find((pc) => pc.username === username);
  const dropSocket = () => {
    socket.readyState = WebSocket.CLOSED;
  };
  const loadOlder = (oldestTime = FAR_FUTURE) =>
    loadOlderFor(SERVER, oldestTime);

  return {
    useStore,
    ircClient,
    db,
    sounds,
    addServer,
    sent,
    user,
    feed,
    channelMessages,
    channel,
    stored,
    drain,
    chathistoryRequests,
    restart,
    loadOlder,
    loadOlderFor,
    showSaved,
    addPrivateChat,
    privateChat,
    dropSocket,
    socket,
  };
}

type World = Awaited<ReturnType<typeof boot>>;

describe("local history with a chathistory server", () => {
  let w: World;

  beforeEach(async () => {
    w = await boot(FULL_CAPS);
  });

  describe("replay", () => {
    it("stores live channel messages and replays them in order after a restart", async () => {
      w.feed(
        privmsg("m1", 1, "one"),
        privmsg("m2", 2, "two"),
        privmsg("m3", 3, "three"),
      );
      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(3));

      w.restart();
      expect(w.channelMessages()).toEqual([]);
      await w.loadOlder();

      const replayed = w.channelMessages();
      expect(replayed.map((m) => m.content)).toEqual(["one", "two", "three"]);
      expect(replayed.map((m) => m.msgid)).toEqual(["m1", "m2", "m3"]);
      for (const message of replayed)
        expect(message.tags?.["obby-local"]).toBeDefined();
    });

    it("stores our own line once, at the time on the server's echo", async () => {
      w.ircClient.sendRaw(SERVER, "PRIVMSG #chan :mine");
      w.feed(privmsg("m7", 7, "mine", OWN_NICK));

      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(1));
      const [row] = await w.stored();
      expect(row.time).toBe(BASE + 7000);
      expect(row.raw).toContain(`time=${at(7)}`);
    });

    it("replays only the page above the oldest message on screen", async () => {
      w.feed(
        privmsg("m1", 1, "one"),
        privmsg("m2", 2, "two"),
        privmsg("m3", 3, "three"),
      );
      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(3));
      const newest = w.channelMessages()[2];

      w.useStore.setState({ messages: { [MESSAGES_KEY]: [newest] } });
      await w.loadOlder(BASE + 3000);

      expect(w.channelMessages().map((m) => m.msgid)).toEqual([
        "m1",
        "m2",
        "m3",
      ]);
    });

    it("replays a reaction onto its message and an unreact removes it", async () => {
      w.feed(
        privmsg("m1", 1, "react to me"),
        reactionTag("r1", 2, "+draft/react", "👍", "m1"),
      );
      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(1));
      await vi.waitFor(async () =>
        expect(await w.db.refRowsFor(SERVER, ["m1"])).toHaveLength(1),
      );

      w.restart();
      await w.loadOlder();
      expect(w.channelMessages()[0].reactions).toEqual([
        { emoji: "👍", userId: "bob" },
      ]);

      w.feed(reactionTag("r2", 3, "+draft/unreact", "👍", "m1"));
      await vi.waitFor(async () =>
        expect(await w.db.refRowsFor(SERVER, ["m1"])).toHaveLength(2),
      );

      w.restart();
      await w.loadOlder();
      expect(w.channelMessages()).toHaveLength(1);
      expect(w.channelMessages()[0].reactions).toEqual([]);
    });

    it("drops a redacted message from disk so a replay no longer has it", async () => {
      w.feed(
        privmsg("m1", 1, "keep"),
        privmsg("m2", 2, "remove"),
        reactionTag("r1", 3, "+draft/react", "👍", "m2"),
      );
      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(2));

      w.feed(`@time=${at(4)} :alice!u@h REDACT #chan m2 :oops`);
      await vi.waitFor(async () =>
        expect((await w.stored()).map((row) => row.msgid)).toEqual(["m1"]),
      );
      expect(await w.db.refRowsFor(SERVER, ["m2"])).toEqual([]);

      w.restart();
      await w.loadOlder();
      expect(w.channelMessages().map((m) => m.msgid)).toEqual(["m1"]);
    });

    it("keeps unread counts, mentions, sounds and member lists untouched", async () => {
      w.feed(privmsg("m1", 1, `${OWN_NICK}: ping`));
      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(1));
      const oldEvents: [string, number, string][] = [
        ["j1", 2, ":carol!u@h JOIN #chan"],
        ["p1", 3, ":dave!u@h PART #chan :bye"],
        ["q1", 4, ":alice!u@h QUIT :gone"],
        ["n1", 5, ":bob!u@h NICK :bobby"],
      ];
      await w.db.appendRows(
        oldEvents.map(([msgid, seconds, line]) => ({
          server: SERVER,
          target: "#chan",
          time: BASE + seconds * 1000,
          key: msgid,
          msgid,
          raw: `@msgid=${msgid};time=${at(seconds)} ${line}`,
        })),
      );
      expect(await w.stored()).toHaveLength(5);
      expect(w.channel()?.unreadCount).toBeGreaterThan(0);
      expect(w.sounds.playNotificationSound).toHaveBeenCalled();

      w.restart();
      const members = [w.user("alice"), w.user(OWN_NICK)];
      w.useStore.setState((state) => ({
        servers: state.servers.map((server) => ({
          ...server,
          channels: server.channels.map((channel) => ({
            ...channel,
            users: members,
            unreadCount: 0,
            mentionCount: 0,
            isMentioned: false,
            readMarker: at(5),
          })),
        })),
      }));
      vi.mocked(w.sounds.playNotificationSound).mockClear();

      await w.loadOlder();

      expect(
        w
          .channelMessages()
          .filter((m) => m.type === "message")
          .map((m) => m.msgid),
      ).toEqual(["m1"]);
      expect(w.channel()?.users).toEqual(members);
      expect(w.channel()?.unreadCount).toBe(0);
      expect(w.channel()?.mentionCount ?? 0).toBe(0);
      expect(w.channel()?.isMentioned).toBe(false);
      expect(w.sounds.playNotificationSound).not.toHaveBeenCalled();
    });
  });

  describe("server pages", () => {
    const seedDisk = async () => {
      w.feed(
        privmsg("m1", 1, "one"),
        privmsg("m2", 2, "two"),
        privmsg("m3", 3, "three"),
      );
      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(3));
    };

    it("does not keep a message that the same page redacts", async () => {
      w.ircClient.sendRaw(SERVER, "CHATHISTORY LATEST #chan * 50");
      w.feed(
        ...inBatch("h1", "#chan", [
          privmsg("x0", 9, "stays"),
          privmsg("x1", 10, "goes"),
          `@time=${at(11)} :alice!u@h REDACT #chan x1 :oops`,
        ]),
      );

      await vi.waitFor(async () =>
        expect((await w.stored()).map((row) => row.msgid)).toEqual(["x0"]),
      );
      await w.drain();
      expect((await w.stored()).map((row) => row.msgid)).toEqual(["x0"]);
    });

    it("drops saved messages that a page no longer has inside its span", async () => {
      w.feed(
        privmsg("m1", 1, "before the page"),
        privmsg("m2", 2, "two"),
        privmsg("m3", 3, "redacted while away"),
        privmsg("m4", 4, "four"),
        reactionTag("r1", 5, "+draft/react", "👍", "m3"),
      );
      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(4));

      w.ircClient.sendRaw(SERVER, "CHATHISTORY LATEST #chan * 50");
      w.feed(
        ...inBatch("h1", "#chan", [
          privmsg("m2", 2, "two"),
          privmsg("m4", 4, "four"),
        ]),
      );

      await vi.waitFor(async () =>
        expect((await w.stored()).map((row) => row.msgid)).toEqual([
          "m1",
          "m2",
          "m4",
        ]),
      );
      expect(await w.db.refRowsFor(SERVER, ["m3"])).toEqual([]);
    });

    const UNRELATED = ["m1", "m2", "m3", "m4", "m5"];
    const seedUnrelated = async () => {
      w.feed(
        ...UNRELATED.map((msgid, index) =>
          privmsg(msgid, index + 1, `saved ${msgid}`),
        ),
        reactionTag("r1", 6, "+draft/react", "👍", "m3"),
      );
      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(5));
    };
    const olderPageWith = async (unplacedLine: string) => {
      w.ircClient.sendRaw(
        SERVER,
        `CHATHISTORY BEFORE #chan timestamp=${at(-50)} 50`,
      );
      w.feed(
        ...inBatch("h1", "#chan", [privmsg("o1", -100, "old"), unplacedLine]),
      );
      await vi.waitFor(async () =>
        expect((await w.stored()).map((row) => row.msgid)).toContain("u1"),
      );
      await w.drain();
    };

    it.each([
      [
        "a time that is no date",
        "@msgid=u1;time=9999-99-99T99:99:99.999Z :alice!u@h PRIVMSG #chan :when",
      ],
      ["no time", "@msgid=u1 :alice!u@h PRIVMSG #chan :when"],
      [
        "a bare number for a time",
        "@msgid=u1;time=3000 :alice!u@h PRIVMSG #chan :when",
      ],
      [
        "a second its minute does not have",
        `@msgid=u1;time=${at(540).replace(":09:00.000Z", ":09:60.419Z")} :alice!u@h PRIVMSG #chan :when`,
      ],
      [
        "a time far ahead of our clock",
        "@msgid=u1;time=9999-12-31T23:59:59.999Z :alice!u@h PRIVMSG #chan :when",
      ],
    ])(
      "keeps the saved messages after an older page that holds a line with %s",
      async (_case, unplacedLine) => {
        await seedUnrelated();

        await olderPageWith(unplacedLine);

        expect((await w.stored()).map((row) => row.msgid)).toEqual([
          "o1",
          ...UNRELATED,
          "u1",
        ]);
        expect(await w.db.refRowsFor(SERVER, ["m3"])).toHaveLength(1);
        expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([]);
        const unplaced = (await w.stored()).find((row) => row.msgid === "u1");
        expect(unplaced?.hasReceiveTime).toBe(true);
        expect(unplaced?.raw.match(/[@;]time=([^; ]*)/g)).toEqual([
          `;time=${new Date(unplaced?.time ?? 0).toISOString()}`,
        ]);
      },
    );

    it("keeps a row whose saved line holds no server time when a later page spans the row's time", async () => {
      const now = Date.now();
      await w.db.appendRows([
        {
          server: SERVER,
          target: "#chan",
          time: now,
          key: "legacy1",
          msgid: "legacy1",
          raw: "@msgid=legacy1;time=9999-99-99T99:99:99.999Z :alice!u@h PRIVMSG #chan :when",
        },
      ]);
      const around = (msgid: string, offsetMs: number) =>
        `@msgid=${msgid};time=${new Date(now + offsetMs).toISOString()} :alice!u@h PRIVMSG #chan :${msgid}`;

      w.ircClient.sendRaw(SERVER, "CHATHISTORY LATEST #chan * 50");
      w.feed(
        ...inBatch("h1", "#chan", [
          around("n1", -60_000),
          around("n2", 60_000),
        ]),
      );
      await vi.waitFor(async () =>
        expect((await w.stored()).map((row) => row.msgid)).toContain("n2"),
      );
      await w.drain();

      expect((await w.stored()).map((row) => row.msgid)).toEqual([
        "n1",
        "legacy1",
        "n2",
      ]);
    });

    it("keeps a line saved at the time we received it when a later page spans that time", async () => {
      await olderPageWith("@msgid=u1 :alice!u@h PRIVMSG #chan :when");
      const now = Date.now();
      const around = (msgid: string, offsetMs: number) =>
        `@msgid=${msgid};time=${new Date(now + offsetMs).toISOString()} :alice!u@h PRIVMSG #chan :${msgid}`;

      w.ircClient.sendRaw(SERVER, "CHATHISTORY LATEST #chan * 50");
      w.feed(
        ...inBatch("h2", "#chan", [
          around("n1", -60_000),
          around("n2", 60_000),
        ]),
      );
      await vi.waitFor(async () =>
        expect((await w.stored()).map((row) => row.msgid)).toContain("n2"),
      );
      await w.drain();

      expect((await w.stored()).map((row) => row.msgid)).toEqual([
        "o1",
        "n1",
        "u1",
        "n2",
      ]);
    });

    it("finishes saving a page while the trim it started is still running", async () => {
      const trim = vi
        .spyOn(w.db, "pruneToLimit")
        .mockReturnValue(new Promise(() => {}));
      w.feed(privmsg("gone", 150.5, "redacted while away"));
      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(1));

      w.ircClient.sendRaw(SERVER, "CHATHISTORY LATEST #chan * 200");
      w.feed(...inBatch("h1", "#chan", page(200, 100, "p")));

      await vi.waitFor(async () => {
        const msgids = (await w.stored()).map((row) => row.msgid);
        expect(msgids).toHaveLength(200);
        expect(msgids).not.toContain("gone");
      });
      expect(trim).toHaveBeenCalledWith(500_000_000 / 3);
    });

    it("keeps the saved rows and reports it when the trim fails", async () => {
      const failure = new Error("trim failed");
      vi.spyOn(w.db, "pruneToLimit").mockRejectedValue(failure);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

      w.feed(...page(200, 100, "p"));

      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(200));
      await vi.waitFor(() =>
        expect(warn).toHaveBeenCalledWith("history trim failed", failure),
      );
      warn.mockRestore();
    });

    it.each([
      ["an empty", []],
      ["a short", [privmsg("p1", 10, "p one"), privmsg("p2", 11, "p two")]],
    ])(
      "offers older saved rows again after %s latest page",
      async (_name, lines) => {
        await seedDisk();
        w.restart();
        w.feed(privmsg("l1", 20, "live"));
        await vi.waitFor(async () => expect(await w.stored()).toHaveLength(4));

        w.ircClient.sendRaw(SERVER, "CHATHISTORY LATEST #chan * 50");
        w.feed(...inBatch("h1", "#chan", lines));

        await vi.waitFor(() => expect(w.channel()?.hasMoreHistory).toBe(true));
      },
    );

    it("offers older saved rows again for a private chat", async () => {
      w.addPrivateChat("bob");
      w.feed(
        `@msgid=b1;time=${at(1)} :bob!u@h PRIVMSG ${OWN_NICK} :one`,
        `@msgid=b2;time=${at(2)} :bob!u@h PRIVMSG ${OWN_NICK} :two`,
      );
      await vi.waitFor(async () =>
        expect(await w.stored("bob")).toHaveLength(2),
      );
      w.restart();
      w.feed(`@msgid=b3;time=${at(20)} :bob!u@h PRIVMSG ${OWN_NICK} :live`);
      await vi.waitFor(async () =>
        expect(await w.stored("bob")).toHaveLength(3),
      );

      w.ircClient.sendRaw(SERVER, "CHATHISTORY LATEST bob * 50");
      w.feed(...inBatch("h1", "bob", []));

      await vi.waitFor(() =>
        expect(w.privateChat("bob")?.hasMoreHistory).toBe(true),
      );
    });

    it("shows no saved history on its own when the server has chathistory", async () => {
      await seedDisk();
      w.restart();

      w.showSaved();
      await w.drain();

      expect(w.channelMessages()).toEqual([]);
    });

    it("saves an older channel page to disk and shows it from there", async () => {
      expect(await w.loadOlderFor(SERVER, BASE + 100_000)).toBe(true);
      expect(w.chathistoryRequests()).toEqual([
        `CHATHISTORY BEFORE #chan timestamp=${at(100)} 50`,
      ]);

      w.feed(...inBatch("old1", "#chan", page(3, 10, "o")));

      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(3));
      await vi.waitFor(() =>
        expect(w.channelMessages().map((m) => m.msgid)).toEqual([
          "o0",
          "o1",
          "o2",
        ]),
      );
      expect(w.channel()?.isLoadingHistory).toBe(false);
    });
  });

  it("takes a refusal without a target for a request typed in lowercase that went out first", async () => {
    w.feed(privmsg("m1", 1, "one"), privmsg("m2", 2, "two"));
    await vi.waitFor(async () => expect(await w.stored()).toHaveLength(2));
    w.useStore.setState((state) => ({
      servers: state.servers.map((server) => ({
        ...server,
        channels: server.channels.map((c) => ({ ...c, hasMoreHistory: true })),
      })),
    }));
    w.ircClient.sendRaw(SERVER, "chathistory before #other * 50");
    expect(await w.loadOlder(BASE + 1000)).toBe(true);

    w.feed(
      ":irc.test FAIL CHATHISTORY MESSAGE_ERROR BEFORE :Messages could not be retrieved",
    );
    await w.drain();

    expect(w.channel()?.isLoadingHistory).toBe(true);
    expect(w.channel()?.historyRefusedAt).toBeUndefined();
  });

  describe("a refused older page", () => {
    const request = `CHATHISTORY BEFORE #chan timestamp=${at(1)} 50`;
    const offerMore = () =>
      w.useStore.setState((state) => ({
        servers: state.servers.map((server) => ({
          ...server,
          channels: server.channels.map((c) => ({
            ...c,
            hasMoreHistory: true,
          })),
        })),
      }));

    beforeEach(async () => {
      w.feed(privmsg("m1", 1, "one"), privmsg("m2", 2, "two"));
      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(2));
      offerMore();
      expect(await w.loadOlder(BASE + 1000)).toBe(true);
      expect(w.chathistoryRequests()).toEqual([request]);
      expect(w.channel()?.isLoadingHistory).toBe(true);
    });

    it.each([
      [
        "an error that names the chat",
        `MESSAGE_ERROR BEFORE #chan timestamp=${at(1)} 50 :Messages could not be retrieved`,
      ],
      [
        "an error that names only the subcommand",
        "MESSAGE_ERROR BEFORE :Messages could not be retrieved",
      ],
      ["an error that names nothing", "MESSAGE_ERROR :Try again later"],
      ["a code the spec does not list", "RATE_LIMITED BEFORE #chan :Slow down"],
    ])(
      "stays on offer after %s, and the same page can be asked for again",
      async (_name, refusal) => {
        w.feed(`:irc.test FAIL CHATHISTORY ${refusal}`);
        await w.drain();

        expect(w.channel()?.isLoadingHistory).toBe(false);
        expect(w.channel()?.hasMoreHistory).toBe(true);
        expect(w.channel()?.historyRefusedAt).toEqual(expect.any(Number));
        w.sent.length = 0;
        expect(await w.loadOlder(BASE + 1000)).toBe(true);
        expect(w.chathistoryRequests()).toEqual([request]);
        w.feed(...inBatch("r1", "#chan", [privmsg("m0", 0, "zero")]));
        await vi.waitFor(() =>
          expect(w.channelMessages()[0]?.content).toBe("zero"),
        );
      },
    );

    it.each([
      "INVALID_TARGET BEFORE #chan :Messages could not be retrieved",
      `INVALID_PARAMS BEFORE ${at(1)} :Invalid first bound`,
      "INVALID_MSGREFTYPE BEFORE #chan :timestamp-based history requests are not supported",
    ])("is no longer on offer after the final refusal %s", async (refusal) => {
      w.feed(`:irc.test FAIL CHATHISTORY ${refusal}`);
      await w.drain();

      expect(w.channel()?.isLoadingHistory).toBe(false);
      expect(w.channel()?.hasMoreHistory).toBe(false);
      expect(w.channel()?.historyRefusedAt).toBeUndefined();
    });

    it("takes a refusal without a target for the chat that asked first, and matches each later reply to its own request", async () => {
      w.ircClient.sendRaw(
        SERVER,
        `CHATHISTORY BEFORE #other timestamp=${at(1)} 50`,
      );
      w.feed(
        ":irc.test FAIL CHATHISTORY MESSAGE_ERROR BEFORE :Messages could not be retrieved",
      );
      await w.drain();

      expect(w.channel()?.isLoadingHistory).toBe(false);
      expect(w.channel()?.historyRefusedAt).toEqual(expect.any(Number));
      expect(w.channel()?.hasMoreHistory).toBe(true);
      w.feed(...inBatch("o1", "#other", []));
      w.sent.length = 0;
      expect(await w.loadOlder(BASE + 1000)).toBe(true);
      expect(w.chathistoryRequests()).toEqual([request]);
      w.feed(...inBatch("r1", "#chan", [privmsg("m0", 0, "zero")]));
      await vi.waitFor(() =>
        expect(w.channelMessages()[0]?.content).toBe("zero"),
      );
      expect(w.channel()?.isLoadingHistory).toBe(false);
    });

    it("stops loading after the server answers the request as an unknown command", async () => {
      w.feed(`:irc.test 421 ${OWN_NICK} CHATHISTORY :Unknown command`);
      await w.drain();

      expect(w.channel()?.isLoadingHistory).toBe(false);
      expect(w.channel()?.hasMoreHistory).toBe(false);
    });

    it("takes a refusal that names nothing for the one chat that waits, and leaves a chat that waits for nothing as it was", async () => {
      w.addPrivateChat("carol");
      w.ircClient.sendRaw(SERVER, "CHATHISTORY LATEST carol * 50");
      w.feed(...inBatch("c1", "carol", []));
      await w.drain();
      w.useStore.setState((state) => ({
        servers: state.servers.map((server) => ({
          ...server,
          privateChats: server.privateChats?.map((pc) => ({
            ...pc,
            hasMoreHistory: true,
          })),
        })),
      }));

      w.feed(":irc.test FAIL CHATHISTORY INVALID_PARAMS :Invalid parameters");
      await w.drain();

      expect(w.channel()?.isLoadingHistory).toBe(false);
      expect(w.channel()?.hasMoreHistory).toBe(false);
      expect(w.privateChat("carol")?.hasMoreHistory).toBe(true);
    });

    it("leaves a chat that has not asked yet loading after a refusal that matches no request", async () => {
      w.addPrivateChat("carol");
      w.ircClient.triggerEvent("CHATHISTORY_LOADING", {
        serverId: SERVER,
        channelName: "carol",
        isLoading: true,
      });
      expect(w.privateChat("carol")?.isLoadingHistory).toBe(true);

      w.feed(
        ":irc.test FAIL CHATHISTORY MESSAGE_ERROR LATEST :Messages could not be retrieved",
      );
      await w.drain();

      expect(w.privateChat("carol")?.isLoadingHistory).toBe(true);
      expect(w.privateChat("carol")?.historyRefusedAt).toBeUndefined();
    });
  });

  describe("gap on reconnect", () => {
    const seedDisk = async () => {
      w.feed(
        privmsg("m1", 1, "one"),
        privmsg("m2", 2, "two"),
        privmsg("m3", 3, "three"),
      );
      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(3));
    };

    const latest = (lines: string[]) => {
      w.ircClient.sendRaw(SERVER, "CHATHISTORY LATEST #chan * 50");
      w.feed(...inBatch("h1", "#chan", lines));
    };

    it("saves a gap from the newest stored row when a full newer page has nothing stored", async () => {
      await seedDisk();

      latest(page(50, 1000, "n"));

      await vi.waitFor(async () =>
        expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([
          expect.objectContaining({
            from: BASE + 3000,
            to: BASE + 1000_000,
            lost: false,
          }),
        ]),
      );
    });

    it("keeps the gap open and unmarked when the newer page is short", async () => {
      await seedDisk();

      latest(page(10, 1000, "n"));

      await vi.waitFor(async () =>
        expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([
          expect.objectContaining({
            from: BASE + 3000,
            to: BASE + 1000_000,
            lost: false,
          }),
        ]),
      );
      expect(w.channelMessages().some((m) => m.type === "system")).toBe(false);
    });

    it("still saves the gap when a live message arrives between the request and the reply", async () => {
      await seedDisk();

      w.ircClient.sendRaw(SERVER, "CHATHISTORY LATEST #chan * 50");
      w.feed(privmsg("n0", 1000, "n line 0"));
      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(4));
      w.feed(...inBatch("h1", "#chan", page(50, 1000, "n")));

      await vi.waitFor(async () =>
        expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([
          expect.objectContaining({
            from: BASE + 3000,
            to: BASE + 1000_000,
            lost: false,
          }),
        ]),
      );
    });

    it("saves no gap when the connection drops before the reply", async () => {
      await seedDisk();

      w.ircClient.sendRaw(SERVER, "CHATHISTORY LATEST #chan * 50");
      w.ircClient.triggerEvent("connectionStateChange", {
        serverId: SERVER,
        connectionState: "disconnected",
      });
      w.feed(...inBatch("h1", "#chan", page(50, 1000, "n")));

      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(53));
      await w.drain();
      expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([]);
    });

    it("saves no gap when the page overlaps a stored message", async () => {
      await seedDisk();

      latest([privmsg("m3", 3, "three"), ...page(49, 1000, "n")]);

      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(52));
      await w.drain();
      expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([]);
    });
  });

  describe("gap fill after a newer page", () => {
    const fill = `CHATHISTORY BEFORE #chan timestamp=${new Date(BASE + 1000_000).toISOString()} 50`;
    const select = (channelId: string | null) =>
      w.useStore.setState((state) => ({
        ui: {
          ...state.ui,
          perServerSelections: {
            ...state.ui.perServerSelections,
            [SERVER]: {
              selectedChannelId: channelId,
              selectedPrivateChatId: null,
            },
          },
        },
      }));
    const saveGap = async () => {
      w.ircClient.sendRaw(SERVER, "CHATHISTORY LATEST #chan * 50");
      w.feed(...inBatch("h1", "#chan", page(50, 1000, "n")));
      for (let pass = 0; pass < 20; pass++) {
        if ((await w.db.gapsFor(SERVER, "#chan")).length > 0) break;
        await w.drain();
      }
      await w.drain();
    };

    beforeEach(async () => {
      w.feed(privmsg("m1", 1, "one"), privmsg("m2", 2, "two"));
      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(2));
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("waits its turn among the paced requests for a chat in the background", async () => {
      select(null);
      await saveGap();
      expect(await w.db.gapsFor(SERVER, "#chan")).toHaveLength(1);
      expect(w.chathistoryRequests()).not.toContain(fill);

      vi.advanceTimersByTime(0);
      await w.drain();
      expect(w.chathistoryRequests()).toContain(fill);
    });

    it("goes out when the reader opens the chat while it waits its turn", async () => {
      select(null);
      await saveGap();
      expect(w.chathistoryRequests()).not.toContain(fill);

      w.useStore.setState((state) => ({
        ui: { ...state.ui, selectedServerId: SERVER },
      }));
      w.useStore.getState().selectChannel("chan-1");
      await w.drain();
      expect(w.chathistoryRequests()).toContain(fill);
    });

    it("goes out at once for the open chat", async () => {
      select("chan-1");
      await saveGap();
      expect(w.chathistoryRequests()).toContain(fill);
    });
  });

  describe("gap fill", () => {
    const GAP_TO = BASE + 1000_000;

    beforeEach(async () => {
      // The open chat fills its gap without waiting for the paced requests.
      w.useStore.setState((state) => ({
        ui: {
          ...state.ui,
          perServerSelections: {
            ...state.ui.perServerSelections,
            [SERVER]: {
              selectedChannelId: "chan-1",
              selectedPrivateChatId: null,
            },
          },
        },
      }));
      w.feed(privmsg("m1", 1, "one"), privmsg("m2", 2, "two"));
      await vi.waitFor(async () => expect(await w.stored()).toHaveLength(2));
      w.ircClient.sendRaw(SERVER, "CHATHISTORY LATEST #chan * 50");
      w.feed(...inBatch("h1", "#chan", page(50, 1000, "n")));
      await vi.waitFor(async () =>
        expect(await w.db.gapsFor(SERVER, "#chan")).toHaveLength(1),
      );
      // The gap sits between messages on screen, so we fill it at once.
      await vi.waitFor(() =>
        expect(w.chathistoryRequests()).toContain(
          `CHATHISTORY BEFORE #chan timestamp=${new Date(GAP_TO).toISOString()} 50`,
        ),
      );
      w.sent.length = 0;
    });

    it("sends no second request for a gap already being filled", async () => {
      expect(await w.loadOlder(GAP_TO)).toBe(false);
      expect(w.chathistoryRequests()).toEqual([]);
    });

    it("closes the gap once the reply reaches stored rows", async () => {
      w.feed(
        ...inBatch("h2", "#chan", [
          privmsg("m2", 2, "two"),
          ...page(9, 500, "g"),
        ]),
      );

      await vi.waitFor(async () =>
        expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([]),
      );
    });

    it("keeps the gap when saving stops before its reply is saved", async () => {
      // Saving stops after freeing a step of the oldest rows, so we give it rows of another chat to free.
      await w.db.appendRows(
        Array.from({ length: w.db.PRUNE_STEP_ROWS }, (_, at) => ({
          server: SERVER,
          target: "#old",
          time: BASE - 1000_000 + at,
          key: `old${at}`,
          raw: privmsg(`old${at}`, -1000 + at, "old", "alice", "#old"),
        })),
      );
      const [start, ...rest] = inBatch("h2", "#chan", [
        privmsg("m2", 2, "two"),
        ...page(9, 500, "g"),
      ]);
      w.feed(start, rest[0]);
      const add = vi
        .spyOn(IDBObjectStore.prototype, "add")
        .mockImplementation(() => {
          throw new DOMException("full", "QuotaExceededError");
        });
      try {
        w.feed(privmsg("n50", 1100, "live"));
        await w.drain();
      } finally {
        add.mockRestore();
      }
      w.feed(...rest.slice(1));
      await w.drain();

      expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([
        expect.objectContaining({ to: GAP_TO, lost: false }),
      ]);
    });

    it("shrinks the gap when a full reply does not reach stored rows", async () => {
      w.feed(...inBatch("h2", "#chan", page(50, 500, "g")));

      await vi.waitFor(async () =>
        expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([
          expect.objectContaining({
            from: BASE + 2000,
            to: BASE + 500_000,
            lost: false,
          }),
        ]),
      );
    });

    it("keeps the gap open when a short reply does not reach stored rows", async () => {
      w.feed(...inBatch("h2", "#chan", page(5, 500, "g")));

      await vi.waitFor(async () =>
        expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([
          expect.objectContaining({
            to: BASE + 500_000,
            lost: false,
          }),
        ]),
      );
    });

    describe("a gap longer than we fill at once", () => {
      const pageStart = (index: number) => 1000 - 60 * index;
      const requestBefore = (seconds: number) =>
        expect.stringContaining(
          `CHATHISTORY BEFORE #chan timestamp=${at(seconds)} `,
        );
      const feedPage = (index: number) =>
        w.feed(
          ...inBatch(
            `g${index}`,
            "#chan",
            page(50, pageStart(index), `g${index}-`),
          ),
        );
      const feedPagesUpTo = async (last: number) => {
        for (let index = 1; index <= last; index++) {
          feedPage(index);
          await vi.waitFor(() =>
            expect(w.chathistoryRequests()).toContainEqual(
              requestBefore(pageStart(index)),
            ),
          );
        }
      };
      const feedLastPage = async () => {
        feedPage(10);
        await vi.waitFor(async () =>
          expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([
            expect.objectContaining({
              from: BASE + 2000,
              to: BASE + pageStart(10) * 1000,
              lost: false,
            }),
          ]),
        );
        await w.drain();
        w.sent.length = 0;
      };
      const texts = () => w.channelMessages().map((m) => m.content);

      it("keeps every message on screen when one before the gap is not saved", async () => {
        w.feed(
          `@msgid=w1;time=${at(1.5)};+draft/channel-context=#chan :alice!u@h PRIVMSG ${OWN_NICK} :psst`,
        );
        await feedPagesUpTo(9);
        await feedLastPage();

        expect(texts().slice(0, 3)).toEqual(["one", "psst", "two"]);
        expect(w.channelMessages()[3].id).toMatch(/^history-gap-/);
        expect(texts()).toHaveLength(554);
      });

      it("cuts the present of a window opened on the newer side of the gap", async () => {
        const history = await import("../../src/store/handlers/history");
        await feedPagesUpTo(9);
        await history.showSavedMessagesAround(
          w.useStore,
          SERVER,
          "#chan",
          BASE + pageStart(1) * 1000,
        );
        expect(
          w.useStore.getState().historyWindows[MESSAGES_KEY],
        ).toBeDefined();
        await feedLastPage();

        history.showPresent(w.useStore, SERVER, "#chan");
        w.feed(...inBatch("l2", "#chan", page(50, 1000, "n")));
        await w.drain();
        w.sent.length = 0;

        expect(texts()).not.toContain("one");
        expect(texts()[0]).toBe("g9- line 0");
        expect(w.channel()?.hasMoreHistory).toBe(true);

        expect(await w.loadOlder(BASE + pageStart(9) * 1000)).toBe(true);
        await vi.waitFor(() => expect(texts()[0]).toBe("g10- line 0"));
        expect(w.chathistoryRequests()).toEqual([]);
        expect(await w.loadOlder(BASE + pageStart(10) * 1000)).toBe(true);
        expect(w.chathistoryRequests()).toEqual([requestBefore(pageStart(10))]);
      });

      describe("a window opened on the newer side with pages left", () => {
        const WHISPER = `@msgid=w1;time=${at(1.5)};+draft/channel-context=#chan :alice!u@h PRIVMSG ${OWN_NICK} :psst`;
        const window = () => w.useStore.getState().historyWindows[MESSAGES_KEY];
        const present = () => window()?.present.map((m) => m.content);
        const markers = () =>
          [...w.channelMessages(), ...(window()?.present ?? [])].filter((m) =>
            m.id.startsWith("history-gap-"),
          );
        const openWindow = async () => {
          const history = await import("../../src/store/handlers/history");
          await feedPagesUpTo(3);
          await history.showSavedMessagesAround(
            w.useStore,
            SERVER,
            "#chan",
            BASE + pageStart(1) * 1000,
          );
          expect(window()).toBeDefined();
          expect(present()).toContain("one");
        };
        const gapEndsAt = (seconds: number, lost: boolean) =>
          vi.waitFor(async () =>
            expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([
              expect.objectContaining({ to: BASE + seconds * 1000, lost }),
            ]),
          );

        it("cuts the present at once and asks for no further page", async () => {
          await openWindow();
          feedPage(4);
          await gapEndsAt(pageStart(4), false);
          await w.drain();

          expect(present()).not.toContain("one");
          expect(present()?.[0]).toBe("g3- line 0");
          expect(w.chathistoryRequests()).not.toContainEqual(
            requestBefore(pageStart(4)),
          );
          expect(markers()).toEqual([]);
        });

        it("keeps the present and shows no marker when a message before the gap is not saved", async () => {
          w.feed(WHISPER);
          await openWindow();
          feedPage(4);
          await gapEndsAt(pageStart(4), false);
          await w.drain();

          expect(present()?.slice(0, 3)).toEqual(["one", "psst", "two"]);
          expect(markers()).toEqual([]);
        });

        it("shows no marker when the server has nothing older", async () => {
          await openWindow();
          w.feed(...inBatch("g4", "#chan", []));
          await gapEndsAt(pageStart(3), true);
          await w.drain();

          expect(present()).toContain("one");
          expect(markers()).toEqual([]);
        });
      });

      it("offers no more history for a gap that is not above the oldest message shown", async () => {
        w.feed(
          `@msgid=w1;time=${at(1.5)};+draft/channel-context=#chan :alice!u@h PRIVMSG ${OWN_NICK} :psst`,
        );
        await feedPagesUpTo(9);
        await feedLastPage();
        expect(texts()[0]).toBe("one");

        expect(await w.loadOlder(BASE + 1000)).toBe(true);
        w.feed(...inBatch("e1", "#chan", []));

        await vi.waitFor(() => expect(w.channel()?.hasMoreHistory).toBe(false));
        expect(await w.db.gapsFor(SERVER, "#chan")).toHaveLength(1);
      });

      describe("once the pages we fill at once are used up", () => {
        beforeEach(async () => {
          await feedPagesUpTo(9);
          await feedLastPage();
        });

        it("offers more history after the server refuses a page for the gap", async () => {
          expect(await w.loadOlder(BASE + pageStart(10) * 1000)).toBe(true);
          w.feed(
            `:irc.test FAIL CHATHISTORY MESSAGE_ERROR BEFORE #chan timestamp=${at(pageStart(10))} 50 :Messages could not be retrieved`,
          );
          await w.drain();

          expect(w.channel()?.hasMoreHistory).toBe(true);
          w.sent.length = 0;
          expect(await w.loadOlder(BASE + pageStart(10) * 1000)).toBe(true);
          expect(w.chathistoryRequests()).toEqual([
            requestBefore(pageStart(10)),
          ]);
        });

        it("offers no more history after the server refuses the gap's page for good", async () => {
          expect(await w.loadOlder(BASE + pageStart(10) * 1000)).toBe(true);
          w.feed(
            ":irc.test FAIL CHATHISTORY INVALID_TARGET BEFORE #chan :Messages could not be retrieved",
          );
          await w.drain();

          expect(w.channel()?.isLoadingHistory).toBe(false);
          expect(w.channel()?.hasMoreHistory).toBe(false);
        });

        it("keeps no message from before the gap on screen", () => {
          expect(texts()).not.toContain("one");
          expect(texts()).not.toContain("two");
          expect(texts()[0]).toBe("g10- line 0");
          expect(texts()).toHaveLength(550);
          expect(w.channel()?.hasMoreHistory).toBe(true);
        });

        it("fills the gap when the reader loads older messages", async () => {
          expect(await w.loadOlder(BASE + pageStart(10) * 1000)).toBe(true);

          expect(w.chathistoryRequests()).toEqual([
            requestBefore(pageStart(10)),
          ]);
          w.feed(
            ...inBatch("g11", "#chan", [
              privmsg("m2", 2, "two"),
              ...page(9, 300, "f"),
            ]),
          );
          await vi.waitFor(() =>
            expect(
              w
                .channelMessages()
                .slice(0, 3)
                .map((m) => m.content),
            ).toEqual(["one", "two", "f line 0"]),
          );
          expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([]);
          expect(new Set(w.channelMessages().map((m) => m.msgid)).size).toBe(
            561,
          );
        });
      });
    });

    it("marks the gap lost when the server has nothing older", async () => {
      w.feed(...inBatch("h2", "#chan", []));

      await vi.waitFor(async () =>
        expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([
          expect.objectContaining({ to: GAP_TO, lost: true }),
        ]),
      );
    });
  });
});

describe("a gap fill the socket dropped", () => {
  const GAP_TO = BASE + 1000_000;
  let w: World;

  beforeEach(async () => {
    w = await boot(FULL_CAPS);
    w.feed(privmsg("m1", 1, "one"), privmsg("m2", 2, "two"));
    await vi.waitFor(async () => expect(await w.stored()).toHaveLength(2));
    w.restart();
    w.ircClient.sendRaw(SERVER, "CHATHISTORY LATEST #chan * 50");
    w.feed(...inBatch("h1", "#chan", page(50, 1000, "n")));
    await vi.waitFor(async () =>
      expect(await w.db.gapsFor(SERVER, "#chan")).toHaveLength(1),
    );
    w.sent.length = 0;
  });

  it("does not claim a later unrelated reply", async () => {
    w.dropSocket();
    await w.loadOlder(GAP_TO);
    expect(w.chathistoryRequests()).toEqual([]);
    w.socket.readyState = WebSocket.OPEN;

    w.ircClient.sendRaw(
      SERVER,
      `CHATHISTORY BEFORE #chan timestamp=${at(400)} 50`,
    );
    w.feed(
      ...inBatch("h2", "#chan", [
        privmsg("m2", 2, "two"),
        ...page(9, 500, "g"),
      ]),
    );

    await vi.waitFor(async () => expect(await w.stored()).toHaveLength(61));
    await w.drain();
    expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([
      expect.objectContaining({ from: BASE + 2000, to: GAP_TO, lost: false }),
    ]);
  });

  it("closes the gap when the request goes out and the reply reaches stored rows", async () => {
    await w.loadOlder(GAP_TO);
    expect(w.chathistoryRequests()).toHaveLength(1);

    w.feed(
      ...inBatch("h2", "#chan", [
        privmsg("m2", 2, "two"),
        ...page(9, 500, "g"),
      ]),
    );

    await vi.waitFor(async () =>
      expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([]),
    );
  });
});

describe("an older page asked for while the connection is down", () => {
  let w: World;

  const pmKey = `${SERVER}-pm-bob`;
  const pmMessages = () => w.useStore.getState().messages[pmKey] ?? [];
  const disconnect = () => {
    w.dropSocket();
    w.useStore.setState((state) => ({
      servers: state.servers.map((server) => ({
        ...server,
        isConnected: false,
        channels: server.channels.map((c) => ({ ...c, hasMoreHistory: true })),
      })),
    }));
  };

  beforeEach(async () => {
    w = await boot(FULL_CAPS);
  });

  it("starts no load and keeps the offer of older history", async () => {
    disconnect();

    expect(await w.loadOlder()).toBe(false);

    expect(w.chathistoryRequests()).toEqual([]);
    expect(w.channel()?.isLoadingHistory).toBe(false);
    expect(w.channel()?.hasMoreHistory).toBe(true);
  });

  it("starts no load with saved history off", async () => {
    w.useStore.getState().updateGlobalSettings({ keepHistory: false });
    disconnect();

    expect(await w.loadOlder()).toBe(false);

    expect(w.chathistoryRequests()).toEqual([]);
    expect(w.channel()?.isLoadingHistory).not.toBe(true);
  });

  it("still reads an older page from disk", async () => {
    w.addPrivateChat("bob");
    w.feed(
      ...Array.from({ length: 101 }, (_, index) =>
        privmsg(`b${index}`, index + 1, `line ${index}`, "bob", OWN_NICK),
      ),
    );
    await vi.waitFor(async () =>
      expect(await w.stored("bob")).toHaveLength(101),
    );
    w.restart();
    w.showSaved(SERVER, "bob");
    await vi.waitFor(() => expect(pmMessages()).toHaveLength(100));
    disconnect();

    expect(
      await w.loadOlderFor(
        SERVER,
        new Date(pmMessages()[0].timestamp).getTime(),
        "bob",
      ),
    ).toBe(true);

    await vi.waitFor(() => expect(pmMessages()).toHaveLength(101));
    expect(w.chathistoryRequests()).toEqual([]);
  });
});

describe("a history database the browser refuses to open", () => {
  it("shows older messages from the server and saves nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const w = await boot(FULL_CAPS, {
      open: () => {
        const request = {
          error: new DOMException("denied", "UnknownError"),
        } as { error: DOMException; onerror?: () => void };
        setTimeout(() => request.onerror?.(), 0);
        return request;
      },
    } as unknown as IDBFactory);
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", onRejection);

    w.feed(privmsg("m1", 1, "one"));
    await w.drain();
    expect(await w.loadOlder(BASE + 1000)).toBe(true);
    expect(w.chathistoryRequests()).toEqual([
      expect.stringMatching(/^CHATHISTORY BEFORE #chan /),
    ]);
    w.feed(...inBatch("b1", "#chan", page(2, -10, "old")));
    await w.drain();

    expect(w.channelMessages().map((m) => m.content)).toEqual([
      "old line 0",
      "old line 1",
      "one",
    ]);
    expect(await w.stored()).toEqual([]);
    process.off("unhandledRejection", onRejection);
    warn.mockRestore();
    expect(rejections).toEqual([]);
  });
});

describe("history storage that runs out of space", () => {
  it("tells the user once that saving stopped, and shows new lines and older pages from the server", async () => {
    const w = await boot(FULL_CAPS);
    const { HISTORY_FULL_COMMAND } = await import(
      "../../src/store/handlers/history"
    );
    const add = vi
      .spyOn(IDBObjectStore.prototype, "add")
      .mockImplementation(() => {
        throw new DOMException("full", "QuotaExceededError");
      });
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", onRejection);

    try {
      w.feed(privmsg("m1", 1, "one"));
      await w.drain();
      w.feed(privmsg("m2", 2, "two"));
      await w.drain();
    } finally {
      add.mockRestore();
      process.off("unhandledRejection", onRejection);
    }

    expect(
      w.useStore
        .getState()
        .globalNotifications.filter((n) => n.command === HISTORY_FULL_COMMAND),
    ).toHaveLength(1);
    expect(w.channelMessages().map((m) => m.content)).toEqual(["one", "two"]);
    expect(rejections).toEqual([]);

    expect(await w.loadOlder(BASE + 1000)).toBe(true);
    expect(w.chathistoryRequests()).toEqual([
      expect.stringMatching(/^CHATHISTORY BEFORE #chan /),
    ]);
    w.feed(...inBatch("b1", "#chan", page(2, -10, "old")));
    await w.drain();
    expect(w.channelMessages().map((m) => m.content)).toEqual([
      "old line 0",
      "old line 1",
      "one",
      "two",
    ]);
  });

  const failingWrites = () =>
    vi.spyOn(IDBObjectStore.prototype, "add").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
  const reference = (request: string | undefined) =>
    request?.split(" ").slice(0, 4).join(" ");

  it("asks again for the older page it could not save, to be shown", async () => {
    const w = await boot(FULL_CAPS);
    w.feed(privmsg("m1", 1, "one"));
    await w.drain();

    const add = failingWrites();
    try {
      expect(await w.loadOlder(BASE + 1000)).toBe(true);
      w.feed(...inBatch("b1", "#chan", page(2, -10, "old")));
      await w.drain();
    } finally {
      add.mockRestore();
    }

    const [first, second] = w.chathistoryRequests();
    expect(reference(second)).toBe(reference(first));
    w.feed(...inBatch("b2", "#chan", page(2, -10, "old")));
    await w.drain();
    expect(w.channelMessages().map((m) => m.content)).toEqual([
      "old line 0",
      "old line 1",
      "one",
    ]);
    expect(w.channel()?.isLoadingHistory).toBeFalsy();
  });

  it("shows an older page that was on its way when saving stopped", async () => {
    const w = await boot(FULL_CAPS);
    w.feed(privmsg("m1", 1, "one"));
    await w.drain();
    expect(await w.loadOlder(BASE + 1000)).toBe(true);

    const add = failingWrites();
    try {
      w.feed(privmsg("m2", 2, "two"));
      await w.drain();
    } finally {
      add.mockRestore();
    }
    w.feed(...inBatch("b1", "#chan", page(2, -10, "old")));
    await w.drain();
    const [first, second] = w.chathistoryRequests();
    expect(reference(second)).toBe(reference(first));
    w.feed(...inBatch("b2", "#chan", page(2, -10, "old")));
    await w.drain();

    expect(w.channelMessages().map((m) => m.content)).toEqual([
      "old line 0",
      "old line 1",
      "one",
      "two",
    ]);
    expect(w.channel()?.isLoadingHistory).toBeFalsy();
  });
  it("shows an older page that saving stopped partway through", async () => {
    const w = await boot(FULL_CAPS);
    w.feed(privmsg("m1", 1, "one"));
    await w.drain();
    expect(await w.loadOlder(BASE + 1000)).toBe(true);
    const [start, ...rest] = inBatch("b1", "#chan", page(2, -10, "old"));
    w.feed(start, rest[0]);

    const add = failingWrites();
    try {
      w.feed(privmsg("m2", 2, "two"));
      await w.drain();
    } finally {
      add.mockRestore();
    }
    w.feed(...rest.slice(1));
    await w.drain();

    const [first, second] = w.chathistoryRequests();
    expect(reference(second)).toBe(reference(first));
    w.feed(...inBatch("b2", "#chan", page(2, -10, "old")));
    await w.drain();
    expect(w.channelMessages().map((m) => m.content)).toEqual([
      "old line 0",
      "old line 1",
      "one",
      "two",
    ]);
    expect(w.channel()?.isLoadingHistory).toBeFalsy();
  });

  it("keeps a page asked for the disk out of the chat once saving stopped", async () => {
    const w = await boot(FULL_CAPS);
    const { saveMessagesAround } = await import(
      "../../src/store/handlers/history"
    );
    const add = failingWrites();
    try {
      w.feed(privmsg("m1", 1, "one"));
      await w.drain();
    } finally {
      add.mockRestore();
    }

    const isSaved = saveMessagesAround(
      w.useStore,
      SERVER,
      "#chan",
      BASE - 5000,
    );
    await vi.waitFor(() =>
      expect(w.chathistoryRequests()).toEqual([
        expect.stringMatching(/^CHATHISTORY AROUND #chan /),
      ]),
    );
    w.feed(...inBatch("a1", "#chan", page(2, -6, "old")));

    expect(await isSaved).toBe(false);
    expect(w.channelMessages().map((m) => m.content)).toEqual(["one"]);
  });

  it("still reads the history saved before saving stopped", async () => {
    const w = await boot(["message-tags"]);
    const line = (second: number) =>
      `@time=${at(second)} :alice!u@h PRIVMSG #chan :line ${second}`;
    // Saving stops after freeing a step of the oldest rows, so we keep two rows past that step.
    const saved = w.db.PRUNE_STEP_ROWS + 2;
    w.feed(...Array.from({ length: saved }, (_, at) => line(at + 1)));
    await vi.waitFor(async () => expect(await w.stored()).toHaveLength(saved));
    const add = failingWrites();
    try {
      w.feed(line(saved + 1));
      await w.drain();
    } finally {
      add.mockRestore();
    }
    w.restart();

    expect(await w.loadOlder()).toBe(true);
    expect(w.channelMessages().map((m) => m.content)).toEqual([
      `line ${saved - 1}`,
      `line ${saved}`,
    ]);
    w.feed(line(saved + 2));
    await w.drain();
    expect(await w.stored()).toHaveLength(2);
  });
});

describe("the history disk limit", () => {
  const lines = (count: number) =>
    Array.from({ length: count }, (_, at) =>
      privmsg(`m${at}`, at + 1, `line ${at}`),
    );

  it("trims saved history as soon as the limit is lowered", async () => {
    const w = await boot(FULL_CAPS);
    w.feed(...lines(20));
    await vi.waitFor(async () => expect(await w.stored()).toHaveLength(20));
    const used = await w.db.usageBytes();

    w.useStore.getState().updateGlobalSettings({
      historyLimitMb: used / 2 / 1_000_000,
    });

    await vi.waitFor(async () =>
      expect(await w.db.usageBytes()).toBeLessThanOrEqual(used / 2),
    );
  });

  it("counts the disk space the saved rows take, about three times their bytes", async () => {
    const w = await boot(FULL_CAPS);
    w.feed(...lines(20));
    await vi.waitFor(async () => expect(await w.stored()).toHaveLength(20));
    const used = await w.db.usageBytes();
    const { historyDiskBytes } = await import(
      "../../src/store/handlers/history"
    );
    expect(await historyDiskBytes()).toBe(3 * used);

    w.useStore.getState().updateGlobalSettings({
      historyLimitMb: (3 * used) / 2 / 1_000_000,
    });

    await vi.waitFor(async () =>
      expect(await w.db.usageBytes()).toBeLessThanOrEqual(used / 2),
    );
  });

  it("trims history saved over a limit lowered in an earlier session when the app starts", async () => {
    globalThis.indexedDB = new IDBFactory();
    vi.resetModules();
    const earlier = await import("../../src/lib/history/historyDb");
    await earlier.appendRows(
      Array.from({ length: 20 }, (_, at) => ({
        server: SERVER,
        target: "#chan",
        time: BASE + at,
        key: `k${at}`,
        raw: privmsg(`m${at}`, at, `line ${at}`),
      })),
    );
    const used = await earlier.usageBytes();
    // The test setup stands in an empty localStorage, so we hand the store the saved setting.
    vi.mocked(localStorage.getItem).mockImplementation((key) =>
      key === "globalSettings"
        ? JSON.stringify({ historyLimitMb: used / 2 / 1_000_000 })
        : null,
    );

    try {
      vi.resetModules();
      await import("../../src/store");
      const db = await import("../../src/lib/history/historyDb");

      await vi.waitFor(async () =>
        expect(await db.usageBytes()).toBeLessThanOrEqual(used / 2),
      );
    } finally {
      vi.mocked(localStorage.getItem).mockReset();
    }
  });
});

describe("local history without chathistory", () => {
  let w: World;

  beforeEach(async () => {
    w = await boot(["message-tags"]);
  });

  it("stores lines without a msgid", async () => {
    w.feed(
      `@time=${at(1)} :alice!u@h PRIVMSG #chan :one`,
      ":alice!u@h PRIVMSG #chan :two",
    );

    await vi.waitFor(async () => expect(await w.stored()).toHaveLength(2));
  });

  it("replays the newest stored page once when the chat is shown", async () => {
    w.feed(
      `@time=${at(1)} :alice!u@h PRIVMSG #chan :one`,
      `@time=${at(4)} :alice!u@h PRIVMSG #chan :two`,
    );
    await vi.waitFor(async () => expect(await w.stored()).toHaveLength(2));
    w.restart();

    w.showSaved();

    await vi.waitFor(() => expect(w.channelMessages()).toHaveLength(2));

    w.showSaved();
    await w.drain();

    expect(w.channelMessages()).toHaveLength(2);
  });

  it("stores no rows for joins, parts, quits and nick changes", async () => {
    w.feed(
      `@time=${at(1)} :carol!u@h JOIN #chan`,
      `@time=${at(2)} :carol!u@h PART #chan :bye`,
      `@time=${at(3)} :alice!u@h QUIT :gone`,
      `@time=${at(4)} :bob!u@h NICK :bobby`,
      `@time=${at(5)} :alice!u@h PRIVMSG #chan :after`,
    );

    await vi.waitFor(async () => expect(await w.stored()).toHaveLength(1));
    await w.drain();
    expect((await w.stored()).map((row) => row.raw)).toEqual([
      expect.stringContaining("PRIVMSG #chan :after"),
    ]);
  });

  it("shows no saved history when keepHistory is off", async () => {
    w.feed(`@time=${at(1)} :alice!u@h PRIVMSG #chan :one`);
    await vi.waitFor(async () => expect(await w.stored()).toHaveLength(1));
    w.restart();
    w.useStore.getState().updateGlobalSettings({ keepHistory: false });

    w.showSaved();
    await w.drain();

    expect(w.channelMessages()).toEqual([]);
  });

  it("does not replay when another user joins", async () => {
    w.feed(`@time=${at(1)} :alice!u@h PRIVMSG #chan :one`);
    await vi.waitFor(async () => expect(await w.stored()).toHaveLength(1));
    w.restart();

    w.feed(":carol!u@h JOIN #chan");
    await w.drain();

    expect(w.channelMessages().filter((m) => m.type === "message")).toEqual([]);
  });

  it("loads older private messages from disk for a private chat", async () => {
    w.addPrivateChat("bob");
    w.feed(
      `@time=${at(1)} :bob!u@h PRIVMSG ${OWN_NICK} :one`,
      `@time=${at(2)} :bob!u@h PRIVMSG ${OWN_NICK} :two`,
    );
    await vi.waitFor(async () => expect(await w.stored("bob")).toHaveLength(2));
    w.restart();

    await w.loadOlderFor(SERVER, FAR_FUTURE, "bob");

    expect(
      (w.useStore.getState().messages[`${SERVER}-pm-bob`] ?? []).map(
        (m) => m.content,
      ),
    ).toEqual(["one", "two"]);
  });

  const ownPrivateMessage = () => import("../../src/lib/ownPrivateMessage");
  const bobMessages = () =>
    (w.useStore.getState().messages[`${SERVER}-pm-bob`] ?? []).map(
      (m) => m.content,
    );

  it.each(["hello", "one\ntwo"])(
    "shows %j once when we sent it to a private chat that opens afterwards",
    async (text) => {
      const { privateChatForOwnMessage, showOwnPrivateMessage } =
        await ownPrivateMessage();
      w.addPrivateChat("bob");
      const chat = privateChatForOwnMessage(SERVER, "bob");
      const sendTime = vi.spyOn(Date, "now").mockReturnValue(BASE);
      w.ircClient.sendPrivmsgLines(SERVER, "bob", text);
      sendTime.mockRestore();
      showOwnPrivateMessage(
        SERVER,
        chat as NonNullable<typeof chat>,
        w.user(OWN_NICK),
        text,
        null,
      );
      await vi.waitFor(async () =>
        expect(await w.stored("bob")).toHaveLength(text.split("\n").length),
      );

      w.showSaved(SERVER, "bob");
      await w.drain();

      expect(bobMessages()).toEqual([text]);
    },
  );

  it("shows the saved history of a private chat before our message to it from another buffer", async () => {
    const { privateChatForOwnMessage } = await ownPrivateMessage();
    w.addPrivateChat("bob");
    w.feed(`@time=${at(1)} :bob!u@h PRIVMSG ${OWN_NICK} :earlier`);
    await vi.waitFor(async () => expect(await w.stored("bob")).toHaveLength(1));
    w.restart();
    const unread = w.privateChat("bob")?.unreadCount;

    privateChatForOwnMessage(SERVER, "bob");

    await vi.waitFor(() => expect(bobMessages()).toEqual(["earlier"]));
    expect(w.privateChat("bob")?.unreadCount).toBe(unread);
  });

  it("leaves the saved history to the first showing of the chat when the server echoes", async () => {
    w = await boot(["echo-message", "message-tags"]);
    const { privateChatForOwnMessage } = await ownPrivateMessage();
    w.addPrivateChat("bob");
    w.feed(`@time=${at(1)} :bob!u@h PRIVMSG ${OWN_NICK} :earlier`);
    await vi.waitFor(async () => expect(await w.stored("bob")).toHaveLength(1));
    w.restart();

    privateChatForOwnMessage(SERVER, "bob");
    await w.drain();
    expect(bobMessages()).toEqual([]);

    w.showSaved(SERVER, "bob");
    await vi.waitFor(() => expect(bobMessages()).toEqual(["earlier"]));
  });

  it("records our own PRIVMSG on send because the server never echoes it", async () => {
    w.ircClient.sendRaw(SERVER, "PRIVMSG #chan :hello there");

    await vi.waitFor(async () =>
      expect((await w.stored()).map((row) => row.raw)).toEqual([
        expect.stringContaining(
          `obby-own=1 :${OWN_NICK}!${OWN_NICK}@local PRIVMSG #chan :hello there`,
        ),
      ]),
    );
  });
});

describe("local history and encryption", () => {
  let w: World;

  beforeEach(async () => {
    w = await boot([]);
    w.addPrivateChat("bob");
    w.useStore.setState({
      e2eeSessions: {
        [`${SERVER}:bob`]: {
          status: "established",
          scheme: "obby",
          verified: false,
          peerFingerprint: "ab:cd",
        },
      },
    });
  });

  it("never stores private messages with a peer that has an active session", async () => {
    w.feed(
      `:bob!u@h PRIVMSG ${OWN_NICK} :secret in`,
      `:carol!u@h PRIVMSG ${OWN_NICK} :plain in`,
    );
    w.ircClient.sendRaw(SERVER, "PRIVMSG bob :secret out");
    w.ircClient.sendRaw(SERVER, "PRIVMSG carol :plain out");

    await vi.waitFor(async () =>
      expect((await w.stored("carol")).map((row) => row.raw)).toEqual([
        expect.stringContaining("plain in"),
        expect.stringContaining("plain out"),
      ]),
    );
    await w.drain();
    expect(await w.stored("bob")).toEqual([]);
  });

  it("never stores the echo of our own message to a peer with an active session", async () => {
    w = await boot(FULL_CAPS);
    w.addPrivateChat("bob");
    w.addPrivateChat("carol");
    w.useStore.setState({
      e2eeSessions: {
        [`${SERVER}:bob`]: {
          status: "established",
          scheme: "obby",
          verified: false,
          peerFingerprint: "ab:cd",
        },
      },
    });

    w.feed(
      `@msgid=e1;time=${at(1)} :${OWN_NICK}!u@h PRIVMSG bob :secret out`,
      `@msgid=e2;time=${at(2)} :${OWN_NICK}!u@h PRIVMSG carol :plain out`,
    );

    await vi.waitFor(async () =>
      expect(await w.stored("carol")).toHaveLength(1),
    );
    await w.drain();
    expect(await w.stored("bob")).toEqual([]);
  });

  it("never stores OTR ciphertext or other OTR frames", async () => {
    w.feed(
      `:carol!u@h PRIVMSG ${OWN_NICK} :?OTR:AAMD`,
      `:carol!u@h PRIVMSG ${OWN_NICK} :?OTRv23?`,
      `:carol!u@h PRIVMSG ${OWN_NICK} :?OTR|1|2,3,4,x.`,
      `:carol!u@h PRIVMSG ${OWN_NICK} :?OTR Error: nope`,
      `:carol!u@h PRIVMSG ${OWN_NICK} :visible`,
    );
    w.ircClient.sendRaw(SERVER, "PRIVMSG carol :?OTR:AAMD.");

    await vi.waitFor(async () =>
      expect((await w.stored("carol")).map((row) => row.raw)).toEqual([
        expect.stringContaining(":visible"),
      ]),
    );
    await w.drain();
    expect(await w.stored("carol")).toHaveLength(1);
  });
});

describe("keepHistory off", () => {
  it("stores nothing, neither received nor sent", async () => {
    const w = await boot(["message-tags"]);
    w.useStore.getState().updateGlobalSettings({ keepHistory: false });

    w.feed(
      `@time=${at(1)} :alice!u@h PRIVMSG #chan :one`,
      `@time=${at(2)} :alice!u@h JOIN #chan`,
    );
    w.ircClient.sendRaw(SERVER, "PRIVMSG #chan :two");
    await w.drain();

    expect(w.channelMessages().some((m) => m.content === "one")).toBe(true);
    expect(await w.stored()).toEqual([]);
  });

  it("shows an older page asked for the disk when history goes off before it arrives", async () => {
    const w = await boot(FULL_CAPS);
    w.feed(privmsg("m1", 1, "one"));
    await w.drain();
    expect(await w.loadOlder(BASE + 1000)).toBe(true);
    expect(w.chathistoryRequests()).toEqual([
      expect.stringMatching(/^CHATHISTORY BEFORE #chan /),
    ]);

    w.useStore.getState().updateGlobalSettings({ keepHistory: false });
    w.feed(...inBatch("b1", "#chan", page(2, -10, "old")));
    await w.drain();

    expect(w.channelMessages().map((m) => m.content)).toEqual([
      "old line 0",
      "old line 1",
      "one",
    ]);
    expect(w.channel()?.isLoadingHistory).toBeFalsy();
  });

  describe("a refused older page", () => {
    const request = `CHATHISTORY BEFORE #chan timestamp=${at(1)} 50`;
    let w: World;
    const offerMore = () =>
      w.useStore.setState((state) => ({
        servers: state.servers.map((server) => ({
          ...server,
          channels: server.channels.map((c) => ({
            ...c,
            hasMoreHistory: true,
          })),
          privateChats: server.privateChats?.map((pc) => ({
            ...pc,
            hasMoreHistory: true,
          })),
        })),
      }));

    beforeEach(async () => {
      w = await boot(FULL_CAPS);
      w.useStore.getState().updateGlobalSettings({ keepHistory: false });
      w.feed(privmsg("m1", 1, "one"), privmsg("m2", 2, "two"));
      w.addPrivateChat("carol");
      offerMore();
    });

    const askForOlderPage = async () => {
      expect(await w.loadOlder(BASE + 1000)).toBe(true);
      expect(w.chathistoryRequests()).toEqual([request]);
      expect(w.channel()?.isLoadingHistory).toBe(true);
    };

    it.each([
      [
        "an error that names the chat",
        `MESSAGE_ERROR BEFORE #chan timestamp=${at(1)} 50 :Messages could not be retrieved`,
      ],
      [
        "an error that names only the subcommand",
        "MESSAGE_ERROR BEFORE :Messages could not be retrieved",
      ],
      ["an error that names nothing", "MESSAGE_ERROR :Try again later"],
    ])(
      "stops loading after %s, and the same page can be asked for again",
      async (_name, refusal) => {
        await askForOlderPage();

        w.feed(`:irc.test FAIL CHATHISTORY ${refusal}`);
        await w.drain();

        expect(w.channel()?.isLoadingHistory).toBe(false);
        expect(w.channel()?.hasMoreHistory).toBe(true);
        w.sent.length = 0;
        expect(await w.loadOlder(BASE + 1000)).toBe(true);
        expect(w.chathistoryRequests()).toEqual([request]);
        w.feed(...inBatch("r1", "#chan", [privmsg("m0", 0, "zero")]));
        await vi.waitFor(() =>
          expect(w.channelMessages()[0]?.content).toBe("zero"),
        );
        expect(w.channel()?.isLoadingHistory).toBe(false);
      },
    );

    it.each([
      [
        "only the subcommand",
        "MESSAGE_ERROR BEFORE :Messages could not be retrieved",
      ],
      ["nothing", "MESSAGE_ERROR :Try again later"],
    ])(
      "marks the page refused after an error that names %s",
      async (_name, refusal) => {
        await askForOlderPage();

        w.feed(`:irc.test FAIL CHATHISTORY ${refusal}`);
        await w.drain();

        expect(w.channel()?.historyRefusedAt).toEqual(expect.any(Number));
      },
    );

    it.each([
      "INVALID_TARGET #chan :Messages could not be retrieved",
      "INVALID_PARAMS BEFORE :Invalid parameters",
      "UNKNOWN_COMMAND BEFORE :Unknown command",
    ])("is no longer on offer after the final refusal %s", async (refusal) => {
      await askForOlderPage();

      w.feed(`:irc.test FAIL CHATHISTORY ${refusal}`);
      await w.drain();

      expect(w.channel()?.isLoadingHistory).toBe(false);
      expect(w.channel()?.hasMoreHistory).toBe(false);
      expect(w.channel()?.historyRefusedAt).toBeUndefined();
    });

    it("stops a private chat loading after an error that names only the subcommand", async () => {
      expect(await w.loadOlderFor(SERVER, BASE + 1000, "carol")).toBe(true);
      expect(w.privateChat("carol")?.isLoadingHistory).toBe(true);

      w.feed(
        ":irc.test FAIL CHATHISTORY MESSAGE_ERROR BEFORE :Messages could not be retrieved",
      );
      await w.drain();

      expect(w.privateChat("carol")?.isLoadingHistory).toBe(false);
      expect(w.privateChat("carol")?.hasMoreHistory).toBe(true);
    });

    it("leaves a chat that is not loading as it was", async () => {
      w.feed(
        ":irc.test FAIL CHATHISTORY INVALID_PARAMS BEFORE :Invalid parameters",
        ":irc.test FAIL CHATHISTORY MESSAGE_ERROR BEFORE :Messages could not be retrieved",
      );
      await w.drain();

      expect(w.channel()?.hasMoreHistory).toBe(true);
      expect(w.channel()?.historyRefusedAt).toBeUndefined();
      expect(w.privateChat("carol")?.hasMoreHistory).toBe(true);
      expect(w.privateChat("carol")?.historyRefusedAt).toBeUndefined();
    });

    it("leaves a loading chat alone when the refusal names another chat", async () => {
      await askForOlderPage();

      w.feed(
        ":irc.test FAIL CHATHISTORY MESSAGE_ERROR BEFORE carol :Messages could not be retrieved",
      );
      await w.drain();

      expect(w.channel()?.isLoadingHistory).toBe(true);
      expect(w.channel()?.historyRefusedAt).toBeUndefined();
    });

    it("stops loading and ends the offer, quietly, after the server answers the request as an unknown command", async () => {
      await askForOlderPage();

      w.feed(`:irc.test 421 ${OWN_NICK} CHATHISTORY :Unknown command`);
      await w.drain();

      expect(w.channel()?.isLoadingHistory).toBe(false);
      expect(w.channel()?.hasMoreHistory).toBe(false);
      expect(
        w.useStore.getState().messages[`${SERVER}-server-notices`] ?? [],
      ).toEqual([]);
    });

    it.each(["TARGETS", "BETWEEN", "AROUND", "AFTER"])(
      "leaves a loading chat alone after a final refusal of %s, which shows no chat as loading",
      async (subcommand) => {
        await askForOlderPage();

        w.feed(
          `:irc.test FAIL CHATHISTORY INVALID_PARAMS ${subcommand} :Invalid parameters`,
        );
        await w.drain();

        expect(w.channel()?.isLoadingHistory).toBe(true);
        expect(w.channel()?.hasMoreHistory).toBe(true);
        expect(w.channel()?.historyRefusedAt).toBeUndefined();
      },
    );

    it("stops loading in a chat that still holds a request from before local history was turned off", async () => {
      w.useStore.getState().updateGlobalSettings({ keepHistory: true });
      w.ircClient.sendRaw(SERVER, request);
      w.useStore.getState().updateGlobalSettings({ keepHistory: false });
      expect(w.ircClient.loadLatestHistory(SERVER, "#chan")).toBe(true);
      expect(w.channel()?.isLoadingHistory).toBe(true);

      w.feed(
        ":irc.test FAIL CHATHISTORY MESSAGE_ERROR LATEST :Messages could not be retrieved",
      );
      await w.drain();

      expect(w.channel()?.isLoadingHistory).toBe(false);
    });

    it("stops two loading chats and keeps both offers after a final refusal that could be for either", async () => {
      await askForOlderPage();
      expect(w.ircClient.loadLatestHistory(SERVER, "carol")).toBe(true);
      expect(w.privateChat("carol")?.isLoadingHistory).toBe(true);

      w.feed(
        ":irc.test FAIL CHATHISTORY INVALID_PARAMS BEFORE :Invalid parameters",
      );
      await w.drain();

      expect(w.channel()?.isLoadingHistory).toBe(false);
      expect(w.privateChat("carol")?.isLoadingHistory).toBe(false);
      expect(w.channel()?.hasMoreHistory).toBe(true);
      expect(w.privateChat("carol")?.hasMoreHistory).toBe(true);
      expect(w.channel()?.historyRefusedAt).toEqual(expect.any(Number));
    });

    it("is no longer on offer after a final refusal while rows saved earlier lie above the chat", async () => {
      await w.db.appendRows([
        {
          server: SERVER,
          target: "#chan",
          time: BASE - 5000,
          key: "old",
          msgid: "old",
          raw: privmsg("old", -5, "saved earlier"),
        },
      ]);
      await askForOlderPage();

      w.feed(
        ":irc.test FAIL CHATHISTORY INVALID_PARAMS BEFORE :Invalid parameters",
      );
      await w.drain();

      expect(w.channel()?.isLoadingHistory).toBe(false);
      expect(w.channel()?.hasMoreHistory).toBe(false);
    });
  });
});

describe("removing a server", () => {
  let w: World;

  const serverIds = () => w.useStore.getState().servers.map((s) => s.id);
  const confirmTarget = () =>
    w.useStore.getState().ui.removeServerConfirmTarget;

  const seedDisk = async () => {
    w.feed(
      privmsg("m1", 1, "one"),
      privmsg("m2", 2, "two"),
      privmsg("m3", 3, "three"),
    );
    await vi.waitFor(async () => expect(await w.stored()).toHaveLength(3));
  };

  const askToRemove = async () => {
    w.useStore.getState().requestDeleteServer(SERVER);
    await vi.waitFor(() => expect(confirmTarget()).toBe(SERVER));
  };

  beforeEach(async () => {
    w = await boot(FULL_CAPS);
  });

  it("removes a server without saved history directly", async () => {
    w.useStore.getState().requestDeleteServer(SERVER);

    await vi.waitFor(() => expect(serverIds()).toEqual([]));
    expect(confirmTarget()).toBeNull();
  });

  it("asks first when the server has saved history", async () => {
    await seedDisk();

    await askToRemove();

    expect(serverIds()).toEqual([SERVER]);
  });

  it("keeps the saved rows when we keep the history", async () => {
    await seedDisk();
    await askToRemove();

    w.useStore.getState().confirmRemoveServer(false);

    expect(serverIds()).toEqual([]);
    expect(confirmTarget()).toBeNull();
    await w.drain();
    expect(await w.stored()).toHaveLength(3);
  });

  it("deletes the saved rows and gaps when we delete the history", async () => {
    w.feed(privmsg("m1", 1, "one"), privmsg("m2", 2, "two"));
    await vi.waitFor(async () => expect(await w.stored()).toHaveLength(2));
    w.ircClient.sendRaw(SERVER, "CHATHISTORY LATEST #chan * 50");
    w.feed(...inBatch("h1", "#chan", page(50, 1000, "n")));
    await vi.waitFor(async () =>
      expect(await w.db.gapsFor(SERVER, "#chan")).toHaveLength(1),
    );
    await askToRemove();

    w.useStore.getState().confirmRemoveServer(true);

    expect(serverIds()).toEqual([]);
    await vi.waitFor(async () => expect(await w.stored()).toEqual([]));
    expect(await w.db.hasServerHistory(SERVER)).toBe(false);
    expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([]);
  });

  it("leaves the server and its rows alone when we cancel", async () => {
    await seedDisk();
    await askToRemove();

    w.useStore.getState().cancelRemoveServer();

    expect(confirmTarget()).toBeNull();
    expect(serverIds()).toEqual([SERVER]);
    expect(await w.stored()).toHaveLength(3);
  });

  describe("adding the network again", () => {
    const replayedContents = (serverId: string) =>
      (w.useStore.getState().messages[`${serverId}-chan-1`] ?? []).map(
        (m) => m.content,
      );

    const removeKeepingHistory = async () => {
      await seedDisk();
      await askToRemove();
      w.useStore.getState().confirmRemoveServer(false);
      await w.drain();
    };

    const connect = (serverId: string) =>
      w.ircClient.triggerEvent("ready", {
        serverId,
        serverName: "irc.test",
        nickname: "me",
      });

    it("brings the kept history back under a new server id once it connects", async () => {
      await removeKeepingHistory();

      w.addServer("srv2", "irc.test");
      connect("srv2");

      await vi.waitFor(async () =>
        expect(await w.db.hasServerHistory("srv2")).toBe(true),
      );
      expect(await w.db.hasServerHistory(SERVER)).toBe(false);
      await w.loadOlderFor("srv2");
      expect(replayedContents("srv2")).toEqual(["one", "two", "three"]);
    });

    it("keeps the history of bouncer networks apart by netid", async () => {
      w.useStore.setState((state) => ({
        servers: state.servers.map((s) =>
          s.id === SERVER
            ? { ...s, bouncerServerId: "bnc", bouncerNetid: "n1" }
            : s,
        ),
      }));
      await seedDisk();
      w.useStore.setState((state) => ({
        ui: {
          ...state.ui,
          disconnectNetworkConfirmTarget: {
            bouncerServerId: "bnc",
            netid: "n1",
            childServerId: SERVER,
          },
        },
      }));
      w.addServer("bnc", "irc.test", 6667, {
        isBouncerControl: true,
        isRegistered: true,
      });
      w.useStore.getState().confirmDisconnectNetwork(false);
      w.ircClient.triggerEvent("BOUNCER_DELNETWORK_OK", {
        serverId: "bnc",
        netid: "n1",
      });
      await w.drain();

      w.addServer("other", "irc.test", 6667, {
        bouncerServerId: "bnc2",
        bouncerNetid: "n2",
      });
      connect("other");
      await w.drain();
      expect(await w.db.hasServerHistory("other")).toBe(false);

      w.addServer("same", "irc.test", 6667, {
        bouncerServerId: "bnc2",
        bouncerNetid: "n1",
      });
      connect("same");
      await vi.waitFor(async () =>
        expect(await w.db.hasServerHistory("same")).toBe(true),
      );
    });

    it("deletes every bouncer network's history when we disconnect the bouncer and delete it", async () => {
      w.useStore.setState((state) => ({
        servers: state.servers.map((s) =>
          s.id === SERVER
            ? { ...s, bouncerServerId: "bnc", bouncerNetid: "n1" }
            : s,
        ),
      }));
      w.addServer("bnc", "irc.test", 6667, { isBouncerControl: true });
      await seedDisk();
      w.useStore.setState((state) => ({
        ui: { ...state.ui, disconnectConfirmTarget: "bnc" },
      }));

      w.useStore.getState().confirmDisconnectBouncer(true);

      await vi.waitFor(async () =>
        expect(await w.db.hasServerHistory(SERVER)).toBe(false),
      );
      expect(serverIds()).toEqual([]);
    });

    it("shares history between hosts that differ only in case", async () => {
      await removeKeepingHistory();

      w.addServer("srv2", "IRC.Test");
      connect("srv2");

      await vi.waitFor(async () =>
        expect(await w.db.hasServerHistory("srv2")).toBe(true),
      );
      await w.loadOlderFor("srv2");
      expect(replayedContents("srv2")).toEqual(["one", "two", "three"]);
    });

    it("keeps a different port apart", async () => {
      await removeKeepingHistory();

      w.addServer("srv2", "irc.test", 6697);
      connect("srv2");
      await w.drain();

      expect(await w.db.hasServerHistory("srv2")).toBe(false);
      await w.loadOlderFor("srv2");
      expect(replayedContents("srv2")).toEqual([]);
    });

    it("keeps two live servers at one address apart", async () => {
      await seedDisk();

      w.addServer("srv2", "irc.test");
      connect("srv2");
      connect(SERVER);
      await w.drain();

      expect(await w.db.hasServerHistory("srv2")).toBe(false);
      expect(await w.stored()).toHaveLength(3);
      await w.loadOlderFor("srv2");
      expect(replayedContents("srv2")).toEqual([]);
    });

    it("keeps the history of another account on the same network apart", async () => {
      const configs = [
        { id: SERVER, host: "irc.test", port: 6667, nickname: "alice" },
        { id: "srv2", host: "irc.test", port: 6667, nickname: "bob" },
        { id: "srv3", host: "irc.test", port: 6667, nickname: "Alice" },
      ];
      vi.mocked(window.localStorage.getItem).mockImplementation((key) =>
        key === "savedServers" ? JSON.stringify(configs) : null,
      );
      await removeKeepingHistory();

      w.addServer("srv2", "irc.test");
      connect("srv2");
      await w.drain();
      expect(await w.db.hasServerHistory("srv2")).toBe(false);

      w.addServer("srv3", "irc.test");
      connect("srv3");
      await vi.waitFor(async () =>
        expect(await w.db.hasServerHistory("srv3")).toBe(true),
      );
      vi.mocked(window.localStorage.getItem).mockReset();
    });

    it("leaves nothing to adopt after we delete the history", async () => {
      await seedDisk();
      await askToRemove();
      w.useStore.getState().confirmRemoveServer(true);

      w.addServer("srv2", "irc.test");
      connect("srv2");
      await w.drain();

      expect(await w.db.hasServerHistory("srv2")).toBe(false);
      expect(await w.db.hasServerHistory(SERVER)).toBe(false);
    });
  });
});

describe("a server that gains chathistory later", () => {
  let w: World;

  const gainChathistory = () => {
    const server = w.ircClient.servers.get(SERVER) as unknown as {
      capabilities: string[];
    };
    server.capabilities = [...server.capabilities, "draft/chathistory"];
  };

  const requestLatest = (lines: string[]) => {
    w.ircClient.sendRaw(SERVER, "CHATHISTORY LATEST #chan * 50");
    w.feed(...inBatch("h1", "#chan", lines));
  };

  beforeEach(async () => {
    w = await boot(["message-tags"]);
    w.feed(
      `@time=${at(1)} :alice!u@h PRIVMSG #chan :one`,
      `@time=${at(2)} :alice!u@h PRIVMSG #chan :two`,
    );
    await vi.waitFor(async () => expect(await w.stored()).toHaveLength(2));
    gainChathistory();
  });

  it("saves a gap from the newest old row when a full page follows", async () => {
    const before = await w.stored();

    requestLatest(page(50, 1000, "n"));

    await vi.waitFor(async () =>
      expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([
        expect.objectContaining({
          from: BASE + 2000,
          to: BASE + 1000_000,
          lost: false,
        }),
      ]),
    );
    await w.drain();
    const after = await w.stored();
    expect(after).toHaveLength(52);
    expect(after.slice(0, 2)).toEqual(before);
    expect(new Set(after.map((row) => row.key)).size).toBe(52);
  });

  it("keeps the gap open when the page is short", async () => {
    requestLatest(page(10, 1000, "n"));

    await vi.waitFor(async () =>
      expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([
        expect.objectContaining({
          from: BASE + 2000,
          to: BASE + 1000_000,
          lost: false,
        }),
      ]),
    );
    await w.drain();
    expect(await w.stored()).toHaveLength(12);
  });
});

describe("what we record", () => {
  let w: World;

  beforeEach(async () => {
    w = await boot(["message-tags"]);
  });

  it("skips a channel we are not in and stores the first message of a new PM", async () => {
    w.feed(
      `@time=${at(1)} :alice!u@h PRIVMSG #elsewhere :not ours`,
      `@time=${at(2)} :dave!u@h PRIVMSG ${OWN_NICK} :hello`,
    );

    await vi.waitFor(async () =>
      expect((await w.stored("dave")).map((row) => row.raw)).toEqual([
        expect.stringContaining(":hello"),
      ]),
    );
    await w.drain();
    expect(await w.stored("#elsewhere")).toEqual([]);
  });

  it("skips NickServ and credential PMs even when their chats are open", async () => {
    w.addPrivateChat("NickServ");
    w.addPrivateChat("bob");
    w.feed(
      `@time=${at(1)} :NickServ!s@services PRIVMSG ${OWN_NICK} :You are now identified`,
    );
    w.ircClient.sendRaw(SERVER, "PRIVMSG NickServ :IDENTIFY hunter2");
    w.ircClient.sendRaw(SERVER, "PRIVMSG bob :IDENTIFY hunter2");
    w.ircClient.sendRaw(SERVER, "PRIVMSG bob :plain");

    await vi.waitFor(async () =>
      expect((await w.stored("bob")).map((row) => row.raw)).toEqual([
        expect.stringContaining(":plain"),
      ]),
    );
    await w.drain();
    expect(await w.stored("nickserv")).toEqual([]);
  });

  it("records our own tagged PRIVMSG when the server has no echo-message", async () => {
    w.ircClient.sendRaw(SERVER, "@+draft/reply=m1 PRIVMSG #chan :agreed");

    await vi.waitFor(async () =>
      expect((await w.stored()).map((row) => row.raw)).toEqual([
        expect.stringMatching(
          new RegExp(
            `^@\\+draft/reply=m1;time=[^;]+;obby-own=1 :${OWN_NICK}!${OWN_NICK}@local PRIVMSG #chan :agreed$`,
          ),
        ),
      ]),
    );
  });

  it("never stores a typing notification", async () => {
    w.feed(
      `@time=${at(1)};+typing=active :alice!u@h TAGMSG #chan`,
      ...inBatch("h1", "#chan", [
        `@time=${at(2)};+typing=active :alice!u@h TAGMSG #chan`,
      ]),
      `@time=${at(3)} :alice!u@h PRIVMSG #chan :after`,
    );

    await vi.waitFor(async () => expect(await w.stored()).toHaveLength(1));
    await w.drain();
    expect(await w.stored()).toHaveLength(1);
  });

  it("shows our own replayed PM under the current nick and opens no chat for the old nick", async () => {
    w.addPrivateChat("bob");
    w.ircClient.sendRaw(SERVER, "PRIVMSG bob :from the old nick");
    await vi.waitFor(async () => expect(await w.stored("bob")).toHaveLength(1));

    w.restart();
    w.ircClient.nicks.set(SERVER, "renamed");
    (
      w.ircClient as unknown as { currentUsers: Map<string, unknown> }
    ).currentUsers.set(SERVER, w.user("renamed"));
    w.showSaved(SERVER, "bob");

    await vi.waitFor(() =>
      expect(w.useStore.getState().messages[`${SERVER}-pm-bob`]).toHaveLength(
        1,
      ),
    );
    expect(w.useStore.getState().messages[`${SERVER}-pm-bob`][0].userId).toBe(
      "renamed",
    );
    expect(
      w.useStore.getState().servers[0].privateChats?.map((pc) => pc.username),
    ).toEqual(["bob"]);
  });
});

describe("loading older saved messages", () => {
  let w: World;

  const pmKey = `${SERVER}-pm-bob`;
  const pmMessages = () => w.useStore.getState().messages[pmKey] ?? [];

  beforeEach(async () => {
    w = await boot(["message-tags"]);
  });

  it("resolves false and clears loading when nothing older exists", async () => {
    expect(await w.loadOlder()).toBe(false);

    expect(w.channel()?.isLoadingHistory).toBe(false);
    expect(w.channel()?.hasMoreHistory).toBe(false);
  });

  it("offers more for a private chat after a disk replay that left older rows", async () => {
    w.addPrivateChat("bob");
    w.feed(
      ...Array.from(
        { length: 101 },
        (_, index) =>
          `@msgid=b${index};time=${at(index + 1)} :bob!u@h PRIVMSG ${OWN_NICK} :line ${index}`,
      ),
    );
    await vi.waitFor(async () =>
      expect(await w.stored("bob")).toHaveLength(101),
    );
    w.restart();

    w.showSaved(SERVER, "bob");

    await vi.waitFor(() => expect(pmMessages()).toHaveLength(100));
    await vi.waitFor(() =>
      expect(w.privateChat("bob")?.hasMoreHistory).toBe(true),
    );
  });

  it("shows saved private messages on a chathistory server, once each", async () => {
    w = await boot(FULL_CAPS);
    w.addPrivateChat("bob");
    w.feed(
      privmsg("p1", 1, "first", "bob", OWN_NICK),
      privmsg("p2", 2, "second", "bob", OWN_NICK),
    );
    await vi.waitFor(async () => expect(await w.stored("bob")).toHaveLength(2));
    w.restart();

    w.showSaved(SERVER, "bob");
    await vi.waitFor(() => expect(pmMessages()).toHaveLength(2));
    w.feed(
      ...inBatch("latest", "bob", [
        privmsg("p2", 2, "second", "bob", OWN_NICK),
        privmsg("p3", 3, "third", "bob", OWN_NICK),
      ]),
    );

    await vi.waitFor(() =>
      expect(pmMessages().map((m) => m.content)).toEqual([
        "first",
        "second",
        "third",
      ]),
    );
  });

  it("lists senders from loaded messages while history is off", async () => {
    const { listSavedSenders } = await import(
      "../../src/store/handlers/history"
    );
    w.useStore.getState().updateGlobalSettings({ keepHistory: false });
    w.feed(
      `@time=${at(1)} :Bob!u@h PRIVMSG #chan :hi`,
      `@time=${at(2)} :alice!u@h PRIVMSG #chan :yo`,
      `@time=${at(3)} :bob!u@h PRIVMSG #chan :again`,
    );
    await vi.waitFor(() => expect(w.channelMessages()).toHaveLength(3));

    expect(await listSavedSenders()).toEqual(["alice", "bob"]);
  });

  it("keeps rows that share a millisecond across a page boundary", async () => {
    const sameMs = [0, 1, 2].map(
      (index) =>
        `@msgid=s${index};time=${at(5)} :alice!u@h PRIVMSG #chan :same ${index}`,
    );
    w.feed(...sameMs, ...page(99, 10, "n"));
    await vi.waitFor(async () => expect(await w.stored()).toHaveLength(102));
    w.restart();

    w.showSaved();
    await vi.waitFor(() => expect(w.channelMessages()).toHaveLength(100));
    expect(w.channelMessages()[0].msgid).toBe("s2");
    await vi.waitFor(() => expect(w.channel()?.hasMoreHistory).toBe(true));

    expect(
      await w.loadOlder(new Date(w.channelMessages()[0].timestamp).getTime()),
    ).toBe(true);

    await vi.waitFor(() => expect(w.channelMessages()).toHaveLength(102));
    expect(
      w
        .channelMessages()
        .slice(0, 3)
        .map((m) => m.msgid)
        .sort(),
    ).toEqual(["s0", "s1", "s2"]);
    await vi.waitFor(() => expect(w.channel()?.hasMoreHistory).toBe(false));
  });
});
