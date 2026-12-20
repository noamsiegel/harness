import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import type * as BabelParser from "../app/node_modules/@babel/parser/lib/index.js";
import type { Node } from "../app/node_modules/@babel/types/lib/index.js";

const appRoot = resolve(import.meta.dirname, "../app");
const sourceRoot = resolve(appRoot, "src");
const parse: typeof BabelParser.parse = createRequire(resolve(appRoot, "package.json"))("@babel/parser").parse;
type Allowance = { count: number; reason: string };

// Stock Nova escapes stay token-specific and count-bounded. These are not permission
// for feature code to shrink controls or recreate typography/color roles.
const allowances: Record<string, Record<string, Allowance>> = {
  "components/ui/alert.tsx": {
    "grid-cols-[auto_1fr]": { count: 1, reason: "Stock icon/content grid." },
  },
  "components/ui/badge.tsx": {
    "h-5": { count: 1, reason: "Noninteractive stock badge, not a target." },
    "ring-[3px]": { count: 1, reason: "Stock focus ring." },
  },
  "components/ui/button.tsx": {
    "h-6": { count: 1, reason: "Stock xs variant meets the 24 CSS px target floor." },
    "bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]": { count: 1, reason: "Stock secondary hover derives from semantic tokens." },
    "rounded-[min(var(--radius-md),10px)]": { count: 2, reason: "Stock xs and icon-xs radius." },
    "rounded-[min(var(--radius-md),12px)]": { count: 2, reason: "Stock sm and icon-sm radius." },
    "text-[0.8rem]": { count: 1, reason: "Unchanged stock sm variant, above the 12px floor." },
  },
  "components/ui/card.tsx": {
    "gap-(--card-spacing)": { count: 1, reason: "Stock size-dependent card spacing." },
    "py-(--card-spacing)": { count: 1, reason: "Stock size-dependent card spacing." },
    "px-(--card-spacing)": { count: 2, reason: "Stock header/content spacing." },
    "pb-(--card-spacing)": { count: 1, reason: "Stock bordered-header spacing." },
    "p-(--card-spacing)": { count: 1, reason: "Stock footer spacing." },
    "[--card-spacing:--spacing(4)]": { count: 1, reason: "Stock default card spacing variable." },
    "[--card-spacing:--spacing(3)]": { count: 1, reason: "Stock small card spacing variable." },
    "grid-cols-[1fr_auto]": { count: 1, reason: "Stock title/action grid." },
    "grid-rows-[auto_auto]": { count: 1, reason: "Stock title/description grid." },
  },
  "components/ui/dropdown-menu.tsx": {
    "max-h-(--radix-dropdown-menu-content-available-height)": { count: 1, reason: "Stock Radix available viewport height." },
    "w-(--radix-dropdown-menu-trigger-width)": { count: 1, reason: "Stock Radix trigger width." },
    "origin-(--radix-dropdown-menu-content-transform-origin)": { count: 2, reason: "Stock Radix menu animation origin." },
    "min-w-[96px]": { count: 1, reason: "Unmodified stock submenu minimum width, not density." },
  },
  "components/ui/field.tsx": {
    "h-5": { count: 1, reason: "Noninteractive field separator." },
  },
  "components/ui/input.tsx": {
    "h-6": { count: 1, reason: "Stock file-selector subcontrol; input itself is h-8." },
  },
  "components/ui/item.tsx": {
    "ring-[3px]": { count: 1, reason: "Stock item focus ring." },
  },
  "components/ui/kbd.tsx": {
    "h-5": { count: 1, reason: "Noninteractive keyboard hint." },
  },
  "components/ui/native-select.tsx": {
    "rounded-[min(var(--radius-md),10px)]": { count: 1, reason: "Stock small-select radius." },
    "bg-[Canvas]": { count: 2, reason: "Stock option/optgroup native system colors, not a literal palette." },
    "text-[CanvasText]": { count: 2, reason: "Stock option/optgroup native system colors, not a literal palette." },
  },
  "components/ui/scroll-area.tsx": {
    "rounded-[inherit]": { count: 1, reason: "Stock viewport inherits the container radius." },
    "transition-[color,box-shadow]": { count: 1, reason: "Stock viewport focus transition." },
    "ring-[3px]": { count: 1, reason: "Stock viewport focus ring." },
  },
  "components/ui/sheet.tsx": {
    "bg-black/10": { count: 1, reason: "Stock translucent sheet scrim, not a feature palette choice." },
  },
  "components/ui/sidebar.tsx": {
    "w-(--sidebar-width)": { count: 4, reason: "Stock runtime sidebar widths across layout states." },
    "w-(--sidebar-width-icon)": { count: 2, reason: "Stock collapsed runtime sidebar width." },
    "w-[calc(var(--sidebar-width-icon)+(--spacing(4)))]": { count: 1, reason: "Stock inset sidebar gap." },
    "w-[calc(var(--sidebar-width-icon)+(--spacing(4))+2px)]": { count: 1, reason: "Stock floating sidebar border accounting." },
    "left-[calc(var(--sidebar-width)*-1)]": { count: 1, reason: "Stock left offcanvas placement." },
    "right-[calc(var(--sidebar-width)*-1)]": { count: 1, reason: "Stock right offcanvas placement." },
    "transition-[width]": { count: 1, reason: "Stock sidebar gap animation." },
    "transition-[left,right,width]": { count: 1, reason: "Stock offcanvas animation." },
    "transition-[margin,opacity]": { count: 1, reason: "Stock group-label animation." },
    "transition-[width,height,padding]": { count: 1, reason: "Stock menu collapse animation." },
    "w-[2px]": { count: 1, reason: "Stock decorative rail, not its hit target." },
    "shadow-[0_0_0_1px_var(--sidebar-border)]": { count: 1, reason: "Stock outline menu uses semantic border token." },
    "shadow-[0_0_0_1px_var(--sidebar-accent)]": { count: 1, reason: "Stock hovered outline uses semantic accent token." },
    "max-w-(--skeleton-width)": { count: 1, reason: "Stock randomized skeleton width." },
    "h-5": { count: 1, reason: "Stock noninteractive sidebar badge." },
  },
  "components/ui/tabs.tsx": {
    "p-[3px]": { count: 1, reason: "Stock tab-list inset." },
    "h-[calc(100%-1px)]": { count: 1, reason: "Stock trigger/list border accounting." },
    "ring-[3px]": { count: 1, reason: "Stock tab focus ring." },
    "bottom-[-5px]": { count: 1, reason: "Stock line-variant active indicator." },
  },
  "components/ui/tooltip.tsx": {
    "origin-(--radix-tooltip-content-transform-origin)": { count: 1, reason: "Radix runtime tooltip origin." },
    "translate-y-[calc(-50%_-_2px)]": { count: 1, reason: "Stock tooltip arrow alignment." },
    "rounded-[2px]": { count: 1, reason: "Stock decorative tooltip arrow." },
  },
  // Composition exceptions are structural only: fluid grids/flex, container
  // reflow thresholds and document aspect ratios. Never fixed-pixel density.
  "components/answer-form.tsx": {
    "@min-[44rem]": { count: 9, reason: "Comparison rows reflow into cards below their container threshold." },
    "grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))]": { count: 1, reason: "Agreed values use fluid readable columns." },
    "flex-[1_1_12rem]": { count: 1, reason: "Decision control wraps without fixed width." },
    "flex-[1_1_20rem]": { count: 3, reason: "Summary, reviewer rationale and save guidance wrap without shrinking." },
    "flex-[1_1_16rem]": { count: 1, reason: "Supporting footer content wraps without shrinking." },
  },
  "components/pdf-view.tsx": {
    "aspect-[8.5/11]": { count: 1, reason: "Document-shaped loading placeholder, not text/control sizing." },
  },
  "components/source-viewer.tsx": {
    "bg-white": { count: 1, reason: "Source HTML retains its original white document canvas, independent of the app theme." },
    "aspect-[8.5/11]": { count: 1, reason: "Document-shaped loading placeholder." },
  },
  "routes/review.tsx": {
    "@min-[72rem]": { count: 5, reason: "Workspace stacks below the decision/source container threshold." },
    "@min-[44rem]": { count: 1, reason: "Compact facts wrap into three labelled pairs when the decision column has room." },
    "grid-rows-[minmax(0,1fr)]": { count: 1, reason: "Scrollable workspace remains within its available height." },
    "grid-cols-[minmax(0,2fr)_minmax(0,1fr)]": { count: 1, reason: "Fluid decision/source split; no fixed column widths." },
    "grid-cols-[auto_minmax(0,1fr)]": { count: 1, reason: "Facts labels size to their content; values use the remaining width." },
  },
};

