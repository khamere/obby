import { describe, expect, it, vi } from "vitest";
import {
  matchesTerms,
  mentionsNick,
  queryTermsOf,
  searchFieldsOf,
  termsOf,
} from "../../../src/lib/history/searchFields";

describe("searchFieldsOf", () => {
  it("reads sender, plain text, own tag and reply from a single line", () => {
    expect(
      searchFieldsOf(
        "@msgid=m1;+draft/reply=p1;obby-own=1 :Alice!u@h PRIVMSG #c :\x02bold\x02 \x0304red\x03 see https://x.y",
      ),
    ).toEqual({
      nick: "Alice",
      text: "bold red see https://x.y",
      hasLink: true,
      isOwn: true,
      replyTo: "p1",
    });
  });

  it("accepts the unprefixed reply tag and lines without tags", () => {
    expect(searchFieldsOf("@+reply=p2 :bob!u@h PRIVMSG #c :hi").replyTo).toBe(
      "p2",
    );
    expect(searchFieldsOf(":bob!u@h PRIVMSG #c :hi")).toEqual({
      nick: "bob",
      text: "hi",
      hasLink: false,
      isOwn: false,
    });
  });

  it("reads a one-word text sent without its colon", () => {
    expect(searchFieldsOf("@time=x :bob!u@h PRIVMSG #c https://x.y/z")).toEqual(
      {
        nick: "bob",
        text: "https://x.y/z",
        hasLink: true,
        isOwn: false,
      },
    );
    expect(searchFieldsOf(":bob!u@h NOTICE  #c   thanks").text).toBe("thanks");
    expect(searchFieldsOf("@+draft/react=x :bob!u@h TAGMSG #c").text).toBe("");
    const raw = [
      ":Alice!u@h BATCH +ml draft/multiline #c",
      "@batch=ml :Alice!u@h PRIVMSG #c first",
      "@batch=ml :Alice!u@h PRIVMSG #c :second line",
      ":Alice!u@h BATCH -ml",
    ].join("\r\n");
    expect(searchFieldsOf(raw).text).toBe("first\nsecond line");
  });

  it("unwraps a CTCP ACTION", () => {
    expect(
      searchFieldsOf(":bob!u@h PRIVMSG #c :\x01ACTION waves\x01").text,
    ).toBe("waves");
  });

  it("joins multiline lines with newlines and concat lines directly", () => {
    const raw = [
      "@msgid=M1;obby-own=1 :Alice!u@h BATCH +ml draft/multiline #c",
      "@batch=ml :Alice!u@h PRIVMSG #c :hello ",
      "@batch=ml;draft/multiline-concat :Alice!u@h PRIVMSG #c :world",
      "@batch=ml :Alice!u@h PRIVMSG #c :second",
      ":Alice!u@h BATCH -ml",
    ].join("\r\n");
    expect(searchFieldsOf(raw)).toMatchObject({
      nick: "Alice",
      text: "hello world\nsecond",
      isOwn: true,
    });
  });
});

describe("termsOf", () => {
  it("lowercases, splits on non letters, dedupes and cuts long words to 32 chars", () => {
    expect(
      termsOf(`Hello, hello! a ünïcode 日本語 x2 ${"z".repeat(33)}`),
    ).toEqual(["hello", "ünïcode", "日本語", "x2", "z".repeat(32)]);
  });
});

