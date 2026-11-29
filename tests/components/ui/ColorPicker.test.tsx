import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ColorPicker from "../../../src/components/ui/ColorPicker";
import type { FormattingType } from "../../../src/lib/messageFormatter";

const renderPicker = (
  selectedColor: string | null,
  selectedFormatting: FormattingType[] = [],
) => {
  const onSelect = vi.fn();
  const toggleFormatting = vi.fn();
  render(
    <ColorPicker
      onSelect={onSelect}
      onClose={vi.fn()}
      selectedColor={selectedColor}
      selectedFormatting={selectedFormatting}
      toggleFormatting={toggleFormatting}
    />,
  );
  return { onSelect, toggleFormatting };
};

describe("ColorPicker", () => {
  it("names every swatch and toggle", () => {
    renderPicker(null);
    expect(screen.queryAllByRole("button", { name: "" })).toEqual([]);
    expect(screen.getByRole("button", { name: "Red" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Light grey" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Colour 16" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Default colour" }),
    ).toBeInTheDocument();
  });

  it("marks the chosen colour and styles as pressed", () => {
    const { onSelect, toggleFormatting } = renderPicker("#FF0000", ["bold"]);

    expect(
      screen.getByRole("button", { name: "Red", pressed: true }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Green", pressed: false }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Bold", pressed: true }),
    ).toBeInTheDocument();
    for (const name of ["Italic", "Underline", "Strikethrough", "Monospace"]) {
      expect(
        screen.getByRole("button", { name, pressed: false }),
      ).toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole("button", { name: "Green" }));
    expect(onSelect).toHaveBeenCalledWith("#009300", ["bold"]);
    fireEvent.click(screen.getByRole("button", { name: "Italic" }));
    expect(toggleFormatting).toHaveBeenCalledWith("italic");
  });

  it("marks exactly one swatch as chosen, the default one before any pick", () => {
    const pressedSwatches = () =>
      screen
        .getAllByRole("button", { pressed: true })
        .map((button) => button.getAttribute("aria-label"));

    renderPicker(null);
    expect(pressedSwatches()).toEqual(["Default colour"]);
    cleanup();

    renderPicker("#FFFFFF");
    expect(pressedSwatches()).toEqual(["White"]);
  });
});
