import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemberList } from "../../../src/components/layout/MemberList";
import useStore from "../../../src/store";
import type { Channel, User } from "../../../src/types";
import { defaultUIExtensions } from "../../fixtures/uiState";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

const me: User = { id: "u-me", username: "me", isOnline: true };
const alice: User = { id: "u-alice", username: "alice", isOnline: true };

const general: Channel = {
  id: "channel1",
  name: "#general",
  topic: "",
  isPrivate: false,
  serverId: "server1",
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users: [me, alice],
  metadata: {},
};

describe("member rows from the keyboard", () => {
  beforeEach(() => {
    useStore.setState({
      servers: [
        {
          id: "server1",
          name: "Test Server",
          host: "irc.example.com",
          port: 6667,
          channels: [general],
          privateChats: [],
          isConnected: true,
          users: [me, alice],
          connectionState: "connected",
        },
      ],
      currentUser: me,
      ui: {
        ...useStore.getState().ui,
        ...defaultUIExtensions,
        selectedServerId: "server1",
        perServerSelections: {
          server1: {
            selectedChannelId: "channel1",
            selectedPrivateChatId: null,
          },
        },
        isNarrowView: false,
        isMemberListVisible: true,
      },
    } as never);
  });

  it.each([
    ["Enter", "{Enter}"],
    ["Space", " "],
  ])("opens a member's menu on %s", async (_key, keys) => {
    const user = userEvent.setup();
    render(<MemberList />);
    const row = screen.getByRole("button", { name: /alice/ });
    row.focus();
    expect(row).toHaveFocus();
    await user.keyboard(keys);
    expect(await screen.findByRole("menu")).toBeInTheDocument();
  });

  it("shows links and channel names in a member's real name as plain text inside the row", () => {
    useStore.setState((state) => ({
      servers: state.servers.map((server) => ({
        ...server,
        channels: server.channels.map((channel) => ({
          ...channel,
          users: [
            me,
            { ...alice, realname: "see https://example.com/x in #chan" },
          ],
        })),
      })),
    }));
    render(<MemberList />);
    const row = screen.getByRole("button", { name: /alice/ });
    expect(row).toHaveTextContent("example.com/x");
    expect(within(row).queryByRole("link")).toBeNull();
    expect(within(row).queryByRole("button")).toBeNull();
  });

  it("returns focus to the member row when the menu closes on Escape", async () => {
    const user = userEvent.setup();
    render(<MemberList />);
    const row = screen.getByRole("button", { name: /alice/ });
    row.focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("menu");
    await waitFor(() =>
      expect(screen.getAllByRole("menuitem")[0]).toHaveFocus(),
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(row).toHaveFocus());
  });
});
