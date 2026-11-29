import { beforeEach, describe, expect, test, vi } from "vitest";
import { servers } from "../../src/store/localStorage";
import { runPendingMigrations } from "../../src/store/migrations";
import {
  installLocalStorageBacking,
  lsBacking,
} from "../fixtures/localStorageBacking";

const login = {
  host: "wss://soju.example",
  port: 6697,
  nickname: "alice",
  channels: [],
  saslEnabled: true,
  saslAccountName: "alice",
  saslPassword: "c2VjcmV0",
  password: "server-pass",
  operUsername: "oper",
  operPassword: "b3Blcg==",
  oauth: { enabled: true, accessToken: "token" },
  addedAt: 1,
};

function savedRows(): Array<Record<string, unknown>> {
  return JSON.parse(lsBacking.get("savedServers") ?? "[]");
}

describe("bouncer network secrets migration", () => {
  beforeEach(() => {
    installLocalStorageBacking();
    lsBacking.set("migrationVersion", "1");
  });

  test("strips the copied login from a bouncer network and keeps its linkage", () => {
    lsBacking.set(
      "savedServers",
      JSON.stringify([
        { id: "bouncer", ...login },
        {
          id: "network",
          name: "Libera",
          ...login,
          bouncerServerId: "bouncer",
          bouncerNetid: "7",
        },
      ]),
    );

    runPendingMigrations();

    const [bouncer, network] = savedRows();
    expect(bouncer).toMatchObject({
      saslPassword: "c2VjcmV0",
      password: "server-pass",
      operPassword: "b3Blcg==",
    });
    expect(network).toMatchObject({
      id: "network",
      name: "Libera",
      bouncerServerId: "bouncer",
      bouncerNetid: "7",
    });
    expect(network.saslPassword).toBeUndefined();
    expect(network.password).toBeUndefined();
    expect(network.operPassword).toBeUndefined();
    expect(network.oauth).toBeUndefined();
    expect(lsBacking.get("migrationVersion")).toBe("2");
  });

  test("keeps an operator password saved for the bouncer network itself", () => {
    lsBacking.set(
      "savedServers",
      JSON.stringify([
        { id: "bouncer", ...login },
        {
          id: "network",
          ...login,
          operUsername: "netoper",
          operPassword: "bmV0b3Blcg==",
          operOnConnect: true,
          bouncerServerId: "bouncer",
          bouncerNetid: "7",
        },
      ]),
    );

    runPendingMigrations();

    const [, network] = savedRows();
    expect(network).toMatchObject({
      operUsername: "netoper",
      operPassword: "bmV0b3Blcg==",
      operOnConnect: true,
    });
    expect(network.saslPassword).toBeUndefined();
    expect(network.password).toBeUndefined();
  });

  test("drops a bouncer network whose bouncer is no longer saved", () => {
    lsBacking.set(
      "savedServers",
      JSON.stringify([
        { id: "direct", ...login },
        {
          id: "orphan",
          ...login,
          bouncerServerId: "removed-bouncer",
          bouncerNetid: "3",
        },
      ]),
    );

    runPendingMigrations();

    expect(savedRows().map((row) => row.id)).toEqual(["direct"]);
  });
});

describe("runPendingMigrations", () => {
  let stored: Record<string, string>;

  beforeEach(() => {
    vi.resetAllMocks();
    stored = {};
    vi.mocked(window.localStorage.getItem).mockImplementation(
      (key) => stored[key] ?? null,
    );
    vi.mocked(window.localStorage.setItem).mockImplementation((key, value) => {
      stored[key] = value;
    });
  });

  test.each([
    ["an object", "{}"],
    ["cut-off JSON", '[{"id":"srv-1"'],
  ])("finishes when the saved server list is %s", (_, raw) => {
    stored.savedServers = raw;

    expect(() => runPendingMigrations()).not.toThrow();
    expect(stored.savedServers).toBe(raw);
    expect(stored.migrationVersion).toBe("2");
  });

  test("passes over a list entry that is not a server record", () => {
    stored.savedServers = JSON.stringify([null, { id: "a" }]);

    expect(() => runPendingMigrations()).not.toThrow();
    expect(JSON.parse(stored.savedServers)[1].addedAt).toBeTypeOf("number");
  });

  test("leaves list entries that are not objects for the loader to drop", () => {
    stored.savedServers = JSON.stringify([
      5,
      "srv",
      [1],
      { id: "a", host: "irc.a" },
    ]);

    runPendingMigrations();

    expect(JSON.parse(stored.savedServers).slice(0, 3)).toEqual([
      5,
      "srv",
      [1],
    ]);
    expect(servers.load().map((s) => s.id)).toEqual(["a"]);
  });

  test("gives saved servers without one an added time", () => {
    stored.savedServers = JSON.stringify([{ id: "a" }, { id: "b" }]);

    runPendingMigrations();

    const saved = JSON.parse(stored.savedServers);
    expect(saved[0].addedAt).toBeLessThan(saved[1].addedAt);
  });
});
