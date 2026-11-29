import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  type UploadJob,
  UploadProgressBar,
} from "../../src/components/ui/UploadProgressBar";

const job = (id: string, over: Partial<UploadJob>): UploadJob => ({
  id,
  file: new File(["x"], `${id}.png`, { type: "image/png" }),
  loaded: 0,
  total: 1,
  status: "uploading",
  ...over,
});

describe("UploadProgressBar collapsed line", () => {
  it("shows why files failed while another file is still uploading", () => {
    render(
      <UploadProgressBar
        jobs={[
          job("a", {}),
          job("b", { status: "failed", error: "Add a file host first." }),
        ]}
      />,
    );
    expect(screen.getByText("Add a file host first.")).toBeInTheDocument();
  });

  it("leaves the reasons to the rows when files failed for different ones", () => {
    render(
      <UploadProgressBar
        jobs={[
          job("a", { status: "failed", error: "Too large." }),
          job("b", { status: "failed", error: "Refused." }),
        ]}
      />,
    );
    expect(screen.queryByText("Too large.")).toBeNull();
  });
});
