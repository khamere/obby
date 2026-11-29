import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore, { type AppState } from "../../src/store";
import {
  installLocalStorageBacking,
  lsBacking,
} from "../fixtures/localStorageBacking";

const DIRECT = "direct-1";
const BOUNCER = "bouncer-1";
const NETWORK = "network-1";
const OTHER_NETWORK = "network-2";
const DIRECT_CHANNEL = "direct-chan";
const NETWORK_CHANNEL = "network-chan";

const config = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  host: "irc.example",
  port: 6697,
  nickname: "alice",
  channels: [],
  ...extra,
});

const server = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  host: "irc.example",
  port: 6697,
  channels: [],
  privateChats: [],
  users: [],
  isConnected: true,
  connectionState: "connected" as const,
  ...extra,
});

const channel = (id: string, name: string) => ({
  id,
  name,
  users: [],
  messages: [],
  unreadCount: 0,
  isMentioned: false,
  isPrivate: false,
  serverId: "",
});

const savedSelection = () =>
  JSON.parse(lsBacking.get("uiSelections") ?? "null")?.selectedServerId;

function seed(selectedServerId: string | null) {
  installLocalStorageBacking();
  lsBacking.set(
    "savedServers",
    JSON.stringify([
      config(DIRECT),
      config(BOUNCER, { isBouncerControl: true }),
      config(NETWORK, { bouncerServerId: BOUNCER, bouncerNetid: "1" }),
      config(OTHER_NETWORK, { bouncerServerId: BOUNCER, bouncerNetid: "2" }),
    ]),
  );
  useStore.setState(
    (state) =>
      ({
        ...state,
        servers: [
          server(DIRECT, { channels: [channel(DIRECT_CHANNEL, "#direct")] }),
          server(BOUNCER, { isBouncerControl: true }),
          server(NETWORK, {
            bouncerServerId: BOUNCER,
            bouncerNetid: "1",
            channels: [channel(NETWORK_CHANNEL, "#network")],
          }),
          server(OTHER_NETWORK, {
            bouncerServerId: BOUNCER,
            bouncerNetid: "2",
          }),
        ],
        ui: {
          ...state.ui,
          selectedServerId,
          perServerSelections: {},
          isNarrowView: false,
        },
      }) as unknown as AppState,
  );
}

describe("the selection when a server is removed", () => {
  beforeEach(() => {
    vi.spyOn(ircClient, "removeServer").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    lsBacking.clear();
    useStore.setState({ servers: [] } as Partial<AppState>);
  });

  test("removing the open network shows its bouncer and saves that choice", () => {
    seed(NETWORK);

    useStore.getState().deleteServer(NETWORK);

    expect(useStore.getState().ui.selectedServerId).toBe(BOUNCER);
    expect(savedSelection()).toBe(BOUNCER);
  });

  test("removing the open direct server shows the first one left and saves that choice", () => {
    seed(DIRECT);

    useStore.getState().deleteServer(DIRECT);

    expect(useStore.getState().ui.selectedServerId).toBe(BOUNCER);
    expect(savedSelection()).toBe(BOUNCER);
  });

  test("removing the whole bouncer while one of its networks is open shows another server", () => {
    seed(NETWORK);

    useStore.getState().deleteServer(BOUNCER);

    expect(useStore.getState().ui.selectedServerId).toBe(DIRECT);
    expect(
      useStore.getState().ui.perServerSelections[DIRECT]?.selectedChannelId,
    ).toBe(DIRECT_CHANNEL);
    expect(savedSelection()).toBe(DIRECT);
  });

  test("removing a server in the background keeps the open chat", () => {
    seed(NETWORK);

    useStore.getState().deleteServer(OTHER_NETWORK);

    expect(useStore.getState().ui.selectedServerId).toBe(NETWORK);
  });

  test("removing a server while Home is open stays on Home", () => {
    seed(null);

    useStore.getState().deleteServer(DIRECT);

    expect(useStore.getState().ui.selectedServerId).toBeNull();
  });

  test("removing the last server leaves nothing selected and saves that", () => {
    seed(DIRECT);
    useStore.setState({
      servers: useStore.getState().servers.filter((s) => s.id === DIRECT),
    });

    useStore.getState().deleteServer(DIRECT);

    expect(useStore.getState().ui.selectedServerId).toBeNull();
    expect(savedSelection()).toBeNull();
  });
});

describe("the saved selection at startup", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    lsBacking.clear();
  });

  async function startApp() {
    vi.resetModules();
    return (await import("../../src/store")).default;
  }

  test("a saved selection of a removed server starts with nothing selected", async () => {
    installLocalStorageBacking();
    lsBacking.set("savedServers", JSON.stringify([config(DIRECT)]));
    lsBacking.set(
      "uiSelections",
      JSON.stringify({ selectedServerId: "removed", perServerSelections: {} }),
    );

    const store = await startApp();

    expect(store.getState().ui.selectedServerId).toBeNull();
  });

  test("a saved selection of a saved server is kept", async () => {
    installLocalStorageBacking();
    lsBacking.set("savedServers", JSON.stringify([config(DIRECT)]));
    lsBacking.set(
      "uiSelections",
      JSON.stringify({ selectedServerId: DIRECT, perServerSelections: {} }),
    );

    const store = await startApp();

    expect(store.getState().ui.selectedServerId).toBe(DIRECT);
  });
});
