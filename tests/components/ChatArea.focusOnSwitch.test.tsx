import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatArea } from "../../src/components/layout/ChatArea";
import { NARROW_VIEW_QUERY } from "../../src/hooks/useMediaQuery";
import { resetDraftsForTests } from "../../src/lib/drafts";
import * as platformUtils from "../../src/lib/platformUtils";
import useStore from "../../src/store";
import type { Channel, Server, User } from "../../src/types";
import { defaultUIExtensions } from "../fixtures/uiState";

vi.mock("../../src/lib/ircClient", () => ({
  default: {
    sendRaw: vi.fn(),
    isChannel: (_serverId: string, name?: string) =>
      !!name && "#&+!".includes(name[0]),
    isSocketOpen: vi.fn(() => true),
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

const users: User[] = [{ id: "1", username: "alice", isOnline: true }];

const channel = (id: string, name: string): Channel => ({
  id,
  name,
  topic: "",
  isPrivate: false,
  serverId: "server1",
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users,
});

const server: Server = {
  id: "server1",
  name: "Test Server",
  host: "irc.test.com",
  port: 6667,
  channels: [channel("channel1", "#one"), channel("channel2", "#two")],
  privateChats: [],
  isConnected: true,
  users,
};

function setMedia({ narrow = false, touch = false }) {
  window.matchMedia = ((query: string) => ({
    media: query,
    matches:
      (query === NARROW_VIEW_QUERY && narrow) ||
      (query === "(pointer: coarse)" && touch),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as (query: string) => MediaQueryList;
}

function setUp(ui: Record<string, unknown>) {
  useStore.setState((state) => ({
    servers: [server],
    currentUser: { id: "user1", username: "testuser", isOnline: true },
    messages: {},
    typingUsers: {},
    globalSettings: { ...state.globalSettings, sendTypingNotifications: false },
    ui: {
      messageJump: null,
      selectedServerId: "server1",
      perServerSelections: {
        server1: { selectedChannelId: "channel1", selectedPrivateChatId: null },
      },
      isNarrowView: false,
      isMemberListVisible: true,
      isChannelListVisible: true,
      isAddServerModalOpen: false,
      quickActions: null,
      isDarkMode: true,
      isMobileMenuOpen: false,
      linkSecurityWarnings: [],
      mobileViewActiveColumn: "chatView",
      isServerMenuOpen: false,
      contextMenu: { isOpen: false, x: 0, y: 0, type: "server", itemId: null },
      prefillServerDetails: null,
      inputAttachments: [],
      isServerNoticesPopupOpen: false,
      serverNoticesPopupMinimized: false,
      shouldFocusChatInput: false,
      pendingBotCommandPick: null,
      pendingComposerCommand: null,
      ...defaultUIExtensions,
      ...ui,
    },
  }));
}

const renderChat = () =>
  render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);

const composer = () =>
  document.querySelector(".chat-input-area textarea") as HTMLTextAreaElement;

const switchTo = (selectedChannelId: string) =>
  act(() => {
    useStore.setState((state) => ({
      ui: {
        ...state.ui,
        perServerSelections: {
          server1: { selectedChannelId, selectedPrivateChatId: null },
        },
      },
    }));
  });

const setPage = (page: unknown) =>
  act(() => {
    useStore.setState((state) => ({
      ui: { ...state.ui, page } as typeof state.ui,
    }));
  });

beforeEach(() => {
  vi.spyOn(platformUtils, "isTauriMobile").mockReturnValue(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  resetDraftsForTests();
  (document.activeElement as HTMLElement | null)?.blur();
});

describe("composer focus when the chat changes", () => {
  it("focuses the composer on a chat switch with a mouse", () => {
    setMedia({});
    setUp({});
    renderChat();
    composer().blur();

    switchTo("channel2");

    expect(composer()).toHaveFocus();
  });

  it("leaves the composer alone on a chat switch on touch", () => {
    setMedia({ touch: true, narrow: true });
    setUp({ isNarrowView: true, mobileViewActiveColumn: "chatView" });
    renderChat();

    switchTo("channel2");

    expect(composer()).not.toHaveFocus();
  });

  it("leaves the composer alone on touch when a page closes", () => {
    setMedia({ touch: true, narrow: true });
    setUp({
      isNarrowView: true,
      mobileViewActiveColumn: "serverList",
      page: { kind: "settings" },
    });
    renderChat();

    setPage(null);

    expect(composer()).not.toHaveFocus();
  });

  it("leaves an off-screen composer alone in a narrow window", () => {
    setMedia({ narrow: true });
    setUp({
      isNarrowView: true,
      mobileViewActiveColumn: "serverList",
      page: { kind: "settings" },
    });
    renderChat();

    setPage(null);

    expect(composer()).not.toHaveFocus();
  });

  it("focuses the composer in a narrow window showing the chat", () => {
    setMedia({ narrow: true });
    setUp({ isNarrowView: true, mobileViewActiveColumn: "chatView" });
    renderChat();
    composer().blur();

    switchTo("channel2");

    expect(composer()).toHaveFocus();
  });
});
