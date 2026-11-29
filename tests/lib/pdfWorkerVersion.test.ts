import { createRequire } from "node:module";
import { expect, test } from "vitest";

const requireFromApp = createRequire(import.meta.url);

// We bundle the worker from the pdfjs-dist our code resolves, react-pdf loads the library from the copy
// it resolves, and pdf.js refuses a worker whose version differs from the library's.
test("the bundled pdf.js worker has the version react-pdf loads", () => {
  const requireFromReactPdf = createRequire(
    requireFromApp.resolve("react-pdf"),
  );
  expect(requireFromApp("pdfjs-dist/package.json").version).toBe(
    requireFromReactPdf("pdfjs-dist/package.json").version,
  );
});
