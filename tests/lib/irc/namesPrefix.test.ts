import { describe, expect, test, vi } from "vitest";
import { handleNames } from "../../../src/lib/irc/handlers/channels";
import type { IRCClientContext } from "../../../src/lib/irc/IRCClientContext";

function namesFrom(isupport: Record<string, string>, names: string) {
  const triggerEvent = vi.fn();
  const ctx = {
    isupportValues: new Map([["srv", new Map(Object.entries(isupport))]]),
    triggerEvent,
  } as unknown as IRCClientContext;
  handleNames(
    ctx,
    "srv",
    "irc.example.com",
    ["me", "=", "#chan", names],
    undefined,
  );
  return triggerEvent.mock.calls[0][1].users.map(
    (u: { username: string; status: string }) => [u.username, u.status],
  );
}

describe("a NAMES reply", () => {
  test("reads the member ranks named in the server's PREFIX", () => {
    expect(
      namesFrom(
        { PREFIX: "(Yqaohv)*~&@%+" },
        "*@alice bob *carol!c@host +dave",
      ),
    ).toEqual([
      ["alice", "*@"],
      ["bob", ""],
      ["carol", "*"],
      ["dave", "+"],
    ]);
  });

  test("reads the common ranks when the server sends no PREFIX", () => {
    expect(namesFrom({}, "~alice @bob +carol!c@host dave")).toEqual([
      ["alice", "~"],
      ["bob", "@"],
      ["carol", "+"],
      ["dave", ""],
    ]);
  });
});
