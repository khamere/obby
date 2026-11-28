import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import MessageBottomSheet from "../../src/components/mobile/MessageBottomSheet";

const renderSheet = (onClose = vi.fn()) =>
  render(
    <MessageBottomSheet
      isOpen
      onClose={onClose}
      copyText="see you at 5"
      canReply={false}
      canReact={false}
      canDelete={false}
    />,
  );

// A long press opens this sheet for every message, so it is the only way to
// copy a short message on a touch screen.
describe("MessageBottomSheet copy", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("copies the message text and closes", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const onClose = vi.fn();
    renderSheet(onClose);

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(writeText).toHaveBeenCalledWith("see you at 5");
  });

  it("stays open and says so when the copy is refused", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: undefined });
    const onClose = vi.fn();
    renderSheet(onClose);

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));

    expect(
      await screen.findByRole("button", { name: "Copy failed, tap to retry" }),
    ).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps focus on the Copy row when the copy is refused", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: undefined });
    renderSheet();
    const copy = screen.getByRole("button", { name: "Copy" });
    copy.focus();

    fireEvent.click(copy);

    const retry = await screen.findByRole("button", {
      name: "Copy failed, tap to retry",
    });
    expect(retry).toBe(copy);
    expect(document.activeElement).toBe(retry);
  });
});
