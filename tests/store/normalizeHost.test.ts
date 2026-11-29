import { describe, expect, it } from "vitest";
import { normalizeHost } from "../../src/store/helpers";

describe("normalizeHost", () => {
  it("returns the host name of every address scheme we save", () => {
    expect(normalizeHost("wss://a.example:443")).toBe("a.example");
    expect(normalizeHost("ircs://a.example:6697")).toBe("a.example");
    expect(normalizeHost("irc://a.example:6667")).toBe("a.example");
    expect(normalizeHost("ws://a.example:8000")).toBe("a.example");
    expect(normalizeHost("a.example")).toBe("a.example");
  });

  it("tells two legacy ws:// servers apart", () => {
    expect(normalizeHost("ws://a.example:8000")).not.toBe(
      normalizeHost("ws://b.example:8000"),
    );
  });

  it("reads a ws:// address with a path like its wss:// form", () => {
    expect(normalizeHost("ws://a.example/socket")).toBe(
      normalizeHost("wss://a.example/socket"),
    );
    expect(normalizeHost("ws://a.example:8000/socket")).toBe("a.example");
  });
});
