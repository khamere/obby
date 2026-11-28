import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useAutoFocusTyping } from "../../src/hooks/useAutoFocusTyping";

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
