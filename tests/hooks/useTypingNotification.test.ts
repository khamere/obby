import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTypingNotification } from "../../src/hooks/useTypingNotification";
import ircClient from "../../src/lib/ircClient";

vi.mock("../../src/lib/ircClient", () => ({
  default: { sendTyping: vi.fn() },
}));

const sent = () => vi.mocked(ircClient.sendTyping).mock.calls;

describe("useTypingNotification", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
    vi.mocked(ircClient.sendTyping).mockClear();
  });

  afterEach(() => vi.useRealTimers());

  const setup = (serverId = "server1") =>
    renderHook(
      ({ id }) => useTypingNotification({ serverId: id, enabled: true }),
      { initialProps: { id: serverId } },
    );

  it("tells each chat we type in, however soon after another", () => {
    const { result } = setup();
    result.current.notifyTyping("#a", "h");
    vi.advanceTimersByTime(500);
    result.current.notifyTyping("#b", "h");
    expect(sent()).toEqual([
      ["server1", "#a", true],
      ["server1", "#b", true],
    ]);
  });

  it("tells a chat on another server that we type there", () => {
    const { result, rerender } = setup();
    result.current.notifyTyping("#a", "h");
    rerender({ id: "server2" });
    result.current.notifyTyping("#a", "h");
    expect(sent()).toEqual([
      ["server1", "#a", true],
      ["server2", "#a", true],
    ]);
  });

  it("still tells a chat at most once in three seconds while we type", () => {
    const { result } = setup();
    result.current.notifyTyping("#a", "h");
    vi.advanceTimersByTime(2999);
    result.current.notifyTyping("#a", "he");
    vi.advanceTimersByTime(1);
    result.current.notifyTyping("#a", "hel");
    expect(sent()).toEqual([
      ["server1", "#a", true],
      ["server1", "#a", true],
    ]);
  });

  it("tells the chat at once when the next message is started after a send", () => {
    const { result } = setup();
    result.current.notifyTyping("#a", "h");
    result.current.notifyTypingDone("#a");
    vi.advanceTimersByTime(500);
    result.current.notifyTyping("#a", "n");
    expect(sent()).toEqual([
      ["server1", "#a", true],
      ["server1", "#a", false],
      ["server1", "#a", true],
    ]);
  });

  it("tells the chat we stopped when the text becomes a command", () => {
    const { result } = setup();
    result.current.notifyTyping("#a", "h");
    result.current.notifyTyping("#a", "/join #b");
    expect(sent()).toEqual([
      ["server1", "#a", true],
      ["server1", "#a", false],
    ]);
  });

  it("tells a chat we stopped only after telling it we type", () => {
    const { result } = setup();
    result.current.notifyTypingDone("#a");
    result.current.notifyTyping("#a", "/me waves");
    result.current.notifyTyping("#a", "");
    expect(sent()).toEqual([]);

    result.current.notifyTyping("#a", "h");
    result.current.notifyTyping("#a", "");
    result.current.notifyTypingDone("#a");
    expect(sent()).toEqual([
      ["server1", "#a", true],
      ["server1", "#a", false],
    ]);
  });
});
