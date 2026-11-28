import { describe, expect, it } from "vitest";
import { bbcodeToIrc } from "../../src/lib/bbcode";
import { makeUrlRegex } from "../../src/lib/ircUtils";
import { stripIrcFormatting } from "../../src/lib/messageFormatter";
import { checkForMention } from "../../src/lib/notifications";

const B = "\x02";
const I = "\x1D";
const U = "\x1F";
const S = "\x1E";
const SEP = "\x02\x02";
const X = "https://example.com/a";

const IDENTITY = [
  "plain text",
  "a[i] = b[i]",
  "[1080p] [quote]hi[/quote] [size=3]x[/size] [img=10x10]y[/img] [b=1]z[/b]",
  "[url=]x[/url]",
];

const FORMATTING: [string, string][] = [
  [
    "[b]bold[/b] [i]it[/i] [u]un[/u] [s]st[/s]",
    `${B}bold${B} ${I}it${I} ${U}un${U} ${S}st${S}`,
  ],
  ["[B]x[/B]", `${B}x${B}`],
  ["[b][i]x[/i][/b]", `${B}${I}x${I}${B}`],
  ["[b]a[b]b[/b]c[/b]", `${B}abc${B}`],
  ["[b]x", "[b]x"],
  ["x[/b]", "x[/b]"],
  ["[b][i]x[/b][/i]", `${B}[i]x${B}[/i]`],
  [
    "[b]open and [i]crossed[/b][/i] [quote]q[/quote] [b]lonely",
    `${B}open and [i]crossed${B}[/i] [quote]q[/quote] [b]lonely`,
  ],
  ["[b]typo [/i]", "[b]typo [/i]"],
  ["[b]a [i]b[/u] c[/b]", `${B}a [i]b[/u] c${B}`],
  ["[i]x[/b] y[/i]", `${I}x[/b] y${I}`],
  ["[b]open [/i] and [i]x[/i][/b]", `${B}open [/i] and ${I}x${I}${B}`],
  [`[url=${X}][b]label[/url][/b]`, `[b]label (${X}) [/b]`],
  [`${"[b]".repeat(250)}x${"[/b]".repeat(250)}`, `${B}x${B}`],
];

const UNCHANGED = [
  "[b][/b]",
  "[color=red] [/color]",
  "[click here][b][/b](https://evil.example)",
  "[t][b](https://evil.example)[/b]",
  "[a](https://x.example) [b]hi[/b]",
  "[b]x[/b]".repeat(300),
  "[b=".repeat(5000),
  "[b]".repeat(300) + "[/i]".repeat(300),
  "[url=javascript:alert(1)]x[/url]",
  "[url=data:text/html,hi]x[/url]",
  "[url=/thread/1]x[/url]",
  "[url=www.example.com]x[/url]",
  "[url=example.com]x[/url]",
  "[url=HTTPS://EXAMPLE.COM]x[/url]",
  "[url=https://example.com/a b]x[/url]",
  "[url=https://example.com/a.]x[/url]",
  "[url=irc://example.com]x[/url]",
  "[img]javascript:alert(1)[/img]",
  "[img]not a link[/img]",
  "[img][/img]",
];

const RED_HOT = `\x0304${SEP}hot\x03${SEP}`;
const COLOURS: [string, string][] = [
  ["[color=red]hot[/color]", RED_HOT],
  ["[color=#FF0000]hot[/color]", RED_HOT],
  ["[color=#f00]hot[/color]", RED_HOT],
  ['[color="red"]hot[/color]', RED_HOT],
  ["[color='red']hot[/color]", RED_HOT],
  ["[color=nonsense]x[/color]", "x"],
  ["[color=rgb(1,2,3)]x[/color]", "x"],
  ["[color=#12345678]x[/color]", "x"],
  ["[color=red;font-size:99px]x[/color]", "x"],
  ["[color=]x[/color]", "x"],
  ["[color=constructor]x[/color]", "x"],
  ["[color=toString]x[/color]", "x"],
  ["[color=__proto__]x[/color]", "x"],
  ["[color=red]5,5 apples[/color]7", `\x0304${SEP}5,5 apples\x03${SEP}7`],
  [
    "[color=red]a[color=blue]b[/color]c[/color]",
    `\x0304${SEP}a\x0360${SEP}b\x0304${SEP}c\x03${SEP}`,
  ],
  [
    "[color=red]a[color=nonsense]b[/color]c[/color]",
    `\x0304${SEP}abc\x03${SEP}`,
  ],
];

const NEAREST: [string, string][] = [
  ["blue", "60"],
  ["green", "32"],
  ["lime", "56"],
  ["white", "00"],
  ["black", "01"],
  ["orange", "53"],
  ["purple", "38"],
  ["yellow", "08"],
  ["pink", "87"],
  ["gray", "14"],
  ["grey", "14"],
  ["silver", "96"],
  ["cyan", "11"],
  ["aqua", "11"],
  ["teal", "34"],
  ["navy", "02"],
  ["maroon", "05"],
  ["brown", "40"],
  ["magenta", "13"],
  ["fuchsia", "13"],
  ["olive", "30"],
  ["gold", "08"],
  ["#ff8800", "53"],
  ["#ff5722", "07"],
  ["#3498db", "71"],
  ["#e74c3c", "64"],
  ["#2ecc71", "45"],
];

