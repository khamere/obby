import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEmojiItems } from "../../src/components/chat/completionProviders";
import { ChatArea } from "../../src/components/layout/ChatArea";
import { resetDraftsForTests, setDraft } from "../../src/lib/drafts";
import useStore from "../../src/store";
import type { Channel, Server, User } from "../../src/types";
import { defaultUIExtensions } from "../fixtures/uiState";

// We count reads of the list, since the module itself loads once per file.
const emojiData = vi.hoisted(() => ({ loads: 0 }));

vi.mock("virtual:emoji-slim", () => ({
  get default() {
    emojiData.loads++;
    return [
      {
        unified: "1F600",
        short_names: ["grinning"],
        category: "Smileys & Emotion",
        keywords: ["smile"],
      },
    ];
  },
}));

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

const users: User[] = [{ id: "1", username: "alice", isOnline: true }];

const channel: Channel = {
  id: "channel1",
  name: "#general",
  topic: "",
  isPrivate: false,
  serverId: "server1",
  unreadCount: 0,
  isMentioned: false,
  messages: [],
  users,
};

const server: Server = {
  id: "server1",
  name: "Test Server",
  host: "irc.test.com",
  port: 6667,
  channels: [channel],
  privateChats: [],
  isConnected: true,
  users,
};

afterEach(resetDraftsForTests);

describe("emoji completion data", () => {
  beforeEach(() => {
    emojiData.loads = 0;
  });

  it("is fetched only when asked for", async () => {
    const { result } = renderHook(() => useEmojiItems([]));
    await act(async () => {});
    expect(emojiData.loads).toBe(0);
    expect(result.current.items).toEqual([]);

    act(() => result.current.load());
    await waitFor(() =>
      expect(result.current.items.map((e) => e.emoji)).toEqual(["\u{1F600}"]),
    );
    expect(emojiData.loads).toBe(1);
  });
});

describe("ChatArea emoji completion", () => {
  beforeEach(() => {
    emojiData.loads = 0;
    useStore.setState((state) => ({
      servers: [server],
      currentUser: { id: "user1", username: "testuser", isOnline: true },
      messages: {},
      typingUsers: {},
      ui: {
        ...state.ui,
        messageJump: null,
        selectedServerId: "server1",
        perServerSelections: {
          server1: {
            selectedChannelId: "channel1",
            selectedPrivateChatId: null,
          },
        },
        isNarrowView: false,
        isMemberListVisible: true,
        isChannelListVisible: true,
        isAddServerModalOpen: false,
        quickActions: null,
        linkSecurityWarnings: [],
        inputAttachments: [],
        isServerNoticesPopupOpen: false,
        shouldFocusChatInput: false,
        pendingBotCommandPick: null,
        pendingComposerCommand: null,
        ...defaultUIExtensions,
      },
    }));
  });

  it("fetches the emoji list once a shortcode is typed, then completes it", async () => {
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);
    const input = screen.getByPlaceholderText(/Message #general/i);

    await userEvent.type(input, "hi 12:30 ");
    await act(async () => {});
    expect(emojiData.loads).toBe(0);

    await userEvent.type(input, ":grin");
    await waitFor(() => expect(emojiData.loads).toBe(1));
    await act(async () => {});
    fireEvent.keyDown(input, { key: "Tab", code: "Tab" });

    expect(input).toHaveValue("hi 12:30 \u{1F600}");
  });

  it("fetches the emoji list when Tab asks for a shortcode in a restored draft", async () => {
    setDraft("server1", "#general", "hi :grin");
    render(<ChatArea onToggleChanList={() => {}} isChanListVisible={true} />);
    const input = screen.getByPlaceholderText(
      /Message #general/i,
    ) as HTMLTextAreaElement;
    await waitFor(() => expect(input).toHaveValue("hi :grin"));
    input.setSelectionRange(8, 8);
    fireEvent.click(input);
    expect(emojiData.loads).toBe(0);

    fireEvent.keyDown(input, { key: "Tab", code: "Tab" });
    await waitFor(() => expect(emojiData.loads).toBe(1));
    await act(async () => {});
    fireEvent.keyDown(input, { key: "Tab", code: "Tab" });

    expect(input).toHaveValue("hi \u{1F600}");
  });
});
