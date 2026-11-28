import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NetworkMenu from "../../../src/components/layout/NetworkMenu";
import {
  muteChat,
  muteServer,
  resetMutesForTests,
} from "../../../src/lib/mutes";
import useStore from "../../../src/store";
import type { Server } from "../../../src/types";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn(() => "linux"),
}));

const server = (unreadCount: number): Server =>
  ({
    id: "s1",
    name: "Example",
    host: "irc.example",
    port: 6697,
    isConnected: true,
    users: [],
    privateChats: [],
    channels: [
      {
        id: "c1",
        name: "#ops",
        isPrivate: false,
        serverId: "s1",
        unreadCount,
        isMentioned: false,
        messages: [],
        users: [],
      },
    ],
  }) as Server;

const openMenu = () => {
  const anchor = document.createElement("button");
  document.body.appendChild(anchor);
  render(
    <NetworkMenu
      serverId="s1"
      anchor={anchor}
      isTouch={false}
      onClose={() => {}}
      onNewFolder={() => {}}
      onReorder={() => {}}
    />,
  );
};

describe("NetworkMenu", () => {
  const realMarkAllRead = useStore.getState().markAllRead;
  const markAllRead = vi.fn();
  beforeEach(() => {
    resetMutesForTests();
    markAllRead.mockClear();
    useStore.setState({ markAllRead });
  });
  afterEach(() => {
    useStore.setState({ servers: [], markAllRead: realMarkAllRead });
    resetMutesForTests();
  });

  it("marks the server read while it shows unread messages", () => {
    useStore.setState({ servers: [server(3)] });
    openMenu();
    fireEvent.click(screen.getByText("Mark as read"));
    expect(markAllRead).toHaveBeenCalledWith("s1");
  });

  it("leaves Mark as read out when nothing is shown as unread", () => {
    useStore.setState({ servers: [server(0)] });
    openMenu();
    expect(screen.queryByText("Mark as read")).toBeNull();
  });

  it("leaves Mark as read out for a muted server", () => {
    muteServer("s1", null);
    useStore.setState({ servers: [server(3)] });
    openMenu();
    expect(screen.queryByText("Mark as read")).toBeNull();
  });

  it("leaves Mark as read out when only a muted chat is unread", () => {
    muteChat("s1", { kind: "channel", name: "#ops" }, null);
    useStore.setState({ servers: [server(3)] });
    openMenu();
    expect(screen.queryByText("Mark as read")).toBeNull();
  });
});
