import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MessageReactions } from "../../../src/components/message/MessageReactions";

describe("MessageReactions", () => {
  // The reaction text comes from another client, so it can be any property name.
  it.each([
    "constructor",
    "toString",
    "valueOf",
    "__proto__",
    "hasOwnProperty",
  ])("renders a reaction named %s", (name) => {
    render(
      <MessageReactions
        reactions={[
          { emoji: name, userId: "alice" },
          { emoji: name, userId: "bob" },
          { emoji: "👍", userId: "alice" },
        ]}
        currentUserUsername="bob"
        onReactionClick={vi.fn()}
      />,
    );

    const chip = screen.getByRole("button", {
      name: `Remove reaction ${name}`,
    });
    expect(chip.textContent).toBe(`${name}2`);
    expect(
      screen.getByRole("button", { name: "Add reaction 👍" }).textContent,
    ).toBe("👍1");
    expect("count" in Object).toBe(false);
  });

  it("renders a reaction of several words as one chip", () => {
    render(
      <MessageReactions
        reactions={[{ emoji: "well done", userId: "alice" }]}
        currentUserUsername="bob"
        onReactionClick={vi.fn()}
      />,
    );

    const chip = screen.getByRole("button", {
      name: "Add reaction well done",
    });
    expect(chip.textContent).toBe("well done1");
    expect(chip.firstElementChild?.className).toContain("whitespace-pre");
  });

  it("marks a reaction as ours when the nick differs only by case", () => {
    render(
      <MessageReactions
        reactions={[{ emoji: "👍", userId: "Alice" }]}
        currentUserUsername="alice"
        onReactionClick={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Remove reaction 👍" }),
    ).toBeTruthy();
  });
});

// Anyone can add reactions, so a long row of them folds behind one chip
// instead of pushing the conversation down.
describe("MessageReactions with many reactions", () => {
  const many = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      emoji: `r${i}`,
      userId: "alice",
    }));
  const chips = () =>
    screen.queryAllByRole("button", { name: /^Add reaction r/ });

  it("shows twelve reactions and folds the rest behind +N", () => {
    render(
      <MessageReactions
        reactions={many(15)}
        currentUserUsername="bob"
        onReactionClick={vi.fn()}
      />,
    );
    expect(chips()).toHaveLength(12);
    const more = screen.getByRole("button", { name: "Show 3 more reactions" });
    expect(more.textContent).toBe("+3");

    fireEvent.click(more);
    expect(chips()).toHaveLength(15);
    expect(screen.queryByRole("button", { name: /more reaction/ })).toBeNull();
  });

  it("shows twelve reactions without a fold", () => {
    render(
      <MessageReactions
        reactions={many(12)}
        currentUserUsername="bob"
        onReactionClick={vi.fn()}
      />,
    );
    expect(chips()).toHaveLength(12);
    expect(screen.queryByRole("button", { name: /more reaction/ })).toBeNull();
  });
});
