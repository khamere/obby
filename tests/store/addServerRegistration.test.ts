import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import { decodeStoredPassword } from "../../src/lib/sasl/storedPassword";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import { readyProcessedServers } from "../../src/store/handlers/connection";
import type { Server } from "../../src/types";
import { installLocalStorageBacking } from "../fixtures/localStorageBacking";

const SERVER = "srv-add-register";

// The Add Server dialog leaves this behind when its Register box is ticked.
function addedWithRegistration() {
  useStore.setState({
    servers: [
      {
        id: SERVER,
        name: "Test",
        host: "irc.test",
        port: 6667,
        channels: [],
        privateChats: [],
        users: [],
        isConnected: true,
        capabilities: ["draft/account-registration"],
      },
    ],
    pendingRegistration: {
      serverId: SERVER,
      account: "alice",
      email: "alice@example.com",
      password: "pass word",
    },
    ui: { ...useStore.getState().ui, linkSecurityWarnings: [] },
  } as Partial<AppState>);
}

const welcome = () =>
  ircClient.triggerEvent("ready", {
    serverId: SERVER,
    serverName: "irc.test",
    nickname: "alice",
  });

describe("registering from the Add Server dialog", () => {
  let sendRaw: ReturnType<typeof vi.spyOn>;
  const sentLines = (): string[] =>
    sendRaw.mock.calls.map((call: unknown[]) => call[1] as string);

  beforeEach(() => {
    installLocalStorageBacking();
    ircClient.capNegotiationComplete.delete(SERVER);
    sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    vi.spyOn(ircClient, "isSocketOpen").mockReturnValue(true);
    vi.spyOn(ircClient, "hasCapability").mockImplementation(
      (_id, cap) => cap === "draft/account-registration",
    );
    addedWithRegistration();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    readyProcessedServers.delete(SERVER);
    ircClient.capNegotiationComplete.delete(SERVER);
  });

  it("ends capability negotiation without registering, then registers once welcomed", () => {
    ircClient.triggerEvent("CAP ACK", {
      serverId: SERVER,
      cliCaps: "draft/account-registration",
    });
    expect(sentLines()).toContain("CAP END");
    expect(sentLines().some((l) => l.startsWith("REGISTER"))).toBe(false);

    welcome();
    expect(sentLines()).toContain(
      "REGISTER alice alice@example.com :pass word",
    );
    expect(useStore.getState().pendingRegistration).toBeNull();
    expect(useStore.getState().servers[0].nickClaim?.stage).toBe("sending");
  });

  it("registers without an email when the dialog leaves it blank", async () => {
    useStore.setState({ pendingRegistration: null });
    vi.spyOn(ircClient, "connect").mockImplementation(
      async (name, host, port) =>
        ({
          id: SERVER,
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
    await useStore
      .getState()
      .connect(
        "Test",
        "irc.test",
        6667,
        "alice",
        false,
        undefined,
        "alice",
        undefined,
        true,
        "",
        "pass word",
        true,
      );

    welcome();
    expect(sentLines()).toContain("REGISTER alice * :pass word");
  });

  it("keeps a refusal for the register form to show", () => {
    welcome();
    ircClient.triggerEvent("FAIL", {
      serverId: SERVER,
      mtags: undefined,
      command: "REGISTER",
      code: "ACCOUNT_NAME_MUST_BE_NICK",
      target: "alice",
      context: ["alice"],
      message: "",
    });
    expect(useStore.getState().servers[0].nickClaim).toMatchObject({
      stage: "failed",
      failure: { command: "REGISTER", code: "ACCOUNT_NAME_MUST_BE_NICK" },
    });
  });

  it("saves the login once the server logs us in to the new account", () => {
    const updateServer = vi.fn<AppState["updateServer"]>();
    useStore.setState({ updateServer });
    welcome();
    ircClient.triggerEvent("LOGGED_IN", { serverId: SERVER, account: "alice" });

    const saved = updateServer.mock.calls[0][1];
    expect(saved).toMatchObject({
      saslAccountName: "alice",
      saslEnabled: true,
    });
    expect(decodeStoredPassword(saved.saslPassword ?? "")).toBe("pass word");
  });

  it("sends nothing to a server that does not offer registration", () => {
    vi.spyOn(ircClient, "hasCapability").mockReturnValue(false);
    welcome();
    expect(sentLines().some((l) => l.startsWith("REGISTER"))).toBe(false);
    expect(useStore.getState().pendingRegistration).toBeNull();
  });
});
