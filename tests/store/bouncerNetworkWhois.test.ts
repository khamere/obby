import { beforeEach, describe, expect, it } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore, { type AppState } from "../../src/store";
import { generateDeterministicId } from "../../src/store/helpers";

const controlId = "control";
const childId = generateDeterministicId(controlId, "81");
const answer = {
  bob: {
    nick: "bob",
    username: "b",
    host: "host.example",
    specialMessages: [],
    timestamp: Date.now(),
    isComplete: true,
  },
};

const networkState = (serverId: string, state: string) =>
  ircClient.triggerEvent("BOUNCER_NETWORK", {
    serverId,
    netid: "81",
    deleted: false,
    attributes: { state },
  });

describe("WHOIS answers for a network the bouncer loses upstream", () => {
  beforeEach(() => {
    useStore.setState({
      servers: [
        {
          id: controlId,
          name: "bouncer",
          host: "bouncer.test",
          port: 6697,
          channels: [],
          privateChats: [],
          users: [],
          isConnected: true,
          connectionState: "connected",
        },
        {
          id: childId,
          name: "net",
          host: "bouncer.test",
          port: 6697,
          channels: [],
          privateChats: [],
          users: [],
          isConnected: true,
          connectionState: "connected",
          bouncerServerId: controlId,
          bouncerNetid: "81",
        },
      ],
      bouncers: {},
      whoisData: { [childId]: answer, other: answer },
    } as unknown as Partial<AppState>);
  });

  it("drops the network's answers when the control connection reports it disconnected", () => {
    networkState(controlId, "disconnected");

    expect(useStore.getState().whoisData[childId]).toBeUndefined();
    expect(useStore.getState().whoisData.other).toBe(answer);
  });

  it("drops them when the network's own connection reports it disconnected", () => {
    networkState(childId, "disconnected");

    expect(useStore.getState().whoisData[childId]).toBeUndefined();
  });

  it("keeps them while the network stays connected", () => {
    networkState(controlId, "connected");

    expect(useStore.getState().whoisData[childId]).toBe(answer);
  });
});
