import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ServerBottomSheet from "../../../src/components/mobile/ServerBottomSheet";

const open = (onMarkRead?: () => void) => {
  const onClose = vi.fn();
  render(
    <ServerBottomSheet
      isOpen
      onClose={onClose}
      serverName="Example"
      onEdit={() => {}}
      onDisconnect={() => {}}
      onMarkRead={onMarkRead}
    />,
  );
  return onClose;
};

describe("ServerBottomSheet", () => {
  it("offers Mark as read only when the server shows unread messages", () => {
    open();
    expect(screen.queryByText("Mark as read")).toBeNull();
  });

  it("marks the server read and closes", () => {
    const onMarkRead = vi.fn();
    const onClose = open(onMarkRead);
    fireEvent.click(screen.getByText("Mark as read"));
    expect(onMarkRead).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
  });
});
