import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

// Vite and esbuild refuse to load under jsdom, so we read the build options
// from the config in a plain Node process.
function buildOptionsWith(env: Record<string, string>) {
  const childEnv = { ...process.env };
  delete childEnv.TAURI_DEBUG;
  delete childEnv.TAURI_ENV_DEBUG;
  const configUrl = pathToFileURL(path.resolve("vite.config.ts")).href;
  const output = execFileSync(
    process.execPath,
    [
      "--experimental-strip-types",
      "--no-warnings",
      "--input-type=module",
      "-e",
      `const { default: config } = await import(${JSON.stringify(configUrl)});
       const { build } = config({ command: "build", mode: "production" });
       console.log(JSON.stringify({ minify: build.minify, sourcemap: build.sourcemap }));`,
    ],
    { env: { ...childEnv, ...env }, encoding: "utf8" },
  );
  return JSON.parse(output.trim().split("\n").pop() ?? "{}");
}

describe("vite build options for Tauri", () => {
  it("keeps a Tauri 2 debug build readable with sourcemaps", () => {
    expect(buildOptionsWith({ TAURI_ENV_DEBUG: "true" })).toEqual({
      minify: false,
      sourcemap: true,
    });
  });

  it("minifies a Tauri 2 release build without sourcemaps", () => {
    expect(buildOptionsWith({ TAURI_ENV_DEBUG: "false" })).toEqual({
      minify: "esbuild",
      sourcemap: false,
    });
  });

  it("minifies a web build without sourcemaps", () => {
    expect(buildOptionsWith({})).toEqual({
      minify: "esbuild",
      sourcemap: false,
    });
  });

  it("keeps a Tauri 1 debug build readable with sourcemaps", () => {
    expect(buildOptionsWith({ TAURI_DEBUG: "true" })).toEqual({
      minify: false,
      sourcemap: true,
    });
  });
});

function chunksFor(ids: string[]): Record<string, string | null> {
  const configUrl = pathToFileURL(path.resolve("vite.config.ts")).href;
  const output = execFileSync(
    process.execPath,
    [
      "--experimental-strip-types",
      "--no-warnings",
      "--input-type=module",
      "-e",
      `const { default: config } = await import(${JSON.stringify(configUrl)});
       const { build } = config({ command: "build", mode: "production" });
       const chunkOf = build.rollupOptions.output.manualChunks;
       const ids = ${JSON.stringify(ids)};
       console.log(JSON.stringify(Object.fromEntries(ids.map((id) => [id, chunkOf(id) ?? null]))));`,
    ],
    { encoding: "utf8" },
  );
  return JSON.parse(output.trim().split("\n").pop() ?? "{}");
}

describe("vite vendor chunks", () => {
  it("assigns every file of a vendor package, entry points such as react-dom/client included", () => {
    const nm = "/app/node_modules";
    expect(
      chunksFor([
        `${nm}/react/index.js`,
        `${nm}/react-dom/client.js`,
        `${nm}/react-dom/cjs/react-dom-client.production.js`,
        `${nm}/scheduler/index.js`,
        `${nm}/react-router/dist/development/index.mjs`,
        `${nm}/react-router-dom/dist/index.mjs`,
        `${nm}/zustand/esm/react/shallow.mjs`,
        `${nm}/marked/lib/marked.esm.js`,
        `${nm}/react-icons/fa/index.mjs`,
        `${nm}/emoji-picker-react/dist/emoji-picker-react.esm.js`,
        `${nm}/@tauri-apps/api/core.js`,
        "/app/src/main.tsx",
      ]),
    ).toEqual({
      [`${nm}/react/index.js`]: "vendor-react",
      [`${nm}/react-dom/client.js`]: "vendor-react",
      [`${nm}/react-dom/cjs/react-dom-client.production.js`]: "vendor-react",
      [`${nm}/scheduler/index.js`]: "vendor-react",
      [`${nm}/react-router/dist/development/index.mjs`]: "vendor-react",
      [`${nm}/react-router-dom/dist/index.mjs`]: "vendor-react",
      [`${nm}/zustand/esm/react/shallow.mjs`]: "vendor-zustand",
      [`${nm}/marked/lib/marked.esm.js`]: "vendor-markdown",
      [`${nm}/react-icons/fa/index.mjs`]: null,
      [`${nm}/emoji-picker-react/dist/emoji-picker-react.esm.js`]: null,
      [`${nm}/@tauri-apps/api/core.js`]: null,
      "/app/src/main.tsx": null,
    });
  });
});
