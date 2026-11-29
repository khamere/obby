import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mircToHtml } from "../../src/lib/ircUtils";
import * as platformUtils from "../../src/lib/platformUtils";

// Phone keyboards capitalise the first letter of a message, and a URL scheme
// is case-insensitive, so a link opens the same address whatever its case.
describe("link scheme case", () => {
  afterEach(() => vi.restoreAllMocks());

  const linkIn = (text: string) =>
    render(<div>{mircToHtml(text)}</div>).container.querySelector("a");

  it.each([
    ["Https://example.com/a", "https://example.com/a"],
    ["HTTP://example.com/b", "http://example.com/b"],
    ["Www.example.org/c", "https://Www.example.org/c"],
  ])("opens %s at its own address through the warning", (text, href) => {
    const link = linkIn(`see ${text}`);
    expect(link?.getAttribute("href")).toBe(href);
    expect(link?.classList.contains("external-link-security")).toBe(true);
  });

  it("keeps a capitalised irc link an irc link in the app", () => {
    vi.spyOn(platformUtils, "isTauri").mockReturnValue(true);
    const link = linkIn("join IRC://irc.example.org/#chan");
    expect(link?.getAttribute("href")).toBe("irc://irc.example.org/#chan");
    expect(link?.classList.contains("irc-link")).toBe(true);
    expect(link?.classList.contains("external-link-security")).toBe(false);
  });

  it("shows a capitalised irc link as text on the web", () => {
    vi.spyOn(platformUtils, "isTauri").mockReturnValue(false);
    expect(linkIn("join IRCS://irc.example.org/#chan")).toBeNull();
  });
});
