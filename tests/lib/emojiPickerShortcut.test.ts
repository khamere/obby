import { describe, expect, it } from "vitest";
import {
  emojiPickerShortcutLabel,
  isEmojiPickerShortcut,
} from "../../src/lib/emojiPickerShortcut";

const key = (
  init: Partial<{
    key: string;
    code: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
  }>,
) => ({
  key: "e",
  code: "KeyE",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...init,
});

describe("isEmojiPickerShortcut on Windows and Linux", () => {
  it.each([
    ["Ctrl+e", key({ ctrlKey: true })],
    ["Ctrl+E with caps lock", key({ key: "E", ctrlKey: true })],
    ["Ctrl+physical E on a Cyrillic layout", key({ key: "у", ctrlKey: true })],
    ["Ctrl+e on Dvorak", key({ key: "e", code: "KeyD", ctrlKey: true })],
  ])("matches %s", (_name, e) => {
    expect(isEmojiPickerShortcut(e, false)).toBe(true);
  });

  it.each([
    ["plain e", key({})],
    ["Ctrl+Shift+E", key({ ctrlKey: true, shiftKey: true })],
    ["Ctrl+Alt+E (AltGr)", key({ ctrlKey: true, altKey: true })],
    ["Meta+E", key({ metaKey: true })],
    ["Ctrl+Meta+E", key({ ctrlKey: true, metaKey: true })],
    ["Ctrl+K", key({ key: "k", code: "KeyK", ctrlKey: true })],
    ["Ctrl+physical E on Dvorak", key({ key: ".", ctrlKey: true })],
    ["Ctrl+dead key on E", key({ key: "Dead", ctrlKey: true })],
  ])("ignores %s", (_name, e) => {
    expect(isEmojiPickerShortcut(e, false)).toBe(false);
  });
});

describe("isEmojiPickerShortcut on macOS", () => {
  it.each([
    ["⌘E", key({ metaKey: true })],
    ["⌘+physical E on a Cyrillic layout", key({ key: "у", metaKey: true })],
  ])("matches %s", (_name, e) => {
    expect(isEmojiPickerShortcut(e, true)).toBe(true);
  });

  it.each([
    ["Ctrl+E (end of line)", key({ ctrlKey: true })],
    ["⌘Ctrl+E", key({ metaKey: true, ctrlKey: true })],
    ["⌘Shift+E", key({ metaKey: true, shiftKey: true })],
    ["⌘Option+E", key({ metaKey: true, altKey: true })],
  ])("ignores %s", (_name, e) => {
    expect(isEmojiPickerShortcut(e, true)).toBe(false);
  });
});

describe("emojiPickerShortcutLabel", () => {
  it("names the key for each platform", () => {
    expect(emojiPickerShortcutLabel(false)).toBe("Ctrl+E");
    expect(emojiPickerShortcutLabel(true)).toBe("⌘E");
  });
});
