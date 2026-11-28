import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore from "../../src/store";
import { registerMessageHandlers } from "../../src/store/handlers/messages";
import type { Message } from "../../src/types";

// A bouncer whose upstream network is down answers each send with a labelled
// ERR_UNKNOWNERROR that names the command but not the target.
const SERVER = "s400";

const feed = (...lines: string[]) =>
  (
    ircClient as unknown as {
      handleMessage(data: string, serverId: string): void;
    }
  ).handleMessage(lines.join("\r\n"), SERVER);

const pending = (id: string, bufferId: string, label: string): Message => ({
  id,
  content: id,
  timestamp: new Date(),
  userId: "me",
  channelId: bufferId,
  serverId: SERVER,
  type: "message",
  reactions: [],
  replyMessage: null,
  mentioned: [],
  pendingLabel: label,
  status: "pending",
});

const rows = (bufferId: string) =>
  (useStore.getState().messages[`${SERVER}-${bufferId}`] ?? []).map((m) => [
    m.content,
    m.status,
    m.failReason,
  ]);

describe("ERR_UNKNOWNERROR answering a send", () => {
  let saved: Record<string, unknown[]>;
  let replies: unknown[];

  beforeEach(() => {
    const c = ircClient as unknown as {
      eventCallbacks: Record<string, unknown[]>;
    };
    saved = c.eventCallbacks;
    c.eventCallbacks = {};
    registerMessageHandlers(useStore);
    replies = [];
    ircClient.on("SERVER_REPLY", (e) => replies.push(e));
    ircClient.servers.set(SERVER, {
      id: SERVER,
      name: SERVER,
      host: "bouncer.test",
      port: 6697,
      isConnected: true,
      capabilities: ["labeled-response", "batch"],
      channels: [],
      privateChats: [],
      users: [],
    } as never);
    ircClient.nicks.set(SERVER, "me");
    useStore.setState({
      messages: {},
      historyWindows: {},
      servers: [
        {
          id: SERVER,
          name: SERVER,
          host: "bouncer.test",
          port: 6697,
          isConnected: true,
          channels: [{ id: "c1", name: "#chan", users: [], messages: [] }],
          privateChats: [{ id: "p1", username: "friend" }],
          users: [],
        },
      ],
    } as never);
    useStore.getState().addMessage(pending("chan-line", "c1", "l1"));
    useStore.getState().addMessage(pending("pm-line", "p1", "l2"));
  });

  afterEach(() => {
    (
      ircClient as unknown as { eventCallbacks: Record<string, unknown[]> }
    ).eventCallbacks = saved;
    ircClient.servers.delete(SERVER);
  });

  it("fails the pending line its label names, with the server's reason", () => {
    feed(
      "@label=l2 :bouncer.test 400 * PRIVMSG :Disconnected from upstream network",
    );
    expect(rows("p1")).toEqual([
      ["pm-line", "failed", "Disconnected from upstream network"],
    ]);
    expect(rows("c1")).toEqual([["chan-line", "pending", undefined]]);
    expect(replies).toEqual([
      expect.objectContaining({
        numeric: "400",
        text: "PRIVMSG Disconnected from upstream network",
      }),
    ]);
  });

  it("fails the line when the error comes inside its labelled batch", () => {
    feed(
      "@label=l1 :bouncer.test BATCH +b1 labeled-response",
      "@batch=b1 :bouncer.test 400 * PRIVMSG :Disconnected from upstream network",
      ":bouncer.test BATCH -b1",
    );
    expect(rows("c1")).toEqual([
      ["chan-line", "failed", "Disconnected from upstream network"],
    ]);
  });

  it("leaves pending lines alone when the error carries no label", () => {
    feed(":bouncer.test 400 * TAGMSG :Disconnected from upstream network");
    expect(rows("c1")).toEqual([["chan-line", "pending", undefined]]);
    expect(rows("p1")).toEqual([["pm-line", "pending", undefined]]);
    expect(replies).toHaveLength(1);
  });
});
