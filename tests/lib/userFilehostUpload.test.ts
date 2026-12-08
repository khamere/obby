import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { uploadToUserFilehost } from "../../src/lib/userFilehost";

// A stand-in Zipline: answers the CORS preflight the browser sends for the
// authorization header, records the request and replies in the v4 shape.
let server: Server;
let base: string;
let lastRequest: {
  auth?: string;
  expiresAt?: string;
  deletesAt?: string;
  domain?: string;
  body: string;
  path?: string;
} | null = null;
let posts = 0;
let preflightHeaders: string | undefined;
let allowHeaders = "authorization";
let replyWith: () => { status: number; body: string } = () => ({
  status: 200,
  body: JSON.stringify({ files: [{ url: "https://img.example/u/abc.png" }] }),
});

beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", allowHeaders);
    if (req.method === "OPTIONS") {
      preflightHeaders = req.headers["access-control-request-headers"];
      res.writeHead(204).end();
      return;
    }
    posts++;
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      lastRequest = {
        auth: req.headers.authorization,
        expiresAt: req.headers["expires-at"] as string | undefined,
        deletesAt: req.headers["x-zipline-deletes-at"] as string | undefined,
        domain: req.headers["x-zipline-domain"] as string | undefined,
        body: Buffer.concat(chunks).toString("latin1"),
        path: req.url,
      };
      const r = replyWith();
      res
        .writeHead(r.status, { "Content-Type": "application/json" })
        .end(r.body);
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  lastRequest = null;
  preflightHeaders = undefined;
  allowHeaders = "authorization";
  replyWith = () => ({
    status: 200,
    body: JSON.stringify({ files: [{ url: "https://img.example/u/abc.png" }] }),
  });
});

const png = () => new File(["png-bytes"], "shot.png", { type: "image/png" });

describe("uploadToUserFilehost", () => {
  it("posts the file with the raw token and returns the Zipline URL", async () => {
    const url = await uploadToUserFilehost(png(), {
      host: { url: base, token: "secret-token", expiry: "" },
    });
    expect(url).toBe("https://img.example/u/abc.png");
    expect(lastRequest?.path).toBe("/api/upload");
    expect(lastRequest?.auth).toBe("secret-token");
    expect(lastRequest?.body).toContain('name="file"; filename="shot.png"');
    expect(lastRequest?.body).toContain("png-bytes");
  });

  it("reports a rejected token in plain words", async () => {
    replyWith = () => ({ status: 401, body: '{"error":"Unauthorized"}' });
    const file = new File(["x"], "a.png", { type: "image/png" });
    await expect(
      uploadToUserFilehost(file, {
        host: { url: base, token: "bad", expiry: "" },
      }),
    ).rejects.toMatch(/token/);
  });

  it("surfaces other server errors verbatim", async () => {
    replyWith = () => ({ status: 413, body: "file too big" });
    const file = new File(["x"], "a.png", { type: "image/png" });
    await expect(
      uploadToUserFilehost(file, {
        host: { url: base, token: "t", expiry: "" },
      }),
    ).rejects.toBe("file too big");
  });
});

