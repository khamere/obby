import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatHeader } from "../../../src/components/layout/ChatHeader";
import useStore from "../../../src/store";
import type { Channel, User } from "../../../src/types";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

const me: User = { id: "user1", username: "testuser", isOnline: true };

function renderHeader(status: string) {
  const channel: Channel = {
    id: "channel1",
    name: "#general",
    topic: "",
    isPrivate: false,
    serverId: "server1",
    unreadCount: 0,
    isMentioned: false,
    messages: [],
    users: [{ id: "user1", username: "TestUser", isOnline: true, status }],
    metadata: {},
  };
  render(
    <ChatHeader
      selectedChannel={channel}
      selectedPrivateChat={null}
      selectedServerId="server1"
      selectedChannelId="channel1"
      currentUser={me}
      isChanListVisible={true}
      isMemberListVisible={false}
      isNarrowView={false}
      globalSettings={{ notificationVolume: 0.5 }}
      onToggleChanList={() => {}}
      onToggleMemberList={() => {}}
      onToggleNotificationVolume={() => {}}
      onOpenChannelSettings={() => {}}
      onOpenInviteUser={() => {}}
      onOpenBots={() => {}}
    />,
  );
}

describe("ChatHeader operator shortcuts", () => {
  beforeEach(() => {
    useStore.setState({
      servers: [
        {
          id: "server1",
          name: "Test",
          host: "irc.test",
          port: 6697,
          channels: [],
          privateChats: [],
          users: [],
          isConnected: true,
        },
      ],
    } as never);
  });

  it("offers a channel admin the topic and settings shortcuts", () => {
    renderHeader("&");

    expect(screen.getByText("Set a topic…")).toBeTruthy();
    expect(screen.getByTitle("Edit channel settings")).toBeTruthy();
  });

  it("offers a voiced user only the channel info", () => {
    renderHeader("+");

    expect(screen.queryByText("Set a topic…")).toBeNull();
    expect(screen.getByTitle("See channel info")).toBeTruthy();
  });
});
