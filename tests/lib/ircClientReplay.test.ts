import { describe, expect, it } from "vitest";
import { IRCClient } from "../../src/lib/irc/IRCClient";

// The user switched the server off, so the client holds no entry for it.
const SWITCHED_OFF = "switched-off";

const replayedPage = [
  "BATCH +obby-local-1 chathistory #chan",
  "@batch=obby-local-1;time=2026-01-01T00:00:00.000Z;msgid=a :bob!u@h PRIVMSG #chan :a saved line",
  "BATCH -obby-local-1",
];

describe("replaying saved rows", () => {
  it("opens and closes the batch for a server the client no longer holds", () => {
    const client = new IRCClient();
    const events: string[] = [];
    client.on("BATCH_START", ({ batchId }) => events.push(`start ${batchId}`));
    client.on("BATCH_END", ({ batchId }) => events.push(`end ${batchId}`));
    client.replayLines(SWITCHED_OFF, replayedPage);
    expect(events).toEqual(["start obby-local-1", "end obby-local-1"]);
  });

  it("still drops a line without a source from a server the client does not hold", () => {
    const client = new IRCClient();
    const events: string[] = [];
    client.on("BATCH_START", ({ batchId }) => events.push(`start ${batchId}`));
    client.receiveFromSocket(SWITCHED_OFF, replayedPage.join("\r\n"));
    expect(events).toEqual([]);
  });
});
