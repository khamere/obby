import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ResizableSidebar } from "../../../src/components/layout/ResizableSidebar";

function ChannelListSidebar({
  onWidthChange,
  reopen,
}: {
  onWidthChange: (width: number) => void;
  reopen: { current: () => void };
}) {
  const [isVisible, setIsVisible] = useState(true);
  const [savedWidth, setSavedWidth] = useState(264);
  reopen.current = () => setIsVisible(true);
  return (
    <ResizableSidebar
      isVisible={isVisible}
      defaultWidth={264}
      initialWidth={savedWidth}
      minWidth={80}
      maxWidth={400}
      side="left"
      onMinReached={() => setIsVisible(false)}
      onWidthChange={(width) => {
        setSavedWidth(width);
        onWidthChange(width);
      }}
    >
      <div>channels</div>
    </ResizableSidebar>
  );
}

function drag(fromX: number, toX: number) {
  fireEvent.mouseDown(screen.getByTestId("resize-handle"), { clientX: fromX });
  fireEvent.mouseMove(document, { clientX: toX });
  fireEvent.mouseUp(document, { clientX: toX });
}

describe("ResizableSidebar", () => {
  it("saves the width a drag ends at", () => {
    const onWidthChange = vi.fn();
    render(
      <ChannelListSidebar
        onWidthChange={onWidthChange}
        reopen={{ current: () => {} }}
      />,
    );
    drag(264, 300);
    expect(onWidthChange).toHaveBeenCalledWith(300);
    expect(screen.getByTestId("resizable-sidebar").style.width).toBe("300px");
  });

  it("keeps the saved width when a drag shuts the sidebar", () => {
    const onWidthChange = vi.fn();
    const reopen = { current: () => {} };
    render(
      <ChannelListSidebar onWidthChange={onWidthChange} reopen={reopen} />,
    );
    drag(264, 0);
    expect(screen.getByTestId("resizable-sidebar").style.display).toBe("none");
    expect(onWidthChange).not.toHaveBeenCalled();

    act(() => reopen.current());
    expect(screen.getByTestId("resizable-sidebar").style.width).toBe("264px");
  });

  it("keeps the saved width when a drag shuts the sidebar and moves back before release", () => {
    const onWidthChange = vi.fn();
    const reopen = { current: () => {} };
    render(
      <ChannelListSidebar onWidthChange={onWidthChange} reopen={reopen} />,
    );
    fireEvent.mouseDown(screen.getByTestId("resize-handle"), { clientX: 264 });
    fireEvent.mouseMove(document, { clientX: 75 });
    fireEvent.mouseMove(document, { clientX: 110 });
    fireEvent.mouseUp(document, { clientX: 110 });
    expect(screen.getByTestId("resizable-sidebar").style.display).toBe("none");
    expect(onWidthChange).not.toHaveBeenCalled();

    act(() => reopen.current());
    expect(screen.getByTestId("resizable-sidebar").style.width).toBe("264px");
  });
});
