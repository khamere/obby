import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  expiryHeaders,
  getUserFilehost,
  isValidFilehostUrl,
  linkDomainHeaders,
  normalizeLinkDomain,
  parseZiplineResponse,
  resetUserFilehostForTests,
  setUserFilehost,
  subscribeUserFilehost,
  toUploadExpiry,
  userFilehostOrigin,
  userFilehostOrigins,
  ziplineUploadEndpoint,
} from "../../src/lib/userFilehost";

describe("parseZiplineResponse", () => {
  it("reads a Zipline v4 body", () => {
    expect(
      parseZiplineResponse(
        null,
        JSON.stringify({
          files: [
            { id: "x", type: "image/png", url: "https://i.example/u/a.png" },
          ],
        }),
      ),
    ).toBe("https://i.example/u/a.png");
  });

  it("reads a Zipline v3 body", () => {
    expect(
      parseZiplineResponse(
        null,
        JSON.stringify({ files: ["https://i.example/u/a.png"] }),
      ),
    ).toBe("https://i.example/u/a.png");
  });

  it("falls back to Location, url fields and plain text", () => {
    expect(parseZiplineResponse("https://i.example/l", "")).toBe(
      "https://i.example/l",
    );
    expect(
      parseZiplineResponse(
        null,
        JSON.stringify({ url: "https://i.example/j" }),
      ),
    ).toBe("https://i.example/j");
    expect(parseZiplineResponse(null, " https://i.example/t \n")).toBe(
      "https://i.example/t",
    );
  });

  it("rejects bodies without a URL", () => {
    expect(
      parseZiplineResponse(null, JSON.stringify({ files: [] })),
    ).toBeNull();
    expect(parseZiplineResponse(null, "not a url")).toBeNull();
    expect(
      parseZiplineResponse(null, JSON.stringify({ files: [{}] })),
    ).toBeNull();
  });
});

describe("isValidFilehostUrl / ziplineUploadEndpoint", () => {
  it("accepts http(s) origins only", () => {
    expect(isValidFilehostUrl("https://img.example.com")).toBe(true);
    expect(isValidFilehostUrl("http://localhost:3000/")).toBe(true);
    expect(isValidFilehostUrl("ftp://img.example.com")).toBe(false);
    expect(isValidFilehostUrl("img.example.com")).toBe(false);
  });

  it("builds the upload endpoint from a bare domain or a full URL", () => {
    expect(ziplineUploadEndpoint("https://img.example.com")).toBe(
      "https://img.example.com/api/upload",
    );
    expect(ziplineUploadEndpoint("https://img.example.com/")).toBe(
      "https://img.example.com/api/upload",
    );
    expect(ziplineUploadEndpoint("https://img.example.com/api/upload")).toBe(
      "https://img.example.com/api/upload",
    );
    expect(ziplineUploadEndpoint("https://img.example.com/zipline/")).toBe(
      "https://img.example.com/zipline/api/upload",
    );
  });
});

