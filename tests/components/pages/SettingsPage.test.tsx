import { i18n } from "@lingui/core";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "../../../src/components/pages/SettingsPage";
import ircClient from "../../../src/lib/ircClient";
import { settingsRegistry } from "../../../src/lib/settings";
import { messages as deMessages } from "../../../src/locales/de/messages.mjs";
import type { SettingsSection } from "../../../src/store/types";

const state = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));
const hooks = vi.hoisted(
  () => new Map<string, Set<(payload: unknown) => void>>(),
);
const emit = (event: string, payload: unknown) =>
  act(() => {
    for (const hook of hooks.get(event) ?? []) hook(payload);
  });

vi.mock("../../../src/store", () => {
  const useStore = vi.fn((selector?: (s: unknown) => unknown) =>
    selector ? selector(state.current) : state.current,
  );
  return {
    default: Object.assign(useStore, { setState: vi.fn(), getState: vi.fn() }),
    loadSavedServers: vi.fn(() => [{ id: "server1", operOnConnect: false }]),
    serverSupportsMetadata: vi.fn(() => true),
  };
});

vi.mock("../../../src/lib/ircClient", () => ({
  default: {
    getCurrentUser: vi.fn(() => ({
      username: "tester",
      realname: "Tester",
      metadata: {},
    })),
    on: vi.fn((event: string, hook: (payload: unknown) => void) => {
      hooks.set(event, (hooks.get(event) ?? new Set()).add(hook));
    }),
    deleteHook: vi.fn((event: string, hook: (payload: unknown) => void) => {
      hooks.get(event)?.delete(hook);
    }),
  },
}));

vi.mock("../../../src/components/ui/AvatarUpload", () => ({
  default: () => <div data-testid="avatar-upload" />,
}));
vi.mock("../../../src/components/ui/InvitationsPanel", () => ({
  default: () => null,
}));
vi.mock("../../../src/components/ui/PersistenceSettingsPanel", () => ({
  default: () => null,
}));

const makeState = () => ({
  ui: {
    page: null,
    isNarrowView: false,
    selectedServerId: "server1",
    perServerSelections: {},
  },
  servers: [{ id: "server1", name: "Test", channels: [], privateChats: [] }],
  globalSettings: { enableNotificationSounds: true },
  closePage: vi.fn(),
  updateGlobalSettings: vi.fn(),
  updateServer: vi.fn(),
  changeNick: vi.fn(),
  setName: vi.fn(),
  sendRaw: vi.fn(),
  openPage: vi.fn(),
  openProfile: vi.fn(),
});

