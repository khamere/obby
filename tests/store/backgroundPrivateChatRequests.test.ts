import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import type { AppState } from "../../src/store";
import useStore from "../../src/store";
import { clearPacedRequests } from "../../src/store/pacedRequests";

// A burst of private messages from many people opens many chats at once; the
// server must not get a WHO and a history request for every one of them in
// the same moment, while the chat the user opens is still served at once.
const SERVER = "burst-srv";
const OTHER = "other-srv";

describe("requests for private chats opened in the background", () => {
  let sendRaw: ReturnType<typeof vi.spyOn>;
  const sent = (command: string) =>
    sendRaw.mock.calls
      .map((call: unknown[]) => call[1] as string)
      .filter((line: string) => line.startsWith(command));

  beforeEach(() => {
    vi.useFakeTimers();
    sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    ircClient.nicks.set(SERVER, "me");
    (ircClient as unknown as { servers: Map<string, unknown> }).servers.set(
      SERVER,
      { id: SERVER, channels: [], capabilities: ["draft/chathistory"] },
    );
    const server = (id: string) => ({
      id,
      name: id,
      host: `${id}.test`,
      port: 6697,
      channels: [],
      privateChats: [],
      users: [],
      isConnected: true,
      capabilities: ["draft/chathistory"],
    });
    useStore.setState(
      (state) =>
        ({
          servers: [server(SERVER), server(OTHER)],
          messages: {},
          ui: {
            ...state.ui,
            selectedServerId: OTHER,
            perServerSelections: {},
          },
        }) as unknown as Partial<AppState>,
    );
  });

  afterEach(() => {
    clearPacedRequests(SERVER);
    vi.useRealTimers();
    vi.restoreAllMocks();
    ircClient.nicks.delete(SERVER);
    (ircClient as unknown as { servers: Map<string, unknown> }).servers.delete(
      SERVER,
    );
  });

  test("go out a few at a time, and opening a chat sends its own at once", () => {
    for (let i = 0; i < 20; i++)
      useStore.getState().openPrivateChat(SERVER, `peer${i}`);
    vi.advanceTimersByTime(100);

    expect(sent("WHO").length).toBeLessThan(10);
    expect(sent("CHATHISTORY").length).toBeLessThan(10);

    useStore.getState().openChat(SERVER, "peer19");

    expect(sent("WHO")).toContain("WHO peer19 %cuhnfrao");
    expect(sent("CHATHISTORY")).toContain("CHATHISTORY LATEST peer19 * 50");
  });

  test("a chat the user opens gets its WHO and history without waiting", () => {
    for (let i = 0; i < 20; i++)
      useStore.getState().openPrivateChat(SERVER, `peer${i}`);
    useStore.getState().openChat(SERVER, "newcomer");
    vi.advanceTimersByTime(100);

    expect(sent("WHO")).toContain("WHO newcomer %cuhnfrao");
    expect(sent("CHATHISTORY")).toContain("CHATHISTORY LATEST newcomer * 50");
  });

  test("every background chat gets its requests in the end", () => {
    for (let i = 0; i < 20; i++)
      useStore.getState().openPrivateChat(SERVER, `peer${i}`);
    vi.advanceTimersByTime(60_000);

    expect(sent("WHO")).toHaveLength(20);
    expect(sent("CHATHISTORY")).toHaveLength(20);
  });

  test("the rest go out one chat a second", () => {
    for (let i = 0; i < 20; i++)
      useStore.getState().openPrivateChat(SERVER, `peer${i}`);
    vi.advanceTimersByTime(100);
    const first = sent("WHO").length;
    expect(first).toBeGreaterThan(0);

    for (let second = 1; second <= 5; second++) {
      vi.advanceTimersByTime(1000);
      expect(sent("WHO")).toHaveLength(first + second);
      expect(sent("CHATHISTORY")).toHaveLength(first + second);
    }

    useStore.getState().openChat(SERVER, "peer19");
    expect(sent("WHO")).toHaveLength(first + 6);
    expect(sent("CHATHISTORY")).toHaveLength(first + 6);
  });

  test("a chat closed before its turn asks for nothing", () => {
    for (let i = 0; i < 20; i++)
      useStore.getState().openPrivateChat(SERVER, `peer${i}`);
    vi.advanceTimersByTime(100);
    const chat = useStore
      .getState()
      .servers.find((s) => s.id === SERVER)
      ?.privateChats?.find((pc) => pc.username === "peer15");
    useStore.getState().deletePrivateChat(SERVER, chat?.id ?? "");
    vi.advanceTimersByTime(60_000);

    expect(sent("WHO")).not.toContain("WHO peer15 %cuhnfrao");
    expect(sent("CHATHISTORY")).not.toContain("CHATHISTORY LATEST peer15 * 50");
    expect(sent("WHO")).toHaveLength(19);
  });

  test("a chat closed the moment it opens asks for nothing", () => {
    useStore.getState().openPrivateChat(SERVER, "fleeting");
    const chat = useStore
      .getState()
      .servers.find((s) => s.id === SERVER)
      ?.privateChats?.find((pc) => pc.username === "fleeting");
    useStore.getState().deletePrivateChat(SERVER, chat?.id ?? "");
    vi.advanceTimersByTime(60_000);

    expect(sent("WHO")).toEqual([]);
    expect(sent("CHATHISTORY")).toEqual([]);
  });

  test("chats that need no request leave the queue to those that do", () => {
    const known = Array.from({ length: 8 }, (_, i) => ({
      username: `known${i}`,
      realname: `Known ${i}`,
      account: `known${i}`,
    }));
    useStore.setState((state) => ({
      servers: state.servers.map((s) =>
        s.id === SERVER
          ? ({
              ...s,
              capabilities: [],
              channels: [{ id: "c1", name: "#c", users: known }],
            } as unknown as typeof s)
          : s,
      ),
    }));
    for (const user of known)
      useStore.getState().openPrivateChat(SERVER, user.username);
    useStore.getState().openPrivateChat(SERVER, "stranger");
    vi.advanceTimersByTime(100);

    expect(sent("WHO")).toEqual(["WHO stranger %cuhnfrao"]);
  });

  test("a chat still waiting at a reconnect sends its WHO when opened", () => {
    for (let i = 0; i < 20; i++)
      useStore.getState().openPrivateChat(SERVER, `peer${i}`);
    vi.advanceTimersByTime(100);
    for (const connectionState of ["disconnected", "connected"] as const)
      ircClient.triggerEvent("connectionStateChange", {
        serverId: SERVER,
        connectionState,
      });
    vi.advanceTimersByTime(60_000);
    expect(sent("WHO")).not.toContain("WHO peer19 %cuhnfrao");

    useStore.getState().openChat(SERVER, "peer19");

    expect(sent("WHO")).toContain("WHO peer19 %cuhnfrao");
  });

  test("a chat the user starts sends one WHO", () => {
    useStore.getState().openChat(SERVER, "newcomer");
    vi.advanceTimersByTime(60_000);

    expect(sent("WHO")).toEqual(["WHO newcomer %cuhnfrao"]);
    expect(sent("CHATHISTORY")).toEqual(["CHATHISTORY LATEST newcomer * 50"]);
  });

  test("opening a chat whose WHO was answered sends no other", () => {
    useStore.getState().openPrivateChat(SERVER, "known");
    vi.advanceTimersByTime(60_000);
    useStore.setState((state) => ({
      servers: state.servers.map((s) =>
        s.id === SERVER
          ? {
              ...s,
              privateChats: s.privateChats?.map((pc) => ({
                ...pc,
                realname: "",
              })),
            }
          : s,
      ),
    }));

    useStore.getState().openChat(SERVER, "known");

    expect(sent("WHO")).toEqual(["WHO known %cuhnfrao"]);
  });
});
