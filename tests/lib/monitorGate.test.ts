import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";

// MONITOR goes out only to servers that advertise it, and that is known
// from ISUPPORT, which arrives after the welcome: requests made before the
// registration burst ends wait for it.
const SERVER = "mon-srv";

function connect(serverId: string) {
  const sent: string[] = [];
  (ircClient as unknown as { sockets: Map<string, unknown> }).sockets.set(
    serverId,
    {
      readyState: WebSocket.OPEN,
      send: (raw: string) => sent.push(raw),
      close: () => {},
    },
  );
  ircClient.servers.set(serverId, {
    id: serverId,
    name: serverId,
    host: "irc.test",
    port: 6697,
    isConnected: true,
    capabilities: [],
    channels: [],
    privateChats: [],
    users: [],
  } as never);
  ircClient.nicks.set(serverId, "me");
  return sent;
}
const feed = (serverId: string, ...lines: string[]) =>
  (
    ircClient as unknown as {
      handleMessage(data: string, serverId: string): void;
    }
  ).handleMessage(lines.join("\r\n"), serverId);

describe("MONITOR gating", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    for (const id of [SERVER, `${SERVER}-2`]) {
      ircClient.disconnect(id);
      ircClient.servers.delete(id);
      ircClient.nicks.delete(id);
    }
  });

  it("waits for the registration burst, then monitors where the server supports it", () => {
    const sent = connect(SERVER);
    feed(SERVER, ":irc.test 001 me :Welcome");
    ircClient.monitorAdd(SERVER, ["alice"]);
    expect(sent.some((l) => l.startsWith("MONITOR"))).toBe(false);
    feed(
      SERVER,
      ":irc.test 005 me MONITOR=100 CHANTYPES=# :are supported by this server",
      ":irc.test 376 me :End of /MOTD command.",
    );
    expect(sent).toContain("MONITOR + alice");
    ircClient.monitorAdd(SERVER, ["bob"]);
    vi.advanceTimersByTime(1000);
    expect(sent).toContain("MONITOR + bob");
  });

  it("spreads a long target list over lines that fit the 512-byte limit", () => {
    const sent = connect(SERVER);
    feed(
      SERVER,
      ":irc.test 001 me :Welcome",
      ":irc.test 005 me MONITOR=100 CHANTYPES=# :are supported by this server",
      ":irc.test 376 me :End of /MOTD command.",
    );
    const nicks = Array.from(
      { length: 50 },
      (_, i) => `friend${String(i).padStart(4, "0")}`,
    );
    ircClient.monitorAdd(SERVER, nicks);
    vi.advanceTimersByTime(1000);
    const lines = sent.filter((l) => l.startsWith("MONITOR + "));
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(510);
    expect(
      lines.flatMap((l) => l.slice("MONITOR + ".length).split(",")),
    ).toEqual(nicks);
  });

  it("names no more targets per line than the server's NICKLEN", () => {
    const sent = connect(SERVER);
    feed(
      SERVER,
      ":irc.test 001 me :Welcome",
      ":irc.test 005 me MONITOR=100 NICKLEN=32 CHANTYPES=# :are supported by this server",
      ":irc.test 376 me :End of /MOTD command.",
    );
    const nicks = Array.from({ length: 40 }, (_, i) => `n${i}`);
    ircClient.monitorAdd(SERVER, nicks);
    vi.advanceTimersByTime(1000);
    const lines = sent.filter((l) => l.startsWith("MONITOR + "));
    const perLine = lines.map((l) => l.slice("MONITOR + ".length).split(","));
    expect(perLine.map((t) => t.length)).toEqual([32, 8]);
    expect(perLine.flat()).toEqual(nicks);
  });

  it("never sends MONITOR to a server without it", () => {
    const id = `${SERVER}-2`;
    const sent = connect(id);
    feed(id, ":bouncer 001 me :Welcome to soju");
    ircClient.monitorAdd(id, ["alice"]);
    feed(
      id,
      ":bouncer 005 me CHANTYPES=# :are supported by this server",
      ":bouncer 422 me :Use /motd to read the message of the day",
    );
    ircClient.monitorAdd(id, ["carol"]);
    vi.advanceTimersByTime(1000);
    expect(sent.filter((l) => l.startsWith("MONITOR"))).toEqual([]);
  });
});

describe("MONITOR after registration", () => {
  const register = (serverId: string) => {
    const sent = connect(serverId);
    feed(
      serverId,
      ":irc.test 001 me :Welcome",
      ":irc.test 005 me MONITOR=1000 CHANTYPES=# :are supported by this server",
      ":irc.test 376 me :End of /MOTD command.",
    );
    return sent;
  };
  const monitorLines = (sent: string[]) =>
    sent.filter((l) => l.startsWith("MONITOR"));

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    ircClient.disconnect(SERVER);
    ircClient.servers.delete(SERVER);
    ircClient.nicks.delete(SERVER);
  });

  it("asks for the nicks of many chats opened at once in one line", () => {
    const sent = register(SERVER);
    for (let i = 0; i < 100; i++) ircClient.monitorAdd(SERVER, [`peer${i}`]);
    expect(monitorLines(sent)).toEqual([]);

    vi.advanceTimersByTime(1000);
    const lines = monitorLines(sent);
    expect(lines.length).toBeLessThan(4);
    expect(
      lines.flatMap((l) => l.slice("MONITOR + ".length).split(",")),
    ).toEqual(Array.from({ length: 100 }, (_, i) => `peer${i}`));
    for (const line of lines) expect(line.length).toBeLessThan(512 - 64);
  });

  it("keeps each line inside 512 bytes when nicks are not ASCII", () => {
    const sent = register(SERVER);
    for (let i = 0; i < 100; i++)
      ircClient.monitorAdd(SERVER, [`ニックネーム${i}`]);
    vi.advanceTimersByTime(1000);
    const lines = monitorLines(sent);
    expect(
      lines.flatMap((l) => l.slice("MONITOR + ".length).split(",")),
    ).toHaveLength(100);
    for (const line of lines)
      expect(new TextEncoder().encode(`${line}\r\n`).length).toBeLessThan(512);
  });

  it("skips a nick removed in another case before the line goes out", () => {
    const sent = register(SERVER);
    ircClient.monitorAdd(SERVER, ["Alice", "bob"]);
    ircClient.monitorRemove(SERVER, ["alice"]);
    vi.advanceTimersByTime(1000);
    expect(monitorLines(sent)).toEqual(["MONITOR - alice", "MONITOR + bob"]);
  });

  it("skips a nick removed before the line goes out", () => {
    const sent = register(SERVER);
    ircClient.monitorAdd(SERVER, ["alice", "bob"]);
    ircClient.monitorRemove(SERVER, ["alice"]);
    vi.advanceTimersByTime(1000);
    expect(monitorLines(sent)).toEqual(["MONITOR - alice", "MONITOR + bob"]);
  });

  it("keeps the nicks asked for on a new connection until it registers", () => {
    register(SERVER);
    ircClient.monitorAdd(SERVER, ["alice"]);
    ircClient.disconnect(SERVER);
    const sent = connect(SERVER);
    feed(SERVER, ":irc.test 001 me :Welcome");
    ircClient.monitorAdd(SERVER, ["bob"]);
    vi.advanceTimersByTime(1000);
    expect(monitorLines(sent)).toEqual([]);

    feed(
      SERVER,
      ":irc.test 005 me MONITOR=1000 CHANTYPES=# :are supported by this server",
      ":irc.test 376 me :End of /MOTD command.",
    );
    expect(monitorLines(sent)).toEqual(["MONITOR + bob"]);
  });
});
