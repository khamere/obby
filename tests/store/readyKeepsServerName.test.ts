import { afterEach, describe, expect, it } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore from "../../src/store";
import { readyProcessedServers } from "../../src/store/handlers/connection";
import type { Server } from "../../src/types";

const server: Server = {
  id: "named",
  name: "Work",
  host: "irc.example.com",
  port: 6697,
  channels: [],
  privateChats: [],
  users: [],
  isConnected: true,
};

describe("the welcome", () => {
  afterEach(() => {
    readyProcessedServers.delete(server.id);
    useStore.setState({ servers: [] });
  });

  it("keeps the name saved for the server, not the name of the node that welcomed us", () => {
    useStore.setState({ servers: [server] });
    ircClient.triggerEvent("ready", {
      serverId: server.id,
      serverName: "node1.example.com",
      nickname: "me",
    });
    const row = useStore.getState().servers[0];
    expect(row.isRegistered).toBe(true);
    expect(row.name).toBe("Work");
  });
});
