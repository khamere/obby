import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = new DOMParser().parseFromString(
  readFileSync("index.html", "utf8"),
  "text/html",
);

const typeForExtension: Record<string, string> = {
  png: "image/png",
  svg: "image/svg+xml",
  ico: "image/x-icon",
};

describe("index.html", () => {
  it("names the page", () => {
    expect(page.title).toBe("Obby");
  });

  it("declares each icon with the type of the file it points to", () => {
    const icons = [...page.querySelectorAll('link[rel~="icon"]')];
    expect(icons.length).toBeGreaterThan(0);
    for (const icon of icons) {
      const extension = icon.getAttribute("href")?.split(".").pop() ?? "";
      expect(icon.getAttribute("type")).toBe(typeForExtension[extension]);
    }
  });
});
