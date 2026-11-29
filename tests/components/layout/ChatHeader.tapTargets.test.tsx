import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatHeader } from "../../../src/components/layout/ChatHeader";
import useStore from "../../../src/store";
import type { Channel, PrivateChat, User } from "../../../src/types";
import { defaultUIExtensions } from "../../fixtures/uiState";

let isTouch = false;
vi.mock("../../../src/hooks/useIsTouchInput", () => ({
  useIsTouchInput: () => isTouch,
}));

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

const me: User = { id: "user1", username: "me", isOnline: true };

const channel: Channel = {
  id: "channel1",
  name: "#general",
  topic: "",
  isPrivate: false,
  serverId: "server1",
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users: [me],
  metadata: {},
};

const privateChat: PrivateChat = {
  id: "pc1",
  username: "alice",
  serverId: "server1",
  unreadCount: 0,
  isMentioned: false,
};

const link = (chatId: string) => ({
  id: `m-${chatId}`,
  type: "message" as const,
  content: "see https://example.com/a.png",
  timestamp: new Date(),
  userId: "alice",
  channelId: chatId,
  serverId: "server1",
  reactions: [],
  replyMessage: null,
  mentioned: [],
});

const renderHeader = (chat: "channel" | "pm") =>
  render(
    <ChatHeader
      selectedChannel={chat === "channel" ? channel : null}
      selectedPrivateChat={chat === "pm" ? privateChat : null}
      selectedServerId="server1"
      selectedChannelId={chat === "channel" ? "channel1" : null}
      currentUser={me}
      isChanListVisible={false}
      isMemberListVisible={false}
      isNarrowView={true}
      globalSettings={{ notificationVolume: 0.5 }}
      onToggleChanList={() => {}}
      onToggleMemberList={() => {}}
      onToggleNotificationVolume={() => {}}
      onOpenChannelSettings={() => {}}
      onOpenInviteUser={() => {}}
      onOpenBots={() => {}}
    />,
  );

const CHANNEL_BUTTONS = [
  "Expand channel list",
  "Mentions",
  "Mute notifications",
  "Expand member list",
  "Manage Bots",
  "Media",
  "More actions",
];
const PM_BUTTONS = [
  "Expand channel list",
  "Mentions",
  "Mute notifications",
  "Media",
  "More actions",
];
const PHONE_ONLY_IN_MENU = ["Expand member list", "Media"];
const onPhone = (names: string[]) =>
  names.filter((name) => !PHONE_ONLY_IN_MENU.includes(name));

describe("chat header tap targets", () => {
  beforeEach(() => {
    useStore.setState({
      servers: [
        {
          id: "server1",
          name: "Test Server",
          host: "irc.example.com",
          port: 6667,
          channels: [channel],
          privateChats: [privateChat],
          isConnected: true,
          users: [me],
          connectionState: "connected",
        },
      ],
      messages: {
        "server1-channel1": [link("channel1")],
        "server1-pc1": [link("pc1")],
      },
      currentUser: me,
      ui: {
        ...useStore.getState().ui,
        ...defaultUIExtensions,
        selectedServerId: "server1",
        isNarrowView: true,
        mobileViewActiveColumn: "chatView",
      },
    } as never);
  });

  it.each([
    ["channel", CHANNEL_BUTTONS],
    ["pm", PM_BUTTONS],
  ] as const)("makes every %s header button 44px on touch", (chat, names) => {
    isTouch = true;
    renderHeader(chat);
    for (const name of onPhone([...names])) {
      expect(screen.getByRole("button", { name }), name).toHaveClass(
        "w-11",
        "h-11",
      );
    }
  });

  it.each(["channel", "pm"] as const)(
    "moves Media and the member list toggle of a %s header into the overflow menu on a phone",
    async (chat) => {
      isTouch = true;
      const user = userEvent.setup();
      renderHeader(chat);
      for (const name of PHONE_ONLY_IN_MENU) {
        expect(screen.queryByRole("button", { name }), name).toBeNull();
      }
      await user.click(screen.getByRole("button", { name: "More actions" }));
      expect(
        await screen.findByRole("menuitem", { name: "Media" }),
      ).toBeInTheDocument();
    },
  );

  it.each([
    ["channel", CHANNEL_BUTTONS],
    ["pm", PM_BUTTONS],
  ] as const)(
    "keeps every %s header button 28px with a hover background for a mouse",
    (chat, names) => {
      isTouch = false;
      renderHeader(chat);
      for (const name of names) {
        const button = screen.getByRole("button", { name });
        expect(button, name).toHaveClass("icon-button");
        expect(button.className, name).not.toMatch(/md:p-0|w-11/);
      }
    },
  );
});
