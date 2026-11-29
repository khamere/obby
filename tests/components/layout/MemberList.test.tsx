import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemberList } from "../../../src/components/layout/MemberList";
import useStore from "../../../src/store";
import type { Channel, Server, User } from "../../../src/types";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

const member = (nick: string, status = ""): User => ({
  id: `u-${nick}`,
  username: nick,
  realname: `${nick} realname`,
  status,
  isOnline: true,
});

const me = member("me");
const members = [member("carol"), member("alice", "@"), member("bob"), me];

const bigChannel: Channel = {
  id: "chan-big",
  name: "#big",
  topic: "",
  isPrivate: false,
  serverId: "srv1",
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users: members,
};

const otherChannel: Channel = {
  ...bigChannel,
  id: "chan-other",
  name: "#other",
  users: [me],
};

const server: Server = {
  id: "srv1",
  name: "Test",
  host: "irc.example.test",
  port: 6697,
  channels: [bigChannel, otherChannel],
  privateChats: [],
  isConnected: true,
  users: [me],
  connectionState: "connected",
};

describe("MemberList", () => {
  beforeEach(() => {
    useStore.setState({
      servers: [server],
      currentUser: me,
      ui: {
        ...useStore.getState().ui,
        selectedServerId: "srv1",
        perServerSelections: {
          srv1: { selectedChannelId: "chan-big", selectedPrivateChatId: null },
        },
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists the open channel's members, ops first, then by nick", () => {
    const { container } = render(<MemberList />);
    const nicks = [...container.querySelectorAll("[data-username]")].map((el) =>
      el.getAttribute("data-username"),
    );
    expect(nicks).toEqual(["alice", "bob", "carol", "me"]);
  });

  it("writes nothing to the console when a member is clicked", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { container } = render(<MemberList />);
    const row = container.querySelector('[data-username="bob"]');
    if (!row) throw new Error("no row for bob");
    fireEvent.click(row);
    expect(screen.getByText("Send Message")).toBeTruthy();
    expect(log).not.toHaveBeenCalled();
  });
});
