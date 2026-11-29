import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { IRCClient } from "../../../src/lib/irc/IRCClient";

const SERVER = "srv";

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
}

// Every path under `value` that holds a string containing `needle`.
function pathsHolding(value: unknown, needle: string): string[] {
  const found: string[] = [];
  const seen = new WeakSet<object>();
  const walk = (v: unknown, path: string) => {
    if (typeof v === "string") {
      if (v.includes(needle)) found.push(path);
      return;
    }
    if (!v || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    if (v instanceof Map) {
      for (const [k, x] of v) walk(x, `${path}[${String(k)}]`);
      return;
    }
    if (v instanceof Set) {
      for (const x of v) walk(x, `${path}{}`);
      return;
    }
    for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
  };
  walk(value, "client");
  return found;
}

describe("removing a server", () => {
  let socket: FakeSocket;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "WebSocket",
      Object.assign(
        function construct() {
          socket = new FakeSocket();
          return socket;
        },
        { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 },
      ),
    );
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("leaves none of its passwords in the client", async () => {
    const client = new IRCClient();
    const connected = client.connect(
      "Net",
      "wss://irc.example/socket",
      443,
      "alice",
      "server-pw",
      "alice",
      "sasl-pw",
      SERVER,
    );
    socket.open();
    await connected;
    client.setSaslLogin(SERVER, "alice", "saved-sasl-pw");
    expect(pathsHolding(client, "sasl-pw")).not.toEqual([]);

    client.removeServer(SERVER);

    for (const secret of ["server-pw", "sasl-pw", "saved-sasl-pw"])
      expect(pathsHolding(client, secret)).toEqual([]);
  });
});
