import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import type * as BabelParser from "../app/node_modules/@babel/parser/lib/index.js";
import type { Node } from "../app/node_modules/@babel/types/lib/index.js";

const appRoot = resolve(import.meta.dirname, "../app");
const sourceRoot = resolve(appRoot, "src");
// Reuse the installed TS+JSX parser. TS7 no longer exposes createSourceFile.
const parse: typeof BabelParser.parse = createRequire(resolve(appRoot, "package.json"))("@babel/parser").parse;
const forbidden = new Set(["table", "th", "td", "tr", "thead", "tbody", "button", "input", "select", "textarea", "label"]);

function rawJsxViolations(path: string, source: string) {
  if (path.startsWith("components/ui/")) return [];
  const file = parse(source, { sourceType: "unambiguous", plugins: path.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"] });
  const failures: string[] = [];
  function visit(node: Node) {
    if (node.type === "JSXOpeningElement" && node.name.type === "JSXIdentifier" && forbidden.has(node.name.name)) {
      failures.push(`${path}:${node.loc?.start.line ?? 1}:${(node.loc?.start.column ?? 0) + 1}: <${node.name.name}> - compose the stock ui component instead`);
    }
    for (const value of Object.values(node)) {
      const children = Array.isArray(value) ? value : [value];
      for (const child of children) {
        if (child && typeof child === "object" && typeof child.type === "string") visit(child);
      }
    }
  }
  visit(file);
  return failures;
}

test("feature JSX composes shared controls and tables rather than raw native equivalents", () => {
  const paths = Array.from(new Bun.Glob("**/*.{ts,tsx}").scanSync({ cwd: sourceRoot })).sort();
  expect(paths.length).toBeGreaterThan(0);
  const failures = paths.flatMap((path) => rawJsxViolations(path, readFileSync(resolve(sourceRoot, path), "utf8")));
  expect(failures, failures.join("\n")).toEqual([]);
});

test("raw button mutation and every forbidden tag are caught, including multiline JSX", () => {
  for (const tag of forbidden) {
    expect(rawJsxViolations("components/mutant.tsx", `const element = <${tag}\n data-label=\"a > b\"\n />;`), tag).toHaveLength(1);
    expect(rawJsxViolations("components/mutant.tsx", `const element = <${tag}>{value}</${tag}>;`), tag).toHaveLength(1);
  }
  expect(rawJsxViolations("components/mutant.tsx", "const element = <Button asChild><button>Save</button></Button>;")).toHaveLength(1);
  expect(rawJsxViolations("components/mutant.tsx", "const element = <><div />{ready && <button />}</>;")).toHaveLength(1);
});

test("the JSX gate ignores comments, strings, component names and stock ui internals", () => {
  const source = `
    // <button />
    /* <input /> */
    const example = \"<table><tr><td>not JSX</td></tr></table>\";
    const template = \`<textarea />\`;
    type Props = React.ComponentProps<\"button\">;
    const element = <><Button /><Table /><controls.button /><div>{\"<select />\"}</div></>;
  `;
  expect(rawJsxViolations("components/readable.tsx", source)).toEqual([]);
  expect(rawJsxViolations("components/ui/button.tsx", "const element = <button />;")).toEqual([]);
  expect(rawJsxViolations("components/ui-lookalike/button.tsx", "const element = <button />;")).toHaveLength(1);
});
