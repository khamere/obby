import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { AddServerModal } from "../../../src/components/ui/AddServerModal";
import { decodeStoredPassword } from "../../../src/lib/sasl/storedPassword";
import useStore from "../../../src/store";

vi.mock("../../../src/store", () => ({ default: vi.fn() }));

const state = {
  toggleAddServerModal: vi.fn(),
  connect: vi.fn(async (..._args: unknown[]) => undefined),
  isConnecting: false,
  connectionError: null,
  ui: { prefillServerDetails: null, isAddServerModalOpen: true },
};

describe("AddServerModal", () => {
  test("keeps an account password in any script and saves it as typed", () => {
    vi.mocked(useStore).mockImplementation((() => state) as never);
    render(<AddServerModal />);

    fireEvent.change(screen.getByPlaceholderText("irc.example.com"), {
      target: { value: "irc.example.com" },
    });
    fireEvent.click(screen.getByLabelText("Login to an account"));
    const password = screen.getByPlaceholderText("Password");
    fireEvent.change(password, { target: { value: "пароль€" } });
    expect(password).toHaveValue("пароль€");

    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    const stored = state.connect.mock.calls[0]?.[7] as string;
    expect(decodeStoredPassword(stored)).toBe("пароль€");
  });
});
