import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const pickerLoads = vi.hoisted(() => ({ count: 0 }));

vi.mock("emoji-picker-react", () => {
  pickerLoads.count++;
  return {
    default: ({
      onEmojiClick,
      theme,
      emojiStyle,
    }: {
      onEmojiClick: (d: { emoji: string }) => void;
      theme: string;
      emojiStyle: string;
    }) => (
      <button
        type="button"
        data-testid="emoji-picker"
        data-theme-name={theme}
        data-emoji-style={emojiStyle}
        onClick={() => onEmojiClick({ emoji: "\u{1F600}" })}
      >
        pick
      </button>
    ),
    EmojiStyle: { NATIVE: "native" },
    Theme: { DARK: "dark" },
  };
});

describe("AppEmojiPicker", () => {
  it("loads the picker library only once a picker is shown", async () => {
    const { AppEmojiPicker } = await import(
      "../../../src/components/ui/AppEmojiPicker"
    );
    expect(pickerLoads.count).toBe(0);

    const onEmojiClick = vi.fn();
    render(<AppEmojiPicker onEmojiClick={onEmojiClick} />);
    expect(screen.getByText("Loading…")).toBeInTheDocument();

    const picker = await screen.findByTestId("emoji-picker");
    expect(pickerLoads.count).toBe(1);
    expect(picker).toHaveAttribute("data-theme-name", "dark");
    expect(picker).toHaveAttribute("data-emoji-style", "native");
    fireEvent.click(picker);
    expect(onEmojiClick).toHaveBeenCalledWith({ emoji: "\u{1F600}" });
  });
});
