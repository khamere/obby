import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { GlobalNotifications } from "../../../src/components/ui/GlobalNotifications";
import useStore from "../../../src/store";
import { STORAGE_FULL_COMMAND } from "../../../src/store/localStorage";

describe("GlobalNotifications", () => {
  test("dismisses the toast on click", () => {
    useStore.setState({
      globalNotifications: [
        {
          id: "n1",
          type: "fail",
          command: "RECORD SCREEN",
          code: "RECORDING_FAILED",
          message: "The recording could not be made.",
          serverId: "s1",
          timestamp: new Date(),
        },
      ],
    });
    render(<GlobalNotifications />);
    fireEvent.click(screen.getByText("The recording could not be made."));
    expect(useStore.getState().globalNotifications).toHaveLength(0);
  });

  test("asks the user to make room when a setting could not be stored", () => {
    useStore.setState({
      globalNotifications: [
        {
          id: "n2",
          type: "warn",
          command: STORAGE_FULL_COMMAND,
          code: "",
          message: STORAGE_FULL_COMMAND,
          serverId: "",
          timestamp: new Date(),
        },
      ],
    });
    render(<GlobalNotifications />);
    expect(
      screen.getByText(
        "Storage is full. Remove the chat background or custom CSS.",
      ),
    ).toBeTruthy();
  });
});
