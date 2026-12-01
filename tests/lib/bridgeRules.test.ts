import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyBridgeRules,
  compileBridgeRules,
  getBridgeRulesState,
  getCompiledBridgeRules,
  isBridgedNameIgnored,
  loadBridgeRules,
  mergeBridgeRules,
  parseBridgeRules,
  resetBridgeRulesForTests,
  saveOwnBridgeRules,
  setBridgeRulesLink,
} from "../../src/lib/bridgeRules";

const file = (rules: unknown[]) => JSON.stringify({ version: 1, rules });
const compiled = (rules: unknown[]) =>
  compileBridgeRules(parseBridgeRules(file(rules)).rules);
const ALDER = {
  host: "irc.alder.example",
  bot: "Bot",
  formats: ["[{nick}] {text}"],
};
const CINDER = {
  host: "irc.cinder.example",
  bot: "ChatRelay",
  formats: ["[Chatbox] {nick}: {text}"],
};
const LANTERN = {
  host: "irc.lantern.example",
  nickFormat: "({nick})",
  label: "web",
};

describe("isBridgedNameIgnored", () => {
  it("reads an entry without the invisible characters a bridge wrote into the name", () => {
    expect(isBridgedNameIgnored("mara", ["m\u200Bara!*@*"])).toBe(true);
    expect(isBridgedNameIgnored("mara", ["\uFEFFMa\u200Dra\u2060!*@*"])).toBe(
      true,
    );
    expect(isBridgedNameIgnored("mara", ["mara!*@*"])).toBe(true);
    expect(isBridgedNameIgnored("mara", ["m\u200Bara?!*@*", "nilo!*@*"])).toBe(
      false,
    );
    expect(isBridgedNameIgnored("mara", [])).toBe(false);
  });

  it("keeps a joiner that belongs to the name on both sides", () => {
    const coder = "\u{1F469}\u200D\u{1F4BB}";
    expect(isBridgedNameIgnored(coder, [`${coder}!*@*`])).toBe(true);
    expect(isBridgedNameIgnored("\u{1F469}\u{1F4BB}", [`${coder}!*@*`])).toBe(
      false,
    );
  });
});

describe("parseBridgeRules", () => {
  it("parses good rules and counts skipped ones", () => {
    const out = parseBridgeRules(
      file([
        ALDER,
        { host: "x" },
        { host: "y", bot: "b", formats: ["{text}"] },
        { ...ALDER, nickFormat: "({nick})" },
      ]),
    );
    expect(out.rules).toEqual([ALDER]);
    expect(out.skipped).toBe(3);
  });

  it("skips a nick rule whose label would hide the marker, and trims a good one", () => {
    const out = parseBridgeRules(
      file([
        { ...LANTERN, label: "" },
        { ...LANTERN, label: "   " },
        { ...LANTERN, label: "x".repeat(33) },
        { ...LANTERN, label: "  site  " },
      ]),
    );
    expect(out.skipped).toBe(3);
    expect(out.rules).toEqual([{ ...LANTERN, label: "site" }]);
  });

  it("rejects the whole file when it is not usable", () => {
    expect(() => parseBridgeRules("<!doctype html>")).toThrow("bad-json");
    expect(() =>
      parseBridgeRules(JSON.stringify({ version: 2, rules: [] })),
    ).toThrow("bad-version");
    expect(() =>
      parseBridgeRules(file(Array.from({ length: 501 }, () => ALDER))),
    ).toThrow("too-many-rules");
    expect(() => parseBridgeRules("x".repeat(1_000_001))).toThrow("too-large");
  });
});

