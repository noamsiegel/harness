import { afterEach, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const definition = JSON.stringify({ id: "synthetic-merge", title: "Synthetic merge", form: { fields: [{ key: "decision", type: "select", options: ["yes", "no"] }] } }, null, 2) + "\n";
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "artifacts-merge-"));
  roots.push(root);
  const dirs = [join(root, "first"), join(root, "second")];
  const batches = dirs.map((dir, index) => {
    mkdirSync(join(dir, "files"), { recursive: true });
    writeFileSync(join(dir, "artifact.json"), definition);
    writeFileSync(join(dir, "files/shared.txt"), "Synthetic shared source\n");
    writeFileSync(join(dir, `files/only-${index}.txt`), `Synthetic source ${index}\n`);
    writeFileSync(join(dir, "files.json"), JSON.stringify({ "remote.txt": "s3://synthetic/shared", [`remote-${index}.txt`]: `s3://synthetic/${index}` }));
    const items = (index === 0 ? ["synthetic-z", "synthetic-a"] : ["synthetic-next"]).map((key) => ({ key, sources: [{ file: "shared.txt" }, { file: `only-${index}.txt` }, { file: "remote.txt" }], field_options: { decision: ["yes"] } }));
    writeFileSync(join(dir, "items.jsonl"), items.map((item) => JSON.stringify(item)).join("\n") + (index === 0 ? "\n" : ""));
    return items;
  });
  const out = join(root, "out");
  const run = (inputs = dirs, target = out) => Bun.spawnSync(["bun", join(import.meta.dir, "../artifacts.ts"), "merge", "--out", target, ...inputs, "--config", join(root, "missing-config.json")], { stdout: "pipe", stderr: "pipe" });
  return { root, dirs, batches, out, run };
}

