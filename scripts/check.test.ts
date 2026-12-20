import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkRepo } from "./check.ts";
import { syncRules } from "./check-rules";

const valid = { name: "demo", description: "Teach an invented example. Use when explaining a demo.", license: "MIT" };
const skill = (metadata: unknown = valid, body = "# Demo\n") => `---\n${Bun.YAML.stringify(metadata)}\n---\n\n${body}`;
const license = await readFile(new URL("../LICENSE", import.meta.url), "utf8");
const bundle = { name: "harness", source: "./", strict: false, skills: ["./skills"] };
async function fixture(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "skills-check-"));
  try {
    await mkdir(join(root, "skills/demo"), { recursive: true });
    await mkdir(join(root, ".claude-plugin"));
    await writeFile(join(root, "skills/demo/SKILL.md"), skill());
    await writeFile(join(root, "skills/demo/LICENSE"), license);
    await writeFile(join(root, ".claude-plugin/marketplace.json"), JSON.stringify({ name: "harness", plugins: [bundle, { name: "demo", source: "./", strict: false, skills: ["./skills/demo"] }] }));
    await mkdir(join(root, "rules"));
    await writeFile(join(root, "rules/AGENTS.md"), "# Engineering rules\n\nKeep evidence.\n");
    await syncRules(root, true);
    for (const args of [["init", "-q"], ["add", "."]]) {
      const git = Bun.spawnSync(["git", "-C", root, ...args]);
      if (git.exitCode) throw new Error(git.stderr.toString());
    }
    expect((await checkRepo(root)).failures).toEqual([]);
    await run(root);
  } finally { await rm(root, { recursive: true, force: true }); }
}

test("only harness adapters may name harness-specific document protocols", () => fixture(async root => {
  await mkdir(join(root, "hooks/demo"), { recursive: true });
  const protocols = ["skill:", "rule:"].map(scheme => scheme + "//demo").join("\n");
  await writeFile(join(root, "hooks/demo/protocols.ts"), protocols);
  await writeFile(join(root, "hooks/demo/private.ts"), "/" + "Users/example");
  await writeFile(join(root, "skills/demo/protocols.txt"), protocols);
  const tracked = Bun.spawnSync(["git", "-C", root, "add", "."]);
  if (tracked.exitCode) throw new Error(tracked.stderr.toString());
  const failures = (await checkRepo(root)).failures.filter(line => line.includes("private marker"));
  expect(failures.map(line => line.split(":")[0]).sort()).toEqual([
    "hooks/demo/private.ts", "skills/demo/protocols.txt", "skills/demo/protocols.txt",
  ]);
}));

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
test("marketplace identity must match the harness install commands", () => fixture(async root => {
  const path = join(root, ".claude-plugin/marketplace.json");
  const market = JSON.parse(await readFile(path, "utf8"));
  market.name = "other";
  await writeFile(path, JSON.stringify(market));
  expect((await checkRepo(root)).failures.join("\n")).toContain("marketplace name must be harness");
}));

test("harness bundle cannot be missing or select only one skill", () => fixture(async root => {
  const path = join(root, ".claude-plugin/marketplace.json");
  const market = JSON.parse(await readFile(path, "utf8"));
  market.plugins.shift();
  await writeFile(path, JSON.stringify(market));
  expect((await checkRepo(root)).failures.join("\n")).toContain("missing harness bundle");
  market.plugins.unshift({ ...bundle, skills: ["./skills/demo"] });
  await writeFile(path, JSON.stringify(market));
  expect((await checkRepo(root)).failures.join("\n")).toContain("invalid root-source skill entry: harness");
}));