describe("store", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    vi.mocked(localStorage.getItem).mockImplementation(
      (k) => store.get(k) ?? null,
    );
    vi.mocked(localStorage.setItem).mockImplementation((k, v) => {
      store.set(k, v);
    });
    vi.mocked(localStorage.removeItem).mockImplementation((k) => {
      store.delete(k);
    });
    resetUserFilehostForTests();
  });
  afterEach(() => {
    vi.mocked(localStorage.getItem).mockReset();
    vi.mocked(localStorage.setItem).mockReset();
    vi.mocked(localStorage.removeItem).mockReset();
    resetUserFilehostForTests();
  });

  it("is empty by default and persists what is saved", () => {
    expect(getUserFilehost()).toEqual({
      url: "",
      token: "",
      expiry: "",
      perUpload: false,
      linkDomain: "",
    });
    expect(userFilehostOrigin()).toBeNull();
    setUserFilehost({
      url: " https://img.example.com/ ",
      token: " tok ",
      expiry: "",
    });
    expect(getUserFilehost()).toEqual({
      url: "https://img.example.com",
      token: "tok",
      expiry: "",
      perUpload: false,
      linkDomain: "",
    });
    expect(userFilehostOrigin()).toBe("https://img.example.com");
    resetUserFilehostForTests();
    expect(getUserFilehost()).toEqual({
      url: "https://img.example.com",
      token: "tok",
      expiry: "",
      perUpload: false,
      linkDomain: "",
    });
  });

  it("clearing the URL removes the token and expiry too", () => {
    setUserFilehost({
      url: "https://img.example.com",
      token: "tok",
      expiry: "1d",
    });
    setUserFilehost({ url: "", token: "tok", expiry: "1d" });
    expect(getUserFilehost()).toEqual({
      url: "",
      token: "",
      expiry: "",
      perUpload: false,
      linkDomain: "",
    });
    expect(localStorage.getItem("obby.userFilehost.token")).toBeNull();
    expect(localStorage.getItem("obby.userFilehost.expiry")).toBeNull();
  });

  it("persists the expiry and removes it when set back to never", () => {
    setUserFilehost({
      url: "https://img.example.com",
      token: "tok",
      expiry: "1d",
    });
    expect(localStorage.getItem("obby.userFilehost.expiry")).toBe("1d");
    resetUserFilehostForTests();
    expect(getUserFilehost().expiry).toBe("1d");
    setUserFilehost({
      url: "https://img.example.com",
      token: "tok",
      expiry: "",
    });
    expect(localStorage.getItem("obby.userFilehost.expiry")).toBeNull();
  });

  it("loads an unknown stored expiry, or one without a host, as never", () => {
    store.set("obby.userFilehost.url", "https://img.example.com");
    store.set("obby.userFilehost.expiry", "2 weeks");
    expect(getUserFilehost().expiry).toBe("");
    resetUserFilehostForTests();
    store.delete("obby.userFilehost.url");
    store.set("obby.userFilehost.expiry", "1d");
    expect(getUserFilehost().expiry).toBe("");
  });

  it("persists the per-upload choice and drops it without a host", () => {
    setUserFilehost({
      url: "https://img.example.com",
      token: "tok",
      expiry: "1d",
      perUpload: true,
    });
    expect(getUserFilehost().perUpload).toBe(true);
    expect(localStorage.getItem("obby.userFilehost.perUpload")).toBe("1");
    resetUserFilehostForTests();
    expect(getUserFilehost().perUpload).toBe(true);
    setUserFilehost({ url: "", token: "", expiry: "1d", perUpload: true });
    expect(getUserFilehost().perUpload).toBe(false);
    expect(localStorage.getItem("obby.userFilehost.perUpload")).toBeNull();
  });

  it("loads a stored per-upload choice without a host as off", () => {
    store.set("obby.userFilehost.perUpload", "1");
    expect(getUserFilehost().perUpload).toBe(false);
  });

  it("persists the link domain and drops it without a host", () => {
    setUserFilehost({
      url: "https://img.example.com",
      token: "tok",
      expiry: "",
      linkDomain: " https://Links.Example.com/ ",
    });
    expect(getUserFilehost().linkDomain).toBe("links.example.com");
    expect(localStorage.getItem("obby.userFilehost.linkDomain")).toBe(
      "links.example.com",
    );
    resetUserFilehostForTests();
    expect(getUserFilehost().linkDomain).toBe("links.example.com");
    setUserFilehost({
      url: "",
      token: "",
      expiry: "",
      linkDomain: "links.example.com",
    });
    expect(getUserFilehost().linkDomain).toBe("");
    expect(localStorage.getItem("obby.userFilehost.linkDomain")).toBeNull();
  });

  it("stores no link domain for a value that is not a domain", () => {
    setUserFilehost({
      url: "https://img.example.com",
      token: "tok",
      expiry: "",
      linkDomain: "a.example.com, b.example.com",
    });
    expect(getUserFilehost().linkDomain).toBe("");
    expect(localStorage.getItem("obby.userFilehost.linkDomain")).toBeNull();
  });

  it("loads a stored link domain without a host, or a broken one, as empty", () => {
    store.set("obby.userFilehost.linkDomain", "links.example.com");
    expect(getUserFilehost().linkDomain).toBe("");
    resetUserFilehostForTests();
    store.set("obby.userFilehost.url", "https://img.example.com");
    store.set("obby.userFilehost.linkDomain", "not a domain");
    expect(getUserFilehost().linkDomain).toBe("");
  });

  it("lists the host and the link domain as the user's origins", () => {
    expect(userFilehostOrigins()).toEqual([]);
    setUserFilehost({ url: "https://img.example.com", token: "", expiry: "" });
    expect(userFilehostOrigins()).toEqual(["https://img.example.com"]);
    setUserFilehost({
      url: "https://img.example.com",
      token: "",
      expiry: "",
      linkDomain: "links.example.com",
    });
    expect(userFilehostOrigins()).toEqual([
      "https://img.example.com",
      "https://links.example.com",
    ]);
    setUserFilehost({
      url: "http://zipline.lan:3000",
      token: "",
      expiry: "",
      linkDomain: "links.example.com",
    });
    expect(userFilehostOrigins()).toEqual([
      "http://zipline.lan:3000",
      "https://links.example.com",
      "http://links.example.com",
    ]);
  });

  it("notifies subscribers", () => {
    const fn = vi.fn();
    const unsub = subscribeUserFilehost(fn);
    setUserFilehost({ url: "https://img.example.com", token: "", expiry: "" });
    expect(fn).toHaveBeenCalledTimes(1);
    unsub();
  });
});

