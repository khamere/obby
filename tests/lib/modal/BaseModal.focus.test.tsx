import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import BottomSheet from "../../../src/components/mobile/BottomSheet";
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

function FieldDialog({ mounted }: { mounted: boolean }) {
  return (
    <>
      <button type="button">opener</button>
      {mounted && (
        <BaseModal isOpen onClose={() => {}} title="Topic">
          <textarea autoFocus />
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

  it("returns focus to the opener of a dialog whose field takes focus on open", () => {
    const view = render(<FieldDialog mounted={false} />);
    const opener = view.getByText("opener");
    opener.focus();
    view.rerender(<FieldDialog mounted />);
    expect(document.activeElement).toBe(view.getByRole("textbox"));
    view.rerender(<FieldDialog mounted={false} />);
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

function Nested({ inner }: { inner: boolean }) {
  return (
    <BaseModal isOpen onClose={() => {}} title="Outer">
      <button type="button">outer action</button>
      <BaseModal
        isOpen={inner}
        onClose={() => {}}
        title="Inner"
        showCloseButton={false}
      >
        <button type="button">inner first</button>
        <button type="button">inner last</button>
      </BaseModal>
    </BaseModal>
  );
}

function Sheet({ warning }: { warning: boolean }) {
  return (
    <>
      <BottomSheet isOpen onClose={() => {}}>
        <button type="button">sheet action</button>
      </BottomSheet>
      <BaseModal isOpen={warning} onClose={() => {}} title="Warning">
        <button type="button">Continue</button>
      </BaseModal>
    </>
  );
}

describe("BaseModal Tab trap", () => {
  // jsdom lays nothing out, so we give every element a parent for the
  // visibility filter that picks the focusable controls.
  const offsetParent = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "offsetParent",
  );
  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, "offsetParent", {
      configurable: true,
      get() {
        return this.parentNode;
      },
    });
  });
  afterAll(() => {
    if (offsetParent)
      Object.defineProperty(
        HTMLElement.prototype,
        "offsetParent",
        offsetParent,
      );
  });

  const tab = (shiftKey = false) =>
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Tab",
      shiftKey,
    });

  it("wraps Tab and Shift+Tab inside the dialog", () => {
    const view = render(
      <BaseModal isOpen onClose={() => {}} title="Topic">
        <textarea />
        <button type="button">Save</button>
      </BaseModal>,
    );
    const close = view.getByRole("button", { name: "Close" });
    const save = view.getByText("Save");
    save.focus();
    tab();
    expect(document.activeElement).toBe(close);
    tab(true);
    expect(document.activeElement).toBe(save);
  });

  it("pulls focus back in from the page behind", () => {
    const view = render(
      <>
        <button type="button">behind</button>
        <BaseModal isOpen onClose={() => {}} title="Topic">
          <textarea />
        </BaseModal>
      </>,
    );
    view.getByText("behind").focus();
    tab();
    expect(document.activeElement).toBe(
      view.getByRole("button", { name: "Close" }),
    );
  });

  it("keeps Tab inside a dialog opened over a bottom sheet", () => {
    const root = document.createElement("div");
    root.id = "root";
    document.body.appendChild(root);
    const view = render(<Sheet warning={false} />);
    view.rerender(<Sheet warning />);
    view.getByText("Continue").focus();
    tab();
    expect(document.activeElement).toBe(
      view.getByRole("button", { name: "Close" }),
    );
  });

  it("leaves a nested dialog's Tab to the nested dialog", () => {
    const view = render(<Nested inner={false} />);
    view.rerender(<Nested inner />);
    const first = view.getByText("inner first");
    first.focus();
    tab();
    expect(document.activeElement).toBe(first);
    view.getByText("inner last").focus();
    tab();
    expect(document.activeElement).toBe(first);
  });
});
