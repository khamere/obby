import { describe, expect, it } from "vitest";
import {
  getSettingsSections,
  normalizeSettingsSection,
} from "../../../src/components/pages/pageSections";

describe("settings sections", () => {
  it("lists the sections in order", () => {
    expect(getSettingsSections().map((s) => s.id)).toEqual([
      "profile",
      "notifications",
      "general",
      "appearance",
      "chat",
      "input",
      "bridges",
      "media",
      "calls",
      "account",
      "invitations",
      "privacy",
      "data",
    ]);
  });

  it("sends the old preferences section to general", () => {
    expect(normalizeSettingsSection("preferences")).toBe("general");
    expect(normalizeSettingsSection("data")).toBe("data");
    expect(normalizeSettingsSection("nope")).toBe("profile");
    expect(normalizeSettingsSection(undefined)).toBe("profile");
  });

  it("lets a search for preferences find General", () => {
    const general = getSettingsSections().find((s) => s.id === "general");
    expect(general?.keywords).toContain("preferences");
  });
});
