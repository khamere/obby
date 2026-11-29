import { beforeEach, describe, expect, test } from "vitest";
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