describe("SettingsPage", () => {
  beforeEach(() => {
    state.current = makeState();
    vi.mocked(ircClient.getCurrentUser).mockReturnValue({
      username: "tester",
      realname: "Tester",
      metadata: {},
    } as unknown as ReturnType<typeof ircClient.getCurrentUser>);
  });

  it("sends the oper login to Server settings, the one place that stores it", () => {
    render(<SettingsPage page={{ kind: "settings", section: "account" }} />);

    expect(screen.queryByPlaceholderText("Enter oper password")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Server settings" }));
    expect(state.current.openPage).toHaveBeenCalledWith({
      kind: "serverSettings",
      serverId: "server1",
      section: "operator",
    });
  });

  it("finds the oper row when searching settings for oper", () => {
    const [hit] = settingsRegistry.search("oper");
    expect(hit?.setting.id).toBe("account.oper");

    const { container } = render(
      <SettingsPage page={{ kind: "settings", section: "account" }} />,
    );
    expect(
      container.querySelector(`[id="setting-${hit?.setting.id}"]`),
    ).not.toBeNull();
  });

  it("saves a toggle as soon as it is switched", () => {
    render(
      <SettingsPage page={{ kind: "settings", section: "notifications" }} />,
    );

    fireEvent.click(
      screen.getByRole("switch", { name: "Enable Notification Sounds" }),
    );

    expect(state.current.updateGlobalSettings).toHaveBeenCalledWith({
      enableNotificationSounds: false,
    });
  });

  it("offers Show Mode Changes under Events and saves it when switched off", () => {
    state.current = {
      ...makeState(),
      globalSettings: { showEvents: true, showModeChanges: true },
    };
    render(<SettingsPage page={{ kind: "settings", section: "chat" }} />);

    fireEvent.click(screen.getByRole("switch", { name: "Show Mode Changes" }));

    expect(state.current.updateGlobalSettings).toHaveBeenCalledWith({
      showModeChanges: false,
    });
  });

  it("offers Collapse Status Rows under Events and saves it when switched off", () => {
    state.current = {
      ...makeState(),
      globalSettings: { showEvents: true, collapseEvents: true },
    };
    render(<SettingsPage page={{ kind: "settings", section: "chat" }} />);

    fireEvent.click(
      screen.getByRole("switch", { name: "Collapse Status Rows" }),
    );

    expect(state.current.updateGlobalSettings).toHaveBeenCalledWith({
      collapseEvents: false,
    });
  });

  it("shows the allowed sites under the media level and saves an added site", () => {
    state.current.globalSettings = {
      mediaVisibilityLevel: 1,
      mediaAllowedHosts: ["a.example"],
    };
    const { container } = render(
      <SettingsPage page={{ kind: "settings", section: "media" }} />,
    );

    expect(
      screen.getByText(
        "Preview media from your server's trusted file host and your allowed sites only. Make no requests to other services.",
      ),
    ).toBeTruthy();
    const row = container.querySelector('[id="setting-media.allowedHosts"]');
    expect(row).toBeTruthy();
    expect(row?.textContent).toContain("Allowed Sites");
    expect(row?.textContent).toContain("a.example");

    fireEvent.change(
      screen.getByPlaceholderText("files.example.com or a pasted link"),
      { target: { value: "b.example" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(state.current.updateGlobalSettings).toHaveBeenCalledWith({
      mediaAllowedHosts: ["a.example", "b.example"],
    });
  });

  it("draws the language picker once, where search lands", () => {
    const { container } = render(
      <SettingsPage page={{ kind: "settings", section: "general" }} />,
    );
    const rows = container.querySelectorAll(
      '[id="setting-preferences.language"]',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelector("select")).toBeTruthy();
  });

  it("names each account row as settings search names it", () => {
    const { container } = render(
      <SettingsPage page={{ kind: "settings", section: "account" }} />,
    );
    const rows = settingsRegistry
      .getByCategory("account")
      .filter((setting) => !setting.hidden);
    expect(rows.length).toBeGreaterThan(0);
    for (const setting of rows) {
      const row = container.querySelector(`[id="setting-${setting.id}"]`);
      expect(row?.querySelector("span")?.textContent).toBe(
        i18n._(setting.title),
      );
    }
  });

  it("translates the group headings and rows of the new sections", () => {
    i18n.load("de", deMessages);
    i18n.activate("de");
    try {
      const { unmount } = render(
        <SettingsPage page={{ kind: "settings", section: "bridges" }} />,
      );
      expect(screen.queryByText("Bridged users")).toBeNull();
      expect(
        screen.getByText("Gebrückte Nutzer als sie selbst anzeigen"),
      ).toBeTruthy();
      unmount();
      render(<SettingsPage page={{ kind: "settings", section: "media" }} />);
      expect(screen.queryByText("File uploads")).toBeNull();
      expect(screen.getByText("Datei-Uploads")).toBeTruthy();
    } finally {
      i18n.activate("en");
    }
  });

  it("opens General for the old preferences section", () => {
    const { container } = render(
      <SettingsPage
        page={{
          kind: "settings",
          section: "preferences" as SettingsSection,
        }}
      />,
    );
    expect(
      container.querySelector('[id="setting-preferences.language"]'),
    ).toBeTruthy();
  });

  it("shows the ignore list above the privacy policy", () => {
    const { container } = render(
      <SettingsPage page={{ kind: "settings", section: "privacy" }} />,
    );
    const policy = screen.getByText("Privacy Policy");
    const ignoreList = container.querySelector(
      '[id="setting-preferences.ignoreList"]',
    );
    if (!ignoreList) throw new Error("ignore list row missing");
    expect(
      ignoreList.compareDocumentPosition(policy) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows file uploads below the media level", () => {
    const { container } = render(
      <SettingsPage page={{ kind: "settings", section: "media" }} />,
    );
    expect(
      container.querySelectorAll('[id="setting-preferences.userFilehost"]'),
    ).toHaveLength(1);
    expect(
      container.querySelectorAll('[id="setting-media.allowedHosts"]'),
    ).toHaveLength(1);
  });

  it("shows no heading that repeats the section", () => {
    const { unmount } = render(
      <SettingsPage page={{ kind: "settings", section: "appearance" }} />,
    );
    // We count headings by name because the page title must be the only one with the section name.
    expect(screen.getAllByRole("heading", { name: "Appearance" })).toHaveLength(
      1,
    );
    expect(screen.getByRole("heading", { name: "Custom CSS" })).toBeTruthy();
    unmount();
    render(<SettingsPage page={{ kind: "settings", section: "chat" }} />);
    expect(screen.getAllByRole("heading", { name: "Chat" })).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Events" })).toBeTruthy();
  });

  it("shows the single line fallback on when no value is stored", () => {
    render(<SettingsPage page={{ kind: "settings", section: "input" }} />);

    expect(
      screen.getByRole("switch", { name: "Auto Fallback to Single Line" }),
    ).toHaveAttribute("aria-checked", "true");
  });

  it("keeps the single line fallback switchable while multiline input is off", () => {
    state.current.globalSettings = {
      enableMultilineInput: false,
      autoFallbackToSingleLine: true,
    };
    render(<SettingsPage page={{ kind: "settings", section: "input" }} />);

    expect(
      screen.getByRole("switch", { name: "Auto Fallback to Single Line" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("switch", { name: "Multiline on Shift+Enter" }),
    ).toBeDisabled();
  });

  it("sends a profile change shortly after the field is committed", () => {
    vi.useFakeTimers();
    render(<SettingsPage page={{ kind: "settings" }} />);

    const nickname = screen.getByDisplayValue("tester");
    fireEvent.change(nickname, { target: { value: "newnick" } });
    fireEvent.blur(nickname);
    expect(state.current.changeNick).not.toHaveBeenCalled();

    act(() => {
      vi.runAllTimers();
    });
    expect(state.current.changeNick).toHaveBeenCalledWith("server1", "newnick");
    vi.useRealTimers();
  });

  it("does not resend a saved field when another field changes", () => {
    vi.useFakeTimers();
    render(<SettingsPage page={{ kind: "settings" }} />);

    const nickname = screen.getByDisplayValue("tester");
    fireEvent.change(nickname, { target: { value: "newnick" } });
    fireEvent.blur(nickname);
    act(() => {
      vi.runAllTimers();
    });

    const realname = screen.getByDisplayValue("Tester");
    fireEvent.change(realname, { target: { value: "New Name" } });
    fireEvent.blur(realname);
    act(() => {
      vi.runAllTimers();
    });

    expect(state.current.changeNick).toHaveBeenCalledTimes(1);
    expect(state.current.setName).toHaveBeenCalledWith("server1", "New Name");
    vi.useRealTimers();
  });

  it("keeps a sent value on screen until the server echoes it", () => {
    vi.useFakeTimers();
    render(<SettingsPage page={{ kind: "settings" }} />);

    const nickname = screen.getByDisplayValue("tester");
    fireEvent.change(nickname, { target: { value: "newnick" } });
    fireEvent.blur(nickname);
    act(() => {
      vi.runAllTimers();
    });

    expect(screen.getByDisplayValue("newnick")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("drops the profile draft when the selected server changes", () => {
    vi.useFakeTimers();
    state.current.servers = [
      { id: "server1", name: "One", channels: [], privateChats: [] },
      { id: "server2", name: "Two", channels: [], privateChats: [] },
    ];
    const { rerender } = render(<SettingsPage page={{ kind: "settings" }} />);

    const nickname = screen.getByDisplayValue("tester");
    fireEvent.change(nickname, { target: { value: "newnick" } });
    fireEvent.blur(nickname);

    state.current = {
      ...state.current,
      ui: { ...(state.current.ui as object), selectedServerId: "server2" },
    };
    rerender(<SettingsPage page={{ kind: "settings" }} />);
    act(() => {
      vi.runAllTimers();
    });

    expect(screen.getByDisplayValue("tester")).toBeTruthy();
    expect(state.current.changeNick).toHaveBeenCalledTimes(1);
    expect(state.current.changeNick).toHaveBeenCalledWith("server1", "newnick");
    vi.useRealTimers();
  });

  it("sends a typed color only once it is complete", () => {
    vi.useFakeTimers();
    render(<SettingsPage page={{ kind: "settings" }} />);

    const color = screen.getByPlaceholderText("#5865F2");
    fireEvent.change(color, { target: { value: "#12" } });
    act(() => {
      vi.runAllTimers();
    });
    expect(state.current.sendRaw).not.toHaveBeenCalled();

    fireEvent.change(color, { target: { value: "#123456" } });
    act(() => {
      vi.runAllTimers();
    });
    expect(state.current.sendRaw).toHaveBeenCalledTimes(1);
    expect(state.current.sendRaw).toHaveBeenCalledWith(
      "server1",
      "METADATA * SET color :#123456",
    );
    vi.useRealTimers();
  });

  it("does not send an invalid nickname and says why", () => {
    vi.useFakeTimers();
    render(<SettingsPage page={{ kind: "settings" }} />);

    const nickname = screen.getByDisplayValue("tester");
    fireEvent.change(nickname, { target: { value: "bad nick,x" } });
    fireEvent.blur(nickname);
    act(() => {
      vi.runAllTimers();
    });

    expect(state.current.changeNick).not.toHaveBeenCalled();
    expect(screen.getByText("Invalid value")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("puts the nickname back when the server refuses it", () => {
    vi.useFakeTimers();
    render(<SettingsPage page={{ kind: "settings" }} />);

    const nickname = screen.getByDisplayValue("tester");
    fireEvent.change(nickname, { target: { value: "taken" } });
    fireEvent.blur(nickname);
    act(() => {
      vi.runAllTimers();
    });
    expect(state.current.changeNick).toHaveBeenCalledWith("server1", "taken");
    expect(screen.getByDisplayValue("taken")).toBeInTheDocument();

    emit("NICK_ERROR", {
      serverId: "server1",
      code: "433",
      error: "Nickname already in use",
      nick: "taken",
      message: "Nickname is already in use",
    });

    expect(screen.getByDisplayValue("tester")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("puts a refused profile field back and shows the server's reason", () => {
    vi.useFakeTimers();
    render(<SettingsPage page={{ kind: "settings" }} />);

    const status = screen.getByPlaceholderText("What are you up to?");
    fireEvent.change(status, { target: { value: "busy" } });
    fireEvent.blur(status);
    act(() => {
      vi.runAllTimers();
    });
    expect(state.current.sendRaw).toHaveBeenCalledWith(
      "server1",
      "METADATA * SET status :busy",
    );

    emit("METADATA_FAIL", {
      serverId: "server1",
      code: "RATE_LIMITED",
      target: "tester",
      key: "status",
    });

    expect(screen.getByPlaceholderText("What are you up to?")).toHaveValue("");
    expect(screen.getByText("Save failed: RATE_LIMITED")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("keeps a profile field whose key the server refused for someone else", () => {
    vi.useFakeTimers();
    render(<SettingsPage page={{ kind: "settings" }} />);

    const status = screen.getByPlaceholderText("What are you up to?");
    fireEvent.change(status, { target: { value: "busy" } });
    fireEvent.blur(status);
    act(() => {
      vi.runAllTimers();
    });

    emit("METADATA_FAIL", {
      serverId: "server1",
      code: "KEY_NO_PERMISSION",
      target: "#chan",
      key: "status",
    });

    expect(screen.getByPlaceholderText("What are you up to?")).toHaveValue(
      "busy",
    );
    expect(screen.queryByText(/Save failed/)).toBeNull();
    vi.useRealTimers();
  });

  it("puts back the one pending field when a refusal names no key", () => {
    vi.useFakeTimers();
    render(<SettingsPage page={{ kind: "settings" }} />);

    const status = screen.getByPlaceholderText("What are you up to?");
    fireEvent.change(status, { target: { value: "busy" } });
    fireEvent.blur(status);
    act(() => {
      vi.runAllTimers();
    });

    emit("METADATA_FAIL", { serverId: "server1", code: "VALUE_INVALID" });

    expect(screen.getByPlaceholderText("What are you up to?")).toHaveValue("");
    expect(screen.getByText("Save failed: VALUE_INVALID")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("keeps a newer nickname when the server refuses an earlier one", () => {
    vi.useFakeTimers();
    render(<SettingsPage page={{ kind: "settings" }} />);

    const nickname = screen.getByDisplayValue("tester");
    fireEvent.change(nickname, { target: { value: "taken" } });
    fireEvent.blur(nickname);
    act(() => {
      vi.runAllTimers();
    });
    fireEvent.change(screen.getByDisplayValue("taken"), {
      target: { value: "available" },
    });
    fireEvent.blur(screen.getByDisplayValue("available"));

    emit("NICK_ERROR", {
      serverId: "server1",
      code: "433",
      error: "Nickname already in use",
      nick: "taken",
      message: "Nickname is already in use",
    });
    expect(screen.getByDisplayValue("available")).toBeInTheDocument();

    act(() => {
      vi.runAllTimers();
    });
    expect(state.current.changeNick).toHaveBeenLastCalledWith(
      "server1",
      "available",
    );
    vi.useRealTimers();
  });

  it("shows the nick the server gave when it accepts a changed one", () => {
    vi.useFakeTimers();
    render(<SettingsPage page={{ kind: "settings" }} />);

    const nickname = screen.getByDisplayValue("tester");
    fireEvent.change(nickname, { target: { value: "averyveryverylongnick" } });
    fireEvent.blur(nickname);
    act(() => {
      vi.runAllTimers();
    });

    vi.mocked(ircClient.getCurrentUser).mockReturnValue({
      username: "averyvery",
      realname: "Tester",
      metadata: {},
    } as unknown as ReturnType<typeof ircClient.getCurrentUser>);
    emit("NICK", {
      serverId: "server1",
      oldNick: "tester",
      newNick: "averyvery",
    });

    expect(screen.getByDisplayValue("averyvery")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("keeps a waiting nickname when someone else changes their nick", () => {
    vi.useFakeTimers();
    render(<SettingsPage page={{ kind: "settings" }} />);

    const nickname = screen.getByDisplayValue("tester");
    fireEvent.change(nickname, { target: { value: "newnick" } });
    fireEvent.blur(nickname);
    act(() => {
      vi.runAllTimers();
    });

    emit("NICK", { serverId: "server1", oldNick: "alice", newNick: "alice2" });

    expect(screen.getByDisplayValue("newnick")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("shows a refusal in the language picked after it arrived", () => {
    vi.useFakeTimers();
    const { rerender } = render(<SettingsPage page={{ kind: "settings" }} />);

    const status = screen.getByPlaceholderText("What are you up to?");
    fireEvent.change(status, { target: { value: "busy" } });
    fireEvent.blur(status);
    act(() => {
      vi.runAllTimers();
    });
    emit("METADATA_FAIL", {
      serverId: "server1",
      code: "RATE_LIMITED",
      target: "*",
      key: "status",
    });

    try {
      act(() => {
        i18n.load("de", deMessages);
        i18n.activate("de");
      });
      rerender(<SettingsPage page={{ kind: "settings" }} />);
      expect(
        screen.getByText("Speichern fehlgeschlagen: RATE_LIMITED"),
      ).toBeInTheDocument();
    } finally {
      act(() => {
        i18n.activate("en");
      });
      vi.useRealTimers();
    }
  });

  it("offers the avatar upload only when the server has a file host", () => {
    const { unmount } = render(<SettingsPage page={{ kind: "settings" }} />);
    expect(screen.queryByTestId("avatar-upload")).toBeNull();
    unmount();

    state.current.servers = [
      {
        id: "server1",
        name: "Test",
        channels: [],
        privateChats: [],
        filehost: "https://files.example",
      },
    ];
    render(<SettingsPage page={{ kind: "settings" }} />);
    expect(screen.getByTestId("avatar-upload")).toBeInTheDocument();
  });

  it("names every drop-down and slider by its row title", () => {
    state.current.globalSettings = { mediaVisibilityLevel: 1 };
    const sections: SettingsSection[] = [
      "profile",
      "general",
      "appearance",
      "media",
      "data",
    ];
    for (const section of sections) {
      const { unmount } = render(
        <SettingsPage page={{ kind: "settings", section }} />,
      );
      const controls = [
        ...screen.queryAllByRole("combobox"),
        ...screen.queryAllByRole("slider"),
      ];
      expect(controls.length, section).toBeGreaterThan(0);
      expect(
        [
          ...screen.queryAllByRole("combobox", { name: "" }),
          ...screen.queryAllByRole("slider", { name: "" }),
        ],
        section,
      ).toEqual([]);
      unmount();
    }

    render(<SettingsPage page={{ kind: "settings", section: "appearance" }} />);
    expect(screen.getByRole("slider", { name: "Font size" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Chat font" })).toBeTruthy();
  });

  it("names the profile colour picker by its row title", () => {
    render(<SettingsPage page={{ kind: "settings" }} />);
    expect(
      screen.getByLabelText("Color", { selector: 'input[type="color"]' }),
    ).toBeTruthy();
  });

  it("says why a custom font name is not used", () => {
    const hint =
      "Use only letters, numbers, spaces, dots, hyphens and underscores. The default font is shown until then.";
    state.current.globalSettings = {
      fontFamily: "custom",
      fontFamilyCustom: "Fira Code; color: red",
      chatFontFamily: "custom",
      chatFontFamilyCustom: "Inter",
    };
    const { container, unmount } = render(
      <SettingsPage page={{ kind: "settings", section: "appearance" }} />,
    );
    const row = (id: string) =>
      container.querySelector(`[id="setting-${id}"]`)?.textContent ?? "";
    expect(row("preferences.fontFamilyCustom")).toContain(hint);
    expect(row("preferences.chatFontFamilyCustom")).not.toContain(hint);
    unmount();

    // A name that is not in use while the font is a preset needs no hint.
    state.current.globalSettings = {
      fontFamily: "roboto-mono",
      fontFamilyCustom: "Fira Code; color: red",
    };
    render(<SettingsPage page={{ kind: "settings", section: "appearance" }} />);
    expect(screen.queryByText(hint)).toBeNull();
  });

  it("shows the default profile color while none is set", () => {
    const { container } = render(<SettingsPage page={{ kind: "settings" }} />);

    const swatch = container.querySelector<HTMLInputElement>(
      'input[type="color"]',
    );
    expect(swatch?.value.toLowerCase()).toBe("#5865f2");
  });
});