describe("expiryHeaders / toUploadExpiry", () => {
  it("sends nothing for never and both Zipline headers for a time", () => {
    expect(expiryHeaders("")).toEqual({});
    for (const v of ["1h", "1d", "7d"] as const) {
      expect(expiryHeaders(v)).toEqual({
        "expires-at": v,
        "x-zipline-deletes-at": v,
      });
    }
  });

  it("keeps only the listed values", () => {
    expect(toUploadExpiry("1d")).toBe("1d");
    for (const v of ["", "3 fortnights", "1D", "never", "1d\r\nx-evil: 1"]) {
      expect(toUploadExpiry(v)).toBe("");
    }
  });
});

describe("normalizeLinkDomain / linkDomainHeaders", () => {
  it("keeps a plain domain, with or without a port", () => {
    expect(normalizeLinkDomain("")).toBe("");
    expect(normalizeLinkDomain("   ")).toBe("");
    expect(normalizeLinkDomain("img.example.com")).toBe("img.example.com");
    expect(normalizeLinkDomain(" IMG.Example.com ")).toBe("img.example.com");
    expect(normalizeLinkDomain("img.example.com:8443")).toBe(
      "img.example.com:8443",
    );
    expect(normalizeLinkDomain("localhost")).toBe("localhost");
  });

  it("reduces a pasted address to its host", () => {
    expect(normalizeLinkDomain("https://img.example.com")).toBe(
      "img.example.com",
    );
    expect(normalizeLinkDomain("http://img.example.com/")).toBe(
      "img.example.com",
    );
  });

  it("refuses anything that is not one domain", () => {
    for (const bad of [
      "a.example.com, b.example.com",
      "a.example.com b.example.com",
      "img.example.com/u",
      "https://img.example.com/u/abc.png",
      "user@img.example.com",
      "img.example.com?x=1",
      "img.example.com#top",
      "[::1]",
      "-img.example.com",
      "https://",
    ]) {
      expect(normalizeLinkDomain(bad), bad).toBeNull();
    }
  });

  it("sends nothing for an empty domain and the Zipline header for a set one", () => {
    expect(linkDomainHeaders("")).toEqual({});
    expect(linkDomainHeaders("links.example.com")).toEqual({
      "x-zipline-domain": "links.example.com",
    });
  });
});
