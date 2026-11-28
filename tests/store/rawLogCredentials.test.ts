import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import ircClient from "../../src/lib/ircClient";
import useStore from "../../src/store";

describe("network log", () => {
  it("keeps no password from the lines it records", () => {
    for (const line of [
      "AUTHENTICATE YWxpY2UAYWxpY2UAczNjcmV0",
      "PRIVMSG NickServ :IDENTIFY alice s3cret",
      "OPER admin s3cret",
    ])
      ircClient.triggerEvent("rawLine", {
        serverId: "srv",
        direction: "tx",
        line,
      });

    const logged = useStore.getState().rawLog.srv.map((entry) => entry.line);
    expect(logged).toEqual([
      "AUTHENTICATE ***",
      "PRIVMSG NickServ :IDENTIFY ***",
      "OPER admin ***",
    ]);
  });
});
