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

  it("keeps the network's answers when the bouncer reports its upstream disconnected", () => {
    networkState(controlId, "disconnected");
    networkState(childId, "disconnected");

    expect(useStore.getState().whoisData[childId]).toBe(answer);
    expect(useStore.getState().whoisData.other).toBe(answer);
  });
});
