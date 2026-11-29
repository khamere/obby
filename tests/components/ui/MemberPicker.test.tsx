import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { nickProvider } from "../../../src/components/chat/completionProviders";
import MemberPicker from "../../../src/components/ui/MemberPicker";
import type { User } from "../../../src/types";

const member = (username: string): User => ({
  id: `id-${username}`,
  username,
  isOnline: true,
});

describe("MemberPicker with bridged names", () => {
  it("lists a bridged name below the members in the sheet, marked and filterable", () => {
    const onSelect = vi.fn();
    render(
      <MemberPicker
        provider={nickProvider(
          [member("alice")],
          [{ name: "mara", via: "Bot" }],
        )}
        isOpen={true}
        isNarrowView={true}
        onSelect={onSelect}
        onClose={vi.fn()}
      />,
    );

    const rows = () =>
      screen
        .getAllByRole("button")
        .filter((b) => b.className.includes("row-interactive"));
    expect(rows().map((r) => r.textContent)).toEqual([
      "Aalice",
      "Mmaravia Bot",
    ]);

    fireEvent.change(screen.getByPlaceholderText("Filter members…"), {
      target: { value: "mar" },
    });
    expect(rows().map((r) => r.textContent)).toEqual(["Mmaravia Bot"]);

    fireEvent.click(rows()[0]);
    expect(onSelect).toHaveBeenCalledWith("mara");
  });

  it("keeps the floating list at twenty rows, so bridged names show only when members leave room", () => {
    const picker = (memberCount: number) => (
      <MemberPicker
        provider={nickProvider(
          Array.from({ length: memberCount }, (_, i) =>
            member(`m${String(i).padStart(2, "0")}`),
          ),
          [{ name: "mara", via: "Bot" }],
        )}
        isOpen={true}
        isNarrowView={false}
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const { unmount } = render(picker(25));
    const crowded = screen.getAllByRole("option");
    expect(crowded).toHaveLength(20);
    expect(crowded.some((o) => o.textContent?.includes("via "))).toBe(false);
    unmount();

    render(picker(2));
    const roomy = screen.getAllByRole("option");
    expect(roomy).toHaveLength(3);
    expect(roomy[2].textContent).toBe("Mmaravia Bot");
  });
});

describe("MemberPicker filter", () => {
  const crowd = Array.from({ length: 25 }, (_, i) =>
    member(`m${String(i).padStart(2, "0")}`),
  );

  it("filters the floating list, so members past the first twenty are reachable", () => {
    const onSelect = vi.fn();
    render(
      <MemberPicker
        provider={nickProvider(crowd)}
        isOpen={true}
        isNarrowView={false}
        onSelect={onSelect}
        onClose={vi.fn()}
      />,
    );

    const filter = screen.getByPlaceholderText("Filter members…");
    expect(document.activeElement).toBe(filter);
    fireEvent.change(filter, { target: { value: "M24" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Mm24",
    ]);

    fireEvent.keyDown(filter, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("m24");
  });

  it("starts from the text the composer offers and closes on Escape with no match", () => {
    const onClose = vi.fn();
    render(
      <MemberPicker
        provider={nickProvider([member("alice"), member("bob")])}
        isOpen={true}
        isNarrowView={false}
        initialFilter={() => "bo"}
        onSelect={vi.fn()}
        onClose={onClose}
      />,
    );

    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Bbob",
    ]);
    const filter = screen.getByPlaceholderText("Filter members…");
    fireEvent.change(filter, { target: { value: "zz" } });
    expect(screen.queryAllByRole("option")).toEqual([]);
    fireEvent.keyDown(filter, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps Escape with no match from closing a dialog behind the list", () => {
    const onClose = vi.fn();
    const behind = vi.fn();
    document.addEventListener("keydown", behind);
    render(
      <MemberPicker
        provider={nickProvider([member("alice")])}
        isOpen={true}
        isNarrowView={false}
        onSelect={vi.fn()}
        onClose={onClose}
      />,
    );

    const filter = screen.getByPlaceholderText("Filter members…");
    fireEvent.change(filter, { target: { value: "zz" } });
    fireEvent.keyDown(filter, { key: "Escape" });
    document.removeEventListener("keydown", behind);
    expect(onClose).toHaveBeenCalled();
    expect(behind).not.toHaveBeenCalled();
  });

  it("starts the sheet from the text the composer offers", () => {
    render(
      <MemberPicker
        provider={nickProvider([member("alice"), member("bob")])}
        isOpen={true}
        isNarrowView={true}
        initialFilter={() => "AL"}
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByPlaceholderText("Filter members…")).toHaveValue("AL");
    const rows = screen
      .getAllByRole("button")
      .filter((b) => b.className.includes("row-interactive"));
    expect(rows.map((r) => r.textContent)).toEqual(["Aalice"]);
  });
});
