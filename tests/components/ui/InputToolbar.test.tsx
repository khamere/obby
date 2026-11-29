import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InputToolbar } from "../../../src/components/ui/InputToolbar";

const noop = () => {};

describe("InputToolbar emoji button", () => {
  it("names the shortcut in its title", () => {
    render(
      <InputToolbar
        selectedColor={null}
        onEmojiClick={noop}
        onColorPickerClick={noop}
        onAtClick={noop}
        emojiShortcut="Ctrl+E"
      />,
    );
    const button = screen.getByRole("button", { name: "Insert emoji" });
    expect(button).toHaveAttribute("title", "Insert emoji (Ctrl+E)");
  });

  it("has no title without a shortcut", () => {
    render(
      <InputToolbar
        selectedColor={null}
        onEmojiClick={noop}
        onColorPickerClick={noop}
        onAtClick={noop}
      />,
    );
    const button = screen.getByRole("button", { name: "Insert emoji" });
    expect(button).not.toHaveAttribute("title");
  });
});

describe("InputToolbar format button", () => {
  it("draws its circle in the button's own colour", () => {
    render(
      <InputToolbar
        selectedColor={null}
        onEmojiClick={noop}
        onColorPickerClick={noop}
        onAtClick={noop}
      />,
    );
    const circle = screen.getByRole("button", { name: "Format text" })
      .firstElementChild as HTMLElement;
    expect(circle.className.split(" ")).toContain("border-current");
  });
});

describe("InputToolbar hover hints", () => {
  it("names the format and mention buttons in their titles", () => {
    render(
      <InputToolbar
        selectedColor={null}
        onEmojiClick={noop}
        onColorPickerClick={noop}
        onAtClick={noop}
      />,
    );
    expect(screen.getByRole("button", { name: "Format text" })).toHaveAttribute(
      "title",
      "Format text",
    );
    expect(
      screen.getByRole("button", { name: "Mention someone" }),
    ).toHaveAttribute("title", "Mention someone");
  });
});