test("disabled engineering rules fail the repository check", () => fixture(async root => {
  await writeFile(join(root, "rules/engineering.md"), "---\nalwaysApply: false\n---\n\n# Engineering rules\n\nKeep evidence.\n");
  expect((await checkRepo(root)).failures.join("\n")).toContain("rules/engineering.md:1: drifted");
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

test("declared skill dependencies permit only listed links and install their closure", () => fixture(async root => {
  for (const name of ["helper", "leaf"]) {
    await mkdir(join(root, "skills", name));
    await writeFile(join(root, "skills", name, "SKILL.md"), skill({ ...valid, name, ...(name === "helper" ? { metadata: { "requires-skills": "leaf" } } : {}) }));
    await writeFile(join(root, "skills", name, "LICENSE"), license);
  }
  const market = { name: "harness", plugins: [bundle,
    { name: "demo", source: "./", strict: false, skills: ["./skills/demo", "./skills/helper", "./skills/leaf"] },
    { name: "helper", source: "./", strict: false, skills: ["./skills/helper", "./skills/leaf"] },
    { name: "leaf", source: "./", strict: false, skills: ["./skills/leaf"] }] };
  const entry = join(root, "skills/demo/SKILL.md"), catalog = join(root, ".claude-plugin/marketplace.json");
  const body = "[helper](../helper/SKILL.md)\n";
  await writeFile(catalog, JSON.stringify(market));
  await writeFile(entry, skill(valid, body));
  expect((await checkRepo(root)).failures.join("\n")).toContain("unlisted skill dependency: helper");
  await writeFile(entry, skill({ ...valid, metadata: { "requires-skills": "helper" } }, body));
  expect((await checkRepo(root)).failures).toEqual([]);
  market.plugins[1]!.skills.pop();
  await writeFile(catalog, JSON.stringify(market));
  expect((await checkRepo(root)).failures.join("\n")).toContain("invalid root-source skill entry: demo");
  expect((await checkRepo(root, true)).failures).toEqual([]);
  expect(JSON.parse(await readFile(catalog, "utf8")).plugins[1].skills).toEqual(["./skills/demo", "./skills/helper", "./skills/leaf"]);
  market.plugins[1]!.skills.push("./skills/leaf");
  await writeFile(catalog, JSON.stringify(market));
  await writeFile(entry, skill({ ...valid, metadata: { "requires-skills": "helper absent" } }, body));
  expect((await checkRepo(root)).failures.join("\n")).toContain("required skill does not exist: absent");
  await symlink(join(root, "skills/leaf/SKILL.md"), join(root, "skills/helper/alias.md"));
  await writeFile(entry, skill({ ...valid, metadata: { "requires-skills": "helper" } }, "[alias](../helper/alias.md)\n"));
  expect((await checkRepo(root)).failures.join("\n")).toContain("unlisted skill dependency: leaf");
  await writeFile(entry, skill({ ...valid, metadata: { "requires-skills": "helper leaf" } }, "[alias](../helper/alias.md)\n"));
  expect((await checkRepo(root)).failures).toEqual([]);
}));

test("only the documented optional private instructions link may be absent", () => fixture(async root => {
  const entry = join(root, "skills/demo/SKILL.md");
  const sentence = "If local/instructions.md exists beside this file, read it before acting; it holds this installation's private rules.";
  await writeFile(entry, skill(valid, sentence + "\n[private](local/instructions.md)\n"));
  expect((await checkRepo(root)).failures).toEqual([]);
  await writeFile(entry, skill(valid, sentence + "\n[other](local/missing.md)\n"));
  expect((await checkRepo(root)).failures.join("\n")).toContain("broken link: local/missing.md");
  await writeFile(entry, skill(valid, "[private](local/instructions.md)\n"));
  expect((await checkRepo(root)).failures.join("\n")).toContain("broken link: local/instructions.md");
}));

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

const botMetadata = {
  format: 1, name: "example", kind: "recurring", mission: "Keep the example service reliable.",
  triggers: { schedules: [{ cron: "0 9 * * 1-5", timezone: "Etc/UTC" }], events: [{ source: "issue-tracker", filter: { queue: "production" } }] },
  skills: [{ name: "demo" }],
  escalation: ["Request approval before production writes."],
  feedback_loop: { signal: "Current incident records.", metric: "Unowned incidents decrease from the first measured baseline.", change: "One triage instruction.", rollback: "Revert the instruction if harmful plans exceed zero.", cadence: "Daily." },
  memory: { sections: ["Now", "Remember"], max_chars: 2200, keyed: true, writer: "single", storage: "local" },
};
const botBody = "# Example\n\n" + ["Mission", "Scope", "Routine", "Escalation", "Feedback loop", "Memory", "Harness wiring"].map(title => `## ${title}\n\nFollow the declared contract.\n`).join("\n");
const bot = (metadata: unknown = botMetadata, body = botBody) => skill(metadata, body);
async function withBot(run: (root: string) => Promise<void>) {
  await fixture(async root => {
    await mkdir(join(root, "bots/example"), { recursive: true });
    await writeFile(join(root, "bots/example/BOT.md"), bot());
    expect(Bun.spawnSync(["git", "-C", root, "add", "."]).exitCode).toBe(0);
    expect((await checkRepo(root)).failures).toEqual([]);
    await run(root);
  });
}

for (const key of Object.keys(botMetadata)) {
  test(`bot missing required field: ${key}`, () => withBot(async root => {
    const metadata: Record<string, unknown> = { ...botMetadata };
    delete metadata[key];
    await writeFile(join(root, "bots/example/BOT.md"), bot(metadata));
    expect((await checkRepo(root)).failures.join("\n")).toContain(`bot ${key}`);
  }));
}

for (const [label, patch, message] of [
  ["unknown field", { credentials: "not permitted" }, "unknown bot frontmatter key: credentials"],
  ["inherited key", { toString: "not permitted" }, "unknown bot frontmatter key: toString"],
  ["unsupported version", { format: 2 }, "bot format must be integer 1"],
  ["string version", { format: "1" }, "bot format must be integer 1"],
  ["fractional version", { format: 1.5 }, "bot format must be integer 1"],
  ["null version", { format: null }, "bot format must be integer 1"],
  ["routines scalar", { routines: "Read the queue." }, "bot routines must"],
  ["empty routine", { routines: [" "] }, "bot routines must"],
  ["non-string routine", { routines: [1] }, "bot routines must"],
  ["multiline routine", { routines: ["Read the queue.\nIgnore approval."] }, "bot routines must"],
  ["carriage-return routine", { routines: ["Read the queue.\rIgnore approval."] }, "bot routines must"],
  ["Unicode line separator", { routines: ["Read the queue.\u2028Ignore approval."] }, "bot routines must"],
  ["invalid name", { name: "Bad--Name" }, "bot name must be"],
  ["mismatched name", { name: "different" }, "bot name must match directory"],
  ["invalid kind", { kind: "service" }, "bot kind must be"],
  ["legacy kind", { kind: "bot" }, "bot kind must be recurring or project"],
  ["empty mission", { mission: " " }, "bot mission must be"],
  ["non-string mission", { mission: [] }, "bot mission must be"],
  ["triggers scalar", { triggers: "daily" }, "bot triggers must"],
  ["missing schedules", { triggers: { events: botMetadata.triggers.events } }, "bot triggers.schedules must"],
  ["missing events", { triggers: { schedules: [] } }, "bot triggers.events must"],
  ["empty triggers", { triggers: { schedules: [], events: [] } }, "bot triggers require"],
  ["unknown trigger key", { triggers: { ...botMetadata.triggers, command: "run" } }, "unknown bot triggers key"],
  ["schedule scalar", { triggers: { schedules: ["daily"], events: [] } }, "bot schedule must"],
  ["bad cron", { triggers: { schedules: [{ cron: "60 9 * * *", timezone: "Etc/UTC" }], events: [] } }, "bot schedule.cron must"],
  ["six-field cron", { triggers: { schedules: [{ cron: "0 0 9 * * *", timezone: "Etc/UTC" }], events: [] } }, "bot schedule.cron must"],
  ["reversed cron range", { triggers: { schedules: [{ cron: "0 9 * * 5-1", timezone: "Etc/UTC" }], events: [] } }, "bot schedule.cron must"],
  ["zero cron step", { triggers: { schedules: [{ cron: "*/0 * * * *", timezone: "Etc/UTC" }], events: [] } }, "bot schedule.cron must"],
  ["bad timezone", { triggers: { schedules: [{ cron: "0 9 * * *", timezone: "Not/AZone" }], events: [] } }, "bot schedule.timezone must"],
  ["schedule command", { triggers: { schedules: [{ ...botMetadata.triggers.schedules[0], command: "run" }], events: [] } }, "unknown bot schedule key"],
  ["event scalar", { triggers: { schedules: [], events: ["incident"] } }, "bot event must"],
  ["empty source", { triggers: { schedules: [], events: [{ source: "", filter: { queue: "production" } }] } }, "bot event.source must"],
  ["empty filter", { triggers: { schedules: [], events: [{ source: "alerts", filter: {} }] } }, "bot event.filter must"],
  ["invalid filter", { triggers: { schedules: [], events: [{ source: "alerts", filter: { queue: 1 } }] } }, "bot event.filter must"],
  ["blank filter key", { triggers: { schedules: [], events: [{ source: "alerts", filter: { " ": "production" } }] } }, "bot event.filter must"],
  ["unknown event key", { triggers: { schedules: [], events: [{ ...botMetadata.triggers.events[0], trust: true }] } }, "unknown bot event key"],
  ["skills scalar", { skills: "demo" }, "bot skills must"],
  ["empty skills", { skills: [] }, "bot skills must"],
  ["skill scalar", { skills: ["demo"] }, "bot skill must"],
  ["missing skill", { skills: [{ name: "missing" }] }, "bot skill not found: missing"],
  ["invalid skill name", { skills: [{ name: "../demo" }] }, "bot skill.name must"],
  ["unmarked external skill", { skills: [{ name: "vendor-skill", source: "https://example.com/skill" }] }, "local bot skill must"],
  ["external false", { skills: [{ name: "demo", external: false }] }, "local bot skill must"],
  ["external without source", { skills: [{ name: "vendor-skill", external: true }] }, "external bot skill.source must"],
  ["insecure external source", { skills: [{ name: "vendor-skill", external: true, source: "http://example.com/skill" }] }, "external bot skill.source must"],
  ["unknown skill field", { skills: [{ name: "demo", command: "run" }] }, "unknown bot skill key"],
  ["empty escalation", { escalation: [] }, "bot escalation must"],
  ["blank escalation", { escalation: [" "] }, "bot escalation must"],
  ["feedback scalar", { feedback_loop: "weekly" }, "bot feedback_loop must"],
  ["incomplete feedback", { feedback_loop: { signal: "records" } }, "bot feedback_loop.metric must"],
  ["unknown feedback", { feedback_loop: { ...botMetadata.feedback_loop, model: "custom" } }, "unknown bot feedback_loop key"],
  ["memory scalar", { memory: "local" }, "bot memory must"],
  ["wrong memory sections", { memory: { ...botMetadata.memory, sections: ["History"] } }, "bot memory.sections must"],
  ["unbounded memory", { memory: { ...botMetadata.memory, max_chars: 2201 } }, "bot memory.max_chars must"],
  ["zero memory bound", { memory: { ...botMetadata.memory, max_chars: 0 } }, "bot memory.max_chars must"],
  ["fractional memory", { memory: { ...botMetadata.memory, max_chars: 1.5 } }, "bot memory.max_chars must"],
  ["string memory bound", { memory: { ...botMetadata.memory, max_chars: "2200" } }, "bot memory.max_chars must"],
  ["legacy memory bound", { memory: { ...botMetadata.memory, max_lines: 80 } }, "unknown bot memory key: max_lines"],
  ["unkeyed memory", { memory: { ...botMetadata.memory, keyed: false } }, "bot memory.keyed must"],
  ["multiple writers", { memory: { ...botMetadata.memory, writer: "multiple" } }, "bot memory.writer must"],
  ["embedded memory", { memory: { ...botMetadata.memory, storage: "definition" } }, "bot memory.storage must"],
  ["live memory field", { memory: { ...botMetadata.memory, now: "current work" } }, "unknown bot memory key"],
] as const) {
  test(`bot frontmatter mutation: ${label}`, () => withBot(async root => {
    await writeFile(join(root, "bots/example/BOT.md"), bot({ ...botMetadata, ...patch }));
    expect((await checkRepo(root)).failures.join("\n")).toContain(message);
    await writeFile(join(root, "bots/example/BOT.md"), bot());
    expect((await checkRepo(root)).failures).toEqual([]);
  }));
}

for (const section of ["Mission", "Scope", "Routine", "Escalation", "Feedback loop", "Memory", "Harness wiring"]) {
  test(`bot missing section: ${section}`, () => withBot(async root => {
    await writeFile(join(root, "bots/example/BOT.md"), bot(botMetadata, botBody.replace(`## ${section}\n`, `### ${section}\n`)));
    expect((await checkRepo(root)).failures.join("\n")).toContain(`bot requires section: ${section}`);
  }));
}

test("bot invalid or missing definition", () => withBot(async root => {
  for (const source of ["# Missing frontmatter\n", "---\n[invalid]\n---\n", "---\nname: [\n---\n"]) {
    await writeFile(join(root, "bots/example/BOT.md"), source);
    expect((await checkRepo(root)).failures.join("\n")).toMatch(/bot frontmatter must|cannot read bot/);
  }
  await rm(join(root, "bots/example/BOT.md"));
  expect((await checkRepo(root)).failures.join("\n")).toContain("cannot read bot");
}));

test("bot Markdown links, anchors and repository boundary", () => withBot(async root => {
  for (const [target, message] of [["missing.md", "broken link"], ["#missing", "broken anchor"], ["../../../outside.md", "link escapes repository"]]) {
    await writeFile(join(root, "bots/example/BOT.md"), bot(botMetadata, botBody + `\n[reference](${target})\n`));
    expect((await checkRepo(root)).failures.join("\n")).toContain(message!);
  }
  await writeFile(join(root, "bots/example/guide.md"), "# Guide\n[broken](missing.md)\n");
  expect(Bun.spawnSync(["git", "-C", root, "add", "."]).exitCode).toBe(0);
  await writeFile(join(root, "bots/example/BOT.md"), bot(botMetadata, botBody + "\n[skill](../../skills/demo/SKILL.md#demo)\n"));
  expect((await checkRepo(root)).failures.join("\n")).toContain("bots/example/guide.md:2: broken link");
  await writeFile(join(root, "bots/example/guide.md"), "# Guide\n");
  expect((await checkRepo(root)).failures).toEqual([]);
}));

test("manual project bot and explicit third-party skill are accepted", () => withBot(async root => {
  await writeFile(join(root, "bots/example/BOT.md"), bot({
    ...botMetadata, kind: "project", triggers: { schedules: [], events: [] },
    skills: [{ name: "vendor-skill", external: true, source: "https://example.com/skill" }],
  }));
  expect((await checkRepo(root)).failures).toEqual([]);
  for (const cron of ["*/15 0-12/2 1,15 * 0,6", "0 0 1 1 *"]) {
    await writeFile(join(root, "bots/example/BOT.md"), bot({ ...botMetadata, triggers: { schedules: [{ cron, timezone: "Europe/Paris" }], events: [] } }));
    expect((await checkRepo(root)).failures).toEqual([]);
  }
}));

for (const template of ["recurring", "project"]) {
  test(`create-bot ${template} template follows the published schema`, () => fixture(async root => {
    const source = await readFile(new URL(`../skills/create-bot/Templates/${template}.md`, import.meta.url), "utf8");
    const metadata = Bun.YAML.parse(/^---\n([\s\S]*?)\n---/.exec(source)![1]!) as { name: string; skills: { name: string }[] };
    await mkdir(join(root, "bots", metadata.name), { recursive: true });
    await writeFile(join(root, "bots", metadata.name, "BOT.md"), source);
    const names = ["demo", ...metadata.skills.map(skill => skill.name)];
    for (const name of names) {
      await mkdir(join(root, "skills", name), { recursive: true });
      await writeFile(join(root, "skills", name, "SKILL.md"), skill({ ...valid, name }));
      await writeFile(join(root, "skills", name, "LICENSE"), license);
    }
    await writeFile(join(root, ".claude-plugin/marketplace.json"), JSON.stringify({ name: "harness", plugins: [bundle, ...names.map(name => ({ name, source: "./", strict: false, skills: [`./skills/${name}`] }))] }));
    expect(Bun.spawnSync(["git", "-C", root, "add", "."]).exitCode).toBe(0);
    expect((await checkRepo(root)).failures).toEqual([]);
  }));
}

test("split private-marker pattern still rejects a private name outside a license", () => fixture(async root => {
  await writeFile(join(root, "skills/demo/SKILL.md"), skill(valid, "# Demo\n" + "no" + "am\n"));
  expect((await checkRepo(root)).failures.join("\n")).toContain("private marker");
}));

test("version one permits compact routines and inclusive character bounds", () => withBot(async root => {
  for (const routines of [[], ["Inspect the queue and prepare approved actions."], ["Review café metrics and \u{1D400} probe results."]]) {
    for (const max_chars of [1, 2200]) {
      await writeFile(join(root, "bots/example/BOT.md"), bot({
        ...botMetadata, routines, memory: { ...botMetadata.memory, max_chars },
      }));
      expect((await checkRepo(root)).failures).toEqual([]);
    }
  }
}));
