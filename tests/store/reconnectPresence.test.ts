import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import type { PrivateChat, Server } from "../../src/types";
import { installLocalStorageBacking } from "../fixtures/localStorageBacking";

// Presence of private chats after the link drops and the client dials again
// on its own. Most servers (and every bouncer network) send ISUPPORT after
// the welcome, so MONITOR support is known only once the burst has ended.
class MockWebSocket {
  readyState = 0;
  sent: string[] = [];
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  send(message: string): void {
    this.sent.push(message);
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.(new CloseEvent("close"));
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }

  receive(...lines: string[]): void {
    for (const line of lines) {
      this.onmessage?.(new MessageEvent("message", { data: `${line}\r\n` }));
    }
  }

  linesStarting(prefix: string): string[] {
    return this.sent.filter((line) => line.startsWith(prefix));
  }
}

const sockets: MockWebSocket[] = [];
function nextSocket() {
  const socket = sockets.shift();
  if (!socket) throw new Error("no socket queued");
  return socket;
}
vi.stubGlobal(
  "WebSocket",
  Object.assign(vi.fn(nextSocket), {
    CONNECTING: 0,
    OPEN: 1,
    CLOSING: 2,
    CLOSED: 3,
  }),
);

const serverId = "presence-reconnect-srv";

function storeServer(): Server {
  const found = useStore.getState().servers.find((s) => s.id === serverId);
  if (!found) throw new Error("server missing");
  return found;
}

function chat(nick: string): PrivateChat | undefined {
  return storeServer().privateChats?.find((pc) => pc.username === nick);
}

const welcome = (socket: MockWebSocket) =>
  socket.receive(
    ":irc.example CAP * LS :batch server-time",
    ":irc.example CAP * ACK :batch server-time",
    ":irc.example 001 alice :Welcome",
  );

const endBurst = (socket: MockWebSocket) =>
  socket.receive(
    ":irc.example 005 alice MONITOR=100 CHANTYPES=# :are supported by this server",
    ":irc.example 376 alice :End of /MOTD command.",
  );

async function connect(): Promise<MockWebSocket> {
  const socket = new MockWebSocket();
  sockets.push(socket);
  const connected = ircClient.connect(
    "Net",
    "wss://irc.example/socket",
    443,
    "alice",
    undefined,
    undefined,
    undefined,
    serverId,
  );
  socket.open();
  await connected;
  welcome(socket);
  endBurst(socket);
  return socket;
}

async function reconnect(dropped: MockWebSocket): Promise<MockWebSocket> {
  const socket = new MockWebSocket();
  sockets.push(socket);
  dropped.close();
  await vi.advanceTimersByTimeAsync(3001);
  socket.open();
  await Promise.resolve();
  welcome(socket);
  return socket;
}

describe("private chat presence after the client reconnects on its own", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installLocalStorageBacking();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    sockets.length = 0;
    useStore.setState({
      servers: [
        {
          id: serverId,
          name: "Net",
          host: "irc.example",
          port: 443,
          channels: [],
          privateChats: [],
          isConnected: false,
          connectionState: "connecting",
          users: [],
        },
      ],
      messages: {},
      activeBatches: {},
    } as unknown as Partial<AppState>);
  });

  afterEach(() => {
    ircClient.removeServer(serverId);
    vi.clearAllTimers();
    vi.restoreAllMocks();
    vi.useRealTimers();
    useStore.setState({ servers: [] });
  });

  test("a pinned chat is monitored again once the new connection's burst ends", async () => {
    const first = await connect();
    useStore.getState().openPrivateChat(serverId, "bob");
    const bob = chat("bob");
    if (bob) useStore.getState().pinPrivateChat(serverId, bob.id);
    vi.advanceTimersByTime(1000);
    expect(first.linesStarting("MONITOR + ")).toContain("MONITOR + bob");

    const second = await reconnect(first);
    endBurst(second);

    expect(second.linesStarting("MONITOR + ")).toEqual(["MONITOR + bob"]);
  });

  test("an open chat that is not pinned is monitored again", async () => {
    const first = await connect();
    useStore.getState().openPrivateChat(serverId, "carol");

    const second = await reconnect(first);
    endBurst(second);

    expect(second.linesStarting("MONITOR + ")).toEqual(["MONITOR + carol"]);
  });

  test("presence from the last connection is unknown until the server answers again", async () => {
    const first = await connect();
    useStore.getState().openPrivateChat(serverId, "carol");
    first.receive(":irc.example 730 alice :carol!u@h");
    expect(chat("carol")?.isOnline).toBe(true);

    const second = await reconnect(first);
    expect(chat("carol")?.isOnline).toBeUndefined();

    endBurst(second);
    second.receive(":irc.example 731 alice :carol");
    expect(chat("carol")?.isOnline).toBe(false);
  });

  test("an away message from the last connection is not shown on the next", async () => {
    const first = await connect();
    useStore.getState().openPrivateChat(serverId, "carol");
    first.receive(
      ":irc.example 730 alice :carol!u@h",
      ":irc.example 301 alice carol :lunch",
    );
    expect(chat("carol")?.awayMessage).toBe("lunch");

    const second = await reconnect(first);
    endBurst(second);
    second.receive(":irc.example 730 alice :carol!u@h");

    expect(chat("carol")).toMatchObject({ isOnline: true, isAway: false });
    expect(chat("carol")?.awayMessage).toBeUndefined();
  });

  test("typing notices go out again on a connection that has not refused them", async () => {
    const first = await connect();
    first.receive(":irc.example 421 alice TAGMSG :Unknown command");
    ircClient.sendRaw(serverId, "@+typing=active TAGMSG #lounge");
    expect(first.linesStarting("@+typing")).toEqual([]);

    const second = await reconnect(first);
    endBurst(second);
    ircClient.sendRaw(serverId, "@+typing=active TAGMSG #lounge");

    expect(second.linesStarting("@+typing")).toEqual([
      "@+typing=active TAGMSG #lounge",
    ]);
  });
});
