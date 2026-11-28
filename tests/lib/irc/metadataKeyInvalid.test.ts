import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { IRC_DISPATCH } from "../../../src/lib/irc/handlers";
import { IRCClient } from "../../../src/lib/irc/IRCClient";
import type { IRCClientContext } from "../../../src/lib/irc/IRCClientContext";
import ircClient from "../../../src/lib/ircClient";

function failKey(serverId: string, key: string) {
  IRC_DISPATCH.FAIL(
    ircClient as unknown as IRCClientContext,
    serverId,
    "irc.example.com",
    ["METADATA", "KEY_INVALID", key, "Invalid key"],
    undefined,
    "Invalid key",
  );
}

describe("a metadata key the server called invalid", () => {
  afterEach(() => {
    ircClient.disconnect("srv-a");
    ircClient.disconnect("srv-b");
    vi.restoreAllMocks();
  });

  test("is left out of the next request to that server", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    failKey("srv-a", "pronouns");
    ircClient.metadataGet("srv-a", "*", ["avatar", "pronouns", "status"]);
    ircClient.metadataGet("srv-b", "*", ["avatar", "pronouns"]);
    expect(sendRaw.mock.calls).toEqual([
      ["srv-a", "METADATA * GET avatar status"],
      ["srv-b", "METADATA * GET avatar pronouns"],
    ]);
  });

  test("sends no request once every key asked for is invalid", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    failKey("srv-a", "avatar");
    failKey("srv-a", "display-name");
    ircClient.metadataGet("srv-a", "#chan", ["avatar", "display-name"]);
    expect(sendRaw).not.toHaveBeenCalled();
  });

  test("is asked for again after the user connects anew", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    failKey("srv-a", "avatar");
    ircClient.disconnect("srv-a");
    ircClient.metadataGet("srv-a", "#chan", ["avatar"]);
    expect(sendRaw.mock.calls).toEqual([
      ["srv-a", "METADATA #chan GET avatar"],
    ]);
  });
});

describe("a metadata key the server called invalid before a dropped connection", () => {
  class FakeSocket {
    readyState: number = WebSocket.CONNECTING;
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: ((error: unknown) => void) | null = null;
    send(): void {}
    close(): void {
      this.readyState = WebSocket.CLOSED;
      this.onclose?.();
    }
    open(): void {
      this.readyState = WebSocket.OPEN;
      this.onopen?.();
    }
    receive(line: string): void {
      this.onmessage?.({ data: `${line}\r\n` });
    }
  }
  const sockets: FakeSocket[] = [];
  let client: IRCClient;

  beforeEach(() => {
    vi.useFakeTimers();
    sockets.length = 0;
    vi.stubGlobal(
      "WebSocket",
      Object.assign(
        function construct() {
          const socket = new FakeSocket();
          sockets.push(socket);
          return socket;
        },
        { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 },
      ),
    );
    client = new IRCClient();
  });

  afterEach(() => {
    client.removeServer("srv");
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test("is asked for again once the client reconnects on its own", async () => {
    const connected = client.connect(
      "Net",
      "wss://irc.example/socket",
      443,
      "alice",
      undefined,
      undefined,
      undefined,
      "srv",
    );
    sockets[0].open();
    await connected;
    sockets[0].receive(
      ":irc.example FAIL METADATA KEY_INVALID avatar :Invalid key",
    );
    sockets[0].close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sockets.length).toBeGreaterThan(1);
    sockets[sockets.length - 1].open();
    await vi.advanceTimersByTimeAsync(0);

    const sendRaw = vi.spyOn(client, "sendRaw").mockImplementation(() => {});
    client.metadataGet("srv", "#chan", ["avatar"]);
    expect(sendRaw.mock.calls).toEqual([["srv", "METADATA #chan GET avatar"]]);
  });
});
