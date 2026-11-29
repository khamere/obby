import { i18n } from "@lingui/core";

const TIME: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };
const DATE: Intl.DateTimeFormatOptions = {
  month: "long",
  day: "numeric",
  year: "numeric",
};

// Every chat row shows a time, so we build each formatter once per language
// and share it across rows and renders.
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(kind: "time" | "date", locale: string): Intl.DateTimeFormat {
  const key = `${kind}|${locale}`;
  let format = formatters.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(
      locale || undefined,
      kind === "time" ? TIME : DATE,
    );
    formatters.set(key, format);
  }
  return format;
}

export function formatMessageTime(
  date: Date | number,
  locale: string = i18n.locale,
): string {
  return formatter("time", locale).format(date);
}

export function formatMessageDate(
  date: Date | number,
  locale: string = i18n.locale,
): string {
  return formatter("date", locale).format(date);
}