const PNG_A = "https://example.com/a.png";
const PNG_B = "https://example.com/b.png";
const WIKI = "https://en.wikipedia.org/wiki/Foo_(bar)";
const ADDRESSES: [string, string][] = [
  [`[url]${X}[/url]`, X],
  [`[url] ${X} [/url]`, X],
  [`see[url]${X}[/url]now`, `see ${X} now`],
  [`[url]${X}[/url].`, `${X}.`],
  [`[url]${X}[/url], and`, `${X}, and`],
  [`[url]${X}[/url].com`, `${X} .com`],
  [`[url]${X}[/url]'s`, `${X} 's`],
  [`([url]${X}[/url])`, `( ${X})`],
  [`[b][url]${X}[/url][/b]`, `${B}${X}${B}`],
  [`[url]${X}[/url].[b]com[/b]`, `${X} .${B}com${B}`],
  [`[url=${X}]the page[/url]`, `the page (${X})`],
  [`[url="${X}"]the page[/url]`, `the page (${X})`],
  [`[url='${X}']the page[/url]`, `the page (${X})`],
  [`[url=${X}]page [/url]`, `page (${X})`],
  [`[url=${X}]the page[/url].`, `the page (${X}).`],
  [`see [url=${X}]the page[/url]now`, `see the page (${X}) now`],
  [`[url=${X}]${X}[/url]`, X],
  [`[url=${X}][/url]`, X],
  [`[url=${X}][b][/b][/url]`, X],
  [`[url=${X}][b]${X}[/b][/url]`, X],
  [
    "[url=https://evil.example/x]https://good.example[/url]",
    "https://good.example (https://evil.example/x)",
  ],
  [`[url=${X}][b]bold[/b][/url]`, `${B}bold${B} (${X})`],
  [`[img]${PNG_A}[/img]`, PNG_A],
  [
    `[url=https://example.com][img]${PNG_A}[/img][/url]`,
    `${PNG_A} (https://example.com)`,
  ],
  [`[img]${PNG_A}[/img][img]${PNG_B}[/img]`, `${PNG_A} ${PNG_B}`],
  [`[url=${WIKI}]wiki[/url]`, `wiki (${WIKI})`],
  [
    "[url]https://example.com/[b]a[/b][/url]",
    `[url]https://example.com/${B}a${B}[/url]`,
  ],
  ["[url=javascript:x][b]y[/b][/url]", `[url=javascript:x]${B}y${B}[/url]`],
];

const ALL_CASES: string[] = [
  ...IDENTITY,
  ...UNCHANGED,
  ...FORMATTING.map(([input]) => input),
  ...COLOURS.map(([input]) => input),
  ...NEAREST.map(([v]) => `[color=${v}]x[/color]`),
  ...ADDRESSES.map(([input]) => input),
];

// The tags' targets, plus any address the line's own words already carried.
const inputAddresses = (input: string): string[] => [
  ...[
    ...input.matchAll(/\[url=["']?([^\]"']*)["']?\]/gi),
    ...input.matchAll(/\[(?:url|img)\]([^[]*)\[\/(?:url|img)\]/gi),
  ].map((m) => m[1].trim()),
  ...[
    ...input
      .replace(/\[\/?(?:b|i|u|s|color|url|img)(?:=[^\][]*)?\]/gi, " ")
      .matchAll(makeUrlRegex()),
  ].map((m) => m[0]),
];

describe("bbcodeToIrc", () => {
  it("returns text without known tags unchanged", () => {
    for (const input of IDENTITY) expect(bbcodeToIrc(input)).toBe(input);
  });

  it("converts balanced formatting pairs and leaves the rest as typed", () => {
    for (const [input, out] of FORMATTING) expect(bbcodeToIrc(input)).toBe(out);
  });

  it("keeps the line as it came when the result is empty, misleading, too long or the address is refused", () => {
    for (const input of UNCHANGED) expect(bbcodeToIrc(input)).toBe(input);
  });

  it("maps colours to the palette and drops ones it does not know", () => {
    for (const [input, out] of COLOURS) expect(bbcodeToIrc(input)).toBe(out);
    expect(
      stripIrcFormatting(bbcodeToIrc("[color=red]5,5 apples[/color]7")),
    ).toBe("5,5 apples7");
  });

  it("picks the nearest palette colour", () => {
    for (const [value, index] of NEAREST) {
      expect(bbcodeToIrc(`[color=${value}]x[/color]`)).toBe(
        `\x03${index}${SEP}x\x03${SEP}`,
      );
    }
  });

  it("turns url and img tags into visible addresses that link detection reads whole", () => {
    for (const [input, out] of ADDRESSES) expect(bbcodeToIrc(input)).toBe(out);
  });

  it("never grows the line, is stable, and never makes markdown link syntax", () => {
    for (const input of ALL_CASES) {
      const out = bbcodeToIrc(input);
      expect(out.length).toBeLessThanOrEqual(input.length);
      expect(bbcodeToIrc(input)).toBe(out);
      if (out !== input) {
        expect(stripIrcFormatting(out).includes("](")).toBe(false);
      }
    }
  });

  it("links only the addresses the tags carried", () => {
    for (const [input] of ADDRESSES) {
      const out = bbcodeToIrc(input);
      // A refused pair stays as typed, and its words are the author's own text.
      if (out === input || /\[\/(?:url|img)\]/i.test(out)) continue;
      const allowed = inputAddresses(input);
      for (const m of stripIrcFormatting(out).matchAll(makeUrlRegex())) {
        expect(allowed).toContain(m[0]);
      }
    }
  });

  it("lets a converted name count as a mention, which the raw tags do not", () => {
    const settings = { enableHighlights: true, customMentions: [] };
    const alice = { username: "alice" };
    expect(
      checkForMention(
        bbcodeToIrc("[color=red]alice[/color] hi"),
        alice as never,
        settings as never,
      ),
    ).toBe(true);
    expect(
      checkForMention(
        bbcodeToIrc("[b]alice[/b] hi"),
        alice as never,
        settings as never,
      ),
    ).toBe(true);
    expect(
      checkForMention("[b]alice[/b] hi", alice as never, settings as never),
    ).toBe(false);
  });
});
