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

  // The page icon is also the server rail logo, so every cold start downloads it.
  it("points the page icon at a small image", () => {
    for (const icon of page.querySelectorAll('link[rel~="icon"]')) {
      const file = readFileSync(`public${icon.getAttribute("href")}`);
      expect(file.length).toBeLessThan(20_000);
      if (file.subarray(1, 4).toString() === "PNG") {
        expect(file.readUInt32BE(16)).toBeLessThanOrEqual(192);
      }
    }
  });
});
