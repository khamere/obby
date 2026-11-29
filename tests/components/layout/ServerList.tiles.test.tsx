import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ServerList } from "../../../src/components/layout/ServerList";
import useStore from "../../../src/store";

// Loading the modules under test takes seconds on a busy machine, longer
// than the default timeout allows.
vi.setConfig({ testTimeout: 15_000 });

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn(() => "linux"),
}));

describe("server rail Home and Add Server tiles", () => {
  beforeEach(() => {
    useStore.setState((state) => ({
      servers: [],
      bouncers: {},
      ui: { ...state.ui, selectedServerId: "elsewhere" },
    }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    useStore.setState((state) => ({
      ui: { ...state.ui, selectedServerId: null, isAddServerModalOpen: false },
    }));
  });

  test("Home is a named button that opens the home view", () => {
    render(<ServerList expanded={false} onToggleExpanded={() => {}} />);
    const home = screen.getByRole("button", { name: "Home" });
    expect(home).toHaveAttribute("type", "button");
    fireEvent.click(home);
    expect(useStore.getState().ui.selectedServerId).toBeNull();
  });

  test("Add Server is a named button that opens the add-server dialog", () => {
    render(<ServerList expanded={false} onToggleExpanded={() => {}} />);
    const add = screen.getByRole("button", { name: "Add Server" });
    expect(add).toHaveAttribute("type", "button");
    fireEvent.click(add);
    expect(useStore.getState().ui.isAddServerModalOpen).toBe(true);
  });
});
