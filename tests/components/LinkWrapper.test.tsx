import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EnhancedLinkWrapper } from "../../src/components/ui/LinkWrapper";

describe("EnhancedLinkWrapper", () => {
  it("hands irc links to the irc handler", () => {
    const onIrcLinkClick = vi.fn();
    render(
      <EnhancedLinkWrapper onIrcLinkClick={onIrcLinkClick}>
        join ircs://irc.example.org/#lobby
      </EnhancedLinkWrapper>,
    );
    fireEvent.click(screen.getByText("ircs://irc.example.org/#lobby"));
    expect(onIrcLinkClick).toHaveBeenCalledWith(
      "ircs://irc.example.org/#lobby",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows web links compactly and opens them through the warning", () => {
    render(
      <EnhancedLinkWrapper>
        see https://www.example.org/docs/
      </EnhancedLinkWrapper>,
    );
    fireEvent.click(screen.getByText("example.org/docs"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

// Rendered Markdown is HTML from a message, so any anchor in it goes through
// the warning even when it lacks the class the renderer gives web links.
describe("EnhancedLinkWrapper with rendered Markdown", () => {
  it("opens the warning for an unclassed link instead of navigating", () => {
    render(
      <EnhancedLinkWrapper>
        <div
          className="markdown-content"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: fixed test markup
          dangerouslySetInnerHTML={{
            __html: '<p><a href="HTTPS://evil.example/x">notes</a></p>',
          }}
        />
      </EnhancedLinkWrapper>,
    );
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    fireEvent(screen.getByText("notes"), click);
    expect(click.defaultPrevented).toBe(true);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("EnhancedLinkWrapper with a middle click", () => {
  const auxclick = (button: number) =>
    new MouseEvent("auxclick", { bubbles: true, cancelable: true, button });

  it("opens the warning instead of a new tab", () => {
    render(
      <EnhancedLinkWrapper>
        <div
          className="markdown-content"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: fixed test markup
          dangerouslySetInnerHTML={{
            __html:
              '<p><a href="https://evil.example/x" class="external-link-security">notes</a></p>',
          }}
        />
      </EnhancedLinkWrapper>,
    );
    const click = auxclick(1);
    fireEvent(screen.getByText("notes"), click);
    expect(click.defaultPrevented).toBe(true);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("leaves a right click alone", () => {
    render(
      <EnhancedLinkWrapper>
        see https://www.example.org/docs/
      </EnhancedLinkWrapper>,
    );
    const click = auxclick(2);
    fireEvent(screen.getByText("example.org/docs"), click);
    expect(click.defaultPrevented).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
