import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import { installLocalStorageBacking } from "../fixtures/localStorageBacking";

// A bouncer's control connection carries no channels: soju answers a JOIN
// there with nothing at all, so a row added for it would never join.
const CONTROL = "bouncer-control";
const NETWORK = "bouncer-network";

const channelNames = (serverId: string) =>
  useStore.getState().servers.find((s) => s.id === serverId)?.channels ?? [];

describe("joining on a bouncer's control connection", () => {
  let sendRaw: ReturnType<typeof vi.spyOn>;
  const sentLines = () =>
    sendRaw.mock.calls.map((call: unknown[]) => call[1] as string);

  beforeEach(() => {
    installLocalStorageBacking();
    sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    const clientServers = (
      ircClient as unknown as { servers: Map<string, unknown> }
    ).servers;
    for (const id of [CONTROL, NETWORK])
      clientServers.set(id, { id, channels: [], capabilities: [] });
    const server = (id: string, fields: object) => ({
      id,
      name: id,
      host: "bouncer.test",
      port: 6697,
      channels: [],
      privateChats: [],
      users: [],
      isConnected: true,
      ...fields,
    });
    useStore.setState({
      servers: [
        server(CONTROL, { isBouncerControl: true }),
        server(NETWORK, { bouncerServerId: CONTROL, bouncerNetid: "1" }),
      ],
      channelOrder: {},
    } as unknown as Partial<AppState>);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    const clientServers = (
      ircClient as unknown as { servers: Map<string, unknown> }
    ).servers;
    clientServers.delete(CONTROL);
    clientServers.delete(NETWORK);
  });

  it("sends no JOIN and adds no channel row", () => {
    useStore.getState().joinChannel(CONTROL, "#lobby");

    expect(sentLines()).toEqual([]);
    expect(channelNames(CONTROL)).toEqual([]);
  });

  it("still joins on the bouncer's network connection", () => {
    useStore.getState().joinChannel(NETWORK, "#lobby");

    expect(sentLines()).toContain("JOIN #lobby");
    expect(channelNames(NETWORK).map((c) => c.name)).toEqual(["#lobby"]);
  });
});