describe("bbcode flag", () => {
  it("keeps a boolean on a bot rule and skips a bad or nick-rule flag", () => {
    const out = parseBridgeRules(
      file([
        { ...ALDER, bbcode: true },
        { ...ALDER, bbcode: false },
        { ...ALDER, bbcode: "yes" },
        { ...LANTERN, bbcode: true },
        { ...LANTERN, bbcode: false },
        ALDER,
      ]),
    );
    expect(out.skipped).toBe(2);
    expect(out.rules).toEqual([
      { ...ALDER, bbcode: true },
      { ...ALDER, bbcode: false },
      LANTERN,
      ALDER,
    ]);
    expect("bbcode" in out.rules[3]).toBe(false);
  });

  const apply = (rules: ReturnType<typeof compiled>, line: string) =>
    applyBridgeRules(rules, "irc.alder.example", "#alder", "Bot", line) as {
      text: string;
    } | null;

  it("converts the text of a flagged rule only", () => {
    expect(
      apply(compiled([{ ...ALDER, bbcode: true }]), "[mara] [b]hi[/b]"),
    ).toEqual({ kind: "bot", nick: "mara", text: "\x02hi\x02", via: "Bot" });
    expect(apply(compiled([ALDER]), "[mara] [b]hi[/b]")?.text).toBe(
      "[b]hi[/b]",
    );
  });

  it("never converts the name", () => {
    expect(
      apply(compiled([{ ...ALDER, bbcode: true }]), "[b] [b]x[/b]"),
    ).toEqual({ kind: "bot", nick: "b", text: "\x02x\x02", via: "Bot" });
  });

  it("keeps each rule's flag when one bot has several rules", () => {
    const rules = compiled([
      {
        ...ALDER,
        label: "web",
        bbcode: true,
        formats: ["[{nick}] (WEB): {text}"],
      },
      { ...ALDER, label: "mtx", formats: ["[{nick}] (MTX): {text}"] },
    ]);
    expect(apply(rules, "[mara] (WEB): [b]hi[/b]")?.text).toBe("\x02hi\x02");
    expect(apply(rules, "[mara] (MTX): [b]hi[/b]")?.text).toBe("[b]hi[/b]");
  });

  it("converts a line the bot coloured", () => {
    expect(
      apply(
        compiled([{ ...ALDER, bbcode: true }]),
        "\x0304[mara]\x03 [b]hi[/b]",
      )?.text,
    ).toBe("\x02hi\x02");
  });

  it("follows an own rule that replaces the linked one", () => {
    const rules = compileBridgeRules(
      mergeBridgeRules(
        parseBridgeRules(file([ALDER])).rules,
        parseBridgeRules(file([{ ...ALDER, bbcode: true }])).rules,
      ),
    );
    expect(apply(rules, "[mara] [b]hi[/b]")?.text).toBe("\x02hi\x02");
  });
});

describe("mergeBridgeRules", () => {
  it("lets an own rule replace the linked one for the same host and bot", () => {
    const own = { ...ALDER, formats: ["<{nick}> {text}"] };
    expect(mergeBridgeRules([ALDER, CINDER], [own])).toEqual([CINDER, own]);
  });
});

