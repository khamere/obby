import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChannelRow } from "../../../src/components/layout/ChannelRow";
import { resetDraftsForTests, setDraft } from "../../../src/lib/drafts";
import {
  muteChat,
  muteServer,
  resetMutesForTests,
  unmuteChat,
} from "../../../src/lib/mutes";
import useStore from "../../../src/store";
import type { Channel } from "../../../src/types";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

const channel = {
  id: "c1",
  name: "#general",
  serverId: "server1",
  isPrivate: false,
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users: [],
} as Channel;

const renderRow = (
  props: Partial<Parameters<typeof ChannelRow>[0]> = {},
  serverId = "server1",
) =>
  render(
    <ChannelRow
      channel={channel}
      serverId={serverId}
      isSelected={false}
      isPrevious={false}
      isInCall={false}
      isTouch={false}
      hoverClass=""
      onSelect={() => {}}
      onOpenMenu={() => {}}
      {...props}
    />,
  );

describe("ChannelRow draft mark", () => {
  const mark = () => screen.queryByLabelText("Select to continue your draft");
  const setNarrow = (isNarrowView: boolean) =>
    useStore.setState((state) => ({ ui: { ...state.ui, isNarrowView } }));

  afterEach(() => {
    act(() => {
      resetDraftsForTests();
      setNarrow(false);
    });
  });

  it("marks a channel that holds unsent text, in any letter case", () => {
    renderRow();
    expect(mark()).toBeNull();
    act(() => setDraft("server1", "#GENERAL", "half a thought"));
    expect(mark()).toHaveAttribute("title", "Select to continue your draft");
    act(() => setDraft("server1", "#general", ""));
    expect(mark()).toBeNull();
  });

  it("leaves the open channel unmarked while its message box is on screen", () => {
    setDraft("server1", "#general", "half a thought");
    renderRow({ isSelected: true });
    expect(mark()).toBeNull();
  });

  it("marks the open channel in the narrow layout, where the list hides the message box", () => {
    setDraft("server1", "#general", "half a thought");
    setNarrow(true);
    renderRow({ isSelected: true });
    expect(mark()).not.toBeNull();
  });

  it("leaves a channel of the same name on another server unmarked", () => {
    setDraft("server1", "#general", "half a thought");
    renderRow({}, "server2");
    expect(mark()).toBeNull();
  });

  it.each([
    ["we are not in", { leftReason: "kicked" }],
    ["needs a key", { needsKey: true }],
  ] as const)(
    "leaves a channel that %s unmarked, since it has no message box",
    (_case, state) => {
      setDraft("server1", "#general", "half a thought");
      renderRow({ channel: { ...channel, ...state } as Channel });
      expect(mark()).toBeNull();
    },
  );
});

describe("ChannelRow unread mark", () => {
  const ref = { kind: "channel", name: "#general" } as const;
  const dot = (container: HTMLElement) =>
    container.querySelector("span.bg-blue-500");
  const badge = (container: HTMLElement) =>
    container.querySelector("span.bg-red-500");

  afterEach(() => resetMutesForTests());

  it("shows no dot for a muted channel, until it is unmuted", () => {
    resetMutesForTests();
    muteChat("server1", ref, null);
    const { container } = renderRow({
      channel: { ...channel, unreadCount: 3 },
    });
    expect(dot(container)).toBeNull();
    act(() => unmuteChat("server1", ref));
    expect(dot(container)).not.toBeNull();
  });

  it("shows no badge for a mention in a muted channel, until it is unmuted", () => {
    resetMutesForTests();
    muteChat("server1", ref, null);
    const { container } = renderRow({
      channel: {
        ...channel,
        unreadCount: 1,
        mentionCount: 1,
        isMentioned: true,
      },
    });
    expect(badge(container)).toBeNull();
    act(() => unmuteChat("server1", ref));
    expect(badge(container)).toHaveTextContent("1");
  });

  it("shows no dot for a channel on a muted server", () => {
    resetMutesForTests();
    muteServer("server1", null);
    const { container } = renderRow({
      channel: { ...channel, unreadCount: 3 },
    });
    expect(dot(container)).toBeNull();
  });
});

describe("ChannelRow keyboard and screen reader access", () => {
  afterEach(() => resetMutesForTests());

  it("is reached with Tab and opens the channel on Enter and Space", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderRow({ onSelect });
    await user.tab();
    expect(screen.getByRole("button", { name: /^general/ })).toHaveFocus();
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it("marks the open channel as the current one", () => {
    renderRow({ isSelected: true });
    expect(screen.getByRole("button", { name: /^general/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("leaves other channels unmarked", () => {
    renderRow();
    expect(
      screen.getByRole("button", { name: /^general/ }),
    ).not.toHaveAttribute("aria-current");
  });

  it("names the channel in its options button", () => {
    renderRow();
    expect(
      screen.getByRole("button", { name: "Open options for general" }),
    ).toBeInTheDocument();
  });

  it("names the mention count and the unread mark", () => {
    resetMutesForTests();
    const { unmount } = renderRow({
      channel: {
        ...channel,
        unreadCount: 3,
        mentionCount: 2,
        isMentioned: true,
      },
    });
    expect(screen.getByRole("img", { name: "2 mentions" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /general.*2 mentions/ }),
    ).toBeInTheDocument();
    unmount();
    renderRow({ channel: { ...channel, unreadCount: 3 } });
    expect(
      screen.getByRole("img", { name: "Unread messages" }),
    ).toBeInTheDocument();
  });

  it("is at least 44px high on touch", () => {
    renderRow({ isTouch: true });
    expect(
      screen.getByRole("button", { name: /^general/ }).parentElement,
    ).toHaveClass("min-h-11");
  });

  it("opens the menu from the context menu key on the focused row, so focus can return there", async () => {
    const user = userEvent.setup();
    const onOpenMenu = vi.fn();
    renderRow({ onOpenMenu });
    await user.tab();
    const button = screen.getByRole("button", { name: /^general/ });
    fireEvent.contextMenu(button);
    expect(onOpenMenu).toHaveBeenCalledWith(button);
  });

  it("opens the menu beside the whole row on a right click", async () => {
    const user = userEvent.setup();
    const onOpenMenu = vi.fn();
    renderRow({ onOpenMenu });
    const button = screen.getByRole("button", { name: /^general/ });
    await user.pointer({ keys: "[MouseRight]", target: button });
    expect(onOpenMenu).toHaveBeenCalledWith(button.parentElement);
  });
});
