import { describe, expect, test } from "vitest";
import { IRCClient } from "../../../src/lib/irc/IRCClient";

const feed = (client: IRCClient, frame: string) =>
  (
    client as unknown as {
      handleMessage: (data: string, serverId: string) => void;
    }
  ).handleMessage(frame, "srv");

describe("server reason text", () => {
  test.each([
    ["432", "Erroneous nickname"],
    ["433", "Nickname is already in use"],
    ["436", "Nickname collision KILL"],
  ])("a %s keeps the whole reason", (code, reason) => {
    const client = new IRCClient();
    const errors: { nick?: string; message: string }[] = [];
    client.on("NICK_ERROR", ({ nick, message }) =>
      errors.push({ nick, message }),
    );

    feed(client, `:irc.test ${code} me other :${reason}\r\n`);

    expect(errors).toEqual([{ nick: "other", message: reason }]);
  });

  test("a kick reason keeps a leading colon", () => {
    const client = new IRCClient();
    const reasons: string[] = [];
    client.on("KICK", ({ reason }) => reasons.push(reason));

    feed(client, ":op!o@h KICK #lobby me ::) bye\r\n");

    expect(reasons).toEqual([":) bye"]);
  });
});
