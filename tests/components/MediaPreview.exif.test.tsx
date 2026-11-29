import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

const exif = vi.hoisted(() => ({
  loads: 0,
  parse: vi.fn(async () => ({
    Comment: JSON.stringify({ author: "alice:alice" }),
  })),
}));

vi.mock("exifr", () => {
  exif.loads++;
  return { default: { parse: exif.parse } };
});

const mockState = {
  ui: { activeMedia: null, openedMedia: null },
  openMedia: vi.fn(),
};

vi.mock("../../src/store", () => ({
  default: Object.assign(
    vi.fn((selector: (state: unknown) => unknown) =>
      typeof selector === "function" ? selector(mockState) : null,
    ),
    { getState: () => mockState },
  ),
}));

vi.mock("../../src/lib/ircClient", () => ({
  default: { getCurrentUser: vi.fn(() => null) },
}));

describe("ImagePreview — uploader banner", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("loads the EXIF parser only when a filehost image is read", async () => {
    const { MediaPreview } = await import(
      "../../src/components/message/MediaPreview"
    );
    expect(exif.loads).toBe(0);

    const blob = new Blob(["image"], { type: "image/jpeg" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, blob: async () => blob })),
    );
    const url = "https://files.example.com/a.jpg";
    render(<MediaPreview entry={{ url, type: "image" }} isFilehostImage />);

    await waitFor(() => expect(exif.parse).toHaveBeenCalledWith(blob));
    expect(exif.loads).toBe(1);
    const img = document.querySelector(`img[src="${url}"]`) as HTMLElement;
    fireEvent.load(img);
    expect(await screen.findByText("alice")).toBeInTheDocument();
  });
});
