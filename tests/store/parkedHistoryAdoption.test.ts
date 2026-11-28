import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../../src/lib/history/historyDb", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/history/historyDb")>()),
  adoptParkedHistory: vi.fn(async () => false),
  parkServerHistory: vi.fn(async () => {}),
}));

import {
  adoptParkedHistory,
  parkServerHistory,
} from "../../src/lib/history/historyDb";
import ircClient from "../../src/lib/ircClient";
import useStore from "../../src/store";
import { generateDeterministicId } from "../../src/store/helpers";
import type { Server } from "../../src/types";
import {
  installLocalStorageBacking,
  lsBacking,
} from "../fixtures/localStorageBacking";

const PARENT = "bnc";
const childOf = (netid: string) => generateDeterministicId(PARENT, netid);

const serverRow = (id: string, extra: Partial<Server> = {}): Server => ({
  id,
  name: id,
  host: "bouncer.example",
  port: 6697,
  channels: [],
  privateChats: [],
  isConnected: true,
  connectionState: "connected",
  users: [],
  ...extra,
});

const upstream = {
  name: "Net",
  host: "irc.upstream.example",
  port: "6697",
  nickname: "Me",
};

function seedBouncer(netids: string[]) {
  lsBacking.set(
    "savedServers",
    JSON.stringify([
      {
        id: PARENT,
        host: "wss://bouncer.example:6697",
        port: 6697,
        nickname: "me",
        saslAccountName: "user",
        channels: [],
        saslEnabled: true,
      },
    ]),
  );
  useStore.setState({
    servers: [
      serverRow(PARENT, { isBouncerControl: true }),
      ...netids.map((netid) =>
        serverRow(childOf(netid), {
          bouncerServerId: PARENT,
          bouncerNetid: netid,
        }),
      ),
    ],
    bouncers: {
      [PARENT]: {
        serverId: PARENT,
        supported: true,
        notifyEnabled: true,
        listed: true,
        networks: Object.fromEntries(
          netids.map((netid) => [netid, { netid, attributes: upstream }]),
        ),
      },
    },
  });
}

