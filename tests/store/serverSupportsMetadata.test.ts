import { describe, expect, test } from "vitest";
import type { AppState } from "../../src/store";
import { serverSupportsMetadata } from "../../src/store/helpers";

function stateWith(
  capabilities: string[],
  capabilityValues?: Record<string, string>,
): AppState {
  return {
    servers: [{ id: "srv", capabilities, capabilityValues }],
  } as unknown as AppState;
}

describe("serverSupportsMetadata", () => {
  test("treats a server that takes no keys as one without METADATA", () => {
    const state = stateWith(["draft/metadata-2"], {
      "draft/metadata-2": "before-connect,max-keys=0,max-value-bytes=1",
    });
    expect(serverSupportsMetadata(state, "srv")).toBe(false);
  });

  test("supports a server that takes keys", () => {
    const state = stateWith(["draft/metadata-2", "draft/metadata-3"], {
      "draft/metadata-2": "before-connect,max-subs=100,max-keys=100",
      "draft/metadata-3": "before-connect,max-subs=100,max-keys=100",
    });
    expect(serverSupportsMetadata(state, "srv")).toBe(true);
  });

  test("supports a server that names no key limit", () => {
    expect(serverSupportsMetadata(stateWith(["draft/metadata-2"]), "srv")).toBe(
      true,
    );
  });

  test("reads a limit of ten as one that takes keys", () => {
    const state = stateWith(["draft/metadata-2"], {
      "draft/metadata-2": "max-keys=10",
    });
    expect(serverSupportsMetadata(state, "srv")).toBe(true);
  });

  test("does not support a server without the capability", () => {
    expect(serverSupportsMetadata(stateWith(["batch"]), "srv")).toBe(false);
  });
});
