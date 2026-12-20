// Rebuild the fabricated single-file entry after SDK changes: bun examples/document/build.ts
import { join } from "node:path";
const root = import.meta.dir;
const built = await Bun.build({ entrypoints: [join(root, "page.ts")], target: "browser", format: "iife", minify: true });
if (!built.success) throw new AggregateError(built.logs, "Document example build failed");
const html = (await Bun.file(join(root, "page.html")).text())
  .replace("PAGE_SCRIPT", (await built.outputs[0].text()).replaceAll("</script", "<\\/script"));
await Bun.write(join(root, "files/index.html"), html);
