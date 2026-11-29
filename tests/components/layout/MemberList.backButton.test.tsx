import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemberList } from "../../../src/components/layout/MemberList";
import { NARROW_VIEW_QUERY } from "../../../src/hooks/useMediaQuery";
import useStore from "../../../src/store";
import { defaultUIExtensions } from "../../fixtures/uiState";

vi.mock("@tauri-apps/plugin-os", () => ({
  platform: vi.fn().mockResolvedValue("linux"),
}));

const originalMatchMedia = window.matchMedia;
const matchQueries = (matching: string[]) => {
  window.matchMedia = ((query: string) => ({
    media: query,
    matches: matching.includes(query),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
};

describe("the back button on the narrow member page", () => {
  beforeEach(() => {
    useStore.setState({
      servers: [],
      ui: {
        ...useStore.getState().ui,
        ...defaultUIExtensions,
        selectedServerId: null,
        isNarrowView: true,
        isMemberListVisible: true,
        mobileViewActiveColumn: "memberList",
      },
    } as never);
  });
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it("is a named button that returns to the chat", () => {
    matchQueries([NARROW_VIEW_QUERY]);
    render(<MemberList />);
    const back = screen.getByRole("button", { name: "Back to chat" });
    expect(back).toHaveAttribute("type", "button");
    fireEvent.click(back);
    expect(useStore.getState().ui.mobileViewActiveColumn).toBe("chatView");
  });

  it("is 44px on touch", () => {
    matchQueries([NARROW_VIEW_QUERY, "(pointer: coarse)"]);
    render(<MemberList />);
    expect(screen.getByRole("button", { name: "Back to chat" })).toHaveClass(
      "w-11",
      "h-11",
    );
  });
});
