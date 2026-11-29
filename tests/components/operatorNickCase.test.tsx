import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getChannelSettingsAccess } from "../../src/components/pages/pageSections";
import { TopicModal } from "../../src/components/ui/TopicModal";
import ircClient from "../../src/lib/ircClient";
import type { Channel, Server, User } from "../../src/types";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

// The header offers the topic and settings shortcuts to an operator whose nick
// differs from the roster only in case, so both destinations must let them edit.

const me: User = { id: "u1", username: "testuser", isOnline: true };

const channel: Channel = {
  id: "c1",
  name: "#general",
  topic: "",
  isPrivate: false,
  serverId: "s1",
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users: [{ id: "u1", username: "TestUser", isOnline: true, status: "@" }],
  metadata: {},
};

describe("operator rights with our nick in another case", () => {
  afterEach(() => vi.restoreAllMocks());

  it("let the topic dialog edit the topic", () => {
    render(
      <TopicModal
        isOpen
        onClose={() => {}}
        channel={channel}
        serverId="s1"
        currentUser={me}
      />,
    );

    expect(screen.getByPlaceholderText("Set a topic…")).toBeTruthy();
  });

  it("let the channel settings page edit the advanced settings", () => {
    vi.spyOn(ircClient, "getCurrentUser").mockReturnValue(me);
    const server = {
      id: "s1",
      name: "test",
      host: "irc.test",
      port: 6697,
      channels: [channel],
      privateChats: [],
      users: [],
      isConnected: true,
      isUnrealIRCd: true,
    } as Server;

    expect(getChannelSettingsAccess(server, channel).canEditAdvanced).toBe(
      true,
    );
  });
});
