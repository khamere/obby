import { describe, expect, it } from "vitest";
import { maskCredentials } from "../../../src/lib/irc/maskCredentials";

describe("maskCredentials", () => {
  it.each([
    ["AUTHENTICATE YTEAYTEAcGFzczEyMw==", "AUTHENTICATE ***"],
    ["PASS s3cret", "PASS ***"],
    ["OPER admin s3cret", "OPER admin ***"],
    ["SETPASS :s3cret", "SETPASS ***"],
    [
      "REGISTER alice alice@example.org :s3cret",
      "REGISTER alice alice@example.org ***",
    ],
    [
      "PRIVMSG NickServ :IDENTIFY alice s3cret",
      "PRIVMSG NickServ :IDENTIFY ***",
    ],
    [
      "PRIVMSG nickserv@services.example :identify s3cret",
      "PRIVMSG nickserv@services.example :identify ***",
    ],
    ["NICKSERV IDENTIFY alice s3cret", "NICKSERV IDENTIFY ***"],
    ["NS :IDENTIFY s3cret", "NS :IDENTIFY ***"],
    [
      "BOUNCER ADDNETWORK host=irc.example;pass=s3cret;nickname=alice",
      "BOUNCER ADDNETWORK host=irc.example;pass=***;nickname=alice",
    ],
    ["BOUNCER CHANGENETWORK 3 pass=s3cret", "BOUNCER CHANGENETWORK 3 pass=***"],
  ])("hides the secret in %s", (line, masked) => {
    expect(maskCredentials(line)).toBe(masked);
  });

  it("hides our own message to NickServ when the server echoes it", () => {
    expect(
      maskCredentials(
        "@msgid=abc;time=2026-01-01T00:00:00.000Z :alice!~u@host PRIVMSG NickServ :IDENTIFY alice s3cret",
      ),
    ).toBe(
      "@msgid=abc;time=2026-01-01T00:00:00.000Z :alice!~u@host PRIVMSG NickServ :IDENTIFY ***",
    );
  });

  it("hides the secret in a line that was dropped before sending", () => {
    expect(
      maskCredentials("** dropped TX (socket not open): OPER admin s3cret"),
    ).toBe("** dropped TX (socket not open): OPER admin ***");
    expect(maskCredentials("** dropped TX (not sent): PASS s3cret")).toBe(
      "** dropped TX (not sent): PASS ***",
    );
    expect(
      maskCredentials(
        `** dropped TX (line break or NUL): ${JSON.stringify("PRIVMSG #c :hi\r\nPASS s3cret")}`,
      ),
    ).toBe(
      `** dropped TX (line break or NUL): ${JSON.stringify("PRIVMSG #c :hi\r\nPASS ***")}`,
    );
  });

  it.each([
    ["SETPASS :abc\u2028def", "SETPASS ***"],
    ["PASS abc\u2029def", "PASS ***"],
    [
      "PRIVMSG NickServ :IDENTIFY alice abc\u2028def",
      "PRIVMSG NickServ :IDENTIFY ***",
    ],
  ])(
    "hides a secret holding a Unicode line separator in %j",
    (line, masked) => {
      expect(maskCredentials(line)).toBe(masked);
    },
  );

  it.each([
    [
      ":irc.example NOTE 2FA REGISTRATION_CHALLENGE totp eyJ1cmkiOiJvdHBhdXRoOi8vIn0= :Scan this code",
      ":irc.example NOTE 2FA REGISTRATION_CHALLENGE totp ***",
    ],
    ["2FA TOKEN :eyJhbGciOiJSUzI1NiJ9.eyJzdWIi", "2FA TOKEN ***"],
  ])("hides the second-factor secret in %s", (line, masked) => {
    expect(maskCredentials(line)).toBe(masked);
  });

  it("hides the token in a TOKEN GENERATE reply", () => {
    expect(
      maskCredentials(
        ":irc.example TOKEN GENERATE filehost https://files.example/upload :abc.def.ghi",
      ),
    ).toBe(
      ":irc.example TOKEN GENERATE filehost https://files.example/upload ***",
    );
  });

  it.each([
    "AUTHENTICATE TOTP",
    ":irc.example AUTHENTICATE 2FA-REQUIRED",
    "TOKEN GENERATE filehost",
    "2FA CHALLENGE totp",
    ":irc.example NOTE 2FA ENABLED :Two-factor authentication is on",
    "AUTHENTICATE PLAIN",
    "AUTHENTICATE SCRAM-SHA-256",
    "AUTHENTICATE +",
    "AUTHENTICATE *",
    "PRIVMSG #chan :IDENTIFY is a word",
    "PRIVMSG NickServ :HELP",
    ":ergo.test REGISTER SUCCESS alice :Account successfully registered",
    ":ergo.test 491 alice :OPER failed",
    ":NickServ!NickServ@services NOTICE alice :You are now identified",
    "WEBPUSH REGISTER https://push.example/x p256dh=abc;auth=def",
    "PING :token",
  ])("leaves %s as it is", (line) => {
    expect(maskCredentials(line)).toBe(line);
  });
});