describe("parked history", () => {
  beforeEach(() => {
    installLocalStorageBacking();
    vi.mocked(adoptParkedHistory)
      .mockClear()
      .mockImplementation(async () => false);
    vi.mocked(parkServerHistory).mockClear();
    vi.spyOn(ircClient, "removeServer").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useStore.setState({ servers: [], bouncers: {} });
  });

  test("a server added again in the same session takes its history on its first connection", async () => {
    vi.spyOn(ircClient, "connect").mockImplementationOnce(
      async (name, _host, port, _nick, _pass, _acc, _saslPass, serverId) => {
        const id = serverId ?? "x";
        // The socket opens, and says so, before connect() resolves.
        ircClient.triggerEvent("connectionStateChange", {
          serverId: id,
          connectionState: "connected",
        });
        return { ...serverRow(id), name, host: "irc.example", port };
      },
    );

    const server = await useStore
      .getState()
      .connect(
        "Example",
        "irc.example",
        6697,
        "Me",
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        true,
      );
    ircClient.triggerEvent("ready", {
      serverId: server.id,
      serverName: "irc.example",
      nickname: "Me",
    });

    expect(adoptParkedHistory).toHaveBeenCalledWith(
      "irc.example:6697#me",
      server.id,
    );
  });

  test("a re-created bouncer network takes the history of the one it replaces", () => {
    seedBouncer(["7"]);
    ircClient.triggerEvent("BOUNCER_NETWORK", {
      serverId: PARENT,
      netid: "7",
      deleted: true,
      attributes: {},
    });
    expect(parkServerHistory).toHaveBeenCalledOnce();
    const [parkedFrom, address] = vi.mocked(parkServerHistory).mock.calls[0];
    expect(parkedFrom).toBe(childOf("7"));

    // The bouncer gives the network a new id when it is created again.
    seedBouncer(["9"]);
    ircClient.triggerEvent("connectionStateChange", {
      serverId: childOf("9"),
      connectionState: "connected",
    });
    ircClient.triggerEvent("ready", {
      serverId: childOf("9"),
      serverName: "bouncer.example",
      nickname: "Me",
    });

    expect(adoptParkedHistory).toHaveBeenCalledWith(address, childOf("9"));
  });

  test("bouncer networks on different upstream servers keep their history apart", () => {
    seedBouncer(["7"]);
    useStore.setState((state) => ({
      bouncers: {
        [PARENT]: {
          ...state.bouncers[PARENT],
          networks: {
            "7": {
              netid: "7",
              attributes: { ...upstream, host: "irc.other.example" },
            },
          },
        },
      },
    }));
    ircClient.triggerEvent("BOUNCER_NETWORK", {
      serverId: PARENT,
      netid: "7",
      deleted: true,
      attributes: {},
    });
    const [, address] = vi.mocked(parkServerHistory).mock.calls[0];

    seedBouncer(["9"]);
    ircClient.triggerEvent("ready", {
      serverId: childOf("9"),
      serverName: "bouncer.example",
      nickname: "Me",
    });

    expect(adoptParkedHistory).toHaveBeenCalled();
    expect(adoptParkedHistory).not.toHaveBeenCalledWith(
      address,
      expect.anything(),
    );
  });

  test("bouncer networks to one upstream server with different nicks keep their history apart", () => {
    seedBouncer(["7"]);
    ircClient.triggerEvent("BOUNCER_NETWORK", {
      serverId: PARENT,
      netid: "7",
      deleted: true,
      attributes: {},
    });
    const [, address] = vi.mocked(parkServerHistory).mock.calls[0];

    seedBouncer(["9"]);
    useStore.setState((state) => ({
      bouncers: {
        [PARENT]: {
          ...state.bouncers[PARENT],
          networks: {
            "9": { netid: "9", attributes: { ...upstream, nickname: "Other" } },
          },
        },
      },
    }));
    ircClient.triggerEvent("ready", {
      serverId: childOf("9"),
      serverName: "bouncer.example",
      nickname: "Other",
    });

    expect(adoptParkedHistory).toHaveBeenCalled();
    expect(adoptParkedHistory).not.toHaveBeenCalledWith(
      address,
      expect.anything(),
    );
  });

  test("bouncer networks to one upstream server with different usernames keep their history apart", () => {
    seedBouncer(["7"]);
    useStore.setState((state) => ({
      bouncers: {
        [PARENT]: {
          ...state.bouncers[PARENT],
          networks: {
            "7": { netid: "7", attributes: { ...upstream, username: "me/a" } },
          },
        },
      },
    }));
    ircClient.triggerEvent("BOUNCER_NETWORK", {
      serverId: PARENT,
      netid: "7",
      deleted: true,
      attributes: {},
    });
    const [, address] = vi.mocked(parkServerHistory).mock.calls[0];

    seedBouncer(["9"]);
    useStore.setState((state) => ({
      bouncers: {
        [PARENT]: {
          ...state.bouncers[PARENT],
          networks: {
            "9": { netid: "9", attributes: { ...upstream, username: "me/b" } },
          },
        },
      },
    }));
    ircClient.triggerEvent("ready", {
      serverId: childOf("9"),
      serverName: "bouncer.example",
      nickname: "Me",
    });

    expect(adoptParkedHistory).toHaveBeenCalled();
    expect(adoptParkedHistory).not.toHaveBeenCalledWith(
      address,
      expect.anything(),
    );
  });

  test("a bouncer network takes history parked under its netid", async () => {
    vi.mocked(adoptParkedHistory).mockImplementation(
      async (address) => address === "bouncer.example:6697/71#user",
    );
    seedBouncer(["71"]);
    ircClient.triggerEvent("ready", {
      serverId: childOf("71"),
      serverName: "bouncer.example",
      nickname: "Me",
    });

    await vi.waitFor(() =>
      expect(adoptParkedHistory).toHaveBeenLastCalledWith(
        "bouncer.example:6697/71#user",
        childOf("71"),
      ),
    );
    expect(vi.mocked(adoptParkedHistory).mock.calls.map(([a]) => a)).toEqual([
      "bouncer.example:6697/irc.upstream.example:6697/me#user",
      "bouncer.example:6697/irc.upstream.example:6697/me",
      "bouncer.example:6697/71#user",
    ]);
  });
});
