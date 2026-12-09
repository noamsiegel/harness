import { lstat, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { VideoError } from "./video-logic.ts";

async function info(path: string) {
  try { return await lstat(path); }
  catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

/** Plan disposable local files only, refusing projects managed by a sharing tool. */
export async function localRemovals(root: string, id: string): Promise<{ kind: string; target: string; bytes: number }[]> {
  const cache = join(root, ".cache"), cacheInfo = await info(cache);
  if (cacheInfo && (!cacheInfo.isDirectory() || await realpath(cache) !== join(await realpath(root), ".cache"))) throw new VideoError("CLEANUP_UNSAFE_PATH", "project cache is a symlink or not a directory; refusing cleanup", 1);
  if (await info(join(cache, "share.json"))) throw new VideoError("CLEANUP_SHARED", "this project was shared; the sharing tool that wrote the journal must clean it so remote revisions are cleaned too", 1);
  const dist = join(root, "dist"), distInfo = await info(dist);
  let exported = false;
  if (distInfo?.isDirectory()) for (const entry of await readdir(dist, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.startsWith(`${id}-`) && entry.name.endsWith(".mp4") && (await lstat(join(dist, entry.name))).size > 0) { exported = true; break; }
  }
  if (!exported) throw new VideoError("CLEANUP_UNSYNCED", "no exported MP4 in dist; export the approved cut before cleanup", 1);
  const removals: { kind: string; target: string; bytes: number }[] = [];
  if (!cacheInfo) return removals;
  for (const entry of await readdir(cache, { withFileTypes: true })) {
    if (entry.isFile() && /^video\.pre-.+\.json$/.test(entry.name)) removals.push({ kind: "local snapshot", target: join(cache, entry.name), bytes: (await lstat(join(cache, entry.name))).size });
  }
  const exportCache = join(cache, "export"), exportInfo = await info(exportCache);
  async function intermediates(directory: string) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const target = join(directory, entry.name);
      if (entry.isDirectory()) await intermediates(target);
      else if (entry.isFile()) removals.push({ kind: "export intermediate", target, bytes: (await lstat(target)).size });
      // Never follow symlinks out of the disposable export cache.
    }
  }
  if (exportInfo) {
    if (!exportInfo.isDirectory() || await realpath(exportCache) !== join(await realpath(root), ".cache/export")) throw new VideoError("CLEANUP_UNSAFE_PATH", "export cache is a symlink or not a directory; refusing cleanup", 1);
    await intermediates(exportCache);
  }
  return removals;
}
