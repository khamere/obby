import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../src/lib/history/historyDb", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/history/historyDb")>()),
  adoptParkedHistory: vi.fn(async () => false),
  parkServerHistory: vi.fn(async () => {}),
}));

import {
  adoptParkedHistory,
  parkServerHistory,
} from "../../src/lib/history/historyDb";
import ircClient from "../../src/lib/ircClient";
import useStore from "../../src/store";
import type { Server } from "../../src/types";
import { installLocalStorageBacking } from "../fixtures/localStorageBacking";

const serverRow = (id: string, extra: Partial<Server> = {}): Server => ({
  id,
  name: id,
  host: "bouncer.example",
  port: 6697,
  channels: [],
  privateChats: [],
  isConnected: true,
  connectionState: "connected",
  users: [],
  ...extra,
});

describe("parked history", () => {
  beforeEach(() => {
    installLocalStorageBacking();
    vi.mocked(adoptParkedHistory).mockClear();
    vi.mocked(parkServerHistory).mockClear();
    vi.spyOn(ircClient, "removeServer").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useStore.setState({ servers: [], bouncers: {} });
  });

  test("a server added again in the same session takes its history on its first connection", async () => {
    vi.spyOn(ircClient, "connect").mockImplementationOnce(
      async (name, _host, port, _nick, _pass, _acc, _saslPass, serverId) => {
        const id = serverId ?? "x";
        // The socket opens, and says so, before connect() resolves.
        ircClient.triggerEvent("connectionStateChange", {
          serverId: id,
          connectionState: "connected",
        });
        return { ...serverRow(id), name, host: "irc.example", port };
      },
    );

    const server = await useStore
      .getState()
      .connect(
        "Example",
        "irc.example",
        6697,
        "Me",
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        true,
      );
    ircClient.triggerEvent("ready", {
      serverId: server.id,
      serverName: "irc.example",
      nickname: "Me",
    });

    expect(adoptParkedHistory).toHaveBeenCalledWith(
      "irc.example:6697#me",
      server.id,
    );
  });
});