describe("uploadToUserFilehost with an expiry", () => {
  it("sends no expiry header and asks for authorization only with never", async () => {
    await expect(
      uploadToUserFilehost(png(), {
        host: { url: base, token: "tok", expiry: "" },
      }),
    ).resolves.toBe("https://img.example/u/abc.png");
    expect(lastRequest?.expiresAt).toBeUndefined();
    expect(lastRequest?.deletesAt).toBeUndefined();
    expect(preflightHeaders).toBe("authorization");
  });

  it("sends the chosen time in both Zipline headers", async () => {
    allowHeaders = "authorization, expires-at, x-zipline-deletes-at";
    await expect(
      uploadToUserFilehost(png(), {
        host: { url: base, token: "tok", expiry: "1d" },
      }),
    ).resolves.toBe("https://img.example/u/abc.png");
    expect(lastRequest?.expiresAt).toBe("1d");
    expect(lastRequest?.deletesAt).toBe("1d");
    expect(lastRequest?.auth).toBe("tok");
  });

  it("sends the expiry headers without a token", async () => {
    allowHeaders = "authorization, expires-at, x-zipline-deletes-at";
    await uploadToUserFilehost(png(), {
      host: { url: base, token: "", expiry: "7d" },
    });
    expect(lastRequest?.expiresAt).toBe("7d");
    expect(lastRequest?.deletesAt).toBe("7d");
    expect(lastRequest?.auth).toBeUndefined();
  });

  it("sends an expiry given for this upload instead of the saved one", async () => {
    allowHeaders = "authorization, expires-at, x-zipline-deletes-at";
    await uploadToUserFilehost(png(), {
      host: { url: base, token: "tok", expiry: "1d" },
      expiry: "1h",
    });
    expect(lastRequest?.expiresAt).toBe("1h");
    expect(lastRequest?.deletesAt).toBe("1h");
  });

  it("sends no expiry header when never is given for this upload", async () => {
    await uploadToUserFilehost(png(), {
      host: { url: base, token: "tok", expiry: "1d" },
      expiry: "",
    });
    expect(lastRequest?.expiresAt).toBeUndefined();
    expect(lastRequest?.deletesAt).toBeUndefined();
    expect(preflightHeaders).toBe("authorization");
  });

  it("rejects with network-expiry when the host does not allow the headers", async () => {
    const before = posts;
    await expect(
      uploadToUserFilehost(png(), {
        host: { url: base, token: "tok", expiry: "1h" },
      }),
    ).rejects.toBe("network-expiry");
    expect(posts).toBe(before);
  });

  it("rejects with network when the host cannot be reached with never", async () => {
    const closed = createServer();
    await new Promise<void>((ok) => closed.listen(0, "127.0.0.1", ok));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((ok) => closed.close(() => ok()));
    await expect(
      uploadToUserFilehost(png(), {
        host: { url: `http://127.0.0.1:${port}`, token: "tok", expiry: "" },
      }),
    ).rejects.toBe("network");
  });

  it("surfaces a refused expiry from the host verbatim", async () => {
    allowHeaders = "authorization, expires-at, x-zipline-deletes-at";
    const body = '{"error":"Expiry exceeds maximum allowed expiration of 1h"}';
    replyWith = () => ({ status: 400, body });
    await expect(
      uploadToUserFilehost(png(), {
        host: { url: base, token: "tok", expiry: "1d" },
      }),
    ).rejects.toBe(body);
  });
});

describe("uploadToUserFilehost with a link domain", () => {
  it("sends no domain header without a link domain", async () => {
    await uploadToUserFilehost(png(), {
      host: { url: base, token: "tok", expiry: "", linkDomain: "" },
    });
    expect(lastRequest?.domain).toBeUndefined();
    expect(preflightHeaders).toBe("authorization");
  });

  it("sends the link domain in the Zipline header", async () => {
    allowHeaders = "authorization, x-zipline-domain";
    await expect(
      uploadToUserFilehost(png(), {
        host: {
          url: base,
          token: "tok",
          expiry: "",
          linkDomain: "links.example.com",
        },
      }),
    ).resolves.toBe("https://img.example/u/abc.png");
    expect(lastRequest?.domain).toBe("links.example.com");
    expect(lastRequest?.expiresAt).toBeUndefined();
    expect(preflightHeaders).toContain("x-zipline-domain");
  });

  it("sends the link domain together with an expiry", async () => {
    allowHeaders =
      "authorization, expires-at, x-zipline-deletes-at, x-zipline-domain";
    await uploadToUserFilehost(png(), {
      host: {
        url: base,
        token: "tok",
        expiry: "1d",
        linkDomain: "links.example.com",
      },
      expiry: "1h",
    });
    expect(lastRequest?.domain).toBe("links.example.com");
    expect(lastRequest?.deletesAt).toBe("1h");
  });

  it("rejects with network-domain when the host does not allow the header", async () => {
    const before = posts;
    await expect(
      uploadToUserFilehost(png(), {
        host: {
          url: base,
          token: "tok",
          expiry: "",
          linkDomain: "links.example.com",
        },
      }),
    ).rejects.toBe("network-domain");
    expect(posts).toBe(before);
  });

  it("rejects with network-expiry-domain when both kinds of header were sent", async () => {
    await expect(
      uploadToUserFilehost(png(), {
        host: {
          url: base,
          token: "tok",
          expiry: "1d",
          linkDomain: "links.example.com",
        },
      }),
    ).rejects.toBe("network-expiry-domain");
  });
});
