import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import { encodeStoredPassword } from "../../src/lib/sasl/storedPassword";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import { readyProcessedServers } from "../../src/store/handlers/connection";
import {
  installLocalStorageBacking,
  lsBacking,
} from "../fixtures/localStorageBacking";

const SERVER = "srv-oper";

function saveOper(operPassword: string) {
  lsBacking.set(
    "savedServers",
    JSON.stringify([
      {
        id: SERVER,
        host: "irc.test",
        port: 6667,
        nickname: "me",
        channels: [],
        operOnConnect: true,
        operUsername: "admin",
        operPassword,
      },
    ]),
  );
}

describe("authenticating as an operator on connect", () => {
  let sendRaw: ReturnType<typeof vi.spyOn>;
  const sentLines = () =>
    sendRaw.mock.calls.map((call: unknown[]) => call[1] as string);

  beforeEach(() => {
    installLocalStorageBacking();
    sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    useStore.setState({
      servers: [
        {
          id: SERVER,
          name: "Test",
          host: "irc.test",
          port: 6667,
          channels: [],
          privateChats: [],
          users: [],
          isConnected: true,
        },
      ],
    } as Partial<AppState>);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    readyProcessedServers.delete(SERVER);
  });

  it.each([
    ["a password in any script", encodeStoredPassword("опер€"), "опер€"],
    ["a password saved without the UTF-8 marker", btoa("operpass"), "operpass"],
  ])("sends %s as typed", (_, stored, typed) => {
    saveOper(stored);
    ircClient.triggerEvent("ready", {
      serverId: SERVER,
      serverName: "irc.test",
      nickname: "me",
    });
    expect(sentLines()).toContain(`OPER admin ${typed}`);
  });
});
