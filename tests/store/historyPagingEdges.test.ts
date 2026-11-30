import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it, vi } from "vitest";
import type { AppState } from "../../src/store";
import type { Message } from "../../src/types";

vi.mock("../../src/lib/notificationSounds", () => ({
  playNotificationSound: vi.fn(),
  shouldPlayNotificationSound: vi.fn(() => false),
}));

const SERVER = "srv";
const KEY = `${SERVER}-chan-1`;
const PM_KEY = `${SERVER}-pm-bob`;
const BASE = Date.parse("2026-01-01T12:00:00.000Z");
const WRITE_TIMEOUT_MS = 60_000;
const CAPS = ["draft/chathistory", "message-tags", "draft/event-playback"];
const PAGE = 50;

// The time the server gives each line, which a test can change after boot.
let timeOf = (index: number) => BASE + index * 1000;
const iso = (index: number) => new Date(timeOf(index)).toISOString();
const ids = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => `m${from + index}`);
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// A reconnect fills the gap of a chat in the background one paced page a second.
const PACED_FILL = { timeout: 15_000 };

type World = {
  // The line numbers the server keeps, oldest first.
  has: number[];
  // The line numbers that are joins rather than messages.
  joins: Set<number>;
  // The code the server refuses a subcommand with, if it does.
  refuses?: (subcommand: string) => string | undefined;
};

