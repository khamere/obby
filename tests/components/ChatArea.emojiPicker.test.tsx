import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { ChatArea } from "../../src/components/layout/ChatArea";
import { AppEmojiPicker } from "../../src/components/ui/AppEmojiPicker";
import { NARROW_VIEW_QUERY } from "../../src/hooks/useMediaQuery";
import { getDraft, resetDraftsForTests } from "../../src/lib/drafts";
import ircClient from "../../src/lib/ircClient";
import * as platformUtils from "../../src/lib/platformUtils";
import useStore from "../../src/store";
import type {
  BotCommand,
  Channel,
  Message,
  Server,
  User,
} from "../../src/types";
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
    ownPrefix: vi.fn(() => ({ nick: "tester" })),
    hasCapability: vi.fn(() => false),
    waitingLines: vi.fn(() => ({ waiting: 0, total: 0 })),
    deleteHook: vi.fn(),
    version: "1.0.0",
  },
}));

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

vi.mock("emoji-picker-react", () => ({
  default: ({
    onEmojiClick,
  }: {
    onEmojiClick: (d: {
      emoji: string;
      isCustom?: boolean;
      names?: string[];
    }) => void;
  }) => (
    <div data-testid="emoji-picker">
      <input aria-label="Search emoji" />
      <button type="button" onClick={() => onEmojiClick({ emoji: G })}>
        pick grin
      </button>
      <button
        type="button"
        onClick={() =>
          onEmojiClick({ isCustom: true, names: ["party"], emoji: "" })
        }
      >
        pick party
      </button>
    </div>
  ),
  EmojiStyle: { NATIVE: "native" },
  Theme: { DARK: "dark" },
}));

const G = "\u{1F600}";

const mockUsers: User[] = [
  { id: "1", username: "alice", isOnline: true },
  { id: "4", username: "admin", isOnline: true },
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
  host: "irc.test.com",
  port: 6667,
  channels: [mockChannel],
  privateChats: [],
  isConnected: true,
  users: mockUsers,
};

const makeMsg = (id: string): Message => ({
  id,
  msgid: id,
  type: "message",
  content: `Message ${id}`,
  timestamp: new Date("2024-01-01T12:00:00Z"),
  userId: "alice",
  channelId: "channel1",
  serverId: "server1",
  reactions: [],
  replyMessage: null,
  mentioned: [],
});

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

