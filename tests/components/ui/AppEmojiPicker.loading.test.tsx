import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppEmojiPicker } from "../../../src/components/ui/AppEmojiPicker";

// We hold the picker's chunk download open, then fail it as a deploy that replaced the chunk would.
const chunk = vi.hoisted(() => {
  let fail: (error: Error) => void = () => {};
  const loaded = new Promise<never>((_, reject) => {
    fail = reject;
  });
  return { loaded, fail: (error: Error) => fail(error) };
});

vi.mock("../../../src/components/ui/AppEmojiPickerPanel", () => chunk.loaded);

describe("AppEmojiPicker while its chunk loads", () => {
  it("holds focus and the keys meant for the search, so the composer never gets them", () => {
    render(<textarea aria-label="composer" />);
    const composer = screen.getByLabelText("composer");
    composer.focus();

    render(<AppEmojiPicker onEmojiClick={() => {}} />);

    expect(document.activeElement).not.toBe(composer);
    const loading = screen.getByText("Loading…").closest("[tabindex]");
    expect(document.activeElement).toBe(loading);

    const strayTyping = vi.fn();
    document.addEventListener("keydown", strayTyping);
    fireEvent.keyDown(loading as Element, { key: "g" });
    fireEvent.keyDown(loading as Element, { key: "Escape" });
    document.removeEventListener("keydown", strayTyping);
    expect(strayTyping.mock.calls.map(([e]) => e.key)).toEqual(["Escape"]);
  });

  it("shows a failed download inside the picker and leaves the page drawn", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <div>
        <textarea aria-label="composer2" />
        <AppEmojiPicker onEmojiClick={() => {}} />
      </div>,
    );

    await act(async () => {
      chunk.fail(new TypeError("Failed to fetch dynamically imported module"));
    });

    expect(
      await screen.findByText(
        "Could not load the emoji picker. Reload Obby to try again.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("composer2")).toBeInTheDocument();
    vi.restoreAllMocks();
  });
});
