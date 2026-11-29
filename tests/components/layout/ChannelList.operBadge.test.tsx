import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelList } from "../../../src/components/layout/ChannelList";
import ircClient from "../../../src/lib/ircClient";
import type { AppState } from "../../../src/store";
import useStore from "../../../src/store";
import type { Server, User } from "../../../src/types";

function server(id: string): Server {
  return {
    id,
    name: id,
    host: `${id}.example.com`,
    port: 6697,
    channels: [],
    privateChats: [],
    users: [],
    isConnected: true,
    isRegistered: true,
    connectionState: "connected",
  } as Server;
}

describe("ChannelList IRC operator badge", () => {
  beforeEach(() => {
    const users: Record<string, User> = {
      "srv-a": { id: "me-a", username: "Me", isOnline: true },
      "srv-b": { id: "me-b", username: "Me", isOnline: true },
    };
    vi.spyOn(ircClient, "getCurrentUser").mockImplementation((id) =>
      id ? (users[id] ?? null) : null,
    );
    useStore.setState((state) => ({
      servers: [server("srv-a"), server("srv-b")],
      currentUser: {
        id: "me-a",
        username: "Me",
        isOnline: true,
        modes: "o",
        isIrcOp: true,
      },
      ui: { ...state.ui, selectedServerId: "srv-a" },
    }));
  });

  afterEach(() => vi.restoreAllMocks());

  it("shows on the server where we are an operator", () => {
    render(<ChannelList />);
    expect(screen.queryByLabelText("You are an IRC Operator")).not.toBeNull();
  });

  it("stays off another server where we carry the same nick", () => {
    useStore.setState(
      (state) =>
        ({
          ui: { ...state.ui, selectedServerId: "srv-b" },
        }) as Partial<AppState>,
    );
    render(<ChannelList />);
    expect(screen.queryByLabelText("You are an IRC Operator")).toBeNull();
  });

  it("follows the operator mode another server gives us while it is in the background", () => {
    vi.restoreAllMocks();
    ircClient.nicks.set("srv-b", "Me");
    ircClient.currentUsers.set("srv-b", {
      id: "me-b",
      username: "Me",
      isOnline: true,
    });
    const selectB = () =>
      useStore.setState(
        (state) =>
          ({
            ui: { ...state.ui, selectedServerId: "srv-b" },
          }) as Partial<AppState>,
      );

    ircClient.replayLines("srv-b", [":Me MODE Me :+o"]);
    selectB();
    const { unmount } = render(<ChannelList />);
    expect(screen.queryByLabelText("You are an IRC Operator")).not.toBeNull();
    unmount();

    ircClient.replayLines("srv-b", [":Me MODE Me :-o"]);
    render(<ChannelList />);
    expect(screen.queryByLabelText("You are an IRC Operator")).toBeNull();
    ircClient.currentUsers.delete("srv-b");
    ircClient.nicks.delete("srv-b");
  });

  it("follows the operator mode a background server gives us while we sit in its channels", () => {
    vi.restoreAllMocks();
    ircClient.nicks.set("srv-b", "Me");
    ircClient.currentUsers.set("srv-b", {
      id: "me-b",
      username: "Me",
      isOnline: true,
    });
    const withChannel = server("srv-b");
    withChannel.channels = [
      {
        id: "srv-b-chan",
        name: "#test",
        serverId: "srv-b",
        isPrivate: false,
        unreadCount: 0,
        isMentioned: false,
        messages: [],
        users: [
          {
            id: "x",
            username: "Me",
            isOnline: true,
            status: "@",
            isIrcOp: true,
          },
        ],
      },
    ] as Server["channels"];
    useStore.setState(
      (state) =>
        ({
          servers: [server("srv-a"), withChannel],
          ui: { ...state.ui, selectedServerId: "srv-b" },
        }) as Partial<AppState>,
    );

    ircClient.replayLines("srv-b", [":Me MODE Me :+o"]);
    const { unmount } = render(<ChannelList />);
    expect(screen.queryByLabelText("You are an IRC Operator")).not.toBeNull();
    unmount();

    ircClient.replayLines("srv-b", [":Me MODE Me :-o"]);
    render(<ChannelList />);
    expect(screen.queryByLabelText("You are an IRC Operator")).toBeNull();
    ircClient.currentUsers.delete("srv-b");
    ircClient.nicks.delete("srv-b");
  });
});