test("merge preserves definition bytes, input item order, local/S3 union and private modes without config or network", () => {
  const f = fixture();
  writeFileSync(join(f.dirs[0], "files/unreferenced.txt"), "Synthetic extra source\n");
  // Like load, a local file wins over a locator within the same input.
  const manifest = JSON.parse(readFileSync(join(f.dirs[0], "files.json"), "utf8"));
  manifest["shared.txt"] = "s3://synthetic/shadowed";
  writeFileSync(join(f.dirs[0], "files.json"), JSON.stringify(manifest));
  const result = f.run();
  expect(result.exitCode).toBe(0);
  expect(result.stderr.toString()).toBe("");
  expect(JSON.parse(result.stdout.toString())).toEqual({ out: f.out, inputs: [{ dir: f.dirs[0], items: 2 }, { dir: f.dirs[1], items: 1 }], total: 3, files: 7, shared_files_deduplicated: 2 });
  expect(readFileSync(join(f.out, "artifact.json"), "utf8")).toBe(definition);
  expect(readFileSync(join(f.out, "items.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line))).toEqual(f.batches.flat());
  expect(readdirSync(join(f.out, "files")).sort()).toEqual(["only-0.txt", "only-1.txt", "shared.txt", "unreferenced.txt"]);
  for (const name of readdirSync(join(f.out, "files"))) {
    const original = existsSync(join(f.dirs[0], "files", name)) ? f.dirs[0] : f.dirs[1];
    expect(readFileSync(join(f.out, "files", name)).equals(readFileSync(join(original, "files", name)))).toBe(true);
    expect(statSync(join(f.out, "files", name)).mode & 0o777).toBe(0o600);
  }
  expect(JSON.parse(readFileSync(join(f.out, "files.json"), "utf8"))).toEqual({ "remote.txt": "s3://synthetic/shared", "remote-0.txt": "s3://synthetic/0", "remote-1.txt": "s3://synthetic/1" });
  for (const dir of [f.out, join(f.out, "files")]) expect(statSync(dir).mode & 0o777).toBe(0o700);
  for (const name of ["artifact.json", "items.jsonl", "files.json"]) expect(statSync(join(f.out, name)).mode & 0o777).toBe(0o600);
});

test("merge accepts more than two inputs and bundles without sources", () => {
  const f = fixture();
  const third = join(f.root, "third");
  mkdirSync(third);
  writeFileSync(join(third, "artifact.json"), definition);
  writeFileSync(join(third, "items.jsonl"), '{"key":"synthetic-third"}\n');
  const result = f.run([...f.dirs, third]);
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout.toString()).inputs.map((input: { items: number }) => input.items)).toEqual([2, 1, 1]);
  expect(JSON.parse(result.stdout.toString()).total).toBe(4);
  expect(readFileSync(join(f.out, "items.jsonl"), "utf8").trim().split("\n").at(-1)).toBe('{"key":"synthetic-third"}');
});

const refusals: [string, (f: { dirs: string[]; batches: { key: string }[][] }) => void, string][] = [
  ["byte-different definitions, even semantically equal JSON", (f) => writeFileSync(join(f.dirs[1], "artifact.json"), JSON.stringify(JSON.parse(definition))), "artifact.json files are not byte-identical"],
  ["all duplicate item keys", (f) => writeFileSync(join(f.dirs[1], "items.jsonl"), [...f.batches[0]].reverse().map(({ key }) => JSON.stringify({ key })).join("\n")), "duplicate item keys: synthetic-a, synthetic-z"],
  ["duplicates within an input", (f) => writeFileSync(join(f.dirs[1], "items.jsonl"), '{"key":"synthetic-next"}\n{"key":"synthetic-next"}'), "duplicate item keys: synthetic-next"],
  ["all conflicting local paths", (f) => {
    writeFileSync(join(f.dirs[1], "files/shared.txt"), "Synthetic different bytes\n");
    for (let i = 0; i < 2; i++) writeFileSync(join(f.dirs[i], "files/another.txt"), `Synthetic ${i}`);
  }, "conflicting source file paths: another.txt, shared.txt"],
  ["different S3 locators", (f) => writeFileSync(join(f.dirs[1], "files.json"), '{"remote.txt":"s3://synthetic/different"}'), "conflicting source file paths: remote.txt"],
  ["local/remote collision", (f) => writeFileSync(join(f.dirs[1], "files/remote.txt"), "Synthetic local source"), "conflicting source file paths: remote.txt"],
  ["missing definition", (f) => rmSync(join(f.dirs[1], "artifact.json")), "missing artifact.json"],
  ["missing items", (f) => rmSync(join(f.dirs[1], "items.jsonl")), "missing items.jsonl"],
  ["invalid shared definition", (f) => { for (const dir of f.dirs) writeFileSync(join(dir, "artifact.json"), JSON.stringify({ ...JSON.parse(definition), title: "" })); }, "title required"],
  ["invalid item under the shared definition", (f) => writeFileSync(join(f.dirs[1], "items.jsonl"), '{"key":"synthetic-next","field_options":{"decision":["unknown"]}}'), "field_options.decision must narrow decision"],
  ["missing referenced source", (f) => rmSync(join(f.dirs[1], "files/shared.txt")), "source shared.txt: not in files/ or files.json"],
  ["malformed item JSON", (f) => writeFileSync(join(f.dirs[1], "items.jsonl"), "{"), "invalid JSON"],
  ["malformed manifest", (f) => writeFileSync(join(f.dirs[1], "files.json"), "[]"), "expected an object"],
  ["invalid remote locator", (f) => writeFileSync(join(f.dirs[1], "files.json"), '{"remote.txt":"https://example.test/source"}'), "must name an s3:// source"],
  ["unsafe source path", (f) => writeFileSync(join(f.dirs[1], "files.json"), '{"remote.txt":"s3://synthetic/shared","../escape.txt":"s3://synthetic/escape"}'), "invalid source file path ../escape.txt"],
];
for (const [name, mutate, message] of refusals) test(`merge refuses ${name} before creating output`, () => {
  const f = fixture();
  mutate(f);
  const result = f.run();
  expect(result.exitCode).toBe(1);
  expect(result.stderr.toString()).toContain(message);
  expect(lstatSync(f.out, { throwIfNoEntry: false })).toBeUndefined();
});

test("merge refuses existing outputs, including dangling symlinks, without modifying them", () => {
  const f = fixture();
  mkdirSync(f.out);
  writeFileSync(join(f.out, "sentinel"), "Synthetic retained bytes");
  let result = f.run();
  expect(result.exitCode).toBe(1);
  expect(result.stderr.toString()).toContain("--out already exists");
  expect(readdirSync(f.out)).toEqual(["sentinel"]);
  expect(readFileSync(join(f.out, "sentinel"), "utf8")).toBe("Synthetic retained bytes");
  const dangling = join(f.root, "dangling");
  symlinkSync(join(f.root, "missing"), dangling);
  result = f.run(f.dirs, dangling);
  expect(result.exitCode).toBe(1);
  expect(result.stderr.toString()).toContain("--out already exists");
  expect(lstatSync(dangling).isSymbolicLink()).toBe(true);
});

test("merge requires at least two inputs and documents its usage", () => {
  const f = fixture();
  const result = f.run(f.dirs.slice(0, 1));
  expect(result.exitCode).toBe(1);
  expect(result.stderr.toString()).toContain("at least two input directories");
  expect(existsSync(f.out)).toBe(false);
  const help = Bun.spawnSync(["bun", join(import.meta.dir, "../artifacts.ts"), "--help"], { stdout: "pipe", stderr: "pipe" });
  expect(help.exitCode).toBe(0);
  expect(help.stdout.toString()).toContain("merge --out DIR IN_DIR IN_DIR...");
});

test("document merge refuses a missing manifested data file before writing output", () => {
  const f = fixture();
  const doc = JSON.stringify({ id: "synthetic-merge", title: "Synthetic merge", kind: "document", entry: "index.html", files: { "data.txt": {} } });
  for (const dir of f.dirs) {
    writeFileSync(join(dir, "artifact.json"), doc);
    writeFileSync(join(dir, "items.jsonl"), "");
    writeFileSync(join(dir, "files/index.html"), "<html>Synthetic</html>");
  }
  const missing = f.run();
  expect(missing.exitCode).toBe(1);
  expect(missing.stderr.toString()).toContain("manifest file data.txt: not in files/ or files.json");
  expect(existsSync(f.out)).toBe(false);
  for (const dir of f.dirs) writeFileSync(join(dir, "files/data.txt"), "Synthetic shared data");
  const merged = f.run();
  expect(merged.exitCode).toBe(0);
  expect(readFileSync(join(f.out, "files/data.txt"), "utf8")).toBe("Synthetic shared data");
});
