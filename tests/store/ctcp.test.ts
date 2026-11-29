import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore from "../../src/store";
import type { Server } from "../../src/types";

// CTCP requests (VERSION, PING, TIME) are a question to our client: answered
// once and noted in Server Notices, never more often than the network's queue
// can bear, and never for a nick the user ignores or for a whole channel.
const serverId = "ctcp-srv";

function seed() {
  ircClient.nicks.set(serverId, "me");
  useStore.setState((s) => ({
    servers: [
      {
        id: serverId,
        name: "net",
        host: "irc.test",
        port: 6697,
        isConnected: true,
        users: [],
        channels: [
          {
            id: "chan-1",
            name: "#chan",
            isPrivate: false,
            serverId,
            unreadCount: 0,
            isMentioned: false,
            messages: [],
            users: [],
          },
        ],
        privateChats: [],
        capabilities: [],
      } as unknown as Server,
    ],
    messages: {},
    activeBatches: {},
    processedMessageIds: new Set(),
    globalSettings: { ...s.globalSettings, ignoreList: [] },
  }));
}

function feed(...lines: string[]) {
  (
    ircClient as unknown as {
      handleMessage(data: string, serverId: string): void;
    }
  ).handleMessage(lines.join("\r\n"), serverId);
}

const sent = () =>
  vi
    .mocked(ircClient.sendRaw)
    .mock.calls.filter(([id]) => id === serverId)
    .map(([, line]) => line);

const notices = () =>
  (useStore.getState().messages[`${serverId}-server-notices`] ?? []).map(
    (m) => m.content,
  );

const channelRows = () =>
  useStore.getState().messages[`${serverId}-chan-1`] ?? [];

describe("CTCP requests", () => {
  let now = Date.parse("2026-01-01T10:00:00.000Z");

  beforeEach(() => {
    // Each test starts well clear of the previous test's replies.
    now += 60_000;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    seed();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    ircClient.nicks.delete(serverId);
  });

  it("does not answer or note a request from an ignored nick", () => {
    useStore.setState((s) => ({
      globalSettings: { ...s.globalSettings, ignoreList: ["troll!*@*"] },
    }));
    feed(":troll!u@h PRIVMSG me :\u0001VERSION\u0001");
    expect(sent()).toEqual([]);
    expect(notices()).toEqual([]);
  });

  it("does not answer our own request echoed back", () => {
    feed(":me!u@h PRIVMSG alice :\u0001VERSION\u0001");
    expect(sent()).toEqual([]);
    expect(notices()).toEqual([]);
  });

  it("answers at most three requests in ten seconds", () => {
    for (let i = 0; i < 10; i++)
      feed(`:bob${i}!u@h PRIVMSG me :\u0001PING ${i}\u0001`);
    expect(sent()).toEqual([
      "NOTICE bob0 :\u0001PING 0\u0001",
      "NOTICE bob1 :\u0001PING 1\u0001",
      "NOTICE bob2 :\u0001PING 2\u0001",
    ]);
    expect(notices()).toHaveLength(3);

    vi.setSystemTime(now + 10_001);
    feed(":carol!u@h PRIVMSG me :\u0001PING 42\u0001");
    expect(sent()).toContain("NOTICE carol :\u0001PING 42\u0001");
  });

  it("echoes at most 32 characters of a PING argument", () => {
    feed(`:bob!u@h PRIVMSG me :\u0001PING ${"x".repeat(380)}\u0001`);
    expect(sent()).toEqual([`NOTICE bob :\u0001PING ${"x".repeat(32)}\u0001`]);
  });

  it("does not answer a request sent to a channel or show it as a line", () => {
    feed(":bob!u@h PRIVMSG #chan :\u0001VERSION\u0001");
    expect(sent()).toEqual([]);
    expect(channelRows()).toEqual([]);
  });

  it("does not answer or note a request sent to the operators of a channel", () => {
    feed(":bob!u@h PRIVMSG @#chan :\u0001VERSION\u0001");
    expect(sent()).toEqual([]);
    expect(notices()).toEqual([]);
  });

  it("still shows a channel action", () => {
    feed(":bob!u@h PRIVMSG #chan :\u0001ACTION waves\u0001");
    expect(channelRows().map((m) => m.content)).toEqual([
      "\u0001ACTION waves\u0001",
    ]);
  });
});