describe("applyBridgeRules", () => {
  const rules = compiled([
    ALDER,
    CINDER,
    LANTERN,
    {
      host: "irc.meadow.example",
      bot: "ShoutRelay",
      channels: ["#meadow"],
      formats: ["[SB] {nick}: {text}"],
    },
  ]);

  it("rewrites a bot line on the right network", () => {
    expect(
      applyBridgeRules(
        rules,
        "irc.alder.example",
        "#general",
        "Bot",
        "[mara] hi",
      ),
    ).toEqual({ kind: "bot", nick: "mara", text: "hi", via: "Bot" });
  });

  it("marks a labelled bot rule with its label", () => {
    const rules = compiled([
      { ...ALDER, label: "Bot (site)", formats: ["[{nick}] (WEB): {text}"] },
      { ...ALDER, label: "Bot (matrix)", formats: ["[{nick}] (MTX): {text}"] },
    ]);
    expect(
      applyBridgeRules(
        rules,
        "irc.alder.example",
        "#alder",
        "Bot",
        "[mara] (MTX): hi",
      ),
    ).toEqual({ kind: "bot", nick: "mara", text: "hi", via: "Bot (matrix)" });
    expect(
      applyBridgeRules(
        rules,
        "irc.alder.example",
        "#alder",
        "Bot",
        "[mara] (WEB): hi",
      ),
    ).toEqual({ kind: "bot", nick: "mara", text: "hi", via: "Bot (site)" });
  });

  it("ignores case and mode prefixes on the sender and host", () => {
    expect(
      applyBridgeRules(
        rules,
        "IRC.ALDER.EXAMPLE",
        "#general",
        "@bot",
        "[mara] hi",
      )?.kind,
    ).toBe("bot");
  });

  it("matches through IRC colour codes", () => {
    expect(
      applyBridgeRules(
        rules,
        "irc.cinder.example",
        "#general",
        "ChatRelay",
        "\x0304[Chatbox]\x03 7Nova: hi",
      ),
    ).toEqual({ kind: "bot", nick: "7Nova", text: "hi", via: "ChatRelay" });
  });

  it("gives one person one name when the bot hides invisible characters in it", () => {
    for (const nick of ["mara", "m\u200Bara", "ma\u200Cra", "m\uFEFFara"]) {
      expect(
        applyBridgeRules(
          rules,
          "irc.alder.example",
          "#general",
          "Bot",
          `[${nick}] hi \u{1F468}\u200D\u{1F469}`,
        ),
      ).toEqual({
        kind: "bot",
        nick: "mara",
        text: "hi \u{1F468}\u200D\u{1F469}",
        via: "Bot",
      });
    }
    expect(
      applyBridgeRules(
        rules,
        "irc.lantern.example",
        "#lantern",
        "(To\u200Bbias)",
        "o/",
      ),
    ).toEqual({ kind: "nick", displayNick: "Tobias", via: "web" });
  });

  it("leaves a line whose name is only invisible characters to the bot", () => {
    expect(
      applyBridgeRules(
        rules,
        "irc.alder.example",
        "#general",
        "Bot",
        "[\u200B\u200D] hi",
      ),
    ).toBeNull();
  });

  it("returns null for another network, another nick, a non-matching line, or the wrong channel", () => {
    expect(
      applyBridgeRules(
        rules,
        "irc.zephyr.example",
        "#general",
        "Bot",
        "[mara] hi",
      ),
    ).toBeNull();
    expect(
      applyBridgeRules(
        rules,
        "irc.alder.example",
        "#general",
        "alice",
        "[mara] hi",
      ),
    ).toBeNull();
    expect(
      applyBridgeRules(
        rules,
        "irc.alder.example",
        "#general",
        "Bot",
        "Welcome aboard",
      ),
    ).toBeNull();
    expect(
      applyBridgeRules(
        rules,
        "irc.meadow.example",
        "#other",
        "ShoutRelay",
        "[SB] x: hi",
      ),
    ).toBeNull();
    expect(
      applyBridgeRules(
        rules,
        "irc.meadow.example",
        "#MEADOW",
        "ShoutRelay",
        "[SB] x: hi",
      )?.kind,
    ).toBe("bot");
  });

  it("unwraps a wrapped nick without touching the text", () => {
    expect(
      applyBridgeRules(
        rules,
        "irc.lantern.example",
        "#lantern",
        "(Tobias)",
        "o/ all",
      ),
    ).toEqual({ kind: "nick", displayNick: "Tobias", via: "web" });
    expect(
      applyBridgeRules(
        rules,
        "irc.lantern.example",
        "#lantern",
        "Tobias",
        "o/",
      ),
    ).toBeNull();
  });
});

