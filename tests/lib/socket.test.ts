import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() =>
  vi.fn((_cmd: string, _args?: unknown): Promise<unknown> => Promise.resolve()),
);
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
type NativeEvent = { payload: unknown };
const nativeEvents = vi.hoisted(() => ({
  handlers: [] as Array<(event: NativeEvent) => void>,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((_name: string, handler: (event: NativeEvent) => void) => {
    nativeEvents.handlers.push(handler);
    return Promise.resolve(() => {});
  }),
}));
const platform = vi.hoisted(() => ({ isTauri: vi.fn(() => false) }));
vi.mock("../../src/lib/platformUtils", () => platform);

import {
  createSocket,
  TCPSocket,
  WebSocketWrapper,
} from "../../src/lib/socket";

describe("createSocket", () => {
  beforeEach(() => {
    invoke.mockClear();
    platform.isTauri.mockReturnValue(false);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("uses the browser WebSocket for wss on the web", () => {
    const sockets: string[] = [];
    vi.stubGlobal(
      "WebSocket",
      class {
        constructor(url: string) {
          sockets.push(url);
        }
      },
    );
    const socket = createSocket("wss://bouncer.example:443/socket");
    expect(socket).toBeInstanceOf(WebSocketWrapper);
    expect(sockets).toEqual(["wss://bouncer.example:443/socket"]);
  });

  it("hands wss to the native socket in the apps, path included", () => {
    platform.isTauri.mockReturnValue(true);
    const socket = createSocket("wss://bouncer.example:443/socket?x=1");
    expect(socket).toBeInstanceOf(TCPSocket);
    expect(invoke).toHaveBeenCalledWith(
      "connect",
      expect.objectContaining({
        address: "wss://bouncer.example:443/socket?x=1",
      }),
    );
  });

  it("always uses the native socket for plain IRC addresses", () => {
    const socket = createSocket("ircs://irc.example:6697");
    expect(socket).toBeInstanceOf(TCPSocket);
  });

  it("refuses an unknown scheme", () => {
    expect(() => createSocket("http://irc.example")).toThrow(/Unsupported/);
  });
});

describe("TCPSocket", () => {
  let finishConnect: () => void = () => {};
  beforeEach(() => {
    nativeEvents.handlers.length = 0;
    invoke.mockClear();
    invoke.mockImplementation((cmd: string) =>
      cmd === "connect"
        ? new Promise<void>((resolve) => {
            finishConnect = resolve;
          })
        : Promise.resolve(),
    );
  });
  afterEach(() => {
    invoke.mockImplementation(() => Promise.resolve());
  });

  // A slow connect finishes on the native side after the user gave up on it,
  // and nothing else would ever close that connection.
  it("closes the connection that a connect finishing after close() opened", async () => {
    const socket = new TCPSocket("ircs://irc.example:6697");
    const onopen = vi.fn();
    const onclose = vi.fn();
    socket.onopen = onopen;
    socket.onclose = onclose;

    socket.close();
    finishConnect();

    await vi.waitFor(() => expect(onclose).toHaveBeenCalledTimes(1));
    const connectId = (invoke.mock.calls[0][1] as { clientId: string })
      .clientId;
    expect(invoke).toHaveBeenCalledWith("disconnect", { clientId: connectId });
    expect(onopen).not.toHaveBeenCalled();
    expect(socket.readyState).toBe(3);
  });

  it("does not open a connection the native side reported closed", async () => {
    const socket = new TCPSocket("ircs://irc.example:6697");
    const onopen = vi.fn();
    const onclose = vi.fn();
    socket.onopen = onopen;
    socket.onclose = onclose;
    const clientId = (invoke.mock.calls[0][1] as { clientId: string }).clientId;

    for (const handler of nativeEvents.handlers) {
      handler({ payload: { id: clientId, event: { connected: false } } });
    }
    finishConnect();
    await Promise.resolve();
    await Promise.resolve();

    expect(onclose).toHaveBeenCalledTimes(1);
    expect(onopen).not.toHaveBeenCalled();
    expect(socket.readyState).toBe(3);
    expect(() => socket.send("PING x")).toThrow(/not connected/);
  });

  // A server that throttles or bans a client hangs up right after accepting it,
  // and a caller that only listens for close once open would wait forever.
  it("reports a server that hangs up before the connect returns as a failed connect", async () => {
    const socket = new TCPSocket("ircs://irc.example:6697");
    const onopen = vi.fn();
    const onerror = vi.fn();
    socket.onopen = onopen;
    socket.onerror = onerror;
    const clientId = (invoke.mock.calls[0][1] as { clientId: string }).clientId;

    for (const handler of nativeEvents.handlers) {
      handler({ payload: { id: clientId, event: { connected: false } } });
    }
    finishConnect();
    await Promise.resolve();
    await Promise.resolve();

    expect(onerror).toHaveBeenCalledTimes(1);
    expect(onopen).not.toHaveBeenCalled();
    expect(socket.readyState).toBe(3);
  });

  it("reports a read error before the connect returns only once", () => {
    const socket = new TCPSocket("ircs://irc.example:6697");
    const onerror = vi.fn();
    socket.onerror = onerror;
    const clientId = (invoke.mock.calls[0][1] as { clientId: string }).clientId;

    for (const handler of nativeEvents.handlers) {
      handler({
        payload: {
          id: clientId,
          event: { error: "Read error: reset", connected: false },
        },
      });
    }

    expect(onerror).toHaveBeenCalledTimes(1);
  });

  it("opens normally when nothing closed it first", async () => {
    const socket = new TCPSocket("ircs://irc.example:6697");
    const onopen = vi.fn();
    socket.onopen = onopen;

    finishConnect();

    await vi.waitFor(() => expect(onopen).toHaveBeenCalledTimes(1));
    expect(socket.readyState).toBe(1);
    expect(invoke).not.toHaveBeenCalledWith("disconnect", expect.anything());
  });
});
