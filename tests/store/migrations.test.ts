import { beforeEach, describe, expect, test, vi } from "vitest";
import { servers } from "../../src/store/localStorage";
import { runPendingMigrations } from "../../src/store/migrations";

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
    expect(stored.migrationVersion).toBe("1");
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
