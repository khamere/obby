import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore, { type AppState } from "../../src/store";
import { STORAGE_FULL_COMMAND } from "../../src/store/localStorage";
import type { Server } from "../../src/types";
import {
  installLocalStorageBacking,
  lsBacking,
} from "../fixtures/localStorageBacking";

function refuseWrites(): void {
  vi.mocked(window.localStorage.setItem).mockImplementation(() => {
    throw new DOMException("exceeded the quota", "QuotaExceededError");
  });
}

describe("a settings change the browser cannot store", () => {
  beforeEach(() => {
    vi.mocked(window.localStorage.setItem).mockReset();
    useStore.getState().updateGlobalSettings({ coloredNicknames: false });
    useStore.setState({ globalNotifications: [] });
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
    useStore.setState({ globalNotifications: [] });
  });

  afterEach(() => {
    vi.mocked(window.localStorage.getItem).mockReset();
    useStore.setState({ globalNotifications: [] });
  });

  test("says that storage is full instead of failing the caller", () => {
    // A confirmed nick or login from the server saves through here too, so a throw would end that IRC event early.
    expect(() =>
      useStore.getState().updateServer("s1", { nickname: "me2" }),
    ).not.toThrow();

    const notices = useStore.getState().globalNotifications;
    expect(notices).toHaveLength(1);
    expect(notices[0].command).toBe(STORAGE_FULL_COMMAND);
  });
});

describe("a server added while the browser cannot store it", () => {
  beforeEach(() => {
    installLocalStorageBacking();
    vi.spyOn(ircClient, "connect").mockImplementation(
      async (name, host, port, _nick, _pw, _acct, _saslPw, serverId) =>
        ({
          id: serverId ?? "unexpected",
          name,
          host,
          port,
          channels: [],
          privateChats: [],
          isConnected: true,
          connectionState: "connected",
          users: [],
        }) as Server,
    );
    useStore.setState({
      servers: [],
      globalNotifications: [],
    } as Partial<AppState>);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useStore.setState({
      servers: [],
      globalNotifications: [],
    } as Partial<AppState>);
  });

  const addServer = () =>
    useStore
      .getState()
      .connect(
        "net",
        "wss://irc.example.com:443",
        443,
        "alice",
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        true,
      );

  test("still connects and says that storage is full", async () => {
    refuseWrites();

    const server = await addServer();

    expect(server.isConnected).toBe(true);
    const notices = useStore.getState().globalNotifications;
    expect(notices).toHaveLength(1);
    expect(notices[0].command).toBe(STORAGE_FULL_COMMAND);
  });

  test("shows no notice when the server is stored", async () => {
    await addServer();

    expect(lsBacking.get("savedServers")).toContain("irc.example.com");
    expect(useStore.getState().globalNotifications).toEqual([]);
  });
});

describe("a fresh OAuth login the browser cannot store", () => {
  beforeEach(() => {
    installLocalStorageBacking();
    lsBacking.set(
      "savedServers",
      JSON.stringify([
        {
          id: "s1",
          host: "wss://irc.example.com:443",
          port: 443,
          nickname: "alice",
          channels: [],
          saslEnabled: false,
        },
      ]),
    );
    useStore.setState({
      servers: [],
      globalNotifications: [],
    } as Partial<AppState>);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useStore.setState({
      servers: [],
      globalNotifications: [],
    } as Partial<AppState>);
  });

  test("stops before the login can read the old one from storage", async () => {
    const connect = vi.spyOn(ircClient, "connect");
    refuseWrites();

    await expect(
      useStore
        .getState()
        .connect(
          "net",
          "wss://irc.example.com:443",
          443,
          "alice",
          false,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          false,
          {
            enabled: true,
            providerLabel: "SSO",
            issuer: "https://sso.example.com",
            clientId: "obby",
            accessToken: "fresh-token",
          },
        ),
    ).rejects.toThrow("Storage is full");
    expect(connect).not.toHaveBeenCalled();
  });
});
