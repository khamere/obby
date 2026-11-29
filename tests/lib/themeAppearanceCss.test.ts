import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// Resolves declarations from src/index.css the way the cascade would for an
// element built in jsdom, so a test can ask what a theme actually gets.
const CSS = readFileSync(
  join(__dirname, "../../src/index.css"),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

interface Rule {
  selector: string;
  specificity: number;
  order: number;
  decls: Record<string, string>;
}

function specificity(selector: string): number {
  const s = selector.replace(/::[\w-]+/g, "");
  const ids = (s.match(/#[\w-]+/g) ?? []).length;
  const classes = (s.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) ?? []).length;
  const types = (
    s.replace(/\[[^\]]*\]/g, "").match(/(^|[\s>+~(])[a-zA-Z][\w-]*/g) ?? []
  ).length;
  return ids * 10000 + classes * 100 + types;
}

const RULES: Rule[] = [];
for (const m of CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  const decls: Record<string, string> = {};
  for (const d of m[2].split(";")) {
    const at = d.indexOf(":");
    if (at > 0) decls[d.slice(0, at).trim()] = d.slice(at + 1).trim();
  }
  for (const selector of m[1].split(",").map((x) => x.trim())) {
    if (!selector || selector.startsWith("@")) continue;
    RULES.push({
      selector,
      specificity: specificity(selector),
      order: RULES.length,
      decls,
    });
  }
}

function resolve(el: Element, prop: string): string | undefined {
  let best: Rule | undefined;
  for (const rule of RULES) {
    if (!(prop in rule.decls)) continue;
    let hit = false;
    try {
      hit = el.matches(rule.selector);
    } catch {
      continue;
    }
    if (
      hit &&
      (!best ||
        rule.specificity > best.specificity ||
        (rule.specificity === best.specificity && rule.order > best.order))
    ) {
      best = rule;
    }
  }
  return best?.decls[prop];
}

type Rgba = [number, number, number, number];

function parseColor(value: string): Rgba {
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = Number.parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const nums = value.match(/[\d.]+/g)?.map(Number) ?? [];
  if (!/^rgba?\(/.test(value) || nums.length < 3) {
    throw new Error(`unknown colour ${value}`);
  }
  return [nums[0], nums[1], nums[2], nums[3] ?? 1];
}

function over(top: Rgba, under: Rgba): Rgba {
  const a = top[3];
  return [0, 1, 2]
    .map((i) => top[i] * a + under[i] * (1 - a))
    .concat(1) as Rgba;
}

function luminance([r, g, b]: Rgba): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const THEMES_DIR = join(__dirname, "../../src/themes");
const THEMES = readdirSync(THEMES_DIR).map(
  (f) =>
    JSON.parse(readFileSync(join(THEMES_DIR, f), "utf8")) as {
      id: string;
      appearance: "light" | "dark";
      colors: Record<string, string>;
    },
);
const LIGHT = THEMES.filter((t) => t.appearance === "light");

// The app keeps body.dark on whatever the theme, so the rules have to hold with it.
function page(appearance: "light" | "dark", html: string): HTMLElement {
  document.documentElement.setAttribute("data-appearance", appearance);
  document.body.className = "dark";
  document.body.innerHTML = html;
  return document.body;
}

afterEach(() => {
  document.documentElement.removeAttribute("data-appearance");
  document.body.className = "";
  document.body.innerHTML = "";
});

describe("index.css under the theme's appearance", () => {
  it("has light themes", () => {
    expect(LIGHT.map((t) => t.id).sort()).toEqual([
      "catppuccin-latte",
      "obby-light",
      "solarized-light",
    ]);
  });

  it.each(LIGHT)("keeps mention pills readable on $id", (theme) => {
    const body = page(
      "light",
      '<span class="obby-mention-self">me</span><span class="addressed-name">me</span>',
    );
    const ground = parseColor(theme.colors["bg-base"]);
    for (const pill of body.querySelectorAll("span")) {
      const text = parseColor(resolve(pill, "color") as string);
      const bg = over(
        parseColor(resolve(pill, "background-color") as string),
        ground,
      );
      expect(contrast(text, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(LIGHT)("keeps inline code readable on $id", (theme) => {
    const body = page(
      "light",
      '<div class="markdown-content"><code>x</code></div>',
    );
    const code = body.querySelector("code") as Element;
    const bg = over(
      parseColor(resolve(code, "background-color") as string),
      parseColor(theme.colors["bg-base"]),
    );
    // Solarized Light's own text sits at 5:1 on its page, so a chip a shade
    // darker than the page cannot reach 4.5:1 with that text.
    expect(contrast(parseColor(theme.colors.fg), bg)).toBeGreaterThanOrEqual(4);
  });

  it("keeps the dark inline code ground on dark themes", () => {
    const body = page(
      "dark",
      '<div class="markdown-content"><code>x</code><pre><code>y</code></pre></div>',
    );
    const [inline, block] = body.querySelectorAll("code");
    expect(resolve(inline, "background-color")).toBe("rgb(31 41 55)");
    expect(resolve(block, "background-color")).toBe("rgb(31 41 55)");
  });

  it("lets a custom stylesheet loaded later set the dark inline code ground", () => {
    const selector = ".dark .markdown-content code";
    RULES.push({
      selector,
      specificity: specificity(selector),
      order: RULES.length,
      decls: { "background-color": "rgb(1 2 3)" },
    });
    try {
      const body = page(
        "dark",
        '<div class="markdown-content"><code>x</code></div>',
      );
      const code = body.querySelector("code") as Element;
      expect(resolve(code, "background-color")).toBe("rgb(1 2 3)");
    } finally {
      RULES.pop();
    }
  });

  it.each(["light", "dark"] as const)(
    "gives native controls the %s colour scheme",
    (appearance) => {
      page(appearance, "");
      expect(resolve(document.documentElement, "color-scheme")).toBe(
        appearance,
      );
    },
  );
});
