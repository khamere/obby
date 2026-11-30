import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  insertText,
  useAutoFocusTyping,
} from "../../src/hooks/useAutoFocusTyping";

let composer: HTMLTextAreaElement;

beforeEach(() => {
  composer = document.createElement("textarea");
  document.body.appendChild(composer);
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function focusNew(html: string): HTMLElement {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  document.body.appendChild(holder);
  const el = holder.firstElementChild as HTMLElement;
  el.focus();
  return el;
}

function press(key: string) {
  document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
}

describe("useAutoFocusTyping", () => {
  beforeEach(() => {
    renderHook(() => useAutoFocusTyping({ current: composer }, () => false));
  });

  it.each([
    ["a button", "<button>Mentions</button>"],
    ["a role=button element", "<div role='button' tabindex='0'>row</div>"],
    ["a menu item", "<div role='menuitem' tabindex='0'>item</div>"],
    ["a switch", "<div role='switch' tabindex='0'>switch</div>"],
  ])("leaves Space with %s so it can activate", (_name, html) => {
    const el = focusNew(html);
    press(" ");
    expect(document.activeElement).toBe(el);
  });

  it.each([
    ["a letter", "1"],
    ["Space", " "],
  ])("leaves %s with a focused select so it can pick an option", (_n, key) => {
    const el = focusNew(
      "<select><option value=''>Never</option><option value='1h'>1 hour</option></select>",
    );
    press(key);
    expect(document.activeElement).toBe(el);
  });

  it("still sends a letter typed on a button to the composer", () => {
    focusNew("<button>Mentions</button>");
    press("a");
    expect(document.activeElement).toBe(composer);
  });

  it("still sends Space on a link to the composer, since Enter activates a link", () => {
    focusNew("<a href='https://example.org'>example.org</a>");
    press(" ");
    expect(document.activeElement).toBe(composer);
  });

  it("still sends Space on a non-interactive element to the composer", () => {
    focusNew("<div tabindex='0'>message list</div>");
    press(" ");
    expect(document.activeElement).toBe(composer);
  });
});

const G = "\u{1F600}";

function field<T extends HTMLTextAreaElement | HTMLInputElement>(
  el: T,
  value: string,
  start: number,
  end = start,
): T {
  document.body.appendChild(el);
  el.value = value;
  el.setSelectionRange(start, end);
  return el;
}

describe("insertText", () => {
  it("inserts at the caret and puts the caret after the text", () => {
    const ta = field(document.createElement("textarea"), "hello world", 5);
    insertText(ta, G);
    expect(ta.value).toBe(`hello${G} world`);
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([7, 7]);
  });

  it("replaces the selection", () => {
    const ta = field(document.createElement("textarea"), "hello world", 6, 11);
    insertText(ta, ":party:");
    expect(ta.value).toBe("hello :party:");
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([13, 13]);
  });

  it("inserts on the caret's line in multi-line text", () => {
    const ta = field(
      document.createElement("textarea"),
      "line one\nline two",
      8,
    );
    insertText(ta, G);
    expect(ta.value).toBe(`line one${G}\nline two`);
    expect(ta.selectionStart).toBe(10);
  });

  it("fills an empty field", () => {
    const ta = field(document.createElement("textarea"), "", 0);
    insertText(ta, G);
    expect(ta.value).toBe(G);
    expect(ta.selectionStart).toBe(2);
  });

  it("uses the caret a blurred field kept and leaves focus alone", () => {
    const ta = field(document.createElement("textarea"), "abcd", 0);
    ta.focus();
    ta.setSelectionRange(2, 2);
    ta.blur();
    insertText(ta, "X");
    expect(ta.value).toBe("abXcd");
    expect(ta.selectionStart).toBe(3);
    expect(document.activeElement).not.toBe(ta);
  });

  it("has the caret after the text while the input event runs", () => {
    const ta = field(document.createElement("textarea"), "hello world", 5);
    const seen: number[] = [];
    document.body.addEventListener("input", () => {
      seen.push(ta.selectionStart);
    });
    insertText(ta, G);
    expect(seen).toEqual([7]);
  });

  it("inserts into a text input", () => {
    const input = document.createElement("input");
    input.type = "text";
    field(input, "ab", 1);
    insertText(input, "Z");
    expect(input.value).toBe("aZb");
    expect(input.selectionStart).toBe(2);
  });
});
