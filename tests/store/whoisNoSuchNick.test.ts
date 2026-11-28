import { beforeEach, describe, expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore from "../../src/store";

const serverId = "s1";
const whois = () => useStore.getState().whoisData[serverId];

describe("a WHOIS for a nick that is not on the server", () => {
  beforeEach(() => {
    useStore.setState({ whoisData: {} });
  });

  it("finishes the entry when the server sends No such nick and no end line", () => {
    ircClient.replayLines(serverId, [":irc.test 401 me ghost :No such nick"]);

    expect(whois().ghost).toMatchObject({ nick: "ghost", isComplete: true });
    expect(whois().ghost.username).toBeUndefined();
  });

  it("finishes the entry when the server sends No such nick and then the end line", () => {
    ircClient.replayLines(serverId, [
      ":irc.test 401 me ghost :No such nick",
      ":irc.test 318 me ghost :End of /WHOIS list",
    ]);

    expect(Object.keys(whois())).toEqual(["ghost"]);
    expect(whois().ghost).toMatchObject({ isComplete: true });
  });

  it("drops what an earlier WHOIS said about a nick that has since left", () => {
    ircClient.replayLines(serverId, [
      ":irc.test 311 me Ghost gh host.example * :Ghost",
      ":irc.test 318 me Ghost :End of /WHOIS list",
      ":irc.test 401 me ghost :No such nick",
    ]);

    expect(Object.keys(whois())).toEqual(["Ghost"]);
    expect(whois().Ghost.username).toBeUndefined();
    expect(whois().Ghost.isComplete).toBe(true);
  });

  it("shows a nick that came back in another spelling after an earlier No such nick", () => {
    ircClient.replayLines(serverId, [
      ":irc.test 401 me ghost :No such nick",
      ":irc.test 311 me Ghost gh host.example * :Ghost",
      ":irc.test 318 me ghost :End of /WHOIS list",
    ]);

    expect(Object.keys(whois())).toEqual(["Ghost"]);
    expect(whois().Ghost).toMatchObject({ username: "gh", isComplete: true });
  });

  it("still shows No such nick as a server reply", () => {
    const reply = vi.fn();
    ircClient.on("SERVER_REPLY", reply);

    ircClient.replayLines(serverId, [":irc.test 401 me ghost :No such nick"]);

    expect(reply).toHaveBeenCalledWith(
      expect.objectContaining({
        serverId,
        numeric: "401",
        text: "ghost No such nick",
      }),
    );
  });
});
