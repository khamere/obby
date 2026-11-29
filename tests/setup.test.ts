import type { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";

// jsdom reports a missing browser API on its virtual console, which prints it
// to stderr while the test still passes.
const virtualConsole = (window as unknown as { _virtualConsole: EventEmitter })
  ._virtualConsole;

describe("test environment media stubs", () => {
  it.each(["play", "pause", "load"] as const)(
    "%s on a media element reports no missing jsdom API",
    (method) => {
      const errors: Error[] = [];
      const onError = (error: Error) => errors.push(error);
      virtualConsole.on("jsdomError", onError);
      try {
        void document.createElement("audio")[method]();
      } finally {
        virtualConsole.off("jsdomError", onError);
      }
      expect(errors.map((e) => e.message)).toEqual([]);
    },
  );
});
