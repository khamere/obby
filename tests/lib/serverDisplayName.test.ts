import { describe, expect, test } from "vitest";
import {
  distinctServerName,
  serverDisplayName,
} from "../../src/lib/serverDisplayName";
import type { Server } from "../../src/types";

const server: Server = {
  id: "child",
  name: "uplink.example",
  networkName: "Lowland.Example",
  host: "soju.example",
  port: 443,
  channels: [],
  privateChats: [],
  users: [],
  isConnected: true,
  bouncerServerId: "parent",
  bouncerNetid: "1",
};

describe("serverDisplayName", () => {
  test("prefers the saved soju name before the network snapshot arrives", () => {
    expect(serverDisplayName(server)).toBe("uplink.example");
  });
  test("prefers the live soju name over stale saved and upstream names", () => {
    expect(
      serverDisplayName(server, {
        netid: "1",
        attributes: { name: "My Tracker" },
      }),
    ).toBe("My Tracker");
  });
  test.each<Record<string, string>>([{}, { name: "" }])(
    "a known nameless network falls back to NETWORK, then its saved name",
    (attributes) => {
      const network = { netid: "1", attributes };
      expect(serverDisplayName(server, network)).toBe("Lowland.Example");
      expect(
        serverDisplayName({ ...server, networkName: undefined }, network),
      ).toBe("uplink.example");
    },
  );
  test("an unnamed child falls back to NETWORK", () => {
    expect(serverDisplayName({ ...server, name: "" })).toBe("Lowland.Example");
    expect(
      serverDisplayName({ ...server, name: "", networkName: undefined }),
    ).toBe("");
  });
  test("direct servers and control connections show the name the user typed", () => {
    const direct = { ...server, bouncerNetid: undefined };
    expect(serverDisplayName(direct)).toBe("uplink.example");
    expect(serverDisplayName({ ...direct, name: "Work login" })).toBe(
      "Work login",
    );
    expect(serverDisplayName({ ...direct, isBouncerControl: true })).toBe(
      "uplink.example",
    );
  });
  test("a server named after its address shows NETWORK", () => {
    const direct = { ...server, bouncerNetid: undefined };
    for (const name of [
      "soju.example",
      "SOJU.example",
      "wss://soju.example/webirc",
      "ircs://soju.example:6697",
    ]) {
      expect(serverDisplayName({ ...direct, name })).toBe("Lowland.Example");
    }
    expect(
      serverDisplayName({ ...direct, name: "soju.example", networkName: "" }),
    ).toBe("soju.example");
  });
});

describe("distinctServerName", () => {
  const login = (id: string, fields: Partial<Server> = {}): Server => ({
    id,
    name: "irc.example.com",
    networkName: "ExampleNet",
    host: "irc.example.com",
    port: 6697,
    channels: [],
    privateChats: [],
    users: [],
    isConnected: true,
    ...fields,
  });
  const nicks: Record<string, string> = { a: "alice", b: "bob", c: "carol" };
  const nickOf = (id: string) => nicks[id];

  test("adds the nick when two entries show the same name", () => {
    const servers = [login("a"), login("b"), login("c", { name: "Other" })];
    const state = { servers, bouncers: {} };
    expect(distinctServerName(servers[0], state, nickOf)).toBe(
      "ExampleNet (alice)",
    );
    expect(distinctServerName(servers[1], state, nickOf)).toBe(
      "ExampleNet (bob)",
    );
    expect(distinctServerName(servers[2], state, nickOf)).toBe("Other");
  });

  test("compares names without case", () => {
    const servers = [login("a"), login("b", { networkName: "examplenet" })];
    expect(
      distinctServerName(servers[0], { servers, bouncers: {} }, nickOf),
    ).toBe("ExampleNet (alice)");
  });

  test("reads a bound network's name from the bouncer", () => {
    const servers = [
      login("a", { name: "Tracker" }),
      login("b", {
        name: "Saved",
        bouncerServerId: "bnc",
        bouncerNetid: "1",
      }),
    ];
    const bouncers = {
      bnc: {
        networks: { "1": { netid: "1", attributes: { name: "tracker" } } },
      },
    };
    expect(distinctServerName(servers[0], { servers, bouncers }, nickOf)).toBe(
      "Tracker (alice)",
    );
    expect(distinctServerName(servers[1], { servers, bouncers }, nickOf)).toBe(
      "tracker (bob)",
    );
  });

  test("keeps the name when the nick is not known yet", () => {
    const servers = [login("a"), login("x")];
    expect(
      distinctServerName(servers[1], { servers, bouncers: {} }, nickOf),
    ).toBe("ExampleNet");
  });
});