describe("Chinese and Japanese text", () => {
  it("splits runs without spaces into words for the index", () => {
    expect(termsOf("今天天气很好")).toEqual(["今天", "天气", "很好"]);
    expect(termsOf("東京は今日も雨です")).toEqual(["東京", "今日", "です"]);
    expect(termsOf("Ｔｅｓｔ全角")).toEqual(["ｔｅｓｔ", "全角"]);
  });

  it("finds a word in the middle of a sentence", () => {
    const zh = "今天天气很好";
    const ja = "東京は今日も雨です";
    expect(matchesTerms(zh, queryTermsOf("天气"))).toBe(true);
    expect(matchesTerms(zh, queryTermsOf("天气很好"))).toBe(true);
    expect(matchesTerms(zh, queryTermsOf("下雨"))).toBe(false);
    expect(matchesTerms(ja, queryTermsOf("今日"))).toBe(true);
    expect(matchesTerms(ja, queryTermsOf("雨"))).toBe(true);
    expect(matchesTerms(ja, queryTermsOf("大阪"))).toBe(false);
  });

  it("finds a word still being typed", () => {
    const ja = "おはようございます";
    expect(matchesTerms(ja, queryTermsOf("おはよ"))).toBe(true);
    expect(matchesTerms(ja, queryTermsOf("おはようございま"))).toBe(true);
    expect(matchesTerms(ja, queryTermsOf("おはよお"))).toBe(false);
  });

  it("needs the words of a run in the order typed", () => {
    expect(matchesTerms("今天天气很好", queryTermsOf("今天的天气"))).toBe(
      false,
    );
    expect(matchesTerms("今天的天气很好", queryTermsOf("今天的天气"))).toBe(
      true,
    );
  });

  it("indexes every word of a long sentence", () => {
    const long = `${"我们明天去北京开会".repeat(4)}上海`;
    expect(termsOf(long)).toContain("上海");
  });

  it("falls back to character pairs without a word segmenter", async () => {
    const segmenter = Intl.Segmenter;
    vi.resetModules();
    Object.defineProperty(Intl, "Segmenter", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      const fields = await import("../../../src/lib/history/searchFields");
      expect(fields.termsOf("今天天气 ok3日本")).toEqual([
        "今天",
        "天天",
        "天气",
        "ok3",
        "日本",
      ]);
      const text = "東京は今日も雨です";
      expect(fields.matchesTerms(text, fields.queryTermsOf("今日"))).toBe(true);
      expect(fields.matchesTerms(text, fields.queryTermsOf("す"))).toBe(true);
      expect(fields.matchesTerms(text, fields.queryTermsOf("大阪"))).toBe(
        false,
      );
    } finally {
      Object.defineProperty(Intl, "Segmenter", {
        value: segmenter,
        configurable: true,
        writable: true,
      });
      vi.resetModules();
    }
  });
});

describe("queryTermsOf and matchesTerms", () => {
  it("needs every word and lets the last one be a prefix", () => {
    const query = queryTermsOf("Deploy fri");
    expect(query).toEqual({ exact: ["deploy"], prefix: "fri" });
    expect(matchesTerms("we deploy on friday", query)).toBe(true);
    expect(matchesTerms("deploy monday", query)).toBe(false);
    expect(matchesTerms("friday", query)).toBe(false);
  });

  it("checks long words in full", () => {
    const sha = "a".repeat(32);
    expect(matchesTerms(`${sha}b`, queryTermsOf(`${sha}c`))).toBe(false);
    expect(matchesTerms(`${sha}c x`, queryTermsOf(`${sha}c x`))).toBe(true);
    expect(matchesTerms(`${sha}b x`, queryTermsOf(`${sha}c x`))).toBe(false);
  });

  it("matches everything for empty text", () => {
    expect(matchesTerms("anything", queryTermsOf("  "))).toBe(true);
  });
});

describe("mentionsNick", () => {
  it.each([
    ["tester: hi", true],
    ["hi tester, how", true],
    ["ping @Tester", true],
    ["tester", true],
    ["testers rule", false],
    ["mytester", false],
    ["tester_ is away", false],
  ])("%s -> %s", (text, expected) => {
    expect(mentionsNick(text, "tester")).toBe(expected);
  });

  it("handles nicks with regex characters", () => {
    expect(mentionsNick("hey [x]|y:", "[x]|y")).toBe(true);
    expect(mentionsNick("hey a[x]|y", "[x]|y")).toBe(false);
  });
});
