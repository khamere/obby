import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore from "../../src/store";
import { registerMessageHandlers } from "../../src/store/handlers/messages";
import type { Message } from "../../src/types";

// When the server refuses a message, the user sees it fail with the reason
// instead of a line that stays "sending" forever.
const pending = (id: string, label: string): Message => ({
  id,
  content: id,
  timestamp: new Date(),
  userId: "me",
  channelId: "c1",
  serverId: "s1",
  type: "message",
  reactions: [],
  replyMessage: null,
  mentioned: [],
  pendingLabel: label,
  status: "pending",
});

const lines = () => useStore.getState().messages["s1-c1"] ?? [];

describe("a refused send", () => {
  let saved: Record<string, unknown[]>;

  beforeEach(() => {
    const c = ircClient as unknown as {
      eventCallbacks: Record<string, unknown[]>;
    };
    saved = c.eventCallbacks;
    c.eventCallbacks = {};
    registerMessageHandlers(useStore);
    useStore.setState({
      messages: {},
      historyWindows: {},
      servers: [
        {
          id: "s1",
          name: "s1",
          host: "irc.test",
          port: 6697,
          isConnected: true,
          channels: [{ id: "c1", name: "#Chan", users: [], messages: [] }],
          privateChats: [],
          users: [],
        },
      ],
    } as never);
  });

  afterEach(() => {
    (
      ircClient as unknown as { eventCallbacks: Record<string, unknown[]> }
    ).eventCallbacks = saved;
    vi.restoreAllMocks();
  });

  it("fails the labelled line with the server's reason", () => {
    useStore.getState().addMessage(pending("one", "l1"));
    useStore.getState().addMessage(pending("two", "l2"));
    ircClient.triggerEvent("SEND_REFUSED", {
      serverId: "s1",
      target: "#chan",
      reason: "Cannot send to channel (+m)",
      label: "l1",
    });
    expect(lines().map((m) => [m.content, m.status, m.failReason])).toEqual([
      ["one", "failed", "Cannot send to channel (+m)"],
      ["two", "pending", undefined],
    ]);
  });

  it("fails the labelled line sent to the channel's ranks", () => {
    useStore.getState().addMessage(pending("one", "l1"));
    ircClient.triggerEvent("SEND_REFUSED", {
      serverId: "s1",
      target: "@#chan",
      reason: "Cannot send to channel (+m)",
      label: "l1",
    });
    expect(lines().map((m) => [m.content, m.status])).toEqual([
      ["one", "failed"],
    ]);
  });

  it("fails the labelled line of a chat that went back to show the past", () => {
    useStore.setState({
      messages: { "s1-c1": [] },
      historyWindows: {
        "s1-c1": { until: 1000, present: [pending("one", "l1")] },
      },
    });
    ircClient.triggerEvent("SEND_REFUSED", {
      serverId: "s1",
      target: "#chan",
      reason: "Cannot send to channel (+m)",
      label: "l1",
    });
    const { historyWindows } = useStore.getState();
    expect(
      historyWindows["s1-c1"]?.present.map((m) => [
        m.content,
        m.status,
        m.failReason,
      ]),
    ).toEqual([["one", "failed", "Cannot send to channel (+m)"]]);
    expect(lines()).toEqual([]);
  });

  it("fails the newest pending line when the refusal has no label", () => {
    useStore.getState().addMessage(pending("one", "l1"));
    useStore.getState().addMessage(pending("two", "l2"));
    ircClient.triggerEvent("SEND_REFUSED", {
      serverId: "s1",
      target: "#chan",
      reason: "You are banned",
    });
    expect(lines().map((m) => [m.content, m.status])).toEqual([
      ["one", "pending"],
      ["two", "failed"],
    ]);
  });

  it("posts the reason into the chat when nothing was pending but we just sent", () => {
    vi.spyOn(ircClient, "takeRecentSend").mockReturnValue(true);
    ircClient.triggerEvent("SEND_REFUSED", {
      serverId: "s1",
      target: "#chan",
      reason: "Cannot send to channel",
    });
    expect(lines().map((m) => [m.type, m.content])).toEqual([
      ["error", "Not delivered: Cannot send to channel"],
    ]);
  });

  it("leaves the newest pending line alone while lines still wait to leave", () => {
    vi.spyOn(ircClient, "hasWaitingLines").mockReturnValue(true);
    vi.spyOn(ircClient, "takeRecentSend").mockReturnValue(true);
    useStore.getState().addMessage(pending("typed", "l1"));
    ircClient.triggerEvent("SEND_REFUSED", {
      serverId: "s1",
      target: "#chan",
      reason: "Cannot send to channel",
    });
    expect(lines().map((m) => [m.type, m.content, m.status])).toEqual([
      ["error", "Not delivered: Cannot send to channel", undefined],
      ["message", "typed", "pending"],
    ]);
  });

  describe("repeated for every line of a long send", () => {
    const refuse = () => {
      vi.advanceTimersByTime(2000);
      ircClient.triggerEvent("SEND_REFUSED", {
        serverId: "s1",
        target: "#chan",
        reason: "Cannot send to channel",
      });
    };
    const said = (content: string): Message => ({
      ...pending(content, "unused"),
      pendingLabel: undefined,
      status: undefined,
    });

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(0);
      vi.spyOn(ircClient, "takeRecentSend").mockReturnValue(true);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const sendIs = (run: number) =>
      vi.spyOn(ircClient, "sendRun").mockReturnValue(run);

    it("is said once while the rest of the send waits", () => {
      vi.spyOn(ircClient, "hasWaitingLines").mockReturnValue(true);
      sendIs(1);
      refuse();
      refuse();
      refuse();
      expect(lines().map((m) => m.type)).toEqual(["error"]);
    });

    it("is said once when every line of the send has left before the refusals come", () => {
      const sockets = (
        ircClient as unknown as { sockets: Map<string, unknown> }
      ).sockets;
      sockets.set("s1", {
        readyState: WebSocket.OPEN,
        send: () => {},
        close: () => {},
      });
      try {
        for (const line of ["one", "two", "three"])
          ircClient.sendRaw("s1", `PRIVMSG #Chan :${line}`);
        refuse();
        refuse();
        refuse();
        expect(lines().map((m) => m.type)).toEqual(["error"]);
      } finally {
        sockets.delete("s1");
      }
    });

    it("is said once for a send whose last line leaves after a later send was given", async () => {
      const sockets = (
        ircClient as unknown as { sockets: Map<string, unknown> }
      ).sockets;
      sockets.set("s1", {
        readyState: WebSocket.OPEN,
        send: () => {},
        close: () => {},
      });
      const refuseNow = () =>
        ircClient.triggerEvent("SEND_REFUSED", {
          serverId: "s1",
          target: "#chan",
          reason: "Cannot send to channel",
        });
      try {
        for (const line of ["1", "2", "3", "4", "5", "6"])
          ircClient.sendRaw("s1", `PRIVMSG #Chan :${line}`);
        refuseNow();
        await Promise.resolve();
        ircClient.sendRaw("s1", "PRIVMSG #Chan :typed");
        vi.advanceTimersByTime(2000);
        refuseNow();
        expect(lines().map((m) => m.type)).toEqual(["error"]);
        vi.advanceTimersByTime(2000);
        refuseNow();
        expect(lines().map((m) => m.type)).toEqual(["error", "error"]);
      } finally {
        sockets.delete("s1");
      }
    });

    it("is said again for a later send that the server refuses with the same words", () => {
      sendIs(1);
      refuse();
      refuse();
      vi.advanceTimersByTime(3_600_000);
      sendIs(2);
      refuse();
      expect(lines().map((m) => m.type)).toEqual(["error", "error"]);
    });

    it("is said again for a later send while lines of the first still wait", () => {
      vi.spyOn(ircClient, "hasWaitingLines").mockReturnValue(true);
      sendIs(1);
      refuse();
      sendIs(2);
      refuse();
      expect(lines().map((m) => m.type)).toEqual(["error", "error"]);
    });

    it("is said once while a typed line waits below it", () => {
      vi.spyOn(ircClient, "hasWaitingLines").mockReturnValue(true);
      sendIs(1);
      refuse();
      useStore.getState().addMessage(pending("typed", "l1"));
      refuse();
      expect(lines().map((m) => [m.type, m.status])).toEqual([
        ["error", undefined],
        ["message", "pending"],
      ]);
    });

    it("is said again after another line came in between", () => {
      sendIs(1);
      refuse();
      vi.advanceTimersByTime(2000);
      useStore.getState().addMessage(said("someone else spoke"));
      refuse();
      expect(lines().map((m) => m.type)).toEqual(["error", "message", "error"]);
    });
  });

  it("fails the line the server refuses as too long, which the refusal does not name", () => {
    const sockets = (ircClient as unknown as { sockets: Map<string, unknown> })
      .sockets;
    sockets.set("s1", {
      readyState: WebSocket.OPEN,
      send: () => {},
      close: () => {},
    });
    try {
      useStore.getState().addMessage(pending("short", "l1"));
      useStore.getState().addMessage(pending("long", "l2"));
      ircClient.sendRaw("s1", "@label=l1 PRIVMSG #Chan :short");
      ircClient.sendRaw("s1", `@label=l2 PRIVMSG #Chan :${"x".repeat(600)}`);
      (
        ircClient as unknown as {
          handleMessage(data: string, serverId: string): void;
        }
      ).handleMessage(":irc.test 417 me :Input line too long", "s1");
      expect(lines().map((m) => [m.content, m.status, m.failReason])).toEqual([
        ["short", "pending", undefined],
        ["long", "failed", "Input line too long"],
      ]);
    } finally {
      sockets.delete("s1");
      ircClient.takeRecentSend("s1", "#chan");
    }
  });

  it("ignores a refusal of something that was not a message, such as a typing notice", () => {
    ircClient.triggerEvent("SEND_REFUSED", {
      serverId: "s1",
      target: "#chan",
      reason: "Cannot send to channel",
    });
    expect(lines()).toEqual([]);
  });
});