function setUp(extraUi: Record<string, unknown> = {}, typing = false) {
  useStore.setState((state) => ({
    servers: [mockServer],
    currentUser: { id: "user1", username: "testuser", isOnline: true },
    messages: { "server1-channel1": [makeMsg("m1")] },
    typingUsers: {},
    globalSettings: {
      ...state.globalSettings,
      sendTypingNotifications: typing,
    },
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
      ...extraUi,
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

const openByMouse = () =>
  fireEvent.click(screen.getByRole("button", { name: "Insert emoji" }));
const pickerShown = () => screen.queryByTestId("emoji-picker") !== null;
const ctrlE = (target: Element, init: Record<string, unknown> = {}) =>
  fireEvent.keyDown(target, { key: "e", code: "KeyE", ctrlKey: true, ...init });

// The picker library loads on first use, so we load it once and every test opens it at once.
beforeAll(async () => {
  render(<AppEmojiPicker onEmojiClick={() => {}} />);
  await screen.findByTestId("emoji-picker");
  cleanup();
});

beforeEach(() => {
  setMedia({});
  vi.spyOn(platformUtils, "isTauriMobile").mockReturnValue(false);
  setUp();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
  resetDraftsForTests();
});

describe("emoji picks land at the caret", () => {
  it("inserts at the caret in the wide popover and returns focus", () => {
    renderChat();
    fill("hello world", 5);
    openByMouse();
    fireEvent.click(screen.getByText("pick grin"));

    const input = composer();
    expect(input.value).toBe(`hello${G} world`);
    expect([input.selectionStart, input.selectionEnd]).toEqual([7, 7]);
    expect(pickerShown()).toBe(false);
    expect(document.activeElement).toBe(input);
    expect(getDraft("server1", "#general")).toBe(`hello${G} world`);
  });

  it("replaces the selection with a custom emoji", () => {
    renderChat();
    fill("hello world", 6, 11);
    openByMouse();
    fireEvent.click(screen.getByText("pick party"));

    const input = composer();
    expect(input.value).toBe("hello :party:");
    expect(input.selectionStart).toBe(13);
  });

  it("inserts at the caret through the dialog and focuses the composer", () => {
    setMedia({ narrow: true });
    renderChat();
    fill("hello world", 5);
    const smiley = screen.getByRole("button", { name: "Insert emoji" });
    smiley.focus();
    fireEvent.click(smiley);
    fireEvent.click(screen.getByText("pick grin"));

    const input = composer();
    expect(input.value).toBe(`hello${G} world`);
    expect(input.selectionStart).toBe(7);
    expect(pickerShown()).toBe(false);
    expect(document.activeElement).toBe(input);
  });

  it("inserts at the kept caret on touch without focusing the composer", () => {
    setMedia({ narrow: true, touch: true });
    renderChat();
    const other = document.createElement("button");
    document.body.appendChild(other);
    other.focus();
    const input = fill("hello world", 5);
    openByMouse();
    fireEvent.click(screen.getByText("pick grin"));

    expect(input.value).toBe(`hello${G} world`);
    expect(document.activeElement).not.toBe(input);
    other.remove();
  });
});

describe("the emoji picker shortcut", () => {
  it("opens from the composer and closes from the picker", () => {
    renderChat();
    const input = composer();
    input.focus();
    expect(ctrlE(input)).toBe(false);
    expect(pickerShown()).toBe(true);

    const search = screen.getByLabelText("Search emoji");
    search.focus();
    expect(document.activeElement).toBe(search);
    ctrlE(search);
    expect(pickerShown()).toBe(false);
    expect(document.activeElement).toBe(input);
  });

  it("takes focus out of the composer when it opens the touch sheet", () => {
    setMedia({ narrow: true, touch: true });
    renderChat();
    const input = fill("draft", 5);
    input.focus();
    expect(ctrlE(input)).toBe(false);
    expect(pickerShown()).toBe(true);
    expect(document.activeElement).not.toBe(input);
  });

  it("names the key on the smiley", () => {
    renderChat();
    expect(
      screen.getByRole("button", { name: "Insert emoji" }),
    ).toHaveAttribute("title", "Insert emoji (Ctrl+E)");
  });

  it("does not open with AltGr, on key repeat, or from another field", () => {
    renderChat();
    const input = composer();
    ctrlE(input, { altKey: true });
    expect(pickerShown()).toBe(false);

    expect(ctrlE(input, { repeat: true })).toBe(false);
    expect(pickerShown()).toBe(false);

    const other = document.createElement("input");
    input.closest(".chat-input-area")?.appendChild(other);
    expect(ctrlE(other)).toBe(true);
    expect(pickerShown()).toBe(false);
  });

  it("opens nothing in the mobile apps", () => {
    vi.spyOn(platformUtils, "isTauriMobile").mockReturnValue(true);
    renderChat();
    ctrlE(composer());
    expect(pickerShown()).toBe(false);
  });

  it("is consumed and opens nothing while an argument lists choices", () => {
    const cmd: BotCommand = {
      name: "paint",
      options: [{ name: "colour", required: true, choices: ["red", "green"] }],
    };
    setUp({
      pendingBotCommandPick: {
        serverId: "server1",
        botNick: "bot",
        command: cmd,
      },
    });
    renderChat();
    expect(ctrlE(composer())).toBe(false);
    expect(pickerShown()).toBe(false);
  });
});

describe("closing the emoji picker", () => {
  it("closes the picker on Escape before the reply", () => {
    const { container } = renderChat();
    const input = composer();
    fireEvent.keyDown(input, { key: "ArrowUp", ctrlKey: true });
    expect(container.querySelector(".rounded-t-lg")).not.toBeNull();
    openByMouse();
    expect(pickerShown()).toBe(true);

    const composing = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(composing, "isComposing", { value: true });
    fireEvent(input, composing);
    expect(pickerShown()).toBe(true);

    fireEvent.keyDown(input, { key: "Escape" });
    expect(pickerShown()).toBe(false);
    expect(container.querySelector(".rounded-t-lg")).not.toBeNull();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(container.querySelector(".rounded-t-lg")).toBeNull();
  });

  it("leaves focus where an outside click put it", () => {
    renderChat();
    openByMouse();
    const other = document.createElement("button");
    document.body.appendChild(other);
    other.focus();
    fireEvent.mouseDown(document.body);

    expect(pickerShown()).toBe(false);
    expect(document.activeElement).toBe(other);
    other.remove();
  });
});

describe("a pick is an ordinary edit", () => {
  it("keeps a recalled history line it was picked into", () => {
    renderChat();
    const input = composer();
    fill("one", 3);
    fireEvent.keyDown(input, { key: "Enter", code: "Enter" });
    fireEvent.keyDown(input, { key: "ArrowUp", code: "ArrowUp" });
    expect(input.value).toBe("one");

    input.setSelectionRange(3, 3);
    openByMouse();
    fireEvent.click(screen.getByText("pick grin"));
    fireEvent.keyDown(input, { key: "ArrowDown", code: "ArrowDown" });
    expect(input.value).toBe(`one${G}`);
  });

  it("sends a typing notice for a pick into an empty box", () => {
    setUp({}, true);
    renderChat();
    openByMouse();
    fireEvent.click(screen.getByText("pick grin"));
    expect(ircClient.sendTyping).toHaveBeenCalledTimes(1);
    expect(ircClient.sendTyping).toHaveBeenCalledWith(
      "server1",
      "#general",
      true,
    );
  });

  it("sends no typing notice into a command", () => {
    setUp({}, true);
    renderChat();
    fill("/me ", 4);
    vi.mocked(ircClient.sendTyping).mockClear();
    openByMouse();
    fireEvent.click(screen.getByText("pick grin"));
    expect(ircClient.sendTyping).not.toHaveBeenCalled();
  });

  it("sends no typing notice with the setting off", () => {
    renderChat();
    openByMouse();
    fireEvent.click(screen.getByText("pick grin"));
    expect(ircClient.sendTyping).not.toHaveBeenCalled();
  });

  it("closes the completion list of a Tab cycle when the picker opens", async () => {
    vi.spyOn(
      HTMLTextAreaElement.prototype,
      "getBoundingClientRect",
    ).mockReturnValue(new DOMRect(0, 500, 400, 52));
    renderChat();
    const input = composer();
    await userEvent.type(input, "a");
    fireEvent.keyDown(input, { key: "Tab", code: "Tab" });
    fireEvent.keyDown(input, { key: "Tab", code: "Tab" });
    expect(screen.queryByRole("listbox")).not.toBeNull();

    openByMouse();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("puts the emoji into a free-text bot command argument", () => {
    const cmd: BotCommand = {
      name: "say",
      options: [{ name: "text", type: "string", required: true }],
    };
    setUp({
      pendingBotCommandPick: {
        serverId: "server1",
        botNick: "bot",
        command: cmd,
      },
    });
    renderChat();
    const input = fill("ab", 1);
    openByMouse();
    fireEvent.click(screen.getByText("pick grin"));
    act(() => {
      fireEvent.keyDown(input, { key: "Enter", code: "Enter" });
    });

    const line = vi
      .mocked(ircClient.sendRaw)
      .mock.calls.map((c) => c[1] as string)
      .find((l) => l.includes("+draft/bot-cmd="));
    const b64 = line?.match(/bot-cmd=([^ ]+)/)?.[1] ?? "";
    const payload = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)),
      ),
    );
    expect(payload.options.text).toBe(`a${G}b`);
  });
});
