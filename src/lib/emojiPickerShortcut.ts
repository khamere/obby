import { isMac } from "./platformUtils";

type ShortcutKeyEvent = Pick<
  KeyboardEvent,
  "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
>;

// Ctrl+E on Windows and Linux, ⌘E on macOS, where Ctrl+E moves to the end of the line.
export function isEmojiPickerShortcut(
  e: ShortcutKeyEvent,
  mac: boolean = isMac,
): boolean {
  if (e.altKey || e.shiftKey) return false;
  const modifier = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!modifier) return false;
  const k = e.key.toLowerCase();
  if (k === "e") return true;
  // Layouts such as Cyrillic or Greek type no "e", so we also take the physical E key there.
  return e.code === "KeyE" && k.length === 1 && k > "\u007f";
}

export function emojiPickerShortcutLabel(mac: boolean = isMac): string {
  return mac ? "⌘E" : "Ctrl+E";
}