async function boot({
  refs,
  keepHistory = true,
  limit = PAGE,
}: {
  refs?: string;
  keepHistory?: boolean;
  // The most lines the server sends in one page.
  limit?: number;
} = {}) {
  timeOf = (index) => BASE + index * 1000;
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  const { default: useStore } = await import("../../src/store");
  const { default: ircClient } = await import("../../src/lib/ircClient");
  const db = await import("../../src/lib/history/historyDb");
  const history = await import("../../src/store/handlers/history");
  const sent: string[] = [];
  const world: World = { has: [], joins: new Set() };
  let batchCounter = 0;
  const client = ircClient as unknown as {
    sockets: Map<string, unknown>;
    handleMessage(data: string, serverId: string): void;
  };
  const feed = (...lines: string[]) =>
    client.handleMessage(`${lines.join("\r\n")}\r\n`, SERVER);
  const line = (index: number, target = "#chan") => {
    const tags = `@msgid=m${index};time=${iso(index)}`;
    if (target !== "#chan")
      return `${tags} :${target}!u@h PRIVMSG tester :line ${index}`;
    return world.joins.has(index)
      ? `${tags} :user${index}!u@h JOIN #chan`
      : `${tags} :alice!u@h PRIVMSG #chan :line ${index}`;
  };
  const page = (indexes: number[], target = "#chan") => {
    const id = `b${++batchCounter}`;
    return [
      `:irc.test BATCH +${id} chathistory ${target}`,
      ...indexes.map((index) =>
        line(index, target).replace("@", `@batch=${id};`),
      ),
      `:irc.test BATCH -${id}`,
    ];
  };
  // The server pages the way ergo and soju do: a time bound leaves out every
  // line at that millisecond and a msgid bound leaves out that one line.
  const pick = (
    subcommand: string,
    refs: [string, string][],
    limit: number,
  ): number[] => {
    const all = world.has;
    const [[kind, value] = ["", ""], second] = refs;
    if (subcommand === "LATEST") return all.slice(-limit);
    if (kind === "msgid") {
      const at = all.indexOf(Number(value.slice(1)));
      if (at < 0) return [];
      return subcommand === "BEFORE"
        ? all.slice(Math.max(0, at - limit), at)
        : all.slice(at + 1, at + 1 + limit);
    }
    const at = Date.parse(value);
    if (subcommand === "BEFORE")
      return all.filter((i) => timeOf(i) < at).slice(-limit);
    if (subcommand === "AFTER")
      return all.filter((i) => timeOf(i) > at).slice(0, limit);
    if (subcommand === "BETWEEN" && second) {
      const to = Date.parse(second[1]);
      const inside = all.filter(
        (i) => timeOf(i) > Math.min(at, to) && timeOf(i) < Math.max(at, to),
      );
      return at < to ? inside.slice(0, limit) : inside.slice(-limit);
    }
    return all
      .filter((i) => Math.abs(timeOf(i) - at) <= (limit / 2) * 1000)
      .slice(0, limit);
  };
  const serve = (raw: string) => {
    const request =
      /^CHATHISTORY (LATEST|BEFORE|AFTER|AROUND|BETWEEN) (\S+) ((?:\S+ )+)(\d+)$/.exec(
        raw.trim(),
      );
    if (!request) return;
    const [, subcommand, target, references, asked] = request;
    const code = world.refuses?.(subcommand);
    if (code) {
      setTimeout(
        () =>
          feed(
            `:irc.test FAIL CHATHISTORY ${code} ${subcommand} ${target} :Messages could not be retrieved`,
          ),
        0,
      );
      return;
    }
    const parsed = references
      .trim()
      .split(" ")
      .filter((ref) => ref !== "*")
      .map((ref) => ref.split("=") as [string, string]);
    const picked = pick(subcommand, parsed, Math.min(Number(asked), limit));
    setTimeout(() => feed(...page(picked, target)), 0);
  };
  client.sockets.set(SERVER, {
    readyState: WebSocket.OPEN,
    send: (raw: string) => {
      sent.push(raw.trim());
      serve(raw);
    },
    close: () => {},
  });
  const server = {
    id: SERVER,
    name: "TestNet",
    host: "irc.test",
    port: 6667,
    isConnected: true,
    capabilities: CAPS,
    privateChats: [
      {
        id: "pm-bob",
        username: "bob",
        serverId: SERVER,
        unreadCount: 0,
        isMentioned: false,
      },
    ],
    channels: [
      {
        id: "chan-1",
        name: "#chan",
        isPrivate: false,
        serverId: SERVER,
        unreadCount: 0,
        isMentioned: false,
        readMarker: new Date(BASE).toISOString(),
        messages: [],
        users: [],
      },
    ],
  };
  ircClient.servers.set(SERVER, { ...server, channels: [] } as never);
  ircClient.nicks.set(SERVER, "tester");
  useStore.setState(
    (state) =>
      ({
        servers: [server],
        globalSettings: { ...state.globalSettings, keepHistory },
      }) as unknown as AppState,
  );
  feed(
    `:irc.test 005 tester CHATHISTORY=${limit}${refs ? ` MSGREFTYPES=${refs}` : ""} :are supported by this server`,
  );

  const shown = (key = KEY) =>
    (useStore.getState().messages[key] ?? []).flatMap((m) =>
      m.msgid ? [m.msgid] : [],
    );
  const chat = (key = KEY) => {
    const [current] = useStore.getState().servers;
    return key === KEY ? current.channels[0] : current.privateChats?.[0];
  };
  const requests = (subcommand: string) =>
    sent.filter((raw) => raw.startsWith(`CHATHISTORY ${subcommand} `));
  const saved = async () =>
    (await db.newestEventRows(SERVER, "#chan", 5000)).map((row) => row.msgid);
  // The reader opens the chat, which then sends its requests unpaced.
  const open = (chatId = "chan-1") =>
    useStore.setState((state) => ({
      ui: {
        ...state.ui,
        perServerSelections: {
          ...state.ui.perServerSelections,
          [SERVER]:
            chatId === "chan-1"
              ? { selectedChannelId: chatId, selectedPrivateChatId: null }
              : { selectedChannelId: null, selectedPrivateChatId: chatId },
        },
      },
    }));

  return {
    useStore,
    ircClient,
    db,
    history,
    sent,
    world,
    feed,
    line,
    page,
    shown,
    chat,
    requests,
    saved,
    open,
  };
}

const said = (index: number, chatId = "chan-1"): Message =>
  ({
    id: `live-${index}`,
    msgid: `m${index}`,
    type: "message",
    content: `line ${index}`,
    userId: "alice",
    channelId: chatId,
    serverId: SERVER,
    timestamp: new Date(timeOf(index)),
    reactions: [],
    replyMessage: null,
    mentioned: [],
  }) as Message;

