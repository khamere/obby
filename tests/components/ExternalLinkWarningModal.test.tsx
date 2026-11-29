import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ExternalLinkWarningModal from "../../src/components/ui/ExternalLinkWarningModal";

// A click on a real link is never popup-blocked, unlike window.open from a
// handler, so on the web the confirm control is an anchor.
describe("ExternalLinkWarningModal", () => {
  it("opens the link through a real anchor and reports the confirm", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const onConfirm = vi.fn();
    render(
      <ExternalLinkWarningModal
        isOpen
        url="https://example.com/page"
        onConfirm={onConfirm}
        onCancel={() => {}}
      />,
    );
    const link = screen.getByRole("link", { name: /open link/i });
    expect(link.getAttribute("href")).toBe("https://example.com/page");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    fireEvent.click(link);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it("never turns a non-web URL into a link", () => {
    const onConfirm = vi.fn();
    render(
      <ExternalLinkWarningModal
        isOpen
        url="javascript:alert(1)"
        onConfirm={onConfirm}
        onCancel={() => {}}
      />,
    );
    expect(screen.queryByRole("link", { name: /open link/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /open link/i }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

// The dialog is where the reader decides, so it shows the destination the
// browser will open, with the site on a line of its own.
describe("ExternalLinkWarningModal destination", () => {
  const show = (url: string) =>
    render(
      <ExternalLinkWarningModal
        isOpen
        url={url}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
  const siteLine = () => screen.getByTestId("link-warning-site");
  const shownUrl = () => screen.getByTestId("link-warning-url");

  it("names the real site of a long address and hides none of it", () => {
    const url = `https://accounts.example.com.${"a".repeat(90)}.evil.test/login`;
    show(url);
    expect(siteLine().textContent).toBe(
      `accounts.example.com.${"a".repeat(90)}.evil.test`,
    );
    expect(shownUrl().textContent).toBe(url);
  });

  it("shows a look-alike site as the browser reads it and flags it", () => {
    show("https://\u0430pple.com/login");
    expect(siteLine().textContent).toBe("xn--pple-43d.com");
    expect(shownUrl().textContent).toBe("https://xn--pple-43d.com/login");
    expect(screen.getByText(/other alphabets/)).toBeInTheDocument();
  });

  it("names the site after a user name and flags the user name", () => {
    show("http://example.com@evil.test/path");
    expect(siteLine().textContent).toBe("evil.test");
    expect(screen.getByText(/before “@”/)).toBeInTheDocument();
  });

  it("shows bidi controls in the address as escapes", () => {
    show("https://example.com/\u202Egnp.exe");
    expect(shownUrl().textContent).toBe("https://example.com/%E2%80%AEgnp.exe");
  });

  it("raises no flag for an ordinary link", () => {
    show("https://example.com/page");
    expect(siteLine().textContent).toBe("example.com");
    expect(screen.queryByText(/other alphabets/)).toBeNull();
    expect(screen.queryByText(/before “@”/)).toBeNull();
  });
});
