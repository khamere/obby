import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { base64EncodeUtf8 } from "../../src/lib/base64";
import ircClient from "../../src/lib/ircClient";
import { encodeStoredPassword } from "../../src/lib/sasl/storedPassword";
import useStore from "../../src/store";
import * as storage from "../../src/store/localStorage";

const serverId = "srv-sasl-utf8";

const plainUtf8 = (user: string, pass: string) =>
  `AUTHENTICATE ${base64EncodeUtf8(`${user}\x00${user}\x00${pass}`)}`;

function logInWith(saslPassword: string): string[] {
  const sent: string[] = [];
  vi.spyOn(ircClient, "sendRaw").mockImplementation((_id, line) => {
    sent.push(line);
  });
  vi.spyOn(storage.servers, "load").mockReturnValue([
    {
      id: serverId,
      host: "wss://irc.example.com",
      port: 443,
      nickname: "me",
      channels: [],
      saslEnabled: true,
      saslAccountName: "me",
      saslPassword,
    },
  ]);
  ircClient.triggerEvent("CAP_ACKNOWLEDGED", {
    serverId,
    key: "sasl",
    capabilities: "sasl",
  });
  ircClient.triggerEvent("AUTHENTICATE", { serverId, param: "+" });
  return sent;
}

describe("SASL PLAIN with a saved password", () => {
  beforeEach(() => {
    ircClient.capNegotiationComplete.delete(serverId);
    vi.spyOn(ircClient, "getSaslMechanisms").mockReturnValue(["PLAIN"]);
    useStore.setState({ servers: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("sends a password in any script as UTF-8", () => {
    expect(logInWith(encodeStoredPassword("пароль€"))).toEqual([
      "AUTHENTICATE PLAIN",
      plainUtf8("me", "пароль€"),
    ]);
  });

  test("sends a Latin-1 password saved without the UTF-8 marker as UTF-8", () => {
    expect(logInWith(btoa("pässwörd"))).toEqual([
      "AUTHENTICATE PLAIN",
      plainUtf8("me", "pässwörd"),
    ]);
  });
});

describe("SASL DRAFT-WEBAUTHN-BIO", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("names an account in any script in its hello", () => {
    ircClient.capNegotiationComplete.delete(serverId);
    vi.spyOn(ircClient, "getSaslMechanisms").mockReturnValue([
      "DRAFT-WEBAUTHN-BIO",
    ]);
    const sent: string[] = [];
    vi.spyOn(ircClient, "sendRaw").mockImplementation((_id, line) => {
      sent.push(line);
    });
    vi.spyOn(storage.servers, "load").mockReturnValue([
      {
        id: serverId,
        host: "wss://irc.example.com",
        port: 443,
        nickname: "me",
        channels: [],
        saslEnabled: true,
        saslMechanism: "DRAFT-WEBAUTHN-BIO",
        saslAccountName: "пользователь",
      },
    ]);
    ircClient.triggerEvent("CAP_ACKNOWLEDGED", {
      serverId,
      key: "sasl",
      capabilities: "sasl",
    });
    ircClient.triggerEvent("AUTHENTICATE", { serverId, param: "+" });

    expect(sent).toEqual([
      "AUTHENTICATE DRAFT-WEBAUTHN-BIO",
      `AUTHENTICATE ${base64EncodeUtf8(JSON.stringify({ username: "пользователь" }))}`,
    ]);
  });
});
