import { i18n } from "@lingui/core";
import { afterEach, describe, expect, it } from "vitest";
import { activateLocale } from "../../src/lib/activateLocale";

describe("activateLocale", () => {
  afterEach(() => {
    i18n.activate("en");
    document.documentElement.lang = "en";
  });

  it("sets the page language to the language we show", () => {
    activateLocale("de", {});
    expect(i18n.locale).toBe("de");
    expect(document.documentElement.lang).toBe("de");
  });

  it("keeps a regional language code as it is", () => {
    activateLocale("zh-TW", {});
    expect(document.documentElement.lang).toBe("zh-TW");
  });
});
