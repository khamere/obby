import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { bbcodeToIrc } from "../../src/lib/bbcode";
import {
  compactUrl,
  mircToHtml,
  processMarkdownInText,
} from "../../src/lib/ircUtils";

const plain = (input: string) =>
  render(<div>{mircToHtml(bbcodeToIrc(input), "k")}</div>).container;

const anchors = (container: HTMLElement) => [
  ...container.querySelectorAll("a"),
];

const ADDRESS_CASES = [
  "[url]https://example.com/a[/url]",
  "see[url]https://example.com/a[/url]now",
  "[url]https://example.com/a[/url].com",
  "[url=https://example.com/a]the page[/url]",
  "[url=https://example.com/a][b]bold[/b][/url]",
  "[url=https://example.com][img]https://example.com/a.png[/img][/url]",
  "[img]https://example.com/a.png[/img][img]https://example.com/b.png[/img]",
  "[url=https://en.wikipedia.org/wiki/Foo_(bar)]wiki[/url]",
  "[url=https://evil.example/x]https://good.example[/url]",
];

describe("what the reader sees of converted BBCode", () => {
  it("shows both addresses of a link whose words are another address", () => {
    const links = anchors(
      plain("[url=https://evil.example/x]https://good.example[/url]"),
    );
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "https://good.example",
      "https://evil.example/x",
    ]);
    expect(links.map((a) => a.textContent)).toEqual([
      "good.example",
      "evil.example/x",
    ]);
    for (const a of links) {
      expect(a.classList.contains("external-link-security")).toBe(true);
    }
  });

  it("names every link by its own address", () => {
    for (const input of ADDRESS_CASES) {
      const links = anchors(plain(input));
      expect(links.length).toBeGreaterThan(0);
      for (const a of links) {
        expect(a.textContent).toBe(compactUrl(a.getAttribute("href") ?? ""));
      }
    }
  });

  it("makes no link of a javascript: or data: target", () => {
    for (const input of [
      "[url=javascript:alert(1)]click[/url]",
      "[url=data:text/html,hi]click[/url]",
    ]) {
      const container = plain(input);
      expect(anchors(container)).toHaveLength(0);
      expect(container.textContent).toBe(input);
    }
  });

  it("shows an image tag as a link, never as an image", () => {
    const container = plain("[img]https://example.com/a.png[/img]");
    expect(anchors(container)).toHaveLength(1);
    expect(container.querySelectorAll("img")).toHaveLength(0);
  });

  it("draws bold and colour", () => {
    const bold = plain("[b]x[/b]").querySelector("span");
    expect(bold?.style.fontWeight).toBe("bold");
    const coloured = plain("[color=red]x[/color]");
    const span = [...coloured.querySelectorAll("span")].find(
      (s) => s.style.color,
    );
    expect(span?.style.color).toBe("rgb(255, 0, 0)");
    expect(coloured.textContent).toBe("x");
  });

  const markdownLinks = (text: string) =>
    anchors(
      render(<div>{processMarkdownInText(text, true, true)}</div>).container,
    ).map((a) => a.textContent);

  it("leaves a line as it came when removing tags would make a markdown link", () => {
    for (const [input, hidden] of [
      ["[click here][b][/b](https://evil.example) **hi**", "click here"],
      ["[t][b](https://evil.example)[/b] **hi**", "t"],
    ]) {
      // Bold codes in place of the tags show what a converter without the guard would store.
      expect(markdownLinks(input.replace(/\[\/?b\]/g, "\x02"))).toContain(
        hidden,
      );
      expect(bbcodeToIrc(input)).toBe(input);
      expect(markdownLinks(bbcodeToIrc(input))).not.toContain(hidden);
    }
  });

  it("keeps the address of a markdown-formatted link label visible", () => {
    const container = render(
      <div>
        {processMarkdownInText(
          bbcodeToIrc("[url=https://evil.example/x]**good**[/url]"),
          true,
          true,
        )}
      </div>,
    ).container;
    expect(container.textContent).toContain("evil.example/x");
    for (const a of anchors(container)) {
      expect(a.textContent).toBe(compactUrl(a.getAttribute("href") ?? ""));
    }
  });
});
