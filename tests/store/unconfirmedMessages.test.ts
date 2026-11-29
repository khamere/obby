import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import {
  chathistoryBuffers,
  historyBufferKey,
} from "../../src/store/handlers/batches";
import type { Message } from "../../src/types";

// A line the server has not answered for a while may still arrive, so it says
// so, and the server's copy of it settles the row whichever way it comes back.
const SENT_AT = Date.parse("2026-01-01T12:00:00.000Z");

const row = (overrides: Partial<Message> = {}): Message => ({
  id: "r1",
  content: "hello",
  timestamp: new Date(SENT_AT),
  userId: "me",
  channelId: "c1",
  serverId: "s1",
  type: "message",
  reactions: [],
  replyMessage: null,
  mentioned: [],
  pendingLabel: "l1",
  status: "unconfirmed",
  ...overrides,
});

const rows = () =>
  (useStore.getState().messages["s1-c1"] ?? []).map((m) => [
    m.content,
    m.status,
    m.msgid,
  ]);

const echo = (overrides: Record<string, unknown> = {}) =>
  ircClient.triggerEvent("CHANMSG", {
    serverId: "s1",
    sender: "me",
    channelName: "#chan",
    message: "hello",
    timestamp: new Date(SENT_AT + 2000),
    mtags: { msgid: "m1" },
    ...overrides,
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(SENT_AT);
  vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
  vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
  vi.spyOn(ircClient, "hasCapability").mockReturnValue(true);
  vi.spyOn(ircClient, "hasWaitingLines").mockReturnValue(false);
  vi.spyOn(ircClient, "getCurrentUser").mockReturnValue({
    id: "me",
    username: "me",
    isOnline: true,
  });
  vi.spyOn(ircClient, "getNick").mockReturnValue("me");
  chathistoryBuffers.clear();
  useStore.setState({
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
    messages: {},
    historyWindows: {},
    activeBatches: {},
    processedMessageIds: new Set(),
  } as unknown as AppState);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a line the server has not answered in time", () => {
  it("says it is not confirmed yet rather than not delivered", () => {
    useStore.getState().sendPendingLines({
      serverId: "s1",
      bufferId: "c1",
      target: "#chan",
      lines: ["hello"],
      userId: "me",
      replyMessage: null,
    });
    vi.advanceTimersByTime(30_000);
    expect(rows()).toEqual([["hello", "unconfirmed", undefined]]);
  });

  it("stays refused when the server refused it before the time ran out", () => {
    useStore.getState().sendPendingLines({
      serverId: "s1",
      bufferId: "c1",
      target: "#chan",
      lines: ["hello"],
      userId: "me",
      replyMessage: null,
    });
    const label = useStore.getState().messages["s1-c1"]?.[0].pendingLabel;
    useStore.getState().failPendingMessage("s1", "c1", label ?? "", "banned");
    vi.advanceTimersByTime(30_000);
    expect(rows()).toEqual([["hello", "failed", undefined]]);
  });

  it("is settled by the late echo of its first send after a retry", () => {
    useStore.getState().addMessage(row());
    useStore.getState().resendFailedMessage("r1");

    expect(
      useStore.getState().confirmPendingMessage("s1", "c1", "l1", {
        msgid: "m1",
      }),
    ).toBe(true);
    expect(rows()).toEqual([["hello", undefined, "m1"]]);
  });

  it("keeps waiting for a retry when its first send is refused late", () => {
    useStore.getState().addMessage(row());
    useStore.getState().resendFailedMessage("r1");

    ircClient.triggerEvent("SEND_REFUSED", {
      serverId: "s1",
      target: "#chan",
      reason: "Cannot send to channel",
      label: "l1",
    });
    expect(rows()).toEqual([["hello", "pending", undefined]]);
  });

  it("keeps waiting for a retry when the time of its first send runs out", () => {
    useStore.getState().sendPendingLines({
      serverId: "s1",
      bufferId: "c1",
      target: "#chan",
      lines: ["hello"],
      userId: "me",
      replyMessage: null,
    });
    const [first] = useStore.getState().messages["s1-c1"] ?? [];
    useStore
      .getState()
      .failPendingMessage("s1", "c1", first.pendingLabel ?? "", "banned");
    vi.advanceTimersByTime(10_000);
    useStore.getState().resendFailedMessage(first.id);
    vi.advanceTimersByTime(20_000);
    expect(rows()).toEqual([["hello", "pending", undefined]]);
  });

  it("is settled by our own copy that comes back without its label", () => {
    useStore.getState().addMessage(row());
    echo();
    expect(rows()).toEqual([["hello", undefined, "m1"]]);
  });

  it("is settled by our own copy while it still waits", () => {
    useStore.getState().addMessage(row({ status: "pending" }));
    echo();
    expect(rows()).toEqual([["hello", undefined, "m1"]]);
  });

  it("is left alone by our own copy of other text", () => {
    useStore.getState().addMessage(row());
    echo({ message: "bye" });
    expect(rows()).toEqual([
      ["hello", "unconfirmed", undefined],
      ["bye", undefined, "m1"],
    ]);
  });

  it("stays refused when our own copy of the same text arrives", () => {
    useStore.getState().addMessage(row({ status: "failed" }));
    echo();
    expect(rows()).toEqual([
      ["hello", "failed", undefined],
      ["hello", undefined, "m1"],
    ]);
  });

  describe("in a history page", () => {
    const page = (line: Partial<Message>) => {
      useStore.setState({
        activeBatches: {
          s1: {
            b1: {
              type: "chathistory",
              parameters: ["#chan"],
              events: [],
              startTime: new Date(),
            },
          },
        },
      } as unknown as AppState);
      chathistoryBuffers.set(historyBufferKey("s1", "b1"), [
        row({
          id: "h1",
          msgid: "m1",
          pendingLabel: undefined,
          status: undefined,
          timestamp: new Date(SENT_AT + 2000),
          ...line,
        }),
      ]);
      ircClient.triggerEvent("BATCH_END", { serverId: "s1", batchId: "b1" });
    };

    it("is replaced by the server's copy", () => {
      useStore.getState().addMessage(row());
      page({});
      expect(rows()).toEqual([["hello", undefined, "m1"]]);
    });

    it("adds no copy when its labelled echo comes after the page", () => {
      useStore.getState().addMessage(row({ status: "pending" }));
      page({});
      echo({ mtags: { msgid: "m1", label: "l1" } });
      expect(rows()).toEqual([["hello", undefined, "m1"]]);
    });

    it("is left alone by an older line of ours with the same text", () => {
      useStore.getState().addMessage(row());
      page({ timestamp: new Date(SENT_AT - 3_600_000) });
      expect(rows()).toEqual([
        ["hello", undefined, "m1"],
        ["hello", "unconfirmed", undefined],
      ]);
    });

    it("is left alone by a line of ours with the same text that is already shown", () => {
      useStore.getState().addMessage(
        row({
          id: "shown",
          msgid: "m0",
          pendingLabel: undefined,
          status: undefined,
          timestamp: new Date(SENT_AT - 10_000),
        }),
      );
      useStore.getState().addMessage(row());
      page({ msgid: "m0", timestamp: new Date(SENT_AT - 10_000) });
      expect(rows()).toEqual([
        ["hello", undefined, "m0"],
        ["hello", "unconfirmed", undefined],
      ]);
    });

    it("is left alone by someone else's line with the same text", () => {
      useStore.getState().addMessage(row());
      page({ userId: "alice" });
      expect(rows()).toEqual([
        ["hello", "unconfirmed", undefined],
        ["hello", undefined, "m1"],
      ]);
    });
  });
});

describe("a retried line sent to the channel's ops", () => {
  it("goes back to the same ops, not to the whole channel", () => {
    useStore.getState().sendPendingLines({
      serverId: "s1",
      bufferId: "c1",
      target: "@#Chan",
      statusPrefix: "@",
      lines: ["for ops"],
      userId: "me",
      replyMessage: null,
    });
    const label = useStore.getState().messages["s1-c1"]?.[0].pendingLabel;
    const id = useStore.getState().messages["s1-c1"]?.[0].id ?? "";
    useStore.getState().failPendingMessage("s1", "c1", label ?? "", "banned");
    vi.mocked(ircClient.sendRaw).mockClear();

    useStore.getState().resendFailedMessage(id);

    const sent = vi.mocked(ircClient.sendRaw).mock.calls.map((c) => c[1]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/PRIVMSG @#Chan :for ops$/);
  });
});
