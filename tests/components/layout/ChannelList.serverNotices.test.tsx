import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelList } from "../../../src/components/layout/ChannelList";
import useStore from "../../../src/store";
import { reportServerReply } from "../../../src/store/handlers/serverReplies";
import type { Server } from "../../../src/types";

vi.setConfig({ testTimeout: 15_000 });

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn(() => "linux"),
}));

const SID = "s1";

const notice = (content: string) => ({
  id: content,
  type: "notice" as const,
  content,
  timestamp: new Date(),
  userId: "irc.example.com",
  channelId: "server-notices",
  serverId: SID,
  reactions: [],
  replyMessage: null,
  mentioned: [],
});

const row = () =>
  screen.getByText("Server Notices").closest("button") as HTMLElement;

describe("the Server Notices row", () => {
  beforeEach(() => {
    useStore.setState((state) => ({
      servers: [
        {
          id: SID,
          name: "Example",
          host: "irc.example.com",
          port: 6697,
          channels: [],
          privateChats: [],
          users: [],
          isConnected: true,
          connectionState: "connected",
        } as Server,
      ],
      messages: {},
      serverAlerts: {},
      ui: {
        ...state.ui,
        selectedServerId: SID,
        perServerSelections: {
          [SID]: { selectedChannelId: null, selectedPrivateChatId: null },
        },
      },
    }));
  });
  afterEach(() => useStore.setState({ servers: [], messages: {} }));

  it("shows no unread dot for a notice", () => {
    render(<ChannelList />);
    act(() => useStore.getState().addMessage(notice("- Message of the day -")));
    expect(row().parentElement?.querySelector(".bg-blue-500")).toBeNull();
  });

  it("shows the problem count after a failure", () => {
    render(<ChannelList />);
    act(() =>
      reportServerReply(useStore, {
        serverId: SID,
        type: "fail",
        command: "MARKREAD",
        code: "INVALID_PARAMS",
        message: "Bad timestamp",
      }),
    );
    expect(
      screen.getByTitle("Open Server Notices to see what went wrong"),
    ).toHaveTextContent("1");
  });

  it("opens Server Notices from the keyboard and marks it current", async () => {
    const user = userEvent.setup();
    render(<ChannelList />);
    const notices = screen.getByRole("button", { name: /Server Notices/ });
    notices.focus();
    await user.keyboard("{Enter}");
    expect(
      useStore.getState().ui.perServerSelections[SID]?.selectedChannelId,
    ).toBe("server-notices");
    expect(notices).toHaveAttribute("aria-current", "page");
  });

  it("is at least 44px high on touch", () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      media: query,
      matches: query === "(pointer: coarse)",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    try {
      render(<ChannelList />);
      expect(row()).toHaveClass("min-h-11");
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });
});
