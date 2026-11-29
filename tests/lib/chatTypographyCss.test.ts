import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionMessage } from "../../src/components/message/ActionMessage";
import { EventMessage } from "../../src/components/message/EventMessage";
import type { MessageType } from "../../src/types";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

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

function declared(el: Element, prop: string): string | undefined {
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

// font-family and line-height are inherited, so the nearest ancestor that
// declares one decides what a row gets.
function inherited(el: Element, prop: string): string | undefined {
  for (let at: Element | null = el; at; at = at.parentElement) {
    const value = declared(at, prop);
    if (value !== undefined) return value;
  }
  return undefined;
}

const base = {
  timestamp: new Date(2026, 10, 27, 22, 27),
  channelId: "c1",
  serverId: "s1",
  reactions: [],
  replyMessage: null,
  mentioned: [],
  tags: {},
  userId: "alice",
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("the chat font", () => {
  it("reaches action and event rows in the message list", () => {
    const action = {
      ...base,
      id: "m-act",
      type: "message",
      content: "\u0001ACTION waves\u0001",
    } as unknown as MessageType;
    const join = {
      ...base,
      id: "m-join",
      type: "join",
      content: "joined",
    } as unknown as MessageType;
    const area = document.createElement("div");
    area.className = "obby-chat-area";
    document.body.appendChild(area);
    render(
      createElement(
        "div",
        null,
        createElement(ActionMessage, {
          message: action,
          showDate: false,
          onUsernameContextMenu: () => {},
          setReplyTo: () => {},
          onReactClick: () => {},
          onReactionUnreact: () => {},
          onDirectReaction: () => {},
        }),
        createElement(EventMessage, {
          message: join,
          showDate: false,
          onUsernameContextMenu: () => {},
        }),
      ),
      { container: area },
    );
    const actionRow = area.querySelector('[data-message-id="m-act"]');
    const eventText = [...area.querySelectorAll("span")].find((s) =>
      s.textContent?.includes("joined"),
    );
    expect(actionRow).not.toBeNull();
    expect(eventText).toBeDefined();
    for (const el of [actionRow as Element, eventText as Element]) {
      expect(inherited(el, "font-family")).toBe("var(--obby-font-chat)");
      expect(inherited(el, "line-height")).toBe("var(--obby-line-height)");
    }
  });

  it("sets the line spacing on wrapped event text over Tailwind's text-sm", () => {
    // Tailwind's generated .text-sm rule also sets a line height; we model it
    // as the last rule so only a more specific rule can win.
    RULES.push({
      selector: ".text-sm",
      specificity: specificity(".text-sm"),
      order: RULES.length,
      decls: { "font-size": "0.875rem", "line-height": "1.25rem" },
    });
    try {
      document.body.innerHTML =
        '<div class="obby-chat-area"><span id="ev" class="text-sm italic">left</span><span id="own" class="text-sm leading-snug">chip</span></div><nav><span id="ui" class="text-sm">menu</span></nav>';
      const el = (id: string) => document.getElementById(id) as Element;
      expect(declared(el("ev"), "line-height")).toBe("var(--obby-line-height)");
      expect(declared(el("own"), "line-height")).toBe("1.25rem");
      expect(declared(el("ui"), "line-height")).toBe("1.25rem");
    } finally {
      RULES.pop();
    }
  });

  it("stays out of the rest of the app", () => {
    document.body.innerHTML = '<nav><span id="x">#chan</span></nav>';
    expect(
      inherited(document.getElementById("x") as Element, "font-family"),
    ).toBe("var(--obby-font-ui)");
  });
});

// Evaluates a calc() of products and quotients in px, with the size setting
// written in for its variables and the browser's default 16px for 100%.
function px(value: string, fontSize: number): number {
  const expr = value
    .replace(/var\(--obby-font-size\)/g, `${fontSize}px`)
    .replace(/var\(--obby-font-scale\)/g, String(fontSize / 14))
    .replace(/100%/g, "16px")
    .replace(/^calc\((.*)\)$/, "$1");
  const [first = "", ...rest] = expr.match(/[\d.]+(?:px)?|[*/]/g) ?? [];
  let result = Number.parseFloat(first);
  for (let i = 0; i < rest.length; i += 2) {
    const n = Number.parseFloat(rest[i + 1] ?? "");
    result = rest[i] === "*" ? result * n : result / n;
  }
  return result;
}

describe("the font size setting", () => {
  it.each([12, 14, 16, 18])(
    "sizes rem text like the body text at %ipx",
    (size) => {
      const rem = declared(document.documentElement, "font-size");
      expect(rem).toBeDefined();
      // Tailwind's text-sm, used by event rows, is 0.875rem.
      expect(0.875 * px(rem as string, size)).toBeCloseTo(size, 5);
      expect(declared(document.body, "font-size")).toBe(
        "var(--obby-font-size)",
      );
    },
  );

  it("keeps the browser's own rem at the default size", () => {
    const rem = declared(document.documentElement, "font-size") as string;
    expect(rem).toContain("100%");
    expect(px(rem, 14)).toBeCloseTo(16, 5);
  });
});
