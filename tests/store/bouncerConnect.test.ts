import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore, { type AppState } from "../../src/store";
import { STORAGE_FULL_COMMAND } from "../../src/store/localStorage";
import {
  installLocalStorageBacking,
  lsBacking,
} from "../fixtures/localStorageBacking";

const BOUNCER_ID = "ctl-bouncer-1";

function seedParentServer() {
  installLocalStorageBacking();
  lsBacking.set(
    "savedServers",
    JSON.stringify([
      {
        id: BOUNCER_ID,
        host: "wss://soju.example",
        port: 6697,
        nickname: "alice",
        saslEnabled: true,
        saslAccountName: "alice",
        saslPassword: "secret",
        channels: [],
        isBouncerControl: true,
      },
    ]),
  );
  useStore.setState({
    servers: [
      {
        id: BOUNCER_ID,
        name: "soju",
        host: "wss://soju.example",
        port: 6697,
        channels: [],
        privateChats: [],
        users: [],
        isConnected: true,
        isBouncerControl: true,
      },
    ],
    bouncers: {
      [BOUNCER_ID]: {
        serverId: BOUNCER_ID,
        supported: true,
        notifyEnabled: true,
        networks: {
          "42": {
            netid: "42",
            attributes: { name: "Libera", host: "irc.libera.chat" },
          },
        },
        listed: true,
      },
    },
  } as Partial<AppState>);
}

