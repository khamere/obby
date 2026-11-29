import { i18n, type Messages } from "@lingui/core";

// Screen readers and the browser's hyphenation and spell check read the page
// language from <html lang>, so it follows the language we show.
export function activateLocale(
  locale: string,
  messages: Messages,
  root: HTMLElement = document.documentElement,
): void {
  i18n.load(locale, messages);
  i18n.activate(locale);
  root.lang = locale;
}
