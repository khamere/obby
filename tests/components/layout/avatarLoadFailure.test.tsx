import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatHeader } from "../../../src/components/layout/ChatHeader";
import { MemberList } from "../../../src/components/layout/MemberList";
import ProfilePane from "../../../src/components/layout/ProfilePane";
import ircClient from "../../../src/lib/ircClient";
import useStore from "../../../src/store";
import type { Channel, PrivateChat, User } from "../../../src/types";
import { defaultUIExtensions } from "../../fixtures/uiState";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

const BROKEN = "https://img.example/broken.png";
const WORKING = "https://img.example/working.png";

const avatar = (url: string) => ({
  avatar: { value: url, visibility: "public" },
});
const me: User = { id: "u-me", username: "me", isOnline: true };
const alice: User = {
  id: "u-alice",
  username: "alice",
  isOnline: true,
  metadata: avatar(BROKEN),
};
const bob: User = {
  id: "u-bob",
  username: "bob",
  isOnline: true,
  metadata: avatar(WORKING),
};

const channel = (id: string, name: string, url?: string): Channel => ({
  id,
  name,
  topic: "",
  isPrivate: false,
  serverId: "server1",
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users: [me, alice, bob],
  metadata: url ? avatar(url) : {},
});
const brokenChannel = channel("c1", "#one", BROKEN);
const workingChannel = channel("c2", "#two", WORKING);

const pm = (id: string, username: string): PrivateChat => ({
  id,
  username,
  serverId: "server1",
  unreadCount: 0,
  isPinned: false,
  isMentioned: false,
  lastActivity: new Date(),
});

const header = (
  selectedChannel: Channel | null,
  selectedPrivateChat: PrivateChat | null,
) => (
  <ChatHeader
    selectedChannel={selectedChannel}
    selectedPrivateChat={selectedPrivateChat}
    selectedServerId="server1"
    selectedChannelId={selectedChannel?.id ?? null}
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
  />
);

const shownImage = (src: string) =>
  screen
    .queryAllByRole("img")
    .find(
      (el) =>
        el.tagName === "IMG" &&
        el.getAttribute("src") === src &&
        el.style.display !== "none",
    );

describe("an avatar that fails to load", () => {
  beforeEach(() => {
    vi.spyOn(ircClient, "whois").mockImplementation(() => {});
    const state = useStore.getState();
    useStore.setState({
      metadataGet: vi.fn(),
      servers: [
        {
          id: "server1",
          name: "Test",
          host: "irc.test.com",
          port: 6667,
          channels: [brokenChannel, workingChannel],
          privateChats: [pm("p1", "alice"), pm("p2", "bob")],
          isConnected: true,
          users: [me],
          connectionState: "connected",
        },
      ],
      currentUser: me,
      whoisData: {},
      globalSettings: { ...state.globalSettings, mediaVisibilityLevel: 3 },
      ui: {
        ...state.ui,
        ...defaultUIExtensions,
        selectedServerId: "server1",
        perServerSelections: {
          server1: { selectedChannelId: "c1", selectedPrivateChatId: null },
        },
        isNarrowView: false,
        isMemberListVisible: true,
      },
    } as never);
  });

  it("does not hide the next private chat's avatar in the header", () => {
    const { rerender } = render(header(null, pm("p1", "alice")));
    const broken = shownImage(BROKEN);
    expect(broken).toBeTruthy();
    fireEvent.error(broken as HTMLElement);
    expect(shownImage(BROKEN)).toBeUndefined();

    rerender(header(null, pm("p2", "bob")));

    expect(shownImage(WORKING)).toBeTruthy();
  });

  it("does not hide the next channel's avatar in the header", () => {
    const { container, rerender } = render(header(brokenChannel, null));
    const fallbackIcon = () =>
      container.querySelector<SVGElement>(".fallback-hash-icon");
    expect(fallbackIcon()?.style.display).toBe("none");
    fireEvent.error(shownImage(BROKEN) as HTMLElement);
    expect(shownImage(BROKEN)).toBeUndefined();
    expect(fallbackIcon()?.style.display).toBe("inline-block");

    rerender(header(workingChannel, null));

    expect(shownImage(WORKING)).toBeTruthy();
  });

  it("does not hide the next profile's avatar", () => {
    const { rerender } = render(
      <ProfilePane target={{ serverId: "server1", username: "alice" }} />,
    );
    fireEvent.error(shownImage(BROKEN) as HTMLElement);
    expect(shownImage(BROKEN)).toBeUndefined();
    expect(screen.getByText("A")).toBeTruthy();

    rerender(<ProfilePane target={{ serverId: "server1", username: "bob" }} />);

    expect(shownImage(WORKING)).toBeTruthy();
  });

  it("shows a member's new avatar after the old one failed", () => {
    render(<MemberList />);
    fireEvent.error(shownImage(BROKEN) as HTMLElement);
    expect(shownImage(BROKEN)).toBeUndefined();

    act(() => {
      useStore.setState((state) => ({
        servers: state.servers.map((server) => ({
          ...server,
          channels: server.channels.map((ch) => ({
            ...ch,
            users: ch.users.map((user) =>
              user.username === "alice"
                ? { ...user, metadata: avatar(`${WORKING}?v=2`) }
                : user,
            ),
          })),
        })),
      }));
    });

    expect(shownImage(`${WORKING}?v=2`)).toBeTruthy();
  });
});
