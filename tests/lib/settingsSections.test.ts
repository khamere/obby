import { describe, expect, it } from "vitest";
import "../../src/lib/settings/definitions/allSettings";
import settingsRegistry from "../../src/lib/settings/registry";

const p = (name: string) => `preferences.${name}`;
const rows: [string, string, string | undefined][] = [
  [p("language"), "general", undefined],
  [p("checkForReleases"), "general", "Updates"],
  [p("checkNow"), "general", "Updates"],
  ...[
    "customTheme",
    "themeLink",
    "nickPalette",
    "chatBackground",
    "chatBackgroundOpacity",
    "theme",
    "accentColor",
    "fontFamily",
    "fontFamilyCustom",
    "chatFontFamily",
    "chatFontFamilyCustom",
    "fontSize",
    "lineSpacing",
    "messageDensity",
  ].map((n): [string, string, string | undefined] => [
    p(n),
    "appearance",
    undefined,
  ]),
  [p("customCss"), "appearance", "Custom CSS"],
  ...[
    "markdown",
    "coloredNicknames",
    "formatTopics",
    "showMotd",
    "showServerReplies",
  ].map((n): [string, string, string | undefined] => [p(n), "chat", undefined]),
  ...[
    "showEvents",
    "showNickChanges",
    "showJoinsParts",
    "showQuits",
    "showKicks",
    "showModeChanges",
    "collapseEvents",
  ].map((n): [string, string, string | undefined] => [p(n), "chat", "Events"]),
  ...[
    "sendTyping",
    "multilineInput",
    "multilineShiftEnter",
    "autoFallback",
    "nameInReplies",
  ].map((n): [string, string, string | undefined] => [
    p(n),
    "input",
    undefined,
  ]),
  [p("bridgedUsers"), "bridges", undefined],
  [p("bridgeRules"), "bridges", undefined],
  [p("userFilehost"), "media", "File uploads"],
  [p("stripImageMetadata"), "media", "File uploads"],
  [p("ignoreList"), "privacy", "Ignore list"],
  [p("keepHistory"), "data", "History"],
  [p("historyLimitMb"), "data", "History"],
  [p("historyUsage"), "data", "History"],
  [p("backup"), "data", "Backup"],
];

describe("settings sections", () => {
  it.each(rows)("places %s in %s / %s", (id, category, subcategory) => {
    const setting = settingsRegistry.get(id);
    expect(setting?.category).toBe(category);
    expect(setting?.subcategory).toBe(subcategory);
  });

  it("leaves no setting in the retired preferences section", () => {
    // @ts-expect-error "preferences" is no longer a SettingCategory
    expect(settingsRegistry.getByCategory("preferences")).toHaveLength(0);
  });
});