// Split variants only at top level: selector/property colons are not separators.
function classParts(token: string) {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let quote = "";
  for (let index = 0; index < token.length; index++) {
    const char = token[index];
    if (char === "\\") { index++; continue; }
    if (quote) { if (char === quote) quote = ""; continue; }
    if (char === "'" || char === '"') { quote = char; continue; }
    if (char === "[" || char === "(") depth++;
    if (char === "]" || char === ")") depth--;
    if (char === ":" && depth === 0) {
      parts.push(token.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(token.slice(start).replace(/^!|!$/g, ""));
  return parts;
}

const layoutText = /^text-(?:left|right|center|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip)$/;
const palette = /^(?:bg|text|border(?:-[xytrblse])?|ring|outline|fill|stroke|shadow|from|via|to|accent|caret|decoration)-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d+|black|white)(?:\/.*)?$/;

function violations(path: string, source: string) {
  const counts = new Map<string, number>();
  const failures: string[] = [];
  const file = parse(source, { sourceType: "unambiguous", plugins: path.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"] });
  function visit(node: Node) {
    if (node.type === "StringLiteral" || node.type === "DirectiveLiteral" || node.type === "TemplateElement") {
      const text = node.type === "TemplateElement" ? node.value.cooked ?? node.value.raw : node.value;
      for (const token of text.split(/\s+/)) {
        const parts = classParts(token);
        const utility = parts.at(-1)!;
        const line = node.loc?.start.line ?? 1;
        const featureType = !path.startsWith("components/ui/") &&
          (/^(?:font-|type-)/.test(utility) || (utility.startsWith("text-") && !layoutText.test(utility)));
        const hardcoded = palette.test(utility);
        if (featureType) {
          failures.push(`${path}:${line}: ${token} - use a shared typography/component role`);
          continue;
        }
        const guarded = parts.filter((part, index) =>
          index === parts.length - 1
            ? /-\[|-\(|^\[[^\]]*:/.test(part) || /^h-[56]$/.test(part) || hardcoded
            : /^@(?:min|max)-\[/.test(part));
        for (const part of guarded) {
          const count = (counts.get(part) ?? 0) + 1;
          counts.set(part, count);
          const allowance = allowances[path]?.[part];
          if (allowance?.reason.trim() && count <= allowance.count) continue;
          failures.push(`${path}:${line}: ${token} - use semantic colors/stock sizing or a count-bound documented exception`);
        }
      }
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

test("review source uses shared typography, semantic colors and count-bound stock sizing", () => {
  const paths = Array.from(new Bun.Glob("**/*.{ts,tsx}").scanSync({ cwd: sourceRoot })).sort();
  expect(paths.length).toBeGreaterThan(0);
  const failures = [
    ...paths.flatMap((path) => violations(path, readFileSync(resolve(sourceRoot, path), "utf8"))),
    ...["decision-example.tsx", "components/decision-items.tsx"].flatMap(path => violations(`document-starter/${path}`, readFileSync(resolve(appRoot, "../document-starter/src", path), "utf8"))),
  ];
  expect(failures, failures.join("\n")).toEqual([]);
});

test("layout detector rejects text-[13px], typography, color and arbitrary-value mutations", () => {
  for (const token of ["text-[13px]", "md:text-[11.5px]", "text-sm", "text-muted-foreground", "[&_span]:font-semibold", "font-mono", "type-body", "size-[20px]", "h-[24px]", "w-[300px]", "min-h-[112px]", "max-w-[400px]", "h-5", "[&_input]:h-6", "bg-[#fff]", "dark:bg-red-500", "w-(--custom)", "[color:red]", "@min-[44rem]:grid"]) {
    expect(violations("components/mutant.tsx", `<div className="${token}" />`), token).toHaveLength(1);
  }
  expect(violations("components/ui/button.tsx", '"h-6" + "h-6"')).toHaveLength(1);
  expect(violations("components/answer-form.tsx", '"flex-[1_1_12rem] flex-[1_1_12rem]"')).toHaveLength(1);
  expect(violations("components/readable.tsx", '"text-left md:text-center text-wrap text-balance h-8 min-h-24 w-full max-w-lg size-6"')).toEqual([]);
  expect(violations("components/ui/typography.tsx", '"text-sm text-muted-foreground font-medium"')).toEqual([]);
  expect(violations("components/answer-form.tsx", '"@min-[44rem]:grid-cols-2"')).toEqual([]);
  expect(violations("components/source-viewer.tsx", '"bg-white bg-white"')).toHaveLength(1);
  expect(violations("components/source-viewer.tsx", '"bg-white/50"')).toHaveLength(1);
  expect(violations("components/ui/card.tsx", '"[--card-spacing:--spacing(4)]"')).toEqual([]);
});

test("active oxlint plugin exceptions are covered by token-specific counted allowances", () => {
  const config = JSON.parse(readFileSync(resolve(appRoot, ".oxlintrc.json"), "utf8"));
  expect(config.jsPlugins).toContain("oxlint-tailwindcss");
  expect(config.settings.tailwindcss.entryPoint).toBe("src/index.css");
  expect(config.rules["tailwindcss/no-hardcoded-colors"]).toBe("error");
  expect(config.rules["tailwindcss/no-default-palette"]).toBe("error");
  expect(config.overrides.filter((override: { rules: Record<string, unknown> }) => override.rules["tailwindcss/no-default-palette"])).toEqual([
    { files: ["src/components/source-viewer.tsx"], rules: { "tailwindcss/no-default-palette": ["error", { allow: ["white"] }] } },
    { files: ["src/components/ui/sheet.tsx"], rules: { "tailwindcss/no-default-palette": ["error", { allow: ["black"] }] } },
  ]);
  const entries = [config.rules["tailwindcss/no-arbitrary-value"], ...config.overrides.map((override: { rules: Record<string, unknown> }) => override.rules["tailwindcss/no-arbitrary-value"]).filter(Boolean)];
  const documented = new Set(Object.values(allowances).flatMap((tokens) => Object.keys(tokens)));
  for (const [severity, options] of entries) {
    expect(severity).toBe("error");
    expect(options.allowVariables ?? "none").toBe("none");
    for (const token of options.allow) expect(documented.has(token), token).toBe(true);
  }
  const restriction = config.overrides.find((override: { files: string[] }) => override.files.includes("src/components/ui/**"));
  expect(restriction.rules["tailwindcss/no-restricted-classes"]).toBe("off");
  expect(config.rules["tailwindcss/no-restricted-classes"][0]).toBe("error");
});
