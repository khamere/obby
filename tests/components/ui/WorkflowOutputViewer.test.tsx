import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import WorkflowOutputViewer from "../../../src/components/ui/WorkflowOutputViewer";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("WorkflowOutputViewer", () => {
  // jsdom lays nothing out, so we give every element a parent for the
  // visibility filter that picks the dialog's Tab stops.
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

  it("keeps the output panel in the dialog's Tab cycle", () => {
    const view = render(
      <WorkflowOutputViewer
        isOpen
        onClose={() => {}}
        title="search step"
        content={{ kind: "text", text: "line\n".repeat(200), looksCut: false }}
      />,
    );
    const panel = view.getByRole("region", { name: "search step" });
    const close = view.getByRole("button", { name: "Close" });
    const tab = (shiftKey: boolean) =>
      fireEvent.keyDown(document.activeElement ?? document.body, {
        key: "Tab",
        shiftKey,
      });
    close.focus();
    tab(true);
    expect(document.activeElement).toBe(panel);
    tab(false);
    expect(document.activeElement).toBe(close);
  });
});
