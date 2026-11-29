import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SuggestionList } from "../../src/components/ui/SuggestionList";
import { NARROW_VIEW_QUERY } from "../../src/hooks/useMediaQuery";

type Query = { matches: boolean; listeners: Set<() => void> };

describe("SuggestionList across a layout change", () => {
  const queries = new Map<string, Query>();
  const originalMatchMedia = window.matchMedia;

  const queryFor = (media: string) => {
    let query = queries.get(media);
    if (!query) {
      query = { matches: false, listeners: new Set() };
      queries.set(media, query);
    }
    return query;
  };

  beforeEach(() => {
    queries.clear();
    window.matchMedia = vi.fn((media: string) => {
      const query = queryFor(media);
      return {
        media,
        get matches() {
          return query.matches;
        },
        addEventListener: (_: string, listener: () => void) =>
          query.listeners.add(listener),
        removeEventListener: (_: string, listener: () => void) =>
          query.listeners.delete(listener),
      } as unknown as MediaQueryList;
    });
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it("keeps rendering when the window crosses into the narrow layout", () => {
    render(
      <SuggestionList
        title="Members"
        items={["alice", "bob"]}
        getKey={(nick) => nick}
        selectedIndex={0}
        onHover={() => {}}
        onPick={() => {}}
        renderItem={(nick) => nick}
      />,
    );

    const narrow = queryFor(NARROW_VIEW_QUERY);
    act(() => {
      narrow.matches = true;
      for (const listener of narrow.listeners) listener();
    });

    expect(screen.getAllByRole("option")).toHaveLength(2);
  });
});
