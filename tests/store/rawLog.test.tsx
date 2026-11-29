import "fake-indexeddb/auto";
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import RawLogPage from "../../src/components/pages/RawLogPage";
import ircClient from "../../src/lib/ircClient";
import useStore from "../../src/store";
import { getRawLog } from "../../src/store/rawLog";

const rawLine = (serverId: string, line: string) =>
  ircClient.triggerEvent("rawLine", { serverId, direction: "rx", line });

describe("network log", () => {
  it("records every line without waking the app's subscribers", () => {
    const listener = vi.fn();
    const unsubscribe = useStore.subscribe(listener);
    rawLine("quiet", "PING :a");
    rawLine("quiet", "PING :b");
    unsubscribe();

    expect(listener).not.toHaveBeenCalled();
    expect(getRawLog("quiet")?.map((entry) => entry.line)).toEqual([
      "PING :a",
      "PING :b",
    ]);
  });

  it("keeps the newest 2000 lines of a connection", () => {
    for (let i = 1; i <= 2005; i++) rawLine("busy", `PING :${i}`);
    const lines = getRawLog("busy") ?? [];
    expect(lines).toHaveLength(2000);
    expect(lines[0].line).toBe("PING :6");
    expect(lines[1999].line).toBe("PING :2005");
  });

  it("shows the lines from before the page opened and those that arrive while it is open", () => {
    rawLine("page", "PING :before");
    render(<RawLogPage page={{ kind: "rawLog", serverId: "page" }} />);
    expect(screen.getByText(/PING :before/)).toBeTruthy();

    act(() => rawLine("page", "PING :after"));
    expect(screen.getByText(/PING :after/)).toBeTruthy();
  });
});
