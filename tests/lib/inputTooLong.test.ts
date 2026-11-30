import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ircClient from "../../src/lib/ircClient";

// A server answers a line longer than 512 bytes with ERR_INPUTTOOLONG, which
// carries neither a target nor the label of the line it refuses.
const SERVER = "too-long-srv";
const LONG = "x".repeat(600);

const feed = (...lines: string[]) =>
  (
    ircClient as unknown as {
      handleMessage(data: string, serverId: string): void;
    }
  ).handleMessage(lines.join("\r\n"), SERVER);

const sockets = () =>
  (ircClient as unknown as { sockets: Map<string, unknown> }).sockets;

describe("ERR_INPUTTOOLONG", () => {
  let failed: unknown[];
  let saved: Record<string, unknown[]>;

  beforeEach(() => {
    const c = ircClient as unknown as {
      eventCallbacks: Record<string, unknown[]>;
    };
    saved = c.eventCallbacks;
    c.eventCallbacks = {};
    failed = [];
    ircClient.on("SEND_FAILED", (e) => failed.push(e));
    ircClient.servers.set(SERVER, {
      id: SERVER,
      name: SERVER,
      host: "irc.test",
      port: 6697,
      isConnected: true,
      capabilities: ["labeled-response", "batch", "echo-message"],
      channels: [],
      privateChats: [],
      users: [],
    } as never);
    ircClient.nicks.set(SERVER, "me");
    sockets().set(SERVER, {
      readyState: WebSocket.OPEN,
      send: () => {},
      close: () => {},
    });
  });

  afterEach(() => {
    (
      ircClient as unknown as { eventCallbacks: Record<string, unknown[]> }
    ).eventCallbacks = saved;
    ircClient.servers.delete(SERVER);
    sockets().delete(SERVER);
  });

  it("fails the over-long line it answers, with the server's reason", () => {
    ircClient.sendRaw(SERVER, "@label=short PRIVMSG #chan :hi");
    ircClient.sendRaw(SERVER, `@label=long PRIVMSG #chan :${LONG}`);
    feed(":irc.test 417 me :Input line too long");
    expect(failed).toEqual([
      { serverId: SERVER, label: "long", reason: "Input line too long" },
    ]);
  });

  it("answers the over-long lines in the order they left", () => {
    ircClient.sendRaw(SERVER, `PRIVMSG #chan :${LONG}`);
    ircClient.sendRaw(SERVER, `@label=second PRIVMSG #chan :${LONG}`);
    feed(":irc.test 417 me :Input line too long");
    expect(failed).toEqual([]);
    feed(":irc.test 417 me :Input line too long");
    expect(failed).toEqual([expect.objectContaining({ label: "second" })]);
  });

  it("ignores a 417 that answers no line of ours, such as one meant for another session", () => {
    ircClient.sendRaw(SERVER, "@label=short PRIVMSG #chan :hi");
    feed(":irc.test 417 me :Input line too long");
    expect(failed).toEqual([]);
  });
});
