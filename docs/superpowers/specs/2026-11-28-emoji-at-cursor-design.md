# Emoji at the cursor, and a key that opens the picker

Status: implemented. The design below was written from the code and the bundled `emoji-picker-react` 4.22.3
sources before any change; one point changed during implementation and is marked in "Deviations". Paths are
repo-relative.

## What existed before

- `ChatArea.tsx` has two picker paths: `EmojiPickerModal` at 768px or narrower (`handleEmojiSelect`: append,
  close) and `EmojiPickerInline` otherwise (inline lambda: append, stays open). Both call
  `applyText(messageTextRef.current + emojiClickValue(e))`.
- `applyText` writes the value and records the draft. It skips what `handleInputChange` does: caret tracking,
  typing notice, `command.onInput`, history reset. So an emoji picked while a bot-command argument is filled in
  shows in the field but is missing from `invocation.values`, and from what is sent.
- The composer textarea is uncontrolled (`defaultValue=""`). `insertText` in `src/hooks/useAutoFocusTyping.ts`
  (module-private, used by the stray-paste path) writes at `selectionStart..selectionEnd` through the native
  setter and dispatches `input`, so `onChange` runs. It sets the caret after dispatching, so the change handler
  reads the caret at the end of the text.
- Custom emoji come through the same click handler (`emojiClickValue` returns `:shortcode:`). A GIF pick never
  touches the composer (`sendUrlMessage`).
- The smiley is hidden in the Tauri mobile apps and, on touch, while a bot command is filled in.
- `BaseModal`: on open it remembers the focused element and, for mouse/keyboard only, moves focus into the
  dialog's text field after 50 ms. On close it refocuses the remembered element, on touch too. Its Escape
  listener is on `document`, bubble phase. The Android back button closes dialogs by dispatching Escape on
  `document`.
- `EmojiPickerInline` closes on a `document` mousedown outside it and on a `document` Escape.
- `AppEmojiPicker` autofocuses the search by window width (wider than 768px), not by input device.
- Picker library: key listeners sit on its own elements. Enter in the search calls `preventDefault`, clicks the
  first result, then focuses that result in the next animation frame.
- A bot-command argument with a choice list takes Enter, Tab and the arrows in the `document` capture phase
  (`useSuggestionKeys`).
- Shortcuts are ad hoc listeners: Ctrl/Cmd+K (`App.tsx`), Ctrl+Shift+L (`AppLayout.tsx`), Ctrl+Tab (Tauri only),
  Cmd/Ctrl+Up/Down, Tab, Escape, arrows, Enter in the composer. `useKeyboardShortcuts` and `useCommandShortcut`
  are unused. Ctrl/Cmd+E is free. `src-tauri` defines no menu or accelerator.
- The app has no shortcut list (the `keybindings` settings category is empty). One text names a key: the Ctrl+K
  palette footer, built from an untranslated label (`"⌘K"` / `"Ctrl K"`). The smiley has
  `aria-label="Insert emoji"` and no `title`.

## Behaviour

1. **Insert at the caret.** A pick replaces the composer's selection, or lands at the caret, and the caret ends
   right after it. Unicode and `:shortcode:` custom emoji, both layouts.
2. **Caret memory: no new state.** A textarea keeps its selection while blurred, so the textarea is the memory.
   Any programmatic write of a different value (draft shown on chat switch or reload, recalled history,
   failed-upload caption, bot-command argument switch) puts the caret at the end, so those cases and a
   never-focused box append. Nothing is stored per chat or across reloads.
3. **The pick is an ordinary edit**: `insertText`, then `handleInputChange`. So:
   - the draft is recorded under the chat that owns the text, with the existing gate, debounce and pagehide
     flush;
   - input-history browsing ends;
   - a bot-command argument gets the emoji in its value;
   - a typing notice may go out under the existing rules (setting on, text not starting with `/`, no bot
     command, one per 3 s, none while lines wait);
   - the box re-measures its height.
