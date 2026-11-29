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

  it("lets the reader zoom the page", () => {
    const viewport =
      page
        .querySelector('meta[name="viewport"]')
        ?.getAttribute("content")
        ?.toLowerCase()
        .replace(/\s/g, "") ?? "";
    expect(viewport).toContain("width=device-width");
    expect(viewport).not.toMatch(/user-scalable=(no|0)/);
    expect(viewport).not.toMatch(/maximum-scale=1(\.0*)?(,|$)/);
  });

  it("keeps fields at 16px or the larger chosen font size on iOS, so focusing one does not zoom the page", () => {
    const css = readFileSync("src/index.css", "utf8");
    const block = css.match(
      /@supports\s*\(-webkit-touch-callout:\s*none\)\s*\{([^{}]*)\{([^{}]*)\}/,
    );
    expect(block).not.toBeNull();
    const [, selectors = "", body = ""] = block ?? [];
    for (const field of ["input", "textarea", "select"]) {
      expect(selectors.split(",").map((s) => s.trim())).toContain(field);
    }
    expect(body).toMatch(/font-size:\s*max\(16px,\s*1em\)\s*!important/);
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
