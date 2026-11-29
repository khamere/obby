import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore from "../../src/store";
import type { Server } from "../../src/types";

const backing = new Map<string, string>();

describe("per-network accent", () => {
  beforeEach(() => {
    backing.clear();
    vi.mocked(window.localStorage.getItem).mockImplementation(
      (k: string) => backing.get(k) ?? null,
    );
    vi.mocked(window.localStorage.setItem).mockImplementation(
      (k: string, v: string) => {
        backing.set(k, v);
      },
    );
    backing.set(
      "savedServers",
      JSON.stringify([
        { id: "s1", host: "irc.a", port: 6697, nickname: "me", channels: [] },
      ]),
    );
    useStore.setState({ serverAccents: {} });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useStore.setState({ servers: [] });
  });

  it("updateServer records the accent so the UI can react without a reload", () => {
    useStore.getState().updateServer("s1", { accentColor: "#ff00aa" });
    expect(useStore.getState().serverAccents).toEqual({ s1: "#ff00aa" });
    expect(JSON.parse(backing.get("savedServers") ?? "[]")[0].accentColor).toBe(
      "#ff00aa",
    );
  });

  it("clearing the accent removes it", () => {
    useStore.getState().updateServer("s1", { accentColor: "#ff00aa" });
    useStore.getState().updateServer("s1", { accentColor: "" });
    expect(useStore.getState().serverAccents).toEqual({});
  });

  it("a reconnect keeps the accent and other saved fields", async () => {
    useStore.getState().updateServer("s1", {
      accentColor: "#ff00aa",
      saslMechanism: "PLAIN",
    });
    vi.spyOn(ircClient, "connect").mockResolvedValue({
      id: "s1",
      name: "irc.a",
      host: "irc.a",
      port: 6697,
      channels: [],
      privateChats: [],
      isConnected: true,
      connectionState: "connected",
      users: [],
    } as Server);

    await useStore
      .getState()
      .connect(
        "irc.a",
        "wss://irc.a:6697",
        6697,
        "me",
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "s1",
      );

    expect(JSON.parse(backing.get("savedServers") ?? "[]")).toMatchObject([
      { id: "s1", accentColor: "#ff00aa", saslMechanism: "PLAIN" },
    ]);
  });

  it("connecting a turned-off server turns it back on", async () => {
    useStore.getState().updateServer("s1", { enabled: false });
    vi.spyOn(ircClient, "connect").mockResolvedValue({
      id: "s1",
      name: "irc.a",
      host: "irc.a",
      port: 6697,
      channels: [],
      privateChats: [],
      isConnected: true,
      connectionState: "connected",
      users: [],
    } as Server);

    await useStore
      .getState()
      .connect(
        "irc.a",
        "wss://irc.a:6697",
        6697,
        "me",
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "s1",
      );

    expect(
      JSON.parse(backing.get("savedServers") ?? "[]")[0].enabled,
    ).toBeUndefined();
  });
});
