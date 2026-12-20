import { expect, mock, test } from "bun:test";
import { createRequire } from "node:module";

// Existing evidence tests cover producer resolution; this renders the actual PDF toolbar.
// pdf.js needs a browser canvas, which the toolbar itself does not use.
mock.module("../app/node_modules/react-pdf", () => ({
  Document: () => null,
  Page: () => null,
  pdfjs: { GlobalWorkerOptions: {} },
}));
// Load after the browser-only dependency is mocked; static imports run before mock.module.
const { default: PdfView } = await import("../app/src/components/pdf-view");
const appRequire = createRequire(new URL("../app/package.json", import.meta.url));
const { createElement } = appRequire("react");
const { renderToStaticMarkup } = appRequire("react-dom/server");

test("a source default page is navigation, not an evidence citation", () => {
  const html = renderToStaticMarkup(createElement(PdfView, {
    url: "/synthetic.pdf", startPage: 9, cited: true, quote: "Synthetic quoted passage",
  }));
  expect(html).toContain("Page not cited.");
  expect(html).toContain("Reference p. 9");
  expect(html).not.toContain("Cited p.");
});

test("only the evidence page earns a cited-page label", () => {
  const html = renderToStaticMarkup(createElement(PdfView, {
    url: "/synthetic.pdf", startPage: 3, citationPage: 3, cited: true,
  }));
  expect(html).toContain("Cited p. 3");
  expect(html).not.toContain("Page not cited.");
});
