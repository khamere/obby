import { afterEach, describe, expect, it } from "vitest";
import { insertText } from "../../src/hooks/useAutoFocusTyping";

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

afterEach(() => {
  document.body.innerHTML = "";
});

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
