import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore from "../../src/store";
import type { Server } from "../../src/types";
import {
  installLocalStorageBacking,
  lsBacking,
} from "../fixtures/localStorageBacking";

const addServer = (port: number) =>
  useStore
    .getState()
    .connect(
      "Example",
      "irc.example",
      port,
      "me",
      true,
      undefined,
      "me",
      btoa("secret"),
      undefined,
      undefined,
      undefined,
      true,
    );

const savedServers = () =>
  JSON.parse(lsBacking.get("savedServers") ?? "[]") as { port: number }[];

describe("a new server whose first connection fails", () => {
  beforeEach(() => {
    installLocalStorageBacking();
    useStore.setState({ servers: [], isConnecting: false });
    vi.spyOn(ircClient, "removeServer").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useStore.setState({ servers: [], isConnecting: false });
  });

  test("leaves no entry behind, so the corrected form adds a single server", async () => {
    vi.spyOn(ircClient, "connect").mockRejectedValueOnce(
      new Error("Failed to connect to irc.example:1"),
    );

    await expect(addServer(1)).rejects.toThrow("Failed to connect");

    expect(useStore.getState().servers).toEqual([]);
    expect(useStore.getState().isConnecting).toBe(false);

    vi.spyOn(ircClient, "connect").mockImplementationOnce(
      async (name, _host, port, _nick, _pass, _acc, _saslPass, serverId) =>
        ({
          id: serverId ?? "x",
          name,
          host: "irc.example",
          port,
          channels: [],
          privateChats: [],
          isConnected: true,
          connectionState: "connected",
          users: [],
        }) as Server,
    );
    await addServer(6697);

    expect(useStore.getState().servers.map((s) => s.port)).toEqual([6697]);
    expect(savedServers().map((s) => s.port)).toEqual([6697]);
  });

  test("keeps the entry of a saved server, which can be retried", async () => {
    lsBacking.set(
      "savedServers",
      JSON.stringify([
        {
          id: "saved",
          host: "wss://irc.example:1",
          port: 1,
          nickname: "me",
          saslAccountName: "me",
          channels: [],
          saslEnabled: true,
        },
      ]),
    );
    vi.spyOn(ircClient, "connect").mockRejectedValueOnce(
      new Error("Failed to connect to irc.example:1"),
    );

    await expect(addServer(1)).rejects.toThrow("Failed to connect");

    expect(useStore.getState().servers).toMatchObject([
      { id: "saved", connectionState: "disconnected" },
    ]);
  });

  test("a reconnect without a saved login logs no saved passwords", async () => {
    lsBacking.set(
      "savedServers",
      JSON.stringify([
        {
          id: "other",
          host: "wss://other.example:6697",
          port: 6697,
          nickname: "me",
          channels: [],
          saslEnabled: true,
          saslPassword: btoa("other-secret"),
          password: "server-secret",
        },
      ]),
    );
    useStore.setState({
      servers: [
        {
          id: "unsaved",
          name: "Example",
          host: "irc.example",
          port: 1,
          channels: [],
          privateChats: [],
          isConnected: false,
          connectionState: "disconnected",
          users: [],
        },
      ],
    });
    vi.spyOn(ircClient, "disconnect").mockImplementation(() => {});
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    await useStore.getState().reconnectServer("unsaved");

    const output = JSON.stringify(logged.mock.calls, (_key, value) =>
      value instanceof Error ? value.message : value,
    );
    expect(output).toContain("No saved configuration");
    expect(output).not.toContain("server-secret");
    expect(output).not.toContain(btoa("other-secret"));
  });
});
