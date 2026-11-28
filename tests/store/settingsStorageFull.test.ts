import { beforeEach, describe, expect, test, vi } from "vitest";
import useStore from "../../src/store";
import { STORAGE_FULL_COMMAND } from "../../src/store/localStorage";

function refuseWrites(): void {
  vi.mocked(window.localStorage.setItem).mockImplementation(() => {
    throw new DOMException("exceeded the quota", "QuotaExceededError");
  });
}

describe("a settings change the browser cannot store", () => {
  beforeEach(() => {
    vi.mocked(window.localStorage.setItem).mockReset();
    useStore.setState({ globalNotifications: [] });
    useStore.getState().updateGlobalSettings({ coloredNicknames: false });
  });

  test("still applies for this session", () => {
    refuseWrites();

    expect(() =>
      useStore.getState().updateGlobalSettings({ coloredNicknames: true }),
    ).not.toThrow();
    expect(useStore.getState().globalSettings.coloredNicknames).toBe(true);
  });

  test("tells the user once that storage is full", () => {
    refuseWrites();

    useStore.getState().updateGlobalSettings({ chatBackgroundOpacity: 40 });
    useStore.getState().updateGlobalSettings({ chatBackgroundOpacity: 41 });

    const notices = useStore.getState().globalNotifications;
    expect(notices).toHaveLength(1);
    expect(notices[0].command).toBe(STORAGE_FULL_COMMAND);
  });

  test("shows no notice when the change is stored", () => {
    useStore.getState().updateGlobalSettings({ coloredNicknames: true });

    expect(useStore.getState().globalNotifications).toEqual([]);
  });

  test("keeps the ignore list change when storage is full", () => {
    refuseWrites();

    expect(() =>
      useStore.getState().addToIgnoreList("spammer!*@*"),
    ).not.toThrow();
    expect(useStore.getState().globalSettings.ignoreList).toContain(
      "spammer!*@*",
    );
  });

  test("says that storage is full when an ignore rule cannot be stored", () => {
    refuseWrites();

    useStore.getState().addToIgnoreList("flooder!*@*");
    useStore.getState().removeFromIgnoreList("flooder!*@*");

    const notices = useStore.getState().globalNotifications;
    expect(notices).toHaveLength(1);
    expect(notices[0].command).toBe(STORAGE_FULL_COMMAND);
  });
});

describe("a server change the browser cannot store", () => {
  const saved = JSON.stringify([
    { id: "s1", host: "irc.a", port: 6697, nickname: "me", channels: [] },
  ]);

  beforeEach(() => {
    vi.mocked(window.localStorage.getItem).mockImplementation((k: string) =>
      k === "savedServers" ? saved : null,
    );
    refuseWrites();
  });

  test("fails, so the settings page keeps the edit and shows why", () => {
    expect(() =>
      useStore.getState().updateServer("s1", { host: "irc.b" }),
    ).toThrow("Storage is full");
  });
});
