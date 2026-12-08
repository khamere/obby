import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserFilehostField } from "../../../src/components/ui/settings/UserFilehostField";
import type { SettingDefinition } from "../../../src/lib/settings/types";
import {
  getUserFilehost,
  resetUserFilehostForTests,
  setUserFilehost,
} from "../../../src/lib/userFilehost";

const input = vi.hoisted(() => ({ isTouch: false }));

vi.mock("../../../src/hooks/useIsTouchInput", () => ({
  useIsTouchInput: () => input.isTouch,
}));

const setting = { id: "preferences.userFilehost" } as SettingDefinition;

const renderField = () =>
  render(
    <UserFilehostField setting={setting} value={null} onChange={vi.fn()} />,
  );

const select = () =>
  screen.getByRole("combobox", {
    name: "Delete uploads after",
  }) as HTMLSelectElement;
const address = () =>
  screen.getByPlaceholderText("https://img.example.com") as HTMLInputElement;
const linkDomain = () =>
  screen.getByRole("textbox", { name: "Link domain" }) as HTMLInputElement;
const saveButton = () => screen.getByRole("button", { name: "Save" });
const shownLabel = () => select().selectedOptions[0]?.textContent;

describe("UserFilehostField", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    vi.mocked(localStorage.getItem).mockImplementation(
      (k) => store.get(k) ?? null,
    );
    vi.mocked(localStorage.setItem).mockImplementation((k, v) => {
      store.set(k, v);
    });
    vi.mocked(localStorage.removeItem).mockImplementation((k) => {
      store.delete(k);
    });
    resetUserFilehostForTests();
  });
  afterEach(() => {
    vi.mocked(localStorage.getItem).mockReset();
    vi.mocked(localStorage.setItem).mockReset();
    vi.mocked(localStorage.removeItem).mockReset();
    resetUserFilehostForTests();
    input.isTouch = false;
  });

  const saveHost = (expiry: "" | "1h" | "1d" | "7d") =>
    setUserFilehost({ url: "https://img.example.com", token: "tok", expiry });

  it("shows never for a saved host without a time", () => {
    saveHost("");
    renderField();
    expect(select().value).toBe("");
    expect(shownLabel()).toBe("Never");
    expect(saveButton()).toBeDisabled();
  });

  it("saves a chosen time with the host", () => {
    saveHost("");
    renderField();
    fireEvent.change(select(), { target: { value: "1d" } });
    expect(saveButton()).toBeEnabled();
    fireEvent.click(saveButton());
    expect(getUserFilehost().expiry).toBe("1d");
    expect(screen.getByText("File host saved.")).toBeInTheDocument();
  });

  it("shows a stored time", () => {
    saveHost("7d");
    renderField();
    expect(shownLabel()).toBe("1 week");
  });

  it("removes the time with the host", () => {
    saveHost("7d");
    renderField();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(getUserFilehost()).toEqual({
      url: "",
      token: "",
      expiry: "",
      perUpload: false,
      linkDomain: "",
    });
  });

  it("disables the select while the address is empty", () => {
    renderField();
    expect(select()).toBeDisabled();
  });

  it("goes back to never when the host is saved without an address", () => {
    saveHost("");
    renderField();
    fireEvent.change(select(), { target: { value: "1h" } });
    fireEvent.change(address(), { target: { value: "" } });
    fireEvent.click(saveButton());
    expect(getUserFilehost().expiry).toBe("");
    expect(shownLabel()).toBe("Never");
    expect(saveButton()).toBeDisabled();
  });

  it("stores nothing for an invalid address", () => {
    renderField();
    fireEvent.change(address(), { target: { value: "img.example.com" } });
    fireEvent.change(select(), { target: { value: "1h" } });
    fireEvent.click(saveButton());
    expect(
      screen.getByText(
        "Enter the http(s) address of your Zipline, like https://img.example.com",
      ),
    ).toBeInTheDocument();
    expect(getUserFilehost()).toEqual({
      url: "",
      token: "",
      expiry: "",
      perUpload: false,
      linkDomain: "",
    });
    expect(store.size).toBe(0);
  });

  it("saves a link domain with the host", () => {
    saveHost("");
    renderField();
    expect(linkDomain().value).toBe("");
    fireEvent.change(linkDomain(), {
      target: { value: "https://Links.example.com/" },
    });
    expect(saveButton()).toBeEnabled();
    fireEvent.click(saveButton());
    expect(getUserFilehost().linkDomain).toBe("links.example.com");
    expect(linkDomain().value).toBe("links.example.com");
    expect(screen.getByText("File host saved.")).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it("shows a stored link domain and clears it on save when emptied", () => {
    setUserFilehost({
      url: "https://img.example.com",
      token: "tok",
      expiry: "",
      linkDomain: "links.example.com",
    });
    renderField();
    expect(linkDomain().value).toBe("links.example.com");
    fireEvent.change(linkDomain(), { target: { value: "" } });
    fireEvent.click(saveButton());
    expect(getUserFilehost().linkDomain).toBe("");
    expect(store.has("obby.userFilehost.linkDomain")).toBe(false);
  });

  it("keeps the saved host when the link domain is not a domain", () => {
    saveHost("1d");
    renderField();
    fireEvent.change(linkDomain(), {
      target: { value: "a.example.com, b.example.com" },
    });
    fireEvent.click(saveButton());
    expect(
      screen.getByText(
        "Enter the link domain on its own, like img.example.com",
      ),
    ).toBeInTheDocument();
    expect(getUserFilehost().linkDomain).toBe("");
    expect(getUserFilehost().expiry).toBe("1d");
  });

  it("disables the link domain while the address is empty", () => {
    renderField();
    expect(linkDomain()).toBeDisabled();
  });

  it("removes the link domain with the host", () => {
    setUserFilehost({
      url: "https://img.example.com",
      token: "tok",
      expiry: "",
      linkDomain: "links.example.com",
    });
    renderField();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(getUserFilehost().linkDomain).toBe("");
    expect(store.has("obby.userFilehost.linkDomain")).toBe(false);
  });

  const sameForEvery = () =>
    screen.getByRole("radio", { name: "Same for every upload" });
  const chooseEach = () =>
    screen.getByRole("radio", { name: "Choose for each upload" });

  it("offers the expiry mode only once an address is filled in", () => {
    renderField();
    expect(screen.queryByRole("radio")).toBeNull();
    fireEvent.change(address(), {
      target: { value: "https://img.example.com" },
    });
    expect(sameForEvery()).toBeChecked();
    expect(chooseEach()).not.toBeChecked();
  });

  it("saves choosing the expiry for each upload and keeps the select as its default", () => {
    saveHost("1d");
    renderField();
    expect(sameForEvery()).toBeChecked();
    fireEvent.click(chooseEach());
    expect(saveButton()).toBeEnabled();
    expect(select()).toBeEnabled();
    fireEvent.click(saveButton());
    expect(getUserFilehost()).toMatchObject({ expiry: "1d", perUpload: true });
    expect(chooseEach()).toBeChecked();
    expect(saveButton()).toBeDisabled();
    fireEvent.click(sameForEvery());
    fireEvent.click(saveButton());
    expect(getUserFilehost().perUpload).toBe(false);
  });

  it("drops the per-upload choice with the host", () => {
    setUserFilehost({
      url: "https://img.example.com",
      token: "tok",
      expiry: "",
      perUpload: true,
    });
    renderField();
    expect(chooseEach()).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(getUserFilehost().perUpload).toBe(false);
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("gives the mode choices a full touch target on touch input", () => {
    input.isTouch = true;
    saveHost("");
    renderField();
    expect(sameForEvery().closest("label")).toHaveClass("min-h-11");
    expect(chooseEach().closest("label")).toHaveClass("min-h-11");
  });

  it("gives the select a full touch target on touch input", () => {
    renderField();
    expect(select()).not.toHaveClass("min-h-11");
    input.isTouch = true;
    renderField();
    expect(screen.getAllByRole("combobox")[1]).toHaveClass("min-h-11");
  });
});
