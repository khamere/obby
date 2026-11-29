import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatArea } from "../../src/components/layout/ChatArea";
import { NARROW_VIEW_QUERY } from "../../src/hooks/useMediaQuery";
import { getDraft, resetDraftsForTests } from "../../src/lib/drafts";
import * as platformUtils from "../../src/lib/platformUtils";
import useStore from "../../src/store";
import type { Channel, Server, User } from "../../src/types";
import { defaultUIExtensions } from "../fixtures/uiState";

vi.mock("../../src/lib/ircClient", () => ({
  default: {
    sendRaw: vi.fn(),
    isChannel: (_serverId: string, name?: string) =>
      !!name && "#&+!^$".includes(name[0]),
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

const mockUsers: User[] = [
  { id: "1", username: "alice", isOnline: true },
  { id: "2", username: "bob", isOnline: true },
];

const mockChannel: Channel = {
  id: "channel1",
  name: "#general",
  topic: "",
  isPrivate: false,
  serverId: "server1",
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users: mockUsers,
};

const mockServer: Server = {
  id: "server1",
  name: "Test Server",
  host: "irc.example.com",
  port: 6667,
  channels: [mockChannel],
  privateChats: [],
  isConnected: true,
  users: mockUsers,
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

function setUp() {
  useStore.setState((state) => ({
    servers: [mockServer],
    currentUser: { id: "user1", username: "testuser", isOnline: true },
    messages: { "server1-channel1": [] },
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
      mobileViewActiveColumn: "serverList",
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
    },
  }));
}

const renderChat = () =>
  render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);

const composer = () =>
  document.querySelector(".chat-input-area textarea") as HTMLTextAreaElement;

function fill(value: string, start: number, end = start) {
  const input = composer();
  fireEvent.change(input, { target: { value } });
  input.setSelectionRange(start, end);
  return input;
}

const openMentions = () =>
  fireEvent.click(screen.getByRole("button", { name: "Mention someone" }));

function pick(username: string) {
  const row =
    screen
      .queryAllByRole("option")
      .find((o) => o.textContent?.includes(username)) ??
    screen
      .getAllByRole("button")
      .find(
        (b) =>
          b.className.includes("row-interactive") &&
          b.textContent?.includes(username),
      );
  if (!row) throw new Error(`no row for ${username}`);
  fireEvent.click(row);
}

beforeEach(() => {
  setMedia({});
  vi.spyOn(platformUtils, "isTauriMobile").mockReturnValue(false);
  setUp();
});

afterEach(() => {
  vi.restoreAllMocks();
  resetDraftsForTests();
});

describe("a member picked from the @ list", () => {
  it("lands at the caret with a space before it", () => {
    renderChat();
    fill("hello world", 5);
    openMentions();
    pick("alice");

    const input = composer();
    expect(input.value).toBe("hello alice world");
    expect(input.selectionStart).toBe(11);
    expect(document.activeElement).toBe(input);
    expect(getDraft("server1", "#general")).toBe("hello alice world");
  });

  it("is separated from the text it follows", () => {
    renderChat();
    fill("hello world", 11);
    openMentions();
    pick("alice");
    expect(composer().value).toBe("hello world alice ");
  });

  it("addresses the member at the start of an empty line", () => {
    renderChat();
    openMentions();
    pick("bob");
    expect(composer().value).toBe("bob: ");
  });

  it("completes an @word typed before the caret", () => {
    renderChat();
    fill("hi @al", 6);
    openMentions();
    pick("alice");
    expect(composer().value).toBe("hi @alice ");
  });

  it("lists the members an @word typed before the caret names", () => {
    renderChat();
    fill("hi @b", 5);
    openMentions();
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Bbob",
    ]);
    pick("bob");
    expect(composer().value).toBe("hi @bob ");
    expect(document.activeElement).toBe(composer());
  });

  it("lands at the caret through the narrow sheet", () => {
    setMedia({ narrow: true, touch: true });
    renderChat();
    fill("hello world", 5);
    openMentions();
    pick("bob");
    expect(composer().value).toBe("hello bob world");
  });
});

describe("the member list on touch", () => {
  beforeEach(() => {
    vi.spyOn(
      HTMLTextAreaElement.prototype,
      "getBoundingClientRect",
    ).mockReturnValue(new DOMRect(0, 500, 400, 52));
  });

  const type = (value: string) => {
    const input = composer();
    fireEvent.change(input, { target: { value } });
    return input;
  };
  const listed = () =>
    screen.queryAllByRole("option").map((o) => o.textContent);

  it("opens once a character follows an @ and completes the tapped nick", () => {
    setMedia({ narrow: true, touch: true });
    renderChat();
    type("hi @");
    expect(listed()).toEqual([]);

    type("hi @B");
    expect(listed()).toEqual(["Bbob"]);
    fireEvent.click(screen.getByRole("option"));
    expect(composer().value).toBe("hi @bob ");
    expect(listed()).toEqual([]);
  });

  it("gives way to the @ sheet, so the sheet's filter stays reachable", () => {
    setMedia({ narrow: true, touch: true });
    renderChat();
    type("hi @B");
    expect(listed()).toEqual(["Bbob"]);

    openMentions();
    expect(listed()).toEqual([]);
    expect(screen.getByPlaceholderText("Filter members…")).toHaveValue("B");
  });

  it("stays closed for an @ inside a word", () => {
    setMedia({ narrow: true, touch: true });
    renderChat();
    type("mail a@b");
    expect(listed()).toEqual([]);
  });

  it("stays closed with a mouse, where Tab completes", () => {
    renderChat();
    type("hi @b");
    expect(listed()).toEqual([]);
  });
});
