import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import BaseModal from "../../../src/lib/modal/BaseModal";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function Page({ open, mounted }: { open: boolean; mounted: boolean }) {
  return (
    <>
      <button type="button">opener</button>
      {mounted && (
        <BaseModal isOpen={open} onClose={() => {}} title="Topic">
          <textarea />
        </BaseModal>
      )}
    </>
  );
}

function openFrom(mounted = true) {
  const view = render(<Page open={false} mounted={mounted} />);
  const opener = view.getByText("opener");
  opener.focus();
  view.rerender(<Page open mounted />);
  view.getByRole("textbox").focus();
  return { view, opener };
}

describe("BaseModal focus return", () => {
  it("returns focus to the opener when the dialog closes", () => {
    const { view, opener } = openFrom();
    view.rerender(<Page open={false} mounted />);
    expect(document.activeElement).toBe(opener);
  });

  it("returns focus to the opener when the dialog is unmounted while open", () => {
    const { view, opener } = openFrom(false);
    view.rerender(<Page open mounted={false} />);
    expect(document.activeElement).toBe(opener);
  });

  it("keeps focus where the caller moved it on close", () => {
    const { view } = openFrom(false);
    const composer = document.createElement("textarea");
    document.body.appendChild(composer);
    composer.focus();
    view.rerender(<Page open mounted={false} />);
    expect(document.activeElement).toBe(composer);
  });
});
