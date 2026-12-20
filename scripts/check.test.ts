import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkRepo } from "./check.ts";

const valid = { name: "demo", description: "Teach an invented example. Use when explaining a demo.", license: "MIT" };
const skill = (metadata: unknown = valid, body = "# Demo\n") => `---\n${Bun.YAML.stringify(metadata)}\n---\n\n${body}`;
const license = await readFile(new URL("../LICENSE", import.meta.url), "utf8");
async function fixture(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "skills-check-"));
  try {
    await mkdir(join(root, "skills/demo"), { recursive: true });
    await mkdir(join(root, ".claude-plugin"));
    await writeFile(join(root, "skills/demo/SKILL.md"), skill());
    await writeFile(join(root, "skills/demo/LICENSE"), license);
    await writeFile(join(root, ".claude-plugin/marketplace.json"), JSON.stringify({ plugins: [{ name: "demo", source: "./", strict: false, skills: ["./skills/demo"] }] }));
    for (const args of [["init", "-q"], ["add", "."]]) {
      const git = Bun.spawnSync(["git", "-C", root, ...args]);
      if (git.exitCode) throw new Error(git.stderr.toString());
    }
    expect((await checkRepo(root)).failures).toEqual([]);
    await run(root);
  } finally { await rm(root, { recursive: true, force: true }); }
}

for (const [label, patch, message] of [
  ["uppercase name", { name: "Demo" }, "frontmatter name must be 1-64"],
  ["consecutive hyphens", { name: "de--mo" }, "frontmatter name must be 1-64"],
  ["leading hyphen", { name: "-demo" }, "frontmatter name must be 1-64"],
  ["trailing hyphen", { name: "demo-" }, "frontmatter name must be 1-64"],
  ["long name", { name: "a".repeat(65) }, "frontmatter name must be 1-64"],
  ["mismatched directory", { name: "other" }, "name must match directory"],
  ["non-string name", { name: 3 }, "frontmatter name must be 1-64"],
  ["long description", { description: "a".repeat(1025) }, "description must be a nonempty string"],
  ["empty description", { description: " " }, "description must be a nonempty string"],
  ["non-string description", { description: ["demo"] }, "description must be a nonempty string"],
  ["unknown key", { unexpected: "value" }, "unknown frontmatter key"],
  ["inherited key", { toString: "value" }, "unknown frontmatter key"],
  ["missing license field", { license: undefined }, "license must be MIT"],
  ["non-string license", { license: 7 }, "license must be MIT"],
  ["long compatibility", { compatibility: "a".repeat(501) }, "compatibility must be a nonempty string"],
  ["empty compatibility", { compatibility: "" }, "compatibility must be a nonempty string"],
  ["non-string compatibility", { compatibility: true }, "compatibility must be a nonempty string"],
  ["metadata scalar", { metadata: "wrong" }, "metadata must map strings to strings"],
  ["metadata array", { metadata: [] }, "metadata must map strings to strings"],
  ["metadata null", { metadata: null }, "metadata must map strings to strings"],
  ["metadata non-string value", { metadata: { version: 1 } }, "metadata must map strings to strings"],
  ["non-string allowed-tools", { "allowed-tools": ["Read"] }, "allowed-tools must be a string"],
] as const) {
  test(`frontmatter mutation: ${label}`, () => fixture(async root => {
    await writeFile(join(root, "skills/demo/SKILL.md"), skill({ ...valid, ...patch }));
    expect((await checkRepo(root)).failures.join("\n")).toContain(message);
    await writeFile(join(root, "skills/demo/SKILL.md"), skill());
    expect((await checkRepo(root)).failures).toEqual([]);
  }));
}

test("missing bundled LICENSE mutation", () => fixture(async root => {
  await rm(join(root, "skills/demo/LICENSE"));
  expect((await checkRepo(root)).failures.join("\n")).toContain("skill requires a LICENSE file");
  await writeFile(join(root, "skills/demo/LICENSE"), license);
  expect((await checkRepo(root)).failures).toEqual([]);
}));

for (const [label, body, message] of [
  ["broken link", "[missing](missing.md)", "broken link: missing.md"],
  ["broken anchor", "[missing](guide.md#missing)", "broken anchor: guide.md#missing"],
  ["escaping link", "[outside](../../OUTSIDE.md)", "link escapes skills/demo"],
  ["encoded escape", "[outside](%2e%2e/%2e%2e/OUTSIDE.md)", "link escapes skills/demo"],
  ["root-relative escape", "[outside](/OUTSIDE.md)", "link escapes skills/demo"],
  ["symlink escape", "[outside](escape.md)", "link escapes skills/demo"],
  ["reference definition", "[guide][ref]\n\n[ref]: guide.md#missing", "broken anchor: guide.md#missing"],
  ["image link", "![image](missing.png)", "broken link: missing.png"],
] as const) {
  test(`Markdown mutation: ${label}`, () => fixture(async root => {
    await writeFile(join(root, "skills/demo/guide.md"), "# Guide\n");
    await writeFile(join(root, "OUTSIDE.md"), "# Outside\n");
    await symlink(join(root, "OUTSIDE.md"), join(root, "skills/demo/escape.md"));
    await writeFile(join(root, "skills/demo/SKILL.md"), skill(valid, body));
    expect((await checkRepo(root)).failures.join("\n")).toContain(message);
    await writeFile(join(root, "skills/demo/SKILL.md"), skill());
    expect((await checkRepo(root)).failures).toEqual([]);
  }));
}

test("valid standalone skill, spec boundaries, heading slugs, code fences and owner notices", () => fixture(async root => {
  const body = [
    "# Demo", "[self](#demo)", "[guide](guide.md#hello-world)", "[duplicate](guide.md#hello-world-1)",
    "[collision](guide.md#hello-world-1-1)", "[setext](guide.md#another-heading)", "[Unicode](guide.md#café-你好)",
    "[punctuation](guide.md#use-code--links)", "[parentheses](guide(2).md#guide)", "[space](<space guide.md#guide>)",
    "[escaped](guide\\(2\\).md)", "[ref][guide]", "[guide]: guide.md#hello-world", "[web](https://example.com/missing)",
    "[formatted](guide.md#formatted-heading)", "[underscore](guide.md#snake_case)", "[entity](guide.md#entity-a)",
    "[mail](mailto:security@example.com)", "`[inline example](missing.md)`", "```md", "[example](missing.md)", "~~~", "```", "~~~md", "[example](missing.md)", "~~~",
  ].join("\n");
  await writeFile(join(root, "skills/demo/SKILL.md"), skill({ ...valid, description: "a".repeat(1024), compatibility: "a".repeat(500), metadata: { version: "1" }, "allowed-tools": "Read" }, body));
  await writeFile(join(root, "skills/demo/guide.md"), "# Hello, world!\n# Hello, world!\n# Hello-world-1\nAnother heading\n---\n# Café 你好\n# Use `code` & links\n# _Formatted_ **heading**   \n# snake_case\n# Entity &#X41;\n");
  for (const file of ["guide(2).md", "space guide.md"]) await writeFile(join(root, "skills/demo", file), "# Guide\n");
  expect(Bun.spawnSync(["git", "-C", root, "add", "."]).exitCode).toBe(0);
  expect((await checkRepo(root)).failures).toEqual([]);
}));
