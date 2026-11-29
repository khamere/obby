import { afterEach, describe, expect, it, vi } from "vitest";
import {
  describeUploadFailure,
  parseFilehostUploadResponse,
  type UploadInfo,
  uploadFile,
} from "../../src/lib/mediaUpload";

describe("parseFilehostUploadResponse (draft/FILEHOST)", () => {
  it("prefers the Location header (spec 201 response)", () => {
    expect(
      parseFilehostUploadResponse(
        "https://files.example/abc.png",
        '{"url":"https://other.example/ignored.png"}',
      ),
    ).toBe("https://files.example/abc.png");
  });

  it("reads a JSON body with `url` (s.h4ks.com /api/ style)", () => {
    expect(
      parseFilehostUploadResponse(
        null,
        '{"status":"success","url":"https://s.h4ks.com/HqI.txt"}',
      ),
    ).toBe("https://s.h4ks.com/HqI.txt");
  });

  it("reads a JSON body with the legacy `saved_url`", () => {
    expect(
      parseFilehostUploadResponse(null, '{"saved_url":"https://x.example/y"}'),
    ).toBe("https://x.example/y");
  });

  it("reads a plain-text URL body (s.h4ks.com root style)", () => {
    expect(
      parseFilehostUploadResponse(null, "https://s.h4ks.com/HqK.txt\n"),
    ).toBe("https://s.h4ks.com/HqK.txt");
  });

  it("returns null when no URL is present", () => {
    expect(parseFilehostUploadResponse(null, "")).toBeNull();
    expect(parseFilehostUploadResponse(null, "not a url")).toBeNull();
    expect(parseFilehostUploadResponse(null, '{"status":"error"}')).toBeNull();
  });

  it("ignores a non-http(s) plain-text body", () => {
    expect(
      parseFilehostUploadResponse(null, "ftp://nope.example/x"),
    ).toBeNull();
  });
});

describe("describeUploadFailure", () => {
  it("names the expiry headers when the host is unreachable with a time chosen", () => {
    const text = describeUploadFailure("network-expiry");
    expect(text).toContain("expires-at");
    expect(text).toContain("x-zipline-deletes-at");
  });

  it("keeps the plain unreachable text without a time", () => {
    expect(describeUploadFailure("network")).toBe(
      "Could not reach the file host. Check your connection and try again.",
    );
  });
});

describe("uploadFile form fields", () => {
  let sentForm: FormData | null;

  class FakeXHR {
    status = 200;
    responseText = '{"saved_url":"/uploads/a.png"}';
    upload = { addEventListener: () => {} };
    private onLoad: (() => void) | null = null;
    addEventListener(type: string, listener: () => void) {
      if (type === "load") this.onLoad = listener;
    }
    open() {}
    setRequestHeader() {}
    send(body: FormData) {
      sentForm = body;
      this.onLoad?.();
    }
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const upload = (info: UploadInfo | null) => {
    sentForm = null;
    vi.stubGlobal("XMLHttpRequest", FakeXHR);
    return uploadFile(new File(["x"], "a.png", { type: "image/png" }), {
      filehostUrl: "https://files.example",
      bearerToken: "token",
      info,
    });
  };

  // A host that answers /upload/info reads the "file" field, so the file goes
  // up once.
  it("sends the file once to a host that publishes its upload policy", async () => {
    await upload({
      max_size: 0,
      allowed_extensions: [],
      scanning_enabled: false,
    });
    expect(sentForm?.getAll("file")).toHaveLength(1);
    expect(sentForm?.has("image")).toBe(false);
  });

  it("also sends the legacy image field to a host with no upload policy", async () => {
    await upload(null);
    expect(sentForm?.getAll("file")).toHaveLength(1);
    expect(sentForm?.getAll("image")).toHaveLength(1);
  });
});