describe("history paging edges", { timeout: 4 * WRITE_TIMEOUT_MS }, () => {
  describe("an older page of joins with saved history turned off", () => {
    async function scrolledIntoJoins(showEvents: boolean) {
      const w = await boot({ refs: "msgid,timestamp", keepHistory: false });
      w.useStore.setState((state) => ({
        globalSettings: { ...state.globalSettings, showEvents },
      }));
      w.world.has = range(0, 199);
      w.world.joins = new Set(range(100, 149));
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.shown()).toEqual(ids(150, 199)));

      await w.history.loadOlderMessages(
        w.useStore,
        SERVER,
        "#chan",
        timeOf(150),
      );
      await vi.waitFor(() => expect(w.requests("BEFORE")).toHaveLength(1));
      await sleep(50);
      return w;
    }

    it("keeps offering older history behind a page of joins it shows", async () => {
      const w = await scrolledIntoJoins(true);
      const messages = w.useStore.getState().messages[KEY] ?? [];
      expect(messages.filter((m) => m.type === "join")).toHaveLength(50);
      expect(w.chat()?.hasMoreHistory).toBe(true);

      await w.history.loadOlderMessages(
        w.useStore,
        SERVER,
        "#chan",
        messages[0].timestamp.getTime(),
      );

      await vi.waitFor(() =>
        expect(w.shown()).toEqual([...ids(50, 99), ...ids(150, 199)]),
      );
    });

    it("asks for nothing older behind a newest page nobody waits on", async () => {
      const w = await boot({ refs: "msgid,timestamp", keepHistory: false });
      w.useStore.setState((state) => ({
        globalSettings: { ...state.globalSettings, showEvents: false },
      }));
      w.world.has = range(0, 99);
      w.world.joins = new Set(range(0, 59));
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.shown()).toEqual(ids(60, 99)));

      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.requests("LATEST")).toHaveLength(2));
      await sleep(50);

      expect(w.requests("BEFORE")).toEqual([]);
      expect(w.chat()?.hasMoreHistory).toBe(true);
    });

    it("asks for the page behind a page of joins it hides", async () => {
      const w = await scrolledIntoJoins(false);

      await vi.waitFor(() =>
        expect(w.shown()).toEqual([...ids(50, 99), ...ids(150, 199)]),
      );
      expect(w.requests("BEFORE")).toEqual([
        `CHATHISTORY BEFORE #chan msgid=m150 ${PAGE}`,
        `CHATHISTORY BEFORE #chan msgid=m100 ${PAGE}`,
      ]);
      expect(w.chat()?.hasMoreHistory).toBe(true);
      expect(w.chat()?.isLoadingHistory).toBe(false);
    });
  });

  describe("a page edge inside a millisecond on a server that pages by time only", () => {
    // Lines from `from` to `to` share one millisecond, every other line has a second of its own.
    const burst = (from: number, to: number) => (index: number) =>
      BASE + (index >= from && index <= to ? from : index) * 1000;

    it("brings the lines of the oldest millisecond the newest page cut in two", async () => {
      const w = await boot({ refs: "timestamp" });
      w.world.has = range(0, 299);
      timeOf = burst(220, 299);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.shown()).toEqual(ids(250, 299)));

      await w.history.loadOlderMessages(
        w.useStore,
        SERVER,
        "#chan",
        timeOf(250),
      );

      await vi.waitFor(() => expect(w.shown()).toEqual(ids(170, 299)));
      expect(await w.saved()).toEqual(ids(170, 299));
    });

    it("saves the start of a millisecond ahead of its lines we held", async () => {
      const w = await boot({ refs: "timestamp" });
      w.world.has = range(0, 299);
      timeOf = burst(200, 299);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.shown()).toEqual(ids(250, 299)));

      await w.history.loadOlderMessages(
        w.useStore,
        SERVER,
        "#chan",
        timeOf(250),
      );

      await vi.waitFor(() => expect(w.shown()).toEqual(ids(150, 299)));
      await vi.waitFor(async () =>
        expect(await w.saved()).toEqual(ids(150, 299)),
      );
    });

    it("brings the lines of the edge millisecond while filling a gap after a reconnect", async () => {
      const w = await boot({ refs: "timestamp" });
      w.world.has = range(0, 99);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.shown()).toEqual(ids(50, 99)));

      w.world.has = range(0, 299);
      timeOf = burst(220, 299);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");

      await vi.waitFor(
        () => expect(w.shown()).toEqual(ids(50, 299)),
        PACED_FILL,
      );
      expect(await w.saved()).toEqual(ids(50, 299));
    });

    it("brings the newer lines of the millisecond a forward fill starts from", async () => {
      const w = await boot({ refs: "timestamp" });
      w.world.has = range(0, 60);
      timeOf = burst(40, 99);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.shown()).toEqual(ids(11, 60)));
      // The chat is closed while lines 61 to 199 arrive, and the newest page leaves a gap after line 60.
      w.useStore.setState({ messages: {} });
      w.world.has = range(0, 199);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.shown()).toEqual(ids(150, 199)));
      await vi.waitFor(async () =>
        expect(await w.db.gapsFor(SERVER, "#chan")).toHaveLength(1),
      );

      await w.history.showSavedMessagesAround(
        w.useStore,
        SERVER,
        "#chan",
        timeOf(30),
      );
      expect(w.shown().at(-1)).toBe("m60");
      await w.history.loadNewerMessages(w.useStore, SERVER, "#chan");

      await vi.waitFor(() => expect(w.shown()).toContain("m100"));
      expect(w.shown()).toEqual(expect.arrayContaining(ids(61, 99)));
    });

    it("brings a millisecond a forward fill starts from when one page from either end cannot hold it", async () => {
      const w = await boot({ refs: "timestamp" });
      timeOf = burst(40, 119);
      w.world.has = range(0, 49);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.shown()).toEqual(ids(0, 49)));
      w.useStore.setState({ messages: {} });
      w.world.has = range(0, 199);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.shown()).toEqual(ids(150, 199)));
      await vi.waitFor(async () =>
        expect(await w.db.gapsFor(SERVER, "#chan")).toHaveLength(1),
      );
      await w.history.showSavedMessagesAround(
        w.useStore,
        SERVER,
        "#chan",
        timeOf(20),
      );

      await w.history.loadNewerMessages(w.useStore, SERVER, "#chan");

      await vi.waitFor(async () =>
        expect(await w.saved()).toEqual(ids(0, 199)),
      );
    });

    it("brings the lines a forward fill leaves inside the millisecond of the gap's newer edge", async () => {
      const w = await boot({ refs: "timestamp" });
      w.world.has = range(0, 60);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.shown()).toEqual(ids(11, 60)));
      w.useStore.setState({ messages: {} });
      w.world.has = range(0, 199);
      timeOf = burst(100, 199);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.shown()).toEqual(ids(150, 199)));
      await vi.waitFor(async () =>
        expect(await w.db.gapsFor(SERVER, "#chan")).toHaveLength(1),
      );
      await w.history.showSavedMessagesAround(
        w.useStore,
        SERVER,
        "#chan",
        timeOf(30),
      );

      await w.history.loadNewerMessages(w.useStore, SERVER, "#chan");

      await vi.waitFor(async () =>
        expect(await w.saved()).toEqual(ids(11, 199)),
      );
    });

    it("brings the lines a reconnect fill leaves inside the millisecond of the gap's older edge", async () => {
      const w = await boot({ refs: "timestamp" });
      timeOf = burst(50, 99);
      w.world.has = range(0, 59);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.shown()).toEqual(ids(10, 59)));

      w.world.has = range(0, 229);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");

      await vi.waitFor(
        () => expect(w.shown()).toEqual(ids(10, 229)),
        PACED_FILL,
      );
      await vi.waitFor(
        async () => expect(await w.saved()).toEqual(ids(10, 229)),
        PACED_FILL,
      );
    });
  });

  describe("a burst of more than a page missed between the read marker and the newest page", () => {
    it("is fetched whole when the reader jumps to the present and scrolls up", async () => {
      const w = await boot({ refs: "timestamp" });
      // Lines 60 to 159 share one millisecond and lines 160 to 259 the next.
      timeOf = (index) =>
        BASE + (index < 60 ? index : index < 160 ? 60 : 61) * 1000;
      w.world.has = range(0, 25);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.shown()).toEqual(ids(0, 25)));
      w.useStore.setState({ messages: {} });
      w.world.has = range(0, 259);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.shown()).toEqual(ids(210, 259)));
      await vi.waitFor(async () =>
        expect(await w.db.gapsFor(SERVER, "#chan")).toHaveLength(1),
      );

      w.open();
      await w.history.showMessagesFromReadMarker(
        w.useStore,
        SERVER,
        "#chan",
        timeOf(59),
      );
      w.history.showPresent(w.useStore, SERVER, "#chan");
      for (let step = 0; step < 15; step++) {
        const [oldest] = w.useStore.getState().messages[KEY] ?? [];
        if (!w.chat()?.hasMoreHistory || !oldest) break;
        await w.history.loadOlderMessages(
          w.useStore,
          SERVER,
          "#chan",
          oldest.timestamp.getTime(),
        );
        await sleep(100);
      }

      await vi.waitFor(async () =>
        expect(await w.saved()).toEqual(ids(0, 259)),
      );
    });
  });

  describe("a millisecond of more lines than two fill pages hold on a server that pages by time only", () => {
    // The chat shows lines 0 to 25 and keeps them while the server gets lines up to 599, of which lines from `burstFrom` on share one millisecond, and the newest page fills the gap in the background.
    async function openedOnMarkerThenPresent(burstFrom: number, limit: number) {
      const w = await boot({ refs: "timestamp", limit });
      timeOf = (index) => BASE + Math.min(index, burstFrom) * 1000;
      w.world.has = range(0, 25);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.shown()).toEqual(ids(0, 25)));
      w.world.has = range(0, 599);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(async () =>
        expect(await w.db.gapsFor(SERVER, "#chan")).not.toEqual([]),
      );
      await vi.waitFor(
        async () =>
          expect(
            (await w.db.gapsFor(SERVER, "#chan")).filter((gap) => !gap.lost),
          ).toEqual([]),
        PACED_FILL,
      );
      await sleep(1500);

      w.open();
      await w.history.showMessagesFromReadMarker(
        w.useStore,
        SERVER,
        "#chan",
        timeOf(20),
      );
      w.history.showPresent(w.useStore, SERVER, "#chan");
      for (let step = 0; step < 40; step++) {
        const [oldest] = w.useStore.getState().messages[KEY] ?? [];
        if (!w.chat()?.hasMoreHistory || !oldest) break;
        await w.history.loadOlderMessages(
          w.useStore,
          SERVER,
          "#chan",
          oldest.timestamp.getTime(),
        );
        await sleep(100);
      }
      return w;
    }

    it.each([
      [314, "both fill pages"],
      [100, "a page of the most lines the server sends"],
    ])(
      "shows and saves every line in order when the burst starts at line %i and needs %s",
      async (burstFrom) => {
        const w = await openedOnMarkerThenPresent(burstFrom, 1000);

        await vi.waitFor(async () =>
          expect(await w.saved()).toEqual(ids(0, 599)),
        );
        await vi.waitFor(() => expect(w.shown()).toEqual(ids(0, 599)));
      },
    );

    it("marks the lines it cannot reach as possibly missing", async () => {
      const w = await openedOnMarkerThenPresent(314, PAGE);

      await vi.waitFor(async () =>
        expect(await w.db.gapsFor(SERVER, "#chan")).toContainEqual(
          expect.objectContaining({
            from: timeOf(314) - 1,
            to: timeOf(314),
            lost: true,
          }),
        ),
      );
      await vi.waitFor(() =>
        expect(
          (w.useStore.getState().messages[KEY] ?? []).some(
            (message) => message.tags?.["obby-local"] === "gap",
          ),
        ).toBe(true),
      );
    });
  });

  describe("a refused forward fill", () => {
    // The chat opens a window on line 30 with a gap from line 60 to the newest page.
    async function windowBeforeGap(code: string) {
      const w = await boot({ refs: "timestamp" });
      w.world.has = range(0, 60);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.shown()).toEqual(ids(11, 60)));
      w.useStore.setState({ messages: {} });
      w.world.has = range(0, 199);
      w.ircClient.requestChathistoryLatest(SERVER, "#chan");
      await vi.waitFor(() => expect(w.shown()).toEqual(ids(150, 199)));
      await vi.waitFor(async () =>
        expect(await w.db.gapsFor(SERVER, "#chan")).toHaveLength(1),
      );
      await w.history.showSavedMessagesAround(
        w.useStore,
        SERVER,
        "#chan",
        timeOf(30),
      );
      w.world.refuses = (subcommand) =>
        subcommand === "AFTER" ? code : undefined;
      return w;
    }

    it.each(["INVALID_PARAMS", "MESSAGE_ERROR"])(
      "tells the list the page did not come and keeps the gap after %s",
      async (code) => {
        const w = await windowBeforeGap(code);
        const onMissed = vi.fn();

        await w.history.loadNewerMessages(
          w.useStore,
          SERVER,
          "#chan",
          onMissed,
        );

        expect(onMissed).toHaveBeenCalledTimes(1);
        expect(w.requests("AFTER")).toHaveLength(1);
        expect(await w.db.gapsFor(SERVER, "#chan")).toMatchObject([
          { lost: false },
        ]);
        w.world.refuses = undefined;
        await w.history.loadNewerMessages(
          w.useStore,
          SERVER,
          "#chan",
          onMissed,
        );
        expect(onMissed).toHaveBeenCalledTimes(1);
        await vi.waitFor(() => expect(w.shown()).toContain("m61"));
      },
    );
  });

  describe("a reconnect in a chat with no saved lines", () => {
    it("fills the lines missed since the newest message the chat shows", async () => {
      const w = await boot({ refs: "msgid,timestamp" });
      // The chat shows a message that came while saving was off.
      w.useStore.setState({ messages: { [KEY]: [said(0)] } });
      w.world.has = range(0, 300);

      w.ircClient.requestChathistoryLatest(SERVER, "#chan");

      await vi.waitFor(
        () => expect(w.shown()).toEqual(ids(0, 300)),
        PACED_FILL,
      );
      await vi.waitFor(
        async () => expect(await w.db.gapsFor(SERVER, "#chan")).toEqual([]),
        PACED_FILL,
      );
    });
  });

  describe("an empty older page that comes right after a full one", () => {
    it("keeps the private chat off older history once the empty page lands", async () => {
      const w = await boot({ refs: "timestamp" });
      const socket = (
        w.ircClient as unknown as {
          sockets: Map<string, { send: (raw: string) => void }>;
        }
      ).sockets.get(SERVER);
      if (socket) socket.send = (raw) => w.sent.push(raw.trim());
      await w.history.loadOlderMessages(w.useStore, SERVER, "bob", timeOf(90));
      await w.history.loadOlderMessages(w.useStore, SERVER, "bob", timeOf(40));
      expect(w.requests("BEFORE")).toHaveLength(2);
      const offers: (boolean | undefined)[] = [];
      const stop = w.useStore.subscribe((state) => {
        const offer = state.servers[0].privateChats?.[0].hasMoreHistory;
        if (offer !== offers.at(-1)) offers.push(offer);
      });

      w.feed(...w.page(range(40, 89), "bob"), ...w.page([], "bob"));
      await sleep(200);
      stop();

      expect(offers.at(-1)).toBe(false);
      expect(offers.slice(offers.indexOf(false))).toEqual([false]);
    });
  });

  describe("a newest page at the message cap", () => {
    it.each([
      ["#chan", KEY, "chan-1"],
      ["bob", PM_KEY, "pm-bob"],
    ])(
      "keeps the newest end of %s when the page holds a line older than every line we hold",
      async (target, key, chatId) => {
        const w = await boot({ refs: "msgid,timestamp" });
        const held = range(1000, 2499).map((index) => said(index, chatId));
        w.useStore.setState({ messages: { [key]: held } });
        // The server keeps one old line we never had and one line newer than ours.
        w.world.has = [5, 2500];

        w.ircClient.requestChathistoryLatest(SERVER, target);
        await vi.waitFor(() => expect(w.shown(key)).toContain("m2500"));

        expect(w.shown(key)).toHaveLength(1500);
        expect(w.shown(key).at(-1)).toBe("m2500");
        expect(w.useStore.getState().historyWindows[key]).toBeUndefined();
      },
    );
  });

  describe("the page beside the oldest millisecond of a private chat", () => {
    it("leaves the chat off older history when it comes after the empty page", async () => {
      const w = await boot({ refs: "timestamp" });
      // The first twelve lines share the oldest millisecond.
      timeOf = (index) => BASE + (index < 12 ? 0 : index) * 1000;
      w.world.has = range(0, 59);
      w.ircClient.requestChathistoryLatest(SERVER, "bob");
      await vi.waitFor(() => expect(w.shown(PM_KEY)).toEqual(ids(10, 59)));
      await sleep(100);
      const socket = (
        w.ircClient as unknown as {
          sockets: Map<string, { send: (raw: string) => void }>;
        }
      ).sockets.get(SERVER);
      const send = socket?.send;
      if (socket && send)
        socket.send = (raw) => {
          if (!raw.startsWith("CHATHISTORY AFTER bob")) {
            send(raw);
            return;
          }
          // The server answers the request from the millisecond's start late.
          w.sent.push(raw.trim());
          setTimeout(() => w.feed(...w.page(range(0, 49), "bob")), 150);
        };

      for (let step = 0; step < 3; step++) {
        const [oldest] = w.useStore.getState().messages[PM_KEY] ?? [];
        if (!w.chat(PM_KEY)?.hasMoreHistory || !oldest) break;
        await w.history.loadOlderMessages(
          w.useStore,
          SERVER,
          "bob",
          oldest.timestamp.getTime(),
        );
        await sleep(300);
      }

      expect(w.shown(PM_KEY)).toEqual(ids(0, 59));
      expect(w.chat(PM_KEY)?.hasMoreHistory).toBe(false);
      expect(w.requests("BEFORE")).toHaveLength(1);
      expect(w.requests("AFTER")).toHaveLength(1);
    });
  });

  describe("saved lines of the oldest millisecond on screen that sit after its shown lines", () => {
    it("are not read back above the lines on screen", async () => {
      const w = await boot({ refs: "timestamp" });
      const T = BASE + 20_000;
      // Lines 10 to 149 share one millisecond.
      timeOf = (i) => (i < 10 ? BASE + i * 1000 : i < 150 ? T : T + 1);
      w.world.has = range(0, 199);
      w.feed(...range(0, 199).map((i) => w.line(i)));
      await vi.waitFor(async () => expect(await w.saved()).toHaveLength(200), {
        timeout: 10_000,
      });
      // The chat shows the start of the millisecond and the lines after it, as a window built before the rest of that millisecond was saved does.
      w.useStore.setState({
        messages: {
          [KEY]: [...range(10, 32), ...range(150, 199)].map((i) => said(i)),
        },
      });
      w.useStore.setState((state) => ({
        servers: state.servers.map((server) => ({
          ...server,
          channels: server.channels.map((c) => ({
            ...c,
            hasMoreHistory: true,
          })),
        })),
      }));

      await w.history.loadOlderMessages(w.useStore, SERVER, "#chan", T);

      await vi.waitFor(() => expect(w.shown()[0]).toBe("m0"));
      expect(w.shown()).toEqual([...ids(0, 32), ...ids(150, 199)]);
    });
  });
});
