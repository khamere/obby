import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { UnreadIndicator } from "../../../../src/components/ui/QuickActions/resultMeta";
import type { PrivateChat } from "../../../../src/types";

const pm = (overrides: Partial<PrivateChat>): PrivateChat => ({
  id: "pc1",
  username: "alice",
  serverId: "s1",
  unreadCount: 50,
  mentionCount: 50,
  isMentioned: true,
  ...overrides,
});

const badge = (chat: PrivateChat) =>
  render(
    <UnreadIndicator
      result={{
        type: "dm",
        id: "dm-s1-pc1",
        title: "alice",
        serverId: "s1",
        score: 0,
        data: chat,
      }}
    />,
  ).container.textContent;

describe("UnreadIndicator", () => {
  it("shows a count that stops at the loaded lines as a lower bound", () => {
    expect(badge(pm({ hasUnreadBeyondLoaded: true }))).toBe("50+");
    expect(badge(pm({ hasUnreadBeyondLoaded: false }))).toBe("50");
  });
});