describe("bouncerConnectNetwork action", () => {
  beforeEach(() => {
    seedParentServer();
    vi.spyOn(ircClient, "connect").mockResolvedValue(undefined as never);
    vi.spyOn(ircClient, "setPendingBouncerBind");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    lsBacking.clear();
    useStore.setState({ servers: [], bouncers: {} } as Partial<AppState>);
  });

  test("queues BOUNCER BIND on a fresh childId before calling connect", async () => {
    await useStore.getState().bouncerConnectNetwork(BOUNCER_ID, "42");

    // setPendingBouncerBind was called with a new id (not the bouncer's id)
    expect(ircClient.setPendingBouncerBind).toHaveBeenCalledTimes(1);
    const [childId, netid] = (
      ircClient.setPendingBouncerBind as ReturnType<typeof vi.fn>
    ).mock.calls[0];
    expect(netid).toBe("42");
    expect(childId).not.toBe(BOUNCER_ID);

    // ...and connect() was invoked with the same id
    expect(ircClient.connect).toHaveBeenCalledTimes(1);
    const connectArgs = (ircClient.connect as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(connectArgs[connectArgs.length - 1]).toBe(childId);
  });

  test("seeds the child Server with bouncer linkage and connecting state", async () => {
    await useStore.getState().bouncerConnectNetwork(BOUNCER_ID, "42");
    const child = useStore
      .getState()
      .servers.find((s) => s.bouncerNetid === "42");
    expect(child).toBeDefined();
    expect(child?.bouncerServerId).toBe(BOUNCER_ID);
    expect(child?.isBouncerControl).toBeFalsy();
    expect(child?.connectionState).toBe("connecting");
    // Friendly name comes from the BOUNCER NETWORK attribute "name".
    expect(child?.name).toBe("Libera");
  });

  test("persists the child ServerConfig with its linkage and no secrets", async () => {
    const saved = JSON.parse(lsBacking.get("savedServers") ?? "[]");
    saved[0] = {
      ...saved[0],
      password: "server-pass",
      operUsername: "oper",
      operPassword: "oper-pass",
      oauth: { enabled: true, accessToken: "token" },
    };
    lsBacking.set("savedServers", JSON.stringify(saved));

    await useStore.getState().bouncerConnectNetwork(BOUNCER_ID, "42");
    const child = (
      JSON.parse(lsBacking.get("savedServers") ?? "[]") as Array<
        Record<string, unknown>
      >
    ).find((s) => s.bouncerNetid === "42");
    expect(child).toBeDefined();
    expect(child?.bouncerServerId).toBe(BOUNCER_ID);
    expect(child?.host).toBe("wss://soju.example");
    expect(child?.port).toBe(6697);
    expect(child?.saslPassword).toBeUndefined();
    expect(child?.password).toBeUndefined();
    expect(child?.operPassword).toBeUndefined();
    expect(child?.oauth).toBeUndefined();
  });

  test("marks the child disconnected when its socket never opens", async () => {
    vi.mocked(ircClient.connect).mockRejectedValueOnce(
      new Error("Failed to connect to soju.example:6697"),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await useStore
      .getState()
      .bouncerConnectNetwork(BOUNCER_ID, "42");

    expect(result).toBeUndefined();
    const child = useStore
      .getState()
      .servers.find((s) => s.bouncerNetid === "42");
    expect(child?.connectionState).toBe("disconnected");
  });

  test("repeated calls for the same netid are idempotent for persistence", async () => {
    await useStore.getState().bouncerConnectNetwork(BOUNCER_ID, "42");
    await useStore.getState().bouncerConnectNetwork(BOUNCER_ID, "42");
    const saved = JSON.parse(lsBacking.get("savedServers") ?? "[]") as Array<{
      bouncerNetid?: string;
    }>;
    const matches = saved.filter((s) => s.bouncerNetid === "42");
    expect(matches).toHaveLength(1);
  });

  test("says that storage is full when the new network cannot be stored", async () => {
    useStore.setState({ globalNotifications: [] } as Partial<AppState>);
    vi.mocked(window.localStorage.setItem).mockImplementation(() => {
      throw new DOMException("exceeded the quota", "QuotaExceededError");
    });

    await useStore.getState().bouncerConnectNetwork(BOUNCER_ID, "42");

    expect(
      useStore.getState().servers.some((s) => s.bouncerNetid === "42"),
    ).toBe(true);
    expect(
      useStore.getState().globalNotifications.map((n) => n.command),
    ).toEqual([STORAGE_FULL_COMMAND]);
  });

  test("returns undefined when the parent bouncer has no saved config", async () => {
    lsBacking.set("savedServers", "[]");
    const result = await useStore
      .getState()
      .bouncerConnectNetwork(BOUNCER_ID, "42");
    expect(result).toBeUndefined();
    expect(ircClient.connect).not.toHaveBeenCalled();
  });

  test("manual reconnect targets the child ID instead of its connected parent", async () => {
    await useStore.getState().bouncerConnectNetwork(BOUNCER_ID, "42");
    const child = useStore
      .getState()
      .servers.find((s) => s.bouncerNetid === "42");
    if (!child) throw new Error("Expected a bound child");
    vi.mocked(ircClient.connect).mockClear();
    vi.mocked(ircClient.setPendingBouncerBind).mockClear();
    vi.spyOn(ircClient, "disconnect").mockImplementation(() => {});

    await useStore.getState().reconnectServer(child.id);

    expect(ircClient.setPendingBouncerBind).toHaveBeenCalledWith(
      child.id,
      "42",
    );
    expect(ircClient.connect).toHaveBeenCalledWith(
      "Libera",
      "wss://soju.example",
      6697,
      "alice",
      undefined,
      "alice",
      "secret",
      child.id,
    );
    const disconnected = vi
      .mocked(ircClient.disconnect)
      .mock.calls.map((c) => c[0]);
    expect(disconnected).toContain(child.id);
    expect(disconnected).not.toContain(BOUNCER_ID);
    const saved = JSON.parse(lsBacking.get("savedServers") ?? "[]");
    expect(saved).toHaveLength(2);
    expect(
      saved.find((s: { id: string }) => s.id === child.id)?.bouncerNetid,
    ).toBe("42");
  });

  test("manual reconnect preserves the WebSocket path and uses updated parent credentials", async () => {
    await useStore.getState().bouncerConnectNetwork(BOUNCER_ID, "42");
    const child = useStore
      .getState()
      .servers.find((s) => s.bouncerNetid === "42");
    if (!child) throw new Error("Expected a bound child");
    const saved = JSON.parse(lsBacking.get("savedServers") ?? "[]");
    saved[0].host = "wss://soju.example/socket-vpn";
    saved[0].saslPassword = "updated-secret";
    lsBacking.set("savedServers", JSON.stringify(saved));
    vi.mocked(ircClient.connect).mockClear();
    vi.spyOn(ircClient, "disconnect").mockImplementation(() => {});

    await useStore.getState().reconnectServer(child.id);

    expect(ircClient.connect).toHaveBeenCalledWith(
      "Libera",
      "wss://soju.example/socket-vpn",
      6697,
      "alice",
      undefined,
      "alice",
      "updated-secret",
      child.id,
    );
  });
});