4. **A pick closes the picker in both layouts.** After an Enter pick the library focuses its own emoji button,
   so a picker left open cannot hand focus back to the composer.
5. **Focus.**
   - Mouse/keyboard (`useIsTouchInput()` false): after a pick, and after Escape or the shortcut pressed in the
     composer or the picker, focus is in the composer with the caret where the edit left it.
   - Touch: no `focus()` call. `BaseModal` returns focus where it was before the sheet. The emoji is still
     inserted at the remembered caret.
   - Closers that do not come from the composer or picker (click outside, backdrop, Escape with focus
     elsewhere, Android back) only close.
   - Fallback: if a pick raises the on-screen keyboard on iOS, touch keeps appending
     (`applyText(messageTextRef.current + value)`).
6. **Shortcut: Ctrl+E on Windows/Linux, ⌘E on macOS.**
   - Exact modifiers: no Shift, no Alt (AltGr+E still types), on Mac only ⌘ (Ctrl+E stays "end of line").
   - Matched by character, or by the physical E key when the layout produces a non-ASCII character there
     (Cyrillic, Greek), since on such a layout Ctrl+E reports no "e".
   - With focus in the composer textarea it opens the picker when the smiley is offered and no argument choice
     list is showing. It is always consumed there, so the browser's search bar never takes focus.
   - With the picker open, pressed in the composer or inside the picker, it closes it.
   - Key repeat does nothing. Keys during IME composition are left alone.
   - In any other field, and with focus on no field, the key stays the browser's.
7. **Escape**, pressed in the composer or the picker while the picker is open, closes the picker and nothing
   else: reply, attachment tray and bot command stay. An open suggestion list still takes Escape first
   (document capture).
8. **Opening the picker** (button or key) also closes the suggestion list (`clearCompletion()`,
   `completion.stopCycling()`), so its capture handler does not eat Enter and arrows meant for the picker
   search.
9. **Where the key is shown:** a `title` on the composer's smiley, "Insert emoji (Ctrl+E)" or
   "Insert emoji (⌘E)", shown by `TitleTooltipLayer` (mouse only). Built from the existing translated
   "Insert emoji" plus the key label, so no catalog changes. No other place lists keys.
10. **GIFs unchanged.**

## Why Ctrl/⌘+E

- No app shortcut uses it. The picker library binds only arrows, Enter, Escape, Space and plain letters.
- In Chrome and Firefox on Windows/Linux it focuses the search or address bar, the same class as Ctrl+K, which
  the app already overrides. Safari's ⌘E is "use selection for find".
- Dropped: Ctrl+Shift+E (Firefox network panel, Edge sidebar search), Ctrl+. and Ctrl+; (GTK and IBus emoji
  choosers), Alt+E (menu accelerator, Mac dead key).

## Code changes

**`src/hooks/useAutoFocusTyping.ts`**

- Export `insertText`.
- Call `setSelectionRange(caret, caret)` before `dispatchEvent`, not after, so `handleInputChange` reads the
  caret after the inserted text. The stray-paste path gets the same correction.

**`src/lib/emojiPickerShortcut.ts`** (new, pure)

- `isEmojiPickerShortcut(e, mac = isMac)`: false with Alt or Shift; modifier
  `mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey`; true when the lower-cased key is `"e"`, or when
  `e.code === "KeyE"` and the key is a single non-ASCII character.
- `emojiPickerShortcutLabel(mac = isMac)`: "⌘E" or "Ctrl+E".

**`src/components/ui/InputToolbar.tsx`**

- Optional prop `emojiShortcut?: string`. The smiley gets `title` = translated "Insert emoji" +
  `` ` (${emojiShortcut})` `` when the prop is set, else none. `aria-label` unchanged. `MediaCommentsSidebar`
  passes nothing.

**`src/components/layout/ChatArea.tsx`**

