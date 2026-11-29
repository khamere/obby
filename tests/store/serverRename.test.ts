import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import useStore from "../../src/store";
import type { Server } from "../../src/types";

const backing = new Map<string, string>();

const row = (server: Partial<Server>): Server => ({
  id: "s1",
  name: "Work",
  host: "irc.example.com",
  port: 6697,
  channels: [],
  privateChats: [],
  users: [],
  isConnected: true,
  ...server,
});

describe("renaming a server in its settings", () => {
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
        {
          id: "s1",
          name: "Work",
          host: "irc.example.com",
          port: 6697,
          nickname: "me",
          channels: [],
        },
        {
          id: "net",
          name: "upstream",
          host: "soju.example.com",
          port: 6697,
          nickname: "me",
          channels: [],
          bouncerServerId: "soju",
          bouncerNetid: "1",
        },
      ]),
    );
    useStore.setState({
      servers: [
        row({}),
        row({
          id: "net",
          name: "upstream",
          bouncerServerId: "soju",
          bouncerNetid: "1",
        }),
      ],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useStore.setState({ servers: [] });
  });

  it("shows the new name without a reconnect", () => {
    expect(useStore.getState().updateServer("s1", { name: "Personal" })).toBe(
      true,
    );
    expect(useStore.getState().servers[0].name).toBe("Personal");
  });

  it("leaves a bouncer network with the name its bouncer gives it", () => {
    useStore.getState().updateServer("net", { name: "local" });
    expect(useStore.getState().servers[1].name).toBe("upstream");
  });
});
