import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PrivateChatRow } from "../../../src/components/layout/PrivateChatRow";
import { resetDraftsForTests, setDraft } from "../../../src/lib/drafts";
import {
  muteChat,
  muteServer,
  resetMutesForTests,
  unmuteChat,
} from "../../../src/lib/mutes";
import useStore from "../../../src/store";
import type { PrivateChat } from "../../../src/types";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

const privateChat: PrivateChat = {
  id: "pc1",
  username: "alice",
  serverId: "server1",
  unreadCount: 0,
  isPinned: true,
  isMentioned: false,
  lastActivity: new Date(),
};

const renderRow = (props: Partial<Parameters<typeof PrivateChatRow>[0]>) => {
  const onOpenMenu = vi.fn();
  const onSelect = vi.fn();
  render(
    <PrivateChatRow
      privateChat={privateChat}
      server={undefined}
      mediaSettings={{
        showSafeMedia: true,
        showTrustedSourcesMedia: true,
        showExternalContent: false,
      }}
      isSelected={false}
      isPrevious={false}
      isTouch={false}
      hoverClass=""
      onSelect={onSelect}
      onOpenMenu={onOpenMenu}
      {...props}
    />,
  );
  return { onOpenMenu, onSelect };
};

describe("PrivateChatRow", () => {
  it("opens the context menu on right click like a channel row", () => {
    const { onOpenMenu } = renderRow({});
    fireEvent.contextMenu(screen.getByText("alice"));
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
  });

  it("shows the drag handle slot in place of the options button while reordering", () => {
    renderRow({
      isSelected: true,
      leading: <button type="button">grip</button>,
    });
    expect(screen.getByText("grip")).toBeTruthy();
    expect(screen.queryByLabelText("Open options for alice")).toBeNull();
  });

  it("opens the menu from the options button when selected", () => {
    const { onOpenMenu, onSelect } = renderRow({ isSelected: true });
    fireEvent.click(screen.getByLabelText("Open options for alice"));
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("PrivateChatRow draft mark", () => {
  const mark = () => screen.queryByLabelText("Select to continue your draft");
  const setNarrow = (isNarrowView: boolean) =>
    useStore.setState((state) => ({ ui: { ...state.ui, isNarrowView } }));

  afterEach(() => {
    act(() => {
      resetDraftsForTests();
      setNarrow(false);
    });
  });

  it("marks a chat that holds unsent text, in any letter case", () => {
    renderRow({});
    expect(mark()).toBeNull();
    act(() => setDraft("server1", "ALICE", "hi"));
    expect(mark()).toHaveAttribute("title", "Select to continue your draft");
    act(() => setDraft("server1", "alice", ""));
    expect(mark()).toBeNull();
  });

  it("leaves the open chat unmarked while its message box is on screen", () => {
    setDraft("server1", "alice", "hi");
    renderRow({ isSelected: true });
    expect(mark()).toBeNull();
  });

  it("marks the open chat in the narrow layout, where the list hides the message box", () => {
    setDraft("server1", "alice", "hi");
    setNarrow(true);
    renderRow({ isSelected: true });
    expect(mark()).not.toBeNull();
  });

  it("leaves a chat of the same name on another server unmarked", () => {
    setDraft("server2", "alice", "hi");
    renderRow({});
    expect(mark()).toBeNull();
  });
});

describe("PrivateChatRow unread mark", () => {
  const ref = { kind: "dm", name: "Alice" } as const;
  const marks = () => ({
    dot: document.querySelector("span.bg-blue-500"),
    badge: document.querySelector("span.bg-red-500"),
  });

  afterEach(() => resetMutesForTests());

  it("shows no dot for a muted chat, until it is unmuted", () => {
    resetMutesForTests();
    muteChat("server1", ref, null);
    renderRow({ privateChat: { ...privateChat, unreadCount: 3 } });
    expect(marks().dot).toBeNull();
    act(() => unmuteChat("server1", ref));
    expect(marks().dot).not.toBeNull();
  });

  it("shows no badge for a muted chat's mention, until it is unmuted", () => {
    resetMutesForTests();
    muteChat("server1", ref, null);
    renderRow({
      privateChat: {
        ...privateChat,
        unreadCount: 2,
        mentionCount: 2,
        isMentioned: true,
      },
    });
    expect(marks().badge).toBeNull();
    act(() => unmuteChat("server1", ref));
    expect(marks().badge).toHaveTextContent("2");
  });

  it("shows a count that stops at the loaded lines as a lower bound", () => {
    resetMutesForTests();
    renderRow({
      privateChat: {
        ...privateChat,
        unreadCount: 50,
        mentionCount: 50,
        isMentioned: true,
        hasUnreadBeyondLoaded: true,
      },
    });
    expect(marks().badge?.textContent).toBe("50+");
  });

  it("shows no dot for a chat on a muted server", () => {
    resetMutesForTests();
    muteServer("server1", null);
    renderRow({ privateChat: { ...privateChat, unreadCount: 3 } });
    expect(marks().dot).toBeNull();
  });
});

describe("PrivateChatRow keyboard and screen reader access", () => {
  afterEach(() => resetMutesForTests());

  it("is reached with Tab and opens the chat on Enter and Space", async () => {
    const user = userEvent.setup();
    const { onSelect } = renderRow({});
    await user.tab();
    expect(screen.getByRole("button", { name: /^alice/ })).toHaveFocus();
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it("marks the open chat as the current one", () => {
    renderRow({ isSelected: true });
    expect(screen.getByRole("button", { name: /^alice/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("names the mention count and the unread mark", () => {
    resetMutesForTests();
    renderRow({
      privateChat: {
        ...privateChat,
        unreadCount: 1,
        mentionCount: 1,
        isMentioned: true,
      },
    });
    expect(screen.getByRole("img", { name: "1 mention" })).toBeInTheDocument();
  });

  it("names the unread mark", () => {
    resetMutesForTests();
    renderRow({ privateChat: { ...privateChat, unreadCount: 4 } });
    expect(
      screen.getByRole("img", { name: "Unread messages" }),
    ).toBeInTheDocument();
  });

  it("is at least 44px high on touch", () => {
    renderRow({ isTouch: true });
    expect(
      screen.getByRole("button", { name: /^alice/ }).parentElement,
    ).toHaveClass("min-h-11");
  });

  it("opens the menu from the context menu key on the focused row, so focus can return there", async () => {
    const user = userEvent.setup();
    const { onOpenMenu } = renderRow({});
    await user.tab();
    const button = screen.getByRole("button", { name: /^alice/ });
    fireEvent.contextMenu(button);
    expect(onOpenMenu).toHaveBeenCalledWith(button);
  });

  it("shows links and channel names in the real name as plain text inside the row", () => {
    renderRow({
      privateChat: {
        ...privateChat,
        realname: "see https://example.com/x in #chan",
      },
    });
    const button = screen.getByRole("button", { name: /^alice/ });
    expect(button).toHaveTextContent("example.com/x");
    expect(within(button).queryByRole("link")).toBeNull();
    expect(within(button).queryByRole("button")).toBeNull();
  });

  it("opens the menu beside the whole row on a right click", async () => {
    const user = userEvent.setup();
    const { onOpenMenu } = renderRow({});
    const button = screen.getByRole("button", { name: /^alice/ });
    await user.pointer({ keys: "[MouseRight]", target: button });
    expect(onOpenMenu).toHaveBeenCalledWith(button.parentElement);
  });
});
