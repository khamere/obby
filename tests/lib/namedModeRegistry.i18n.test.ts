import { i18n, type MessageDescriptor } from "@lingui/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  NAMED_MODE_GROUP_LABELS,
  NAMED_MODE_GROUP_ORDER,
  NAMED_MODE_META,
} from "../../src/lib/namedModeRegistry";
import { messages as deMessages } from "../../src/locales/de/messages.mjs";
import { messages as enMessages } from "../../src/locales/en/messages.mjs";

const shown = Object.entries(NAMED_MODE_META).filter(
  ([, meta]) => !meta.hidden,
);

const inLocale = (locale: string, descriptor?: MessageDescriptor) => {
  i18n.activate(locale);
  return descriptor ? i18n._(descriptor) : undefined;
};

describe("named channel modes in the active language", () => {
  beforeEach(() => {
    i18n.load({ en: enMessages, de: deMessages });
  });
  afterEach(() => {
    i18n.activate("en");
  });

  it("translates the label and description of every mode the Advanced tab shows", () => {
    expect(shown.length).toBeGreaterThan(0);
    for (const [name, meta] of shown) {
      for (const text of [meta.label, meta.description]) {
        const english = inLocale("en", text);
        expect(english, name).toBeTruthy();
        expect(inLocale("de", text), name).not.toBe(english);
      }
    }
  });

  it("translates every group heading", () => {
    for (const group of NAMED_MODE_GROUP_ORDER) {
      const label = NAMED_MODE_GROUP_LABELS[group];
      expect(inLocale("de", label), group).not.toBe(inLocale("en", label));
    }
  });
});
