import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkCopies } from "./check-copies.ts";

test("outbox copy drift, a missing sender and a new skill copy fail; identical copies pass", async () => {
  const root = await mkdtemp(join(tmpdir(), "review-copies-"));
  const canonical = "export const schema = 'review-batch/1';\n";
  const put = async (skill: string, text: string) => {
    const dir = join(root, "skills", skill, "Tools");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "review-outbox.ts"), text);
  };
  try {
    await put("create-artifact", canonical);
    await put("create-video", canonical);
    expect(await checkCopies(root)).toEqual([]);
    await put("create-video", canonical.replace("batch/1", "batch/2"));
    expect(await checkCopies(root)).toEqual(["skills/create-video/Tools/review-outbox.ts"]);
    // Mutation-check the byte comparison itself, not just a changed fixture.
    const source = checkCopies.toString();
    const mutation = source.replace(/!\(await readFile\(join\(root, path\)\)\)\.equals\(canonical\)/, "false");
    expect(mutation).not.toBe(source);
    const mutant = new Function("readFile", "readdir", "join", "return (" + mutation + ")")(readFile, readdir, join) as typeof checkCopies;
    expect(await mutant(root)).not.toContain("skills/create-video/Tools/review-outbox.ts");
    await put("create-video", canonical);
    await put("create-presentation", canonical + "// drift\n");
    expect(await checkCopies(root)).toEqual(["skills/create-presentation/Tools/review-outbox.ts"]);
    await rm(join(root, "skills/create-video"), { recursive: true });
    expect(await checkCopies(root)).toContain("skills/create-video/Tools/review-outbox.ts");
  } finally { await rm(root, { recursive: true, force: true }); }
});
