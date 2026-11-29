import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  installLocalStorageBacking,
  lsBacking,
} from "../fixtures/localStorageBacking";

type HistoryDb = typeof import("../../src/lib/history/historyDb");
type Store = typeof import("../../src/store").default;

const BOUNCER = "bnc";
// A network deleted earlier, whose history waits under its old id.
const DELETED = "deleted-net";
// The same bouncer logged in as someone else, removed earlier too.
const OTHER_LOGIN = "other-login-net";
// A network of the bouncer while the bouncer is turned off.
const TURNED_OFF = "turned-off-net";

let db: HistoryDb;
let store: Store;

const bouncerConfig = {
  id: BOUNCER,
  name: "bouncer",
  host: "bouncer.example",
  port: 6697,
  nickname: "alice",
  saslAccountName: "alice",
  channels: [],
  isBouncerControl: true,
};

const row = (server: string) => ({
  server,
  target: "#a",
  time: 1000,
  key: `k-${server}`,
  raw: `:bob PRIVMSG #a :hello on ${server}`,
});

async function start() {
  installLocalStorageBacking();
  lsBacking.set(
    "savedServers",
    JSON.stringify([
      bouncerConfig,
      {
        ...bouncerConfig,
        id: TURNED_OFF,
        isBouncerControl: false,
        bouncerServerId: BOUNCER,
        bouncerNetid: "3",
      },
    ]),
  );
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  db = await import("../../src/lib/history/historyDb");
  store = (await import("../../src/store")).default;
  vi.spyOn(
    (await import("../../src/lib/ircClient")).default,
    "removeServer",
  ).mockImplementation(() => {});
  await db.appendRows([row(DELETED), row(OTHER_LOGIN), row(TURNED_OFF)]);
  await db.parkServerHistory(DELETED, "bouncer.example:6697/1#alice");
  await db.parkServerHistory(OTHER_LOGIN, "bouncer.example:6697/1#bob");
  store.setState((state) => ({
    servers: [
      {
        id: BOUNCER,
        name: "bouncer",
        host: "bouncer.example",
        port: 6697,
        channels: [],
        privateChats: [],
        users: [],
        isConnected: true,
        isBouncerControl: true,
        isDisabled: true,
        connectionState: "disconnected",
      },
    ],
    ui: { ...state.ui, disconnectConfirmTarget: BOUNCER },
  }));
}

describe("removing a bouncer and its saved history", () => {
  beforeEach(start);

  afterEach(() => {
    vi.restoreAllMocks();
    lsBacking.clear();
  });

  test("deleting the history also deletes what its earlier networks and turned-off networks saved", async () => {
    store.getState().confirmDisconnectBouncer(true);

    await vi.waitFor(async () => {
      expect(await db.hasServerHistory(DELETED)).toBe(false);
      expect(await db.hasServerHistory(TURNED_OFF)).toBe(false);
    });
    expect(await db.hasServerHistory(OTHER_LOGIN)).toBe(true);
  });

  test("the dialog finds what the bouncer's earlier networks saved under its login", async () => {
    const history = await import("../../src/store/handlers/history");
    const bouncer = store.getState().servers[0];

    expect(await history.hasParkedNetworkHistory(bouncer)).toBe(true);
    await history.deleteParkedNetworkHistory(bouncer);
    expect(await history.hasParkedNetworkHistory(bouncer)).toBe(false);
  });

  test("keeping the history parks what its turned-off networks saved, for when they are added again", async () => {
    store.getState().confirmDisconnectBouncer(false);

    await vi.waitFor(async () =>
      expect(
        await db.adoptParkedHistory("bouncer.example:6697/3#alice", "new-net"),
      ).toBe(true),
    );
    expect(await db.hasServerHistory("new-net")).toBe(true);
    expect(await db.hasServerHistory(DELETED)).toBe(true);
  });
});
