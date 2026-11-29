import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { ThemeEditorField } from "../../../../src/components/ui/settings/ThemeEditorField";
import {
  getTheme,
  parseThemeJson,
  serializeTheme,
} from "../../../../src/lib/theme";

const START = serializeTheme({
  ...getTheme("obby-dark"),
  id: "custom",
  name: "Mine",
});

// Holds the stored theme the way the settings page does, so every change the
// field makes comes back to it as its value.
function Harness({ stored }: { stored: { value: string } }) {
  const [value, setValue] = useState(START);
  stored.value = value;
  return (
    <ThemeEditorField
      {...({
        value,
        onChange: (next: string) => setValue(next),
      } as unknown as Parameters<typeof ThemeEditorField>[0])}
    />
  );
}

function openEditor() {
  const stored = { value: "" };
  render(<Harness stored={stored} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit colours" }));
  return {
    stored,
    name: () => screen.getByRole("textbox") as HTMLInputElement,
  };
}

describe("ThemeEditorField theme name", () => {
  it("keeps the theme and the editor while the name is cleared to type a new one", () => {
    const { stored, name } = openEditor();
    fireEvent.change(name(), { target: { value: "" } });
    expect(parseThemeJson(stored.value)?.name).toBe("Mine");
    expect(name().value).toBe("");
    fireEvent.change(name(), { target: { value: "Night shift" } });
    fireEvent.blur(name());
    expect(parseThemeJson(stored.value)?.name).toBe("Night shift");
    expect(name().value).toBe("Night shift");
  });

  it("keeps a space typed between words", () => {
    const { name } = openEditor();
    fireEvent.change(name(), { target: { value: "Mine " } });
    expect(name().value).toBe("Mine ");
  });

  it("keeps a new name when the editor goes away while the field still has focus", () => {
    const { stored, name } = openEditor();
    name().focus();
    fireEvent.change(name(), { target: { value: "Night shift" } });
    cleanup();
    expect(parseThemeJson(stored.value)?.name).toBe("Night shift");
  });

  it("puts the old name back when the field is left blank", () => {
    const { stored, name } = openEditor();
    fireEvent.change(name(), { target: { value: "   " } });
    fireEvent.blur(name());
    expect(parseThemeJson(stored.value)?.name).toBe("Mine");
    expect(name().value).toBe("Mine");
    expect(screen.getByRole("button", { name: "Export" })).toBeEnabled();
  });
});
