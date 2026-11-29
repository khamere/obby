import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExternalLinkGuard } from "../../../src/components/ui/ExternalLinkGuard";

const openExternalUrl = vi.fn();
vi.mock("../../../src/lib/openUrl", () => ({
  openExternalUrl: (url: string) => openExternalUrl(url),
}));

afterEach(() => openExternalUrl.mockReset());

const link = (inWrapper: boolean) => (
  <div data-link-wrapper={inWrapper ? "" : undefined}>
    <a
      href="https://shop.example.com"
      target="_blank"
      rel="noreferrer"
      className="external-link-security"
    >
      shop.example.com
    </a>
  </div>
);

describe("ExternalLinkGuard", () => {
  it("asks before opening a chat link that no wrapper handles", () => {
    render(
      <>
        <ExternalLinkGuard />
        {link(false)}
      </>,
    );
    const clicked = fireEvent.click(screen.getByText("shop.example.com"));

    expect(clicked).toBe(false);
    expect(screen.getByText("https://shop.example.com/")).toBeTruthy();
    expect(openExternalUrl).not.toHaveBeenCalled();
  });

  it("asks before opening a chat link with a middle click", () => {
    render(
      <>
        <ExternalLinkGuard />
        {link(false)}
      </>,
    );
    const click = new MouseEvent("auxclick", {
      bubbles: true,
      cancelable: true,
      button: 1,
    });
    fireEvent(screen.getByText("shop.example.com"), click);

    expect(click.defaultPrevented).toBe(true);
    expect(screen.getByText("https://shop.example.com/")).toBeTruthy();
    expect(openExternalUrl).not.toHaveBeenCalled();
  });

  it("reveals a bidi control in the warning and opens the exact URL", () => {
    const url = "http://host/files/\u{202e}gpj.exe";
    render(
      <>
        <ExternalLinkGuard />
        <a href={url} className="external-link-security">
          spoof
        </a>
      </>,
    );
    fireEvent.click(screen.getByText("spoof"));

    const shown = screen.getByText(/gpj\.exe/).textContent ?? "";
    expect(shown).toBe("http://host/files/%E2%80%AEgpj.exe");
    expect(shown).not.toMatch(/[\u{202a}-\u{202e}]/u);

    const open = screen.getByText("Open Link").closest("a");
    expect(open?.getAttribute("href")).toBe(new URL(url).href);
    expect(open?.getAttribute("href")).not.toMatch(/[\u{202a}-\u{202e}]/u);

    fireEvent.click(screen.getByText("Open Link"));
    expect(screen.queryByText("Open Link")).toBeNull();
  });

  it("leaves links inside a link wrapper to the wrapper", () => {
    render(
      <>
        <ExternalLinkGuard />
        {link(true)}
      </>,
    );
    fireEvent.click(screen.getByText("shop.example.com"));

    expect(screen.queryByText("https://shop.example.com/")).toBeNull();
  });
});
