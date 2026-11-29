import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore from "../../src/store";
import type { Message, Server } from "../../src/types";

const message = (id: string, time: number, userId = "me"): Message => ({
  id,
  content: id,
  timestamp: new Date(time),
  userId,
  channelId: "c1",
  serverId: "s1",
  type: "message",
  reactions: [],
  replyMessage: null,
  mentioned: [],
});

const pending = (id: string, localTime: number): Message => ({
  ...message(id, localTime),
  pendingLabel: id,
  status: "pending",
});

const echo = (label: string, serverTime: number) =>
  useStore.getState().confirmPendingMessage("s1", "c1", label, {
    msgid: `m-${label}`,
    timestamp: new Date(serverTime),
  });

const hasLoneSurrogate = (text: string) =>
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
    text,
  );

const shown = () =>
  (useStore.getState().messages["s1-c1"] ?? []).map((m) => m.content);

describe("pending messages", () => {
  beforeEach(() => useStore.setState({ messages: {} }));

  it("keeps a burst in send order when the server stamps later times", () => {
    const { addMessage } = useStore.getState();
    addMessage(pending("one", 1000));
    addMessage(pending("two", 2000));
    echo("one", 9000);
    addMessage(pending("three", 3000));

    expect(shown()).toEqual(["one", "two", "three"]);
    expect(useStore.getState().messages["s1-c1"]?.[0]).toMatchObject({
      msgid: "m-one",
      status: undefined,
    });
  });

  it("shows a pending line below every message while our clock runs behind", () => {
    const { addMessage } = useStore.getState();
    addMessage(message("theirs", 10_000, "them"));
    addMessage(pending("mine", 5_000));

    expect(shown()).toEqual(["theirs", "mine"]);
  });

  it("places our echoed line at the server's time when our clock runs behind", () => {
    const { addMessage } = useStore.getState();
    addMessage(message("theirs", 10_000, "them"));
    addMessage(pending("mine", 5_000));
    echo("mine", 11_000);
    addMessage(message("later", 12_000, "them"));

    expect(shown()).toEqual(["theirs", "mine", "later"]);
    expect(useStore.getState().messages["s1-c1"]?.[1].timestamp).toEqual(
      new Date(11_000),
    );
  });

  it("places our echoed line at the server's time when our clock runs ahead", () => {
    const { addMessage } = useStore.getState();
    addMessage(pending("mine", 20_000));
    echo("mine", 11_000);
    addMessage(message("theirs", 12_000, "them"));

    expect(shown()).toEqual(["mine", "theirs"]);
  });

  it("orders a burst around a line someone else sent in between", () => {
    const { addMessage } = useStore.getState();
    addMessage(pending("one", 1000));
    addMessage(pending("two", 1001));
    echo("one", 9000);
    addMessage(message("theirs", 9500, "them"));
    expect(shown()).toEqual(["one", "theirs", "two"]);

    echo("two", 10_000);
    expect(shown()).toEqual(["one", "theirs", "two"]);
  });

  it("marks a line the server never echoed as failed", () => {
    const { addMessage, failPendingMessage } = useStore.getState();
    addMessage(pending("mine", 5_000));
    failPendingMessage("s1", "c1", "mine");

    expect(useStore.getState().messages["s1-c1"]?.[0].status).toBe("failed");
  });

  describe("sent before the chat went back to show the past", () => {
    const aside = () =>
      useStore
        .getState()
        .historyWindows["s1-c1"]?.present.map((m) => [
          m.content,
          m.status,
          m.msgid,
        ]);

    beforeEach(() =>
      useStore.setState({
        messages: { "s1-c1": [message("old", 500, "them")] },
        historyWindows: {
          "s1-c1": { until: 1000, present: [pending("mine", 5_000)] },
        },
      }),
    );

    afterEach(() => useStore.setState({ historyWindows: {} }));

    it("is confirmed where it is kept when its echo arrives", () => {
      expect(echo("mine", 9_000)).toBe(true);
      expect(aside()).toEqual([["mine", undefined, "m-mine"]]);
      expect(shown()).toEqual(["old"]);
    });

    it("is marked failed where it is kept", () => {
      useStore.getState().failPendingMessage("s1", "c1", "mine", "refused");
      expect(aside()).toEqual([["mine", "failed", undefined]]);
      expect(shown()).toEqual(["old"]);
    });
  });

  it("retries a failed multi-line message as one PRIVMSG per line", () => {
    vi.useFakeTimers();
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    useStore.setState({
      servers: [
        {
          id: "s1",
          channels: [{ id: "c1", name: "#lobby" }],
          privateChats: [],
        } as unknown as Server,
      ],
    });
    useStore.getState().addMessage({
      ...message("f1", 1000),
      content: "one\ntwo",
      status: "failed",
    });

    useStore.getState().resendFailedMessage("f1");

    const label = useStore.getState().messages["s1-c1"]?.[0].pendingLabel;
    expect(sendRaw.mock.calls).toEqual([
      ["s1", `@label=${label} PRIVMSG #lobby :one`],
      ["s1", `@label=${label} PRIVMSG #lobby :two`],
    ]);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("fails a retried message at once while the connection is down", () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    useStore.setState({
      servers: [
        {
          id: "s1",
          channels: [{ id: "c1", name: "#lobby" }],
          privateChats: [],
        } as unknown as Server,
      ],
    });
    useStore
      .getState()
      .addMessage({ ...message("f1", 1000), status: "failed" });

    useStore.getState().resendFailedMessage("f1");

    expect(useStore.getState().messages["s1-c1"]).toMatchObject([
      { id: "f1", status: "failed" },
    ]);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("keeps a retried message pending while lines still wait to leave", () => {
    vi.useFakeTimers();
    vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    const hasWaitingLines = vi
      .spyOn(ircClient, "hasWaitingLines")
      .mockReturnValue(true);
    useStore.setState({
      servers: [
        {
          id: "s1",
          channels: [{ id: "c1", name: "#lobby" }],
          privateChats: [],
        } as unknown as Server,
      ],
    });
    useStore
      .getState()
      .addMessage({ ...message("f1", 1000), status: "failed" });
    const status = () => useStore.getState().messages["s1-c1"]?.[0].status;

    useStore.getState().resendFailedMessage("f1");
    vi.advanceTimersByTime(30_000);
    expect(status()).toBe("pending");
    hasWaitingLines.mockReturnValue(false);
    vi.advanceTimersByTime(30_000);
    expect(status()).toBe("pending");
    vi.advanceTimersByTime(30_000);
    expect(status()).toBe("failed");
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it.each([
    ["ASCII words", "the quick brown fox ".repeat(30).trim(), " "],
    ["CJK", "漢字仮名".repeat(75), ""],
    ["emoji", "\u{1F600}".repeat(200), ""],
    [
      "a mix of one- to four-byte characters",
      "aé漢\u{1F600}\u{1F600}".repeat(45),
      "",
    ],
  ])(
    "retries a failed message of %s in parts that each fit a line",
    (_, content, joint) => {
      vi.useFakeTimers();
      const sendRaw = vi
        .spyOn(ircClient, "sendRaw")
        .mockImplementation(() => {});
      useStore.setState({
        servers: [
          {
            id: "s1",
            channels: [{ id: "c1", name: "#lobby" }],
            privateChats: [],
          } as unknown as Server,
        ],
      });
      useStore.getState().addMessage({
        ...message("f1", 1000),
        content,
        status: "failed",
      });

      useStore.getState().resendFailedMessage("f1");

      const label = useStore.getState().messages["s1-c1"]?.[0].pendingLabel;
      const prefix = `@label=${label} PRIVMSG #lobby :`;
      const lines = sendRaw.mock.calls.map(([, line]) => line);
      expect(lines.length).toBeGreaterThan(1);
      for (const line of lines) {
        expect(line.startsWith(prefix)).toBe(true);
        // A line to #lobby carries 377 bytes.
        expect(
          new TextEncoder().encode(line.slice(prefix.length)).length,
        ).toBeLessThanOrEqual(377);
        expect(hasLoneSurrogate(line)).toBe(false);
      }
      expect(lines.map((line) => line.slice(prefix.length)).join(joint)).toBe(
        content,
      );
      vi.restoreAllMocks();
      vi.useRealTimers();
    },
  );
});
