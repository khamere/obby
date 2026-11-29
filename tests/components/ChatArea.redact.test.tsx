import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatArea } from "../../src/components/layout/ChatArea";
import { ConfirmDialogHost } from "../../src/lib/modal/ConfirmDialog";
import useStore from "../../src/store";
import type { Message, Server } from "../../src/types";
import { defaultUIExtensions } from "../fixtures/uiState";

vi.mock("../../src/lib/ircClient", () => ({
  default: {
    sendRaw: vi.fn(),
    isChannel: (_serverId: string, name?: string) =>
      !!name && "#&+!^$".includes(name[0]),
    sendTyping: vi.fn(),
    on: vi.fn(),
    getCurrentUser: vi.fn(() => ({ id: "test-user", username: "tester" })),
    getNick: vi.fn(() => "tester"),
    hasCapability: vi.fn(() => false),
    waitingLines: vi.fn(() => ({ waiting: 0, total: 0 })),
    deleteHook: vi.fn(),
    version: "1.0.0",
  },
}));

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

const server: Server = {
  id: "server1",
  name: "Test Server",
  host: "irc.test.com",
  port: 6667,
  channels: [],
  privateChats: [
    {
      id: "pm-alice",
      username: "alice",
      serverId: "server1",
      unreadCount: 0,
      isMentioned: false,
    },
  ],
  isConnected: true,
  users: [],
  capabilities: ["draft/message-redaction"],
};

const ownLine: Message = {
  id: "own-1",
  msgid: "msgid-own-1",
  type: "message",
  content: "take this back",
  timestamp: new Date("2026-11-28T10:00:00Z"),
  userId: "tester",
  channelId: "pm-alice",
  serverId: "server1",
  reactions: [],
  replyMessage: null,
  mentioned: [],
};

describe("deleting a message in a private chat", () => {
  const redactMessage = vi.fn();

  beforeEach(() => {
    redactMessage.mockClear();
    // jsdom has no media playback for the mini player to stop.
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    useStore.setState((state) => ({
      servers: [server],
      messages: { "server1-pm-alice": [ownLine] },
      typingUsers: {},
      redactMessage,
      ui: {
        ...state.ui,
        ...defaultUIExtensions,
        selectedServerId: "server1",
        perServerSelections: {
          server1: {
            selectedChannelId: null,
            selectedPrivateChatId: "pm-alice",
          },
        },
        pendingBotCommandPick: null,
        pendingComposerCommand: null,
      },
    }));
  });

  it("sends the deletion to the peer of the chat", async () => {
    render(
      <>
        <ChatArea onToggleChanList={() => {}} isChanListVisible={true} />
        <ConfirmDialogHost />
      </>,
    );
    fireEvent.click(screen.getAllByTitle("Delete message")[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await vi.waitFor(() =>
      expect(redactMessage).toHaveBeenCalledWith(
        "server1",
        "alice",
        "msgid-own-1",
      ),
    );
  });
});
