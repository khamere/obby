import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const LOCALES_DIR = join(__dirname, "../../src/locales");

const localeNames = () =>
  readdirSync(LOCALES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

const translationOf = (locale: string, msgid: string) => {
  const lines = readFileSync(
    join(LOCALES_DIR, locale, "messages.po"),
    "utf8",
  ).split("\n");
  return lines[lines.indexOf(`msgid "${msgid}"`) + 1];
};

// ICU MessageFormat reads an apostrophe before a brace as the start of quoted
// text, so `'{nick}'` renders the literal "{nick}" instead of the value.
describe("locale catalogs", () => {
  it("never puts an ASCII apostrophe right before a brace", () => {
    const locales = readdirSync(LOCALES_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    const offenders = locales.flatMap((locale) =>
      readFileSync(join(LOCALES_DIR, locale, "messages.po"), "utf8")
        .split("\n")
        .filter((line) => /^msg(id|str) /.test(line) && /'[{}]/.test(line))
        .map((line) => `${locale}: ${line}`),
    );
    expect(offenders).toEqual([]);
  });

  // A macro nested in a plural's forms becomes a placeholder whose comment
  // holds the whole source file, in every catalog.
  it("quotes no source code in a translator comment", () => {
    const offenders = localeNames().flatMap((locale) =>
      readFileSync(join(LOCALES_DIR, locale, "messages.po"), "utf8")
        .split("\n")
        .filter(
          (line) => line.startsWith("#.") && /\bimport\b.*\bfrom "/.test(line),
        )
        .map((line) => `${locale}: ${line.slice(0, 80)}`),
    );
    expect(offenders).toEqual([]);
  });

  // The settings page shows both words at once, as its title and as a section.
  it("translates Settings and Preferences to different words", () => {
    const same = localeNames().filter(
      (locale) =>
        locale !== "en" &&
        translationOf(locale, "Settings") ===
          translationOf(locale, "Preferences"),
    );
    expect(same).toEqual([]);
  });
});
