import { i18n } from "@lingui/core";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "../../../src/components/pages/SettingsPage";
import { settingsRegistry } from "../../../src/lib/settings";
import { messages as deMessages } from "../../../src/locales/de/messages.mjs";
import type { SettingsSection } from "../../../src/store/types";

const state = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));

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
  },
}));

vi.mock("../../../src/components/ui/AvatarUpload", () => ({
  default: () => null,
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
    // We still get this id from stored and linked page state.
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
    // we count headings by name because the page title must be the only one with the section name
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

    const color = screen.getByPlaceholderText("#000000");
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
});