- `canPickEmoji = !isNativeMobile && !(isTouch && invocation !== null)`.
- `closeEmojiPicker()`: close; when not touch, focus the composer. Used by a pick and by the key handler only.
- `openEmojiPicker()`: when not touch, focus the composer first (`BaseModal` refocuses the element active at
  open, so a mouse-opened narrow picker would otherwise hand focus back to the smiley); then open, close the
  colour picker and member dropdown, `clearCompletion()`, `completion.stopCycling()`.
- Smiley click: close when open, else open.
- `handleEmojiSelect`: `insertText` into the composer, then `closeEmojiPicker()`. Both pickers use it; their
  `onClose` props stay state-only.
- `handleEmojiPickerKeys`, as `onKeyDownCapture` on the composer wrapper:
  1. During IME composition: with the picker open and the key Escape, `stopPropagation()` only; return.
  2. Picker open: on Escape or the shortcut, `preventDefault()`, `stopPropagation()`, and `closeEmojiPicker()`
     unless `e.repeat`.
  3. Picker closed: on the shortcut with `e.target` the composer, `preventDefault()`, `stopPropagation()`, and
     `openEmojiPicker()` unless `e.repeat`, `!canPickEmoji` or `command.choices.length > 0`.
  - React routes keys from the popover and from the modal's portal through this wrapper, and the capture phase
    runs before the textarea's `handleKeyDown`, the library's listeners and the `document` Escape closers.
  - The target test keeps Ctrl+E in the GIF search field from opening the picker.

No change to `EmojiPickerInline`, `EmojiPickerModal`, `AppEmojiPicker`, `BaseModal`, the store, the IRC layer,
the locale catalogs or `src-tauri`.

## Deviations

- IME guard: the design returned early on any composing key. The wide popover's own `document` Escape listener
  then still closed the picker on an Escape that only cancels a composition. The handler now stops that Escape
  from propagating while the picker is open, without `preventDefault`, so the composition is still cancelled
  and the picker stays.

## Settings and storage

None. The key is fixed. No new stored value, ref or tracker.

## Edge cases

- **Servers, bouncers, second session:** nothing new reaches a server except the typing notice typing already
  sends. Drafts and the caret are local.
- **Encrypted and muted chats:** encryption applies at send; the draft gate decides disk storage exactly as for
  typed text.
- **Reload:** the draft returns with the emoji in place; the next pick appends until the caret is placed.
- **Two tabs:** drafts merge as designed; the caret is per tab.
- **Chat switched while the picker is open:** the pick goes into the chat now shown, at its end.
- **Enter pick from the search:** the library prevents the key's default, so no line break or send reaches the
  composer.
- **Touch with a hardware keyboard, narrow:** the key blurs the composer before it opens the sheet, because the
  sheet takes no focus and keys left in the composer would type and send behind it. The next typed key goes to the
  picker search as stray typing. Escape closes the sheet; the key closes it once focus is in the search.
- **Selection left in a blurred box** is replaced by a pick, as by a stray paste. The programmatic write clears
  the browser's undo stack, so the replaced text cannot be undone.
- **Focus on no field with the picker open:** Escape still closes it; the shortcut goes to the browser.
- **Reply navigation:** pressing Ctrl (or any key) in the composer ends reply navigation while keeping the
  reply, as before; after Ctrl+E and Escape the reply therefore stays until its close button or a new
  navigation.
- **Existing, not fixed:** a mouse-opened picker during an argument choice list (that list keeps Enter and
  arrows); a click on the smiley with the wide popover open closes it on mousedown and reopens it on click; the
  picker's open state survives the composer unmounting and a chat switch.

## Not verified

- The page-level `preventDefault` beating the browser's Ctrl/⌘+E in Safari and in the desktop webviews.
- `setSelectionRange` on a blurred textarea leaving focus and the on-screen keyboard alone on a real iOS device.