describe("bridge rules store", () => {
  const LINK = "https://files.example/raw/bridges.json";
  let backing: Map<string, string>;
  let remote: { status: number; body: string };
  let fetchMock: ReturnType<typeof vi.fn>;
  const alderMatches = () =>
    applyBridgeRules(
      getCompiledBridgeRules(),
      "irc.alder.example",
      "#g",
      "Bot",
      "[a] b",
    )?.kind;

  beforeEach(() => {
    resetBridgeRulesForTests();
    backing = new Map();
    remote = { status: 200, body: file([ALDER]) };
    vi.mocked(localStorage.getItem).mockImplementation(
      (k) => backing.get(k) ?? null,
    );
    vi.mocked(localStorage.setItem).mockImplementation((k, v) => {
      backing.set(k, v);
    });
    vi.mocked(localStorage.removeItem).mockImplementation((k) => {
      backing.delete(k);
    });
    fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe(LINK);
      expect(init).toMatchObject({
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-cache",
      });
      return new Response(remote.body, { status: remote.status });
    });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    resetBridgeRulesForTests();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("starts empty and fetches nothing", () => {
    loadBridgeRules();
    expect(getBridgeRulesState().linkStatus).toBe("none");
    expect(alderMatches()).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches a link, applies it, caches it, and own rules win", async () => {
    await setBridgeRulesLink(LINK);
    expect(getBridgeRulesState().linkStatus).toBe("ok");
    expect(getBridgeRulesState().linkRules).toEqual({
      rules: [ALDER],
      skipped: 0,
    });
    expect(alderMatches()).toBe("bot");
    expect(backing.get("obby.bridgeRules.linkCache")).toBe(file([ALDER]));

    saveOwnBridgeRules(file([{ ...ALDER, formats: ["<{nick}> {text}"] }]));
    expect(alderMatches()).toBeUndefined();
    expect(getBridgeRulesState().ownRules.rules).toHaveLength(1);

    resetBridgeRulesForTests();
    loadBridgeRules();
    expect(getBridgeRulesState().ownRules.rules).toHaveLength(1);
    expect(getBridgeRulesState().linkStatus).toBe("cached");
  });

  it("keeps the cached copy when the host is down", async () => {
    await setBridgeRulesLink(LINK);
    remote.status = 503;
    resetBridgeRulesForTests();
    loadBridgeRules();
    expect(alderMatches()).toBe("bot");
    await vi.waitFor(() =>
      expect(getBridgeRulesState().linkStatus).toBe("cached"),
    );
    expect(alderMatches()).toBe("bot");
  });

  it("reports an error for a preview page or a bad file and loads nothing from it", async () => {
    remote.body = "<!doctype html><html>preview</html>";
    await setBridgeRulesLink(LINK);
    expect(getBridgeRulesState().linkStatus).toBe("error");
    expect(alderMatches()).toBeUndefined();
    remote.body = JSON.stringify({ version: 2, rules: [] });
    await setBridgeRulesLink(`${LINK}`);
    expect(getBridgeRulesState().linkStatus).toBe("error");
  });

  it("removing the link clears the cache and the rules", async () => {
    await setBridgeRulesLink(LINK);
    await setBridgeRulesLink("");
    expect(getBridgeRulesState().linkStatus).toBe("none");
    expect(backing.has("obby.bridgeRules.linkCache")).toBe(false);
    expect(alderMatches()).toBeUndefined();
  });

  it("rejects a bad link and bad own JSON", async () => {
    await expect(setBridgeRulesLink("ftp://x")).rejects.toThrow("bad-link");
    expect(() => saveOwnBridgeRules("{nope")).toThrow("bad-json");
    expect(getBridgeRulesState().own).toBe("");
  });
});

