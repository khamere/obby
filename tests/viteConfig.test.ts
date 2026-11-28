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
