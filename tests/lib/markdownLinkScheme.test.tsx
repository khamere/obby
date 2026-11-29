import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EnhancedLinkWrapper } from "../../src/components/ui/LinkWrapper";
import { processMarkdownInText } from "../../src/lib/ircUtils";

// Only links carrying the external-link-security class go through the
// warning, so rendered Markdown must never hold any other kind of anchor: a
// click on one would replace the app with the sender's page.
const renderMarkdown = (text: string, showExternalContent = false) =>
  render(
    <div>{processMarkdownInText(text, showExternalContent, true, "k")}</div>,
  ).container;

const unguardedLinks = (container: HTMLElement) =>
  container.querySelectorAll("a:not(.external-link-security)");

describe("markdown link schemes", () => {
  it.each([
    "[notes](HTTPS://attacker.example/phish)",
    "[notes](Https://attacker.example/phish)",
    "**b** HTTPS://Attacker.example/x",
  ])("guards a web link whatever the case of its scheme: %s", (text) => {
    const container = renderMarkdown(text);
    const link = container.querySelector("a");
    expect(link?.classList.contains("external-link-security")).toBe(true);
    expect(link?.getAttribute("href")).toMatch(/^https:\/\//);
  });

  it.each([
    "[x](//attacker.example/login)",
    "[x](/relative/path)",
    "[x](ftp://files.example/a)",
    "[x](javascript:alert(1))",
    "[x](data:text/html,hi)",
    "[x](vbscript:msgbox)",
    "[x](mailto:alice@example.com)",
  ])("shows a link to any other destination as its text: %s", (text) => {
    const container = renderMarkdown(text);
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("x");
  });

  it.each([false, true])(
    "shows an image from a non-web address as text (external content %s)",
    (showExternal) => {
      const container = renderMarkdown(
        "![pic](//attacker.example/i.png)",
        showExternal,
      );
      expect(container.querySelector("a")).toBeNull();
      expect(container.querySelector("img")).toBeNull();
      expect(container.textContent).toContain("pic");
    },
  );

  it.each([false, true])(
    "guards an image link with a capitalised scheme (external content %s)",
    (showExternal) => {
      const container = renderMarkdown(
        "![pic](HTTPS://img.example/i.png)",
        showExternal,
      );
      expect(container.querySelector("a")).not.toBeNull();
      expect(unguardedLinks(container)).toHaveLength(0);
    },
  );

  it("opens the warning instead of navigating", () => {
    render(
      <EnhancedLinkWrapper>
        {processMarkdownInText(
          "[notes](HTTPS://attacker.example/phish) **now**",
          false,
          true,
          "k",
        )}
      </EnhancedLinkWrapper>,
    );
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    fireEvent(screen.getByText("notes"), click);
    expect(click.defaultPrevented).toBe(true);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