describe("split posts", () => {
  const SPLIT = { ...ALDER, continues: true };
  const LONG = `[mara] ${"word ".repeat(45)}`; // 232 bytes, over the default minimum
  const T0 = Date.parse("2026-01-01T12:00:00Z");
  const run = (rules: unknown[], lines: [number, string, string?][]) => {
    const c = compiled(rules);
    let previous: import("../../src/lib/bridgeRules").LastRelayed | undefined;
    return lines.map(([at, text, sender = "Bot"]) => {
      const r = applyBridgeRules(
        c,
        "irc.alder.example",
        "#general",
        sender,
        text,
        {
          previous,
          time: T0 + at,
        },
      );
      if (r?.kind === "bot")
        previous = {
          nick: r.nick,
          via: r.via,
          time: T0 + at,
          filled: r.filled === true,
        };
      return r?.kind === "bot" ? `${r.nick}${r.continued ? "+" : ""}` : null;
    });
  };

  it("accepts true or a positive line length, and skips any other value", () => {
    const parsed = parseBridgeRules(
      file([
        SPLIT,
        { ...ALDER, continues: 230 },
        { ...ALDER, continues: "yes" },
        { ...ALDER, continues: 0 },
        { ...ALDER, continues: 600 },
        { ...LANTERN, continues: true },
      ]),
    );
    expect(parsed.rules.map((r) => r.continues)).toEqual([
      true,
      230,
      undefined,
    ]);
    expect(parsed.skipped).toBe(3);
  });

  it("files the nameless rest of a long post under its person", () => {
    expect(
      run(
        [SPLIT],
        [
          [0, LONG],
          [40, "and the rest of it"],
        ],
      ),
    ).toEqual(["mara", "mara+"]);
  });

  it("leaves the bot's own line after a short relayed line to the bot", () => {
    expect(
      run(
        [SPLIT],
        [
          [0, "[mara] hi"],
          [300, "Giveaway started"],
        ],
      ),
    ).toEqual(["mara", null]);
  });

  it("leaves a nameless line more than a second after the post to the bot", () => {
    expect(
      run(
        [SPLIT],
        [
          [0, LONG],
          [1001, "later"],
        ],
      ),
    ).toEqual(["mara", null]);
    expect(
      run(
        [SPLIT],
        [
          [0, LONG],
          [1000, "just in time"],
        ],
      ),
    ).toEqual(["mara", "mara+"]);
  });

  it("goes on into a third part only when the second filled its line too", () => {
    const longRest = "more ".repeat(45);
    expect(
      run(
        [SPLIT],
        [
          [0, LONG],
          [20, longRest],
          [40, "end"],
        ],
      ),
    ).toEqual(["mara", "mara+", "mara+"]);
    expect(
      run(
        [SPLIT],
        [
          [0, LONG],
          [20, "short"],
          [40, "bot line"],
        ],
      ),
    ).toEqual(["mara", "mara+", null]);
  });

  it("uses the rule's own line length", () => {
    expect(
      run(
        [{ ...ALDER, continues: 300 }],
        [
          [0, LONG],
          [20, "rest"],
        ],
      ),
    ).toEqual(["mara", null]);
    expect(
      run(
        [{ ...ALDER, continues: 100 }],
        [
          [0, LONG],
          [20, "rest"],
        ],
      ),
    ).toEqual(["mara", "mara+"]);
  });

  it("does nothing for a rule without the flag or for another bot", () => {
    expect(
      run(
        [ALDER],
        [
          [0, LONG],
          [20, "rest"],
        ],
      ),
    ).toEqual(["mara", null]);
    expect(
      run(
        [SPLIT, { ...ALDER, bot: "Other" }],
        [
          [0, LONG],
          [20, "rest", "Other"],
        ],
      ),
    ).toEqual(["mara", null]);
  });

  it("puts a line of a post that came after the next post's first line under that next person", () => {
    // Two long posts interleaved: the bridge's order is all we have.
    const erin = `[erin] ${"text ".repeat(45)}`;
    expect(
      run(
        [SPLIT],
        [
          [0, LONG],
          [10, erin],
          [20, "rest of mara"],
        ],
      ),
    ).toEqual(["mara", "erin", "erin+"]);
  });
});
