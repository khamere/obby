import { describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore, { type AppState } from "../../src/store";
import { defaultUIExtensions } from "../fixtures/uiState";

describe("Nickname retry functionality", () => {
  it("should retry with underscore when receiving 433 error", () => {
    // Mock the changeNick method
    const changeNickSpy = vi.spyOn(ircClient, "changeNick");

    // Mock the store state with minimal required properties
    const mockState: Partial<AppState> = {
      servers: [
        {
          id: "test-server",
          name: "Test Server",
          host: "test.com",
          port: 6667,
          isConnected: true,
          channels: [
            {
              id: "test-channel",
              name: "#test",
              isPrivate: false,
              serverId: "test-server",
              unreadCount: 0,
              isMentioned: false,
              messages: [],
              users: [],
            },
          ],
          privateChats: [],
          users: [],
        },
      ],
      ui: {
        messageJump: null,
        selectedServerId: "test-server",
        perServerSelections: {
          "test-server": {
            selectedChannelId: "test-channel",
            selectedPrivateChatId: null,
          },
        },
        isNarrowView: false,
        isAddServerModalOpen: false,
        quickActions: null,
        isDarkMode: false,
        isMobileMenuOpen: false,
        isMemberListVisible: true,
        isChannelListVisible: true,
        linkSecurityWarnings: [],
        mobileViewActiveColumn: "chatView",
        isServerMenuOpen: false,
        contextMenu: {
          isOpen: false,
          x: 0,
          y: 0,
          type: "server",
          itemId: null,
        },
        prefillServerDetails: null,
        inputAttachments: [],
        // Server notices popup state
        isServerNoticesPopupOpen: false,
        serverNoticesPopupMinimized: false,
        shouldFocusChatInput: false,
        pendingBotCommandPick: null,
        pendingComposerCommand: null,
        ...defaultUIExtensions,
      },
      addGlobalNotification: vi.fn(),
      addMessage: vi.fn(),
      appendRawLogLine: vi.fn(),
    };

    // Mock useStore.getState to return our mock state
    vi.spyOn(useStore, "getState").mockReturnValue(mockState as AppState);
    vi.spyOn(useStore, "setState").mockImplementation(() => {});

    // Simulate a 433 error event
    const nickErrorEvent = {
      serverId: "test-server",
      code: "433",
      error: "Nickname already in use",
      nick: "testuser",
      message: "Nickname is already in use",
    };

    // Trigger the NICK_ERROR event
    ircClient.triggerEvent("NICK_ERROR", nickErrorEvent);

    // Verify that changeNick was called with the original nick + underscore
    expect(changeNickSpy).toHaveBeenCalledWith("test-server", "testuser_");

    // Verify that addGlobalNotification was NOT called for 433 errors (since we auto-retry)
    expect(mockState.addGlobalNotification).not.toHaveBeenCalled();

    // Clean up
    changeNickSpy.mockRestore();
  });

  it("should not retry for other error codes", () => {
    // Mock the changeNick method
    const changeNickSpy = vi.spyOn(ircClient, "changeNick");

    // Mock the store state with addGlobalNotification method
    const mockState: Partial<AppState> = {
      servers: [
        {
          id: "test-server",
          name: "Test Server",
          host: "test.com",
          port: 6667,
          isConnected: true,
          channels: [
            {
              id: "test-channel",
              name: "#test",
              isPrivate: false,
              serverId: "test-server",
              unreadCount: 0,
              isMentioned: false,
              messages: [],
              users: [],
            },
          ],
          privateChats: [],
          users: [],
        },
      ],
      ui: {
        messageJump: null,
        selectedServerId: "test-server",
        perServerSelections: {
          "test-server": {
            selectedChannelId: "test-channel",
            selectedPrivateChatId: null,
          },
        },
        isNarrowView: false,
        isAddServerModalOpen: false,
        quickActions: null,
        isDarkMode: false,
        isMobileMenuOpen: false,
        isMemberListVisible: true,
        isChannelListVisible: true,
        linkSecurityWarnings: [],
        mobileViewActiveColumn: "chatView",
        isServerMenuOpen: false,
        contextMenu: {
          isOpen: false,
          x: 0,
          y: 0,
          type: "server",
          itemId: null,
        },
        prefillServerDetails: null,
        inputAttachments: [],
        // Server notices popup state
        isServerNoticesPopupOpen: false,
        serverNoticesPopupMinimized: false,
        shouldFocusChatInput: false,
        pendingBotCommandPick: null,
        pendingComposerCommand: null,
        ...defaultUIExtensions,
      },
      addGlobalNotification: vi.fn(),
      addMessage: vi.fn(),
      appendRawLogLine: vi.fn(),
    };

    // Mock useStore methods
    vi.spyOn(useStore, "getState").mockReturnValue(mockState as AppState);
    vi.spyOn(useStore, "setState").mockImplementation(() => {});

    // Simulate a 432 error event (invalid nickname)
    const nickErrorEvent = {
      serverId: "test-server",
      code: "432",
      error: "Invalid nickname",
      nick: "testuser",
      message: "Invalid nickname format",
    };

    // Trigger the NICK_ERROR event
    ircClient.triggerEvent("NICK_ERROR", nickErrorEvent);

    // Verify that changeNick was NOT called for non-433 errors
    expect(changeNickSpy).not.toHaveBeenCalled();

    // Verify that addGlobalNotification WAS called for other error codes
    expect(mockState.addGlobalNotification).toHaveBeenCalledWith({
      type: "fail",
      command: "NICK",
      code: "432",
      message: "Invalid nickname: Invalid nickname format",
      target: "testuser",
      serverId: "test-server",
    });

    // Clean up
    changeNickSpy.mockRestore();
  });

  const stateFor = (isRegistered: boolean, id = "test-server") =>
    ({
      servers: [
        {
          id,
          name: "Test Server",
          host: "test.com",
          port: 6667,
          isConnected: true,
          isRegistered,
          channels: [],
          privateChats: [],
          users: [],
        },
      ],
      ui: {
        selectedServerId: id,
        perServerSelections: {},
        ...defaultUIExtensions,
      },
      addGlobalNotification: vi.fn(),
      appendRawLogLine: vi.fn(),
    }) as unknown as AppState;

  const taken = (nick: string, serverId = "test-server") => ({
    serverId,
    code: "433",
    error: "Nickname already in use",
    nick,
    message: "Nickname is already in use",
  });

  it("keeps the nick of a registered user and shows the refusal", () => {
    const changeNickSpy = vi.spyOn(ircClient, "changeNick");
    const state = stateFor(true);
    vi.spyOn(useStore, "getState").mockReturnValue(state);
    vi.spyOn(useStore, "setState").mockImplementation(() => {});

    ircClient.triggerEvent("NICK_ERROR", taken("othernick"));

    expect(changeNickSpy).not.toHaveBeenCalled();
    expect(state.addGlobalNotification).toHaveBeenCalledWith(
      expect.objectContaining({ code: "433", target: "othernick" }),
    );
    changeNickSpy.mockRestore();
  });

  it("stops retrying during registration after three tries", () => {
    const changeNickSpy = vi.spyOn(ircClient, "changeNick");
    const state = stateFor(false, "three-tries");
    vi.spyOn(useStore, "getState").mockReturnValue(state);
    vi.spyOn(useStore, "setState").mockImplementation(() => {});

    for (const nick of ["testuser", "testuser_", "testuser__"]) {
      ircClient.triggerEvent("NICK_ERROR", taken(nick, "three-tries"));
      expect(changeNickSpy).toHaveBeenLastCalledWith("three-tries", `${nick}_`);
    }
    changeNickSpy.mockClear();

    ircClient.triggerEvent("NICK_ERROR", taken("testuser___", "three-tries"));
    expect(changeNickSpy).not.toHaveBeenCalled();
    expect(state.addGlobalNotification).toHaveBeenCalledWith(
      expect.objectContaining({ code: "433", target: "testuser___" }),
    );
    changeNickSpy.mockRestore();
  });

  it("stops retrying when the server cuts every retry back to the same nick", () => {
    const changeNickSpy = vi.spyOn(ircClient, "changeNick");
    const state = stateFor(false, "nicklen-server");
    vi.spyOn(useStore, "getState").mockReturnValue(state);
    vi.spyOn(useStore, "setState").mockImplementation(() => {});

    for (let i = 0; i < 10; i++)
      ircClient.triggerEvent(
        "NICK_ERROR",
        taken("sixteencharnick1", "nicklen-server"),
      );

    expect(changeNickSpy).toHaveBeenCalledTimes(3);
    expect(changeNickSpy).toHaveBeenCalledWith(
      "nicklen-server",
      "sixteencharnick1_",
    );
    expect(state.addGlobalNotification).toHaveBeenCalledWith(
      expect.objectContaining({ code: "433", target: "sixteencharnick1" }),
    );
    changeNickSpy.mockRestore();
  });

  it("retries again on a new connection", () => {
    const changeNickSpy = vi.spyOn(ircClient, "changeNick");
    vi.spyOn(useStore, "getState").mockReturnValue(
      stateFor(false, "reconnect-server"),
    );
    vi.spyOn(useStore, "setState").mockImplementation(() => {});
    for (let i = 0; i < 4; i++)
      ircClient.triggerEvent(
        "NICK_ERROR",
        taken("testuser", "reconnect-server"),
      );
    changeNickSpy.mockClear();
    vi.restoreAllMocks();

    ircClient.triggerEvent("connectionStateChange", {
      serverId: "reconnect-server",
      connectionState: "connected",
    });
    const changeNick = vi.spyOn(ircClient, "changeNick");
    vi.spyOn(useStore, "getState").mockReturnValue(
      stateFor(false, "reconnect-server"),
    );
    vi.spyOn(useStore, "setState").mockImplementation(() => {});
    ircClient.triggerEvent("NICK_ERROR", taken("testuser", "reconnect-server"));

    expect(changeNick).toHaveBeenCalledWith("reconnect-server", "testuser_");
    changeNick.mockRestore();
  });
});
