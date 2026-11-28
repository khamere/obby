import { afterEach, describe, expect, test, vi } from "vitest";
import { IRC_DISPATCH } from "../../../src/lib/irc/handlers";
import type { IRCClientContext } from "../../../src/lib/irc/IRCClientContext";
import ircClient from "../../../src/lib/ircClient";

function failKey(serverId: string, key: string) {
  IRC_DISPATCH.FAIL(
    ircClient as unknown as IRCClientContext,
    serverId,
    "irc.example.com",
    ["METADATA", "KEY_INVALID", key, "Invalid key"],
    undefined,
    "Invalid key",
  );
}

describe("a metadata key the server called invalid", () => {
  afterEach(() => {
    ircClient.disconnect("srv-a");
    ircClient.disconnect("srv-b");
    vi.restoreAllMocks();
  });

  test("is left out of the next request to that server", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    failKey("srv-a", "pronouns");
    ircClient.metadataGet("srv-a", "*", ["avatar", "pronouns", "status"]);
    ircClient.metadataGet("srv-b", "*", ["avatar", "pronouns"]);
    expect(sendRaw.mock.calls).toEqual([
      ["srv-a", "METADATA * GET avatar status"],
      ["srv-b", "METADATA * GET avatar pronouns"],
    ]);
  });

  test("sends no request once every key asked for is invalid", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    failKey("srv-a", "avatar");
    failKey("srv-a", "display-name");
    ircClient.metadataGet("srv-a", "#chan", ["avatar", "display-name"]);
    expect(sendRaw).not.toHaveBeenCalled();
  });

  test("is asked for again after the user connects anew", () => {
    const sendRaw = vi.spyOn(ircClient, "sendRaw").mockImplementation(() => {});
    failKey("srv-a", "avatar");
    ircClient.disconnect("srv-a");
    ircClient.metadataGet("srv-a", "#chan", ["avatar"]);
    expect(sendRaw.mock.calls).toEqual([
      ["srv-a", "METADATA #chan GET avatar"],
    ]);
  });
});
