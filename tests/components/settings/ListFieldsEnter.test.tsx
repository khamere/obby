import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CustomMentionsField } from "../../../src/components/ui/settings/CustomMentionsField";
import { IgnoreListField } from "../../../src/components/ui/settings/IgnoreListField";
import type { SettingDefinition } from "../../../src/lib/settings/types";

const setting = { id: "list" } as SettingDefinition;

describe("settings list fields", () => {
  it("adds a custom mention on Enter", async () => {
    const onChange = vi.fn();
    render(
      <CustomMentionsField setting={setting} value={[]} onChange={onChange} />,
    );
    await userEvent.type(
      screen.getByPlaceholderText("Add a word or phrase..."),
      "deploy{Enter}",
    );
    expect(onChange).toHaveBeenCalledWith(["deploy"]);
  });

  it("adds an ignore pattern on Enter", async () => {
    const onChange = vi.fn();
    render(
      <IgnoreListField
        setting={setting}
        value={["a!*@*"]}
        onChange={onChange}
      />,
    );
    await userEvent.type(
      screen.getByPlaceholderText(
        "nick!user@host (e.g., spam*!*@*, *!*@badhost.com)",
      ),
      "spam*!*@*{Enter}",
    );
    expect(onChange).toHaveBeenCalledWith(["a!*@*", "spam*!*@*"]);
  });

  it("names the remove button on a custom mention", () => {
    render(
      <CustomMentionsField
        setting={setting}
        value={["deploy"]}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
  });
});
