import { join, resolve, basename } from 'node:path';
import { existsSync } from 'node:fs';
import { lstat, unlink } from 'node:fs/promises';
import { localRemovals } from './local-cleanup.ts';
import { ApprovalPause, PublishError as VideoError, object, fileHash as md5File, save, json, optionalJson, scalar, config, destination as selectDestination, digest, authorize, transport, type DriveTransport } from './core.ts';
import { driveDestination, driveFileAction, readShareState, shareFiles, driveChunk, driveChunkAlignmentBytes, type ShareState } from './drive-logic.ts';
type DriveFolder = {driveId:string;folderId:string;folderLink:string;unresolved:boolean;missing:string[]};
export function driveClient(t: DriveTransport, allowedDomain?: string, restricted = false) {
const resumeDrive = async (id: string) => { if (!t.resume) throw new VideoError('RESUME_UNAVAILABLE','transport cannot resume approvals'); return t.resume(id); };
async function driveCall(op: string,input: Record<string,unknown>) { return t.call(op,input); }
const driveQuote = (v:string) => "'" + v.replace(/\\/g,"\\\\").replace(/'/g,"\\'") + "'";
async function driveList(operation: "drives.driveDrivesList" | "files.driveFilesList" | "revisions.driveRevisionsList" | "permissions.drivePermissionsList", query: Record<string, unknown>, path?: { fileId: string }) {
  const rows: Record<string, unknown>[] = [], seen = new Set<string>();
  let pageToken: string | undefined;
  do {
    const page = await driveCall(operation, { ...(path ? { path } : {}), query: { ...query, ...(pageToken ? { pageToken } : {}) } });
    if (page.incompleteSearch) throw new VideoError("DRIVE_INCOMPLETE_SEARCH", "Drive did not search all requested files; refusing to infer absence", 1);
    const items = page[operation.startsWith("drives.") ? "drives" : operation.startsWith("revisions.") ? "revisions" : operation.startsWith("permissions.") ? "permissions" : "files"] ?? (operation.startsWith("permissions.") ? undefined : []);
    if (!Array.isArray(items)) throw new VideoError("DRIVE_READ_FAILED", "invalid Drive listing", 1);
    rows.push(...items.map(object));
    if (page.nextPageToken !== undefined && (typeof page.nextPageToken !== "string" || !page.nextPageToken || seen.has(page.nextPageToken))) throw new VideoError("DRIVE_READ_FAILED", "invalid or repeated Drive page token", 1);
    pageToken = page.nextPageToken as string | undefined;
    if (pageToken) seen.add(pageToken);
  } while (pageToken);
  return rows;
}
async function pinPreviousRevision(progress: ShareState["files"][number], saveProgress: () => Promise<void>) {
  if (progress.action !== "replace" || !progress.previousRevisionId || progress.pinnedRevisionIds?.includes(progress.previousRevisionId)) return;
  const revisions = await driveList("revisions.driveRevisionsList", { pageSize: 1000, fields: "revisions(id,md5Checksum,keepForever),nextPageToken" }, { fileId: progress.fileId! });
  const previous = revisions.filter(revision => revision.id === progress.previousRevisionId);
  if (previous.length !== 1 || previous[0]!.md5Checksum !== progress.previousMd5) throw new VideoError("DRIVE_REVISION_CHANGED", "Drive did not confirm the superseded revision; keep the journal and do not start another edit", 1);
  let pinned: Record<string,unknown>;
  if (previous[0]!.keepForever === true) pinned = previous[0]!;
  else if (progress.retention) {
    if (!progress.retention.approvalRequired) throw new ApprovalPause(progress.retention.requestId,false);
    pinned = await resumeDrive(progress.retention.requestId);
  } else {
    try { pinned = await driveCall("revisions.driveRevisionsUpdate", { path: { fileId: progress.fileId, revisionId: progress.previousRevisionId }, contentType: "application/json", body: { keepForever: true }, query: { fields: "id,keepForever" } }); }
    catch(e) {
      if (!(e instanceof ApprovalPause)) throw e;
      progress.retention = { requestId:e.requestId, approvalRequired:e.approvalRequired }; await saveProgress();
      if (!e.approvalRequired) throw e;
      pinned = await resumeDrive(e.requestId);
    }
  }
  if (pinned.id !== progress.previousRevisionId || pinned.keepForever !== true) throw new VideoError("DRIVE_REVISION_NOT_PINNED", "Drive did not confirm keepForever; keep the journal and rerun share before another edit", 1);
  progress.pinnedRevisionIds = [...(progress.pinnedRevisionIds ?? []), progress.previousRevisionId];
  delete progress.retention;
  await saveProgress();
}
async function uploadToDrive(file: { path: string; name: string; mimeType: string; bytes: number }, folderId: string, progress: ShareState["files"][number], saveProgress: () => Promise<void>) {
  if (progress.phase === "starting" || progress.phase === "sending") throw new VideoError("UPLOAD_OUTCOME_UNKNOWN", "the previous write did not record a confirmed response; inspect the transport upload session before continuing, do not restart it", 1);
  const journalReplace = progress.action === "replace" && progress.id === progress.fileId;
  if (progress.action === "replace" && (progress.phase === "ready" || progress.phase === "pending" || progress.phase === "uploading" && progress.offset === 0)) {
    const current = await driveCall("files.driveFilesGet", { path: { fileId: progress.fileId }, query: { supportsAllDrives: true, fields: "id,name,md5Checksum,trashed,parents,headRevisionId" } });
    if (current.id !== progress.fileId || current.name !== file.name || current.md5Checksum !== progress.previousMd5 || current.trashed !== false || !Array.isArray(current.parents) || !current.parents.includes(folderId) || typeof current.headRevisionId !== "string" || !current.headRevisionId || progress.previousRevisionId && progress.previousRevisionId !== current.headRevisionId) throw new VideoError("DRIVE_REPLACEMENT_CHANGED", "replacement target changed since planning; inspect it before continuing", 1);
    progress.previousRevisionId = current.headRevisionId;
    await saveProgress();
  }
  if (progress.phase === "pending") {
    if (!journalReplace || progress.approvalRequired !== true) throw new VideoError("APPROVAL_PENDING", "first shares, unjournaled replacements and input forms need explicit confirmation; resume the confirmed request through the transport, then publish drive --continue UPLOAD_ID", 3, { request_id: progress.requestId! });
    const started = await resumeDrive(progress.requestId!);
    if (typeof started.uploadId !== "string" || !started.uploadId) throw new VideoError("DRIVE_UPLOAD_FAILED", "resumed upload.start returned no uploadId; inspect the saved request", 1);
    progress.uploadId = started.uploadId; progress.phase = "uploading"; await saveProgress();
  }
  if (progress.phase === "ready") {
    progress.phase = "starting"; await saveProgress();
    let started: Record<string, unknown>;
    try {
      started = await driveCall("upload.start", { name: file.name, ...(progress.action === "replace" ? { fileId: progress.fileId } : { parentId: folderId }), mimeType: file.mimeType, size: file.bytes, supportsAllDrives: true });
    } catch (error) {
      if (!(error instanceof VideoError) || error.code !== "APPROVAL_PENDING") throw error;
      progress.phase = "pending"; progress.requestId = String(error.details.request_id); progress.approvalRequired = error.details.approval_required === true; await saveProgress();
      if (!journalReplace || !progress.approvalRequired) throw error;
      started = await resumeDrive(progress.requestId);
    }
    if (typeof started.uploadId !== "string" || !started.uploadId) throw new VideoError("DRIVE_UPLOAD_FAILED", "upload.start returned no uploadId; inspect the request before retrying", 1);
    progress.uploadId = started.uploadId; progress.phase = "uploading"; await saveProgress();
  }
  while (progress.offset < file.bytes && progress.phase === "uploading") {
    const chunk = driveChunk(file.bytes, progress.offset), bytes = Buffer.from(await Bun.file(file.path).slice(chunk.offset, chunk.end).arrayBuffer());
    if (bytes.length !== chunk.end - chunk.offset) throw new VideoError("EXPORT_CHANGED", "export changed while reading an upload chunk", 1);
    progress.phase = "sending"; await saveProgress();
    const response = await driveCall("upload.chunk", { uploadId: progress.uploadId, offset: chunk.offset, size: file.bytes, base64: bytes.toString("base64") });
    if (response.status === "complete") {
      const remote = object(response.file);
      if (chunk.end !== file.bytes || String(remote.size) !== String(file.bytes) || remote.name !== file.name || typeof remote.id !== "string" || !remote.id || progress.action === "replace" && remote.id !== progress.fileId || typeof remote.webViewLink !== "string" || !remote.webViewLink || remote.md5Checksum !== progress.md5 || await md5File(file.path) !== progress.md5) throw new VideoError("DRIVE_UPLOAD_VERIFICATION", "Drive ID, name, size, MD5 or local export changed; inspect the uploaded file before continuing", 1);
      progress.phase = "complete"; progress.offset = file.bytes; progress.id = remote.id; progress.webViewLink = remote.webViewLink;
    } else {
      const received = response.received;
      if (response.status !== "incomplete" || typeof received !== "number" || !Number.isSafeInteger(received) || received <= chunk.offset || received > chunk.end || (received !== file.bytes && received % driveChunkAlignmentBytes !== 0)) throw new VideoError("DRIVE_UPLOAD_FAILED", "Drive did not confirm bounded, aligned forward progress within the submitted chunk", 1);
      progress.phase = "uploading"; progress.offset = received;
    }
    await saveProgress();
  }
  if (progress.phase !== "complete") throw new VideoError("INVALID_SHARE_STATE", "upload has no verified completion", 1);
  await pinPreviousRevision(progress, saveProgress);
  scalar("shared file", progress.name, { action: progress.action, id: progress.id!, webViewLink: progress.webViewLink!, md5: progress.md5, bytes: progress.bytes });
}
async function driveDestinationFolder(destination: string, create: boolean): Promise<DriveFolder> {
  const target = driveDestination(destination);
  let driveId: string, folderId: string, folderLink = "", unresolved = false;
  const missing: string[] = [];
  if (target.fileId) {
    const metadata = (id: string) => driveCall("files.driveFilesGet", { path: { fileId: id }, query: { supportsAllDrives: true, fields: "id,mimeType,parents,driveId,trashed,webViewLink" } });
    let folder = await metadata(target.fileId);
    if (folder.id !== target.fileId || folder.trashed !== false || typeof folder.mimeType !== "string") throw new VideoError("INVALID_DRIVE_FOLDER", "Drive did not confirm the URL target's identity and availability", 1);
    if (folder.mimeType !== "application/vnd.google-apps.folder") {
      if (!Array.isArray(folder.parents) || folder.parents.length !== 1 || typeof folder.parents[0] !== "string") throw new VideoError("INVALID_DRIVE_FOLDER", "Drive file URL requires exactly one parent folder", 1);
      const parentId = folder.parents[0];
      folder = await metadata(parentId);
      if (folder.id !== parentId) throw new VideoError("INVALID_DRIVE_FOLDER", "Drive did not confirm the file's parent identity", 1);
    }
    if (folder.mimeType !== "application/vnd.google-apps.folder" || folder.trashed !== false || typeof folder.id !== "string" || folder.driveId !== undefined && (typeof folder.driveId !== "string" || !folder.driveId)) throw new VideoError("INVALID_DRIVE_FOLDER", "destination must be an available Drive folder", 1);
    driveId = typeof folder.driveId === "string" ? folder.driveId : "my-drive"; folderId = folder.id;
    folderLink = typeof folder.webViewLink === "string" ? folder.webViewLink : "";
  } else {
    const drives = await driveList("drives.driveDrivesList", { q: `name = ${driveQuote(target.drive!)}`, pageSize: 100, fields: "drives(id,name),nextPageToken" });
    if (drives.length !== 1 || typeof drives[0]!.id !== "string") throw new VideoError("DRIVE_NOT_UNIQUE", `expected one shared drive named ${target.drive}; found ${drives.length}`, 1);
    driveId = drives[0]!.id as string; folderId = driveId;
    for (const name of target.folders) {
      if (unresolved) { missing.push(name); continue; }
      const matches = await driveList("files.driveFilesList", { corpora: "drive", driveId, supportsAllDrives: true, includeItemsFromAllDrives: true, pageSize: 100, q: `${driveQuote(folderId)} in parents and trashed = false and name = ${driveQuote(name)}`, fields: "files(id,name,mimeType,webViewLink),nextPageToken,incompleteSearch" });
      if (!matches.length) {
        await requireRestrictedPermissions(folderId);
        if (!create) { missing.push(name); unresolved = true; continue; }
        const created = await driveCall("files.driveFilesCreate", { contentType: "application/octet-stream", body: Buffer.from(JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder", parents: [folderId] })).toString("base64"), query: { supportsAllDrives: true, fields: "id,name,mimeType,webViewLink" } });
        if (typeof created.id !== "string" || created.name !== name || created.mimeType !== "application/vnd.google-apps.folder") throw new VideoError("DRIVE_FOLDER_FAILED", "folder creation did not return the expected metadata; inspect it before retrying", 1);
        await requireRestrictedPermissions(created.id);
        folderId = created.id; folderLink = typeof created.webViewLink === "string" ? created.webViewLink : "";
        continue;
      }
      if (matches.length !== 1 || matches[0]!.mimeType !== "application/vnd.google-apps.folder" || typeof matches[0]!.id !== "string") throw new VideoError("DRIVE_FOLDER_COLLISION", `ambiguous folder or non-folder named ${name}`, 1);
      folderId = matches[0]!.id as string; folderLink = typeof matches[0]!.webViewLink === "string" ? matches[0]!.webViewLink as string : "";
    }
  }
  return { driveId, folderId, folderLink, unresolved, missing };
}
async function requireRestrictedPermissions(fileId: string) {
  const permissions = await driveList("permissions.drivePermissionsList", { supportsAllDrives: true, pageSize: 100, includePermissionsForView: "published", fields: "permissions(id,type,domain),nextPageToken" }, { fileId });
  if (!permissions.length || permissions.some(permission => permission.type !== "user" && permission.type !== "group" && !(allowedDomain && permission.type === "domain" && permission.domain === allowedDomain))) throw new VideoError("PRIVACY_PERMISSIONS", `publishing refuses anyone, unapproved domain-wide or unverified permissions on Drive item ${fileId}${restricted ? "; restricted inputs (internal-real-data) never allow domain-wide access" : ""}; inspect its access immediately; no files were trashed`, 2, { file_id: fileId });
}

return { driveCall, driveList, uploadToDrive, driveDestinationFolder, requireRestrictedPermissions };
}

export type DriveFlags = Record<string, string>;
async function localInputs(flags: DriveFlags, paths: string[]) {
  const root = resolve(flags["create-video"] ?? flags.project ?? process.cwd());
  if (flags["create-video"]) {
    if ((flags.profile ?? "drive") !== "drive") throw new VideoError("INVALID_PROFILE", "create-video sharing requires --profile drive");
    if (paths.length) throw new VideoError("ARGUMENTS", "do not mix files with --create-video");
    const m = object(await json(join(root, "video.json")));
    if (typeof m.id !== "string") throw new VideoError("INVALID_MANIFEST", "video.json requires an export id");
    const bundle = shareFiles(m.id, existsSync(join(root, "dist", `${m.id}-cheatsheet.pdf`)));
    paths = bundle.map(f => join(root, "dist", f.name));
    const privacy = m.privacy === undefined ? {} : object(m.privacy);
    if (privacy.mode === "internal-real-data" && (typeof privacy.optIn !== "string" || !privacy.optIn.trim())) throw new VideoError("PRIVACY_OPT_IN", "restricted captures require recorded human opt-in");
    return { root, paths, restricted: privacy.mode === "internal-real-data" };
  }
  return { root, paths, restricted: false };
}
async function inputFiles(paths: string[]) {
  if (!paths.length) throw new VideoError("FILES_REQUIRED", "supply files or --create-video PROJECT");
  const files = await Promise.all(paths.map(async value => {
    const path = resolve(value), s = await lstat(path), name = basename(path);
    if (!s.isFile() || s.isSymbolicLink() || s.size <= 0 || /[\0\r\n]/.test(name)) throw new VideoError("INVALID_FILE", "uploads require nonempty regular files with plain names");
    return { path, name, bytes: s.size, md5: await md5File(path), mimeType: Bun.file(path).type || "application/octet-stream" };
  }));
  if (new Set(files.map(f => f.name)).size !== files.length) throw new VideoError("DUPLICATE_FILE", "upload names must be unique");
  return files;
}
export async function drive(flags: DriveFlags, paths: string[], supplied?: DriveTransport) {
  const c = await config(), d = selectDestination(c, "drive", flags.destination);
  const inputs = await localInputs(flags, paths), files = await inputFiles(inputs.paths);
  const allowedDomain = inputs.restricted || (flags.destination === undefined && c.legacyDrive) ? undefined : object(d).allowed_domain as string | undefined;
  const client = driveClient(supplied ?? await transport(flags.transport ?? process.env.PUBLISH_DRIVE_TRANSPORT), allowedDomain, inputs.restricted);
  const folder = await client.driveDestinationFolder(d.destination, false);
  // Resolve and check the existing parent even when subfolders must be created.
  await client.requireRestrictedPermissions(folder.folderId);
  if (inputs.restricted) {
    const allowed = [c.drive, ...c.restrictedFolders].filter((x): x is string => typeof x === "string");
    let found = false;
    for (const item of allowed) { const candidate = selectDestination(c, "drive", item); const f = await client.driveDestinationFolder(candidate.destination, false); found ||= !f.unresolved && f.folderId === folder.folderId && f.driveId === folder.driveId; }
    if (!found || folder.unresolved) throw new VideoError("PRIVACY_DESTINATION", "restricted captures require an existing configured default or restricted folder");
  }
  const statePath = resolve(flags.journal ?? join(inputs.root, ".cache/share.json"));
  const expected: ShareState = { destination: d.destination, driveId: folder.driveId, folderId: folder.folderId, files: files.map(f => ({ name: f.name, bytes: f.bytes, md5: f.md5, action: "upload", phase: "ready", offset: 0 })) };
  const saved = await optionalJson(statePath), state = saved ? readShareState(saved, expected, Boolean(flags.replace)) : expected;
  if (state.cleanupPending) throw new ApprovalPause(state.cleanupPending.requestId,state.cleanupPending.approvalRequired);
  const children = folder.unresolved ? [] : await client.driveList("files.driveFilesList", {
    ...(folder.driveId === "my-drive" ? { corpora: "user" } : { corpora: "drive", driveId: folder.driveId }),
    supportsAllDrives: true, includeItemsFromAllDrives: true, pageSize: 100,
    q: `'${folder.folderId.replace(/'/g, "\\'")}' in parents and trashed = false`,
    fields: "files(id,name,mimeType,webViewLink),nextPageToken,incompleteSearch",
  });
  let standing = Boolean(saved);
  for (const [i, file] of files.entries()) {
    const p = state.files[i]!, matches = children.filter(f => f.name === file.name);
    const complete = p.phase === "complete" && matches.length === 1 && matches[0]!.id === p.id;
    const action = driveFileAction(file.name, matches, Boolean(flags.replace) || complete);
    if (p.id && action.fileId !== p.id) throw new VideoError("DRIVE_REPLACEMENT_CHANGED", "journaled Drive identity changed");
    standing &&= Boolean(p.id && action.fileId === p.id);
    if (p.phase === "ready") {
      Object.assign(p, action);
      if (action.fileId) {
        const current = await client.driveCall("files.driveFilesGet", { path: { fileId: action.fileId }, query: { supportsAllDrives: true, fields: "id,name,md5Checksum,trashed,parents,headRevisionId" } });
        if (current.id !== action.fileId || current.name !== file.name || current.trashed !== false || !Array.isArray(current.parents) || !current.parents.includes(folder.folderId) || typeof current.md5Checksum !== "string" || !/^[a-f0-9]{32}$/.test(current.md5Checksum) || typeof current.headRevisionId !== "string" || p.previousMd5 && current.md5Checksum !== p.previousMd5) throw new VideoError("DRIVE_REPLACEMENT_CHANGED", "replacement content or identity changed");
        p.previousMd5 = current.md5Checksum; p.previousRevisionId = current.headRevisionId;
      }
    } else if (p.action === "replace" ? action.fileId !== p.fileId : p.phase !== "complete" && matches.length !== 0) throw new VideoError("DRIVE_REPLACEMENT_CHANGED", "pending upload target changed");
    if (complete) {
      const current = await client.driveCall("files.driveFilesGet", { path: { fileId: p.id }, query: { supportsAllDrives: true, fields: "id,size,md5Checksum" } });
      if (current.id !== p.id || String(current.size) !== String(p.bytes) || current.md5Checksum !== p.md5) throw new VideoError("DRIVE_UPLOAD_VERIFICATION", "completed remote file changed");
    }
    if (action.fileId) await client.requireRestrictedPermissions(action.fileId);
  }
  const plan = { target: "drive", destination: d.destination, driveId: folder.driveId, folderId: folder.unresolved ? null : folder.folderId, open_to_domain: allowedDomain ?? null, missing: folder.missing, files: files.map((f,i) => ({ ...f, action: state.files[i]!.action, fileId: state.files[i]!.fileId ?? null })) };
  scalar("plan", plan, { digest: digest(plan), private: d.private, standing_approval: standing, dry_run: Boolean(flags["dry-run"]) });
  if (flags["dry-run"]) return plan;
  authorize("drive", d.private, standing, flags.approve, plan);
  if (folder.unresolved) {
    if (saved) throw new VideoError("SHARE_PLAN_CHANGED", "saved journal cannot acquire a newly created destination");
    const created = await client.driveDestinationFolder(d.destination, true); await client.requireRestrictedPermissions(created.folderId);
    state.folderId = created.folderId; state.driveId = created.driveId;
  }
  if (flags.continue) {
    const pending = state.files.filter(p => p.phase === "pending");
    if (pending.length !== 1) throw new VideoError("INVALID_CONTINUATION", "--continue requires exactly one pending upload");
    pending[0]!.uploadId = flags.continue; pending[0]!.phase = "uploading";
  }
  await save(statePath, state);
  for (const [i,file] of files.entries()) {
    await client.requireRestrictedPermissions(state.folderId);
    if (state.files[i]!.fileId) await client.requireRestrictedPermissions(state.files[i]!.fileId!);
    await client.uploadToDrive(file, state.folderId, state.files[i]!, () => save(statePath, state));
    await client.requireRestrictedPermissions(state.files[i]!.id!);
  }
  return state;
}

export async function cleanup(flags: DriveFlags, paths: string[], supplied?: DriveTransport) {
  const inputs = await localInputs(flags, paths), statePath = resolve(flags.journal ?? join(inputs.root, ".cache/share.json"));
  const raw = await optionalJson(statePath); if (!raw) throw new VideoError("CLEANUP_UNSHARED", "cleanup requires a completed share journal");
  const files = await inputFiles(inputs.paths), record = object(raw);
  const expected = { destination: String(record.destination), driveId: String(record.driveId), folderId: String(record.folderId), files: files.map(f => ({ name: f.name, bytes: f.bytes, md5: f.md5, action: "upload" as const, phase: "ready" as const, offset: 0 })) };
  const state = readShareState(raw, expected, true);
  if (state.files.some(f => f.phase !== "complete") || new Set(state.files.map(f => f.id)).size !== state.files.length) throw new VideoError("CLEANUP_UNSYNCED", "finish all uploads before cleanup");
  const client = driveClient(supplied ?? await transport(flags.transport ?? process.env.PUBLISH_DRIVE_TRANSPORT));
  const removals: { fileId: string; revisionId: string; head: string; md5: string; bytes: string }[] = [];
  for (const file of state.files) {
    if (file.md5 !== files.find(f => f.name === file.name)?.md5) throw new VideoError("CLEANUP_UNSYNCED", "local files differ from the journal");
    const current = await client.driveCall("files.driveFilesGet", { path: { fileId: file.id }, query: { supportsAllDrives: true, fields: "id,name,md5Checksum,headRevisionId,trashed,parents" } });
    if (current.id !== file.id || current.name !== file.name || current.md5Checksum !== file.md5 || current.trashed !== false || !Array.isArray(current.parents) || !current.parents.includes(state.folderId) || typeof current.headRevisionId !== "string" || !current.headRevisionId) throw new VideoError("CLEANUP_UNSYNCED", "remote head differs from local MD5; no revisions deleted");
    const revisions = await client.driveList("revisions.driveRevisionsList", { pageSize: 1000, fields: "revisions(id,size),nextPageToken" }, { fileId: file.id! });
    if (!revisions.some(r => r.id === current.headRevisionId) || revisions.some(r => typeof r.id !== "string" || !r.id) || new Set(revisions.map(r => r.id)).size !== revisions.length) throw new VideoError("DRIVE_REVISION_INVALID", "ambiguous revisions");
    for (const r of revisions) if (r.id !== current.headRevisionId) {
      if (typeof r.size !== "string" || !/^(0|[1-9][0-9]*)$/.test(r.size) || !Number.isSafeInteger(Number(r.size))) throw new VideoError("DRIVE_REVISION_INVALID", "invalid revision size");
      removals.push({ fileId: file.id!, revisionId: String(r.id), head: current.headRevisionId, md5: file.md5, bytes: r.size });
    }
  }
  const local = flags["create-video"] ? await localRemovals(inputs.root,String(object(await json(join(inputs.root,"video.json"))).id)) : [];
  const pending = state.cleanupPending;
  if (pending && removals.some(r => r.fileId===pending.fileId && r.revisionId===pending.revisionId)) throw new ApprovalPause(pending.requestId,pending.approvalRequired);
  delete state.cleanupPending;
  const plan = { target: "cleanup", driveId: state.driveId, folderId: state.folderId, files: files.map(f => ({ name: f.name, md5: f.md5, bytes: f.bytes })), removals, local };
  scalar("plan", plan, { digest: digest(plan), dry_run: Boolean(flags["dry-run"]) });
  if (flags["dry-run"]) return plan;
  authorize("cleanup", false, false, flags.approve, plan);
  for (const removal of removals) {
    const current = await client.driveCall("files.driveFilesGet", { path: { fileId: removal.fileId }, query: { supportsAllDrives: true, fields: "id,headRevisionId,md5Checksum" } });
    if (current.id !== removal.fileId || current.headRevisionId !== removal.head || current.md5Checksum !== removal.md5 || current.headRevisionId === removal.revisionId) throw new VideoError("CLEANUP_UNSYNCED", "head changed during cleanup");
    // Deletions never carry standing approval. A pause must be resumed manually.
    try { await client.driveCall("revisions.driveRevisionsDelete", { path: { fileId: removal.fileId, revisionId: removal.revisionId } }); }
    catch(e) { if(e instanceof ApprovalPause) { state.cleanupPending={fileId:removal.fileId,revisionId:removal.revisionId,requestId:e.requestId,approvalRequired:e.approvalRequired};await save(statePath,state); } throw e; }
    const file = state.files.find(f => f.id === removal.fileId)!;
    file.pinnedRevisionIds = file.pinnedRevisionIds?.filter(id => id !== removal.revisionId);
    if (file.previousRevisionId === removal.revisionId) delete file.previousRevisionId;
    await save(statePath, state);
  }
  if (local.length) for (const file of state.files) {
    const current=await client.driveCall("files.driveFilesGet",{path:{fileId:file.id},query:{supportsAllDrives:true,fields:"id,md5Checksum"}});
    if(current.id!==file.id || current.md5Checksum!==file.md5) throw new VideoError("CLEANUP_UNSYNCED","remote file changed before local deletion");
  }
  for (const item of local) {
    const s=await lstat(item.target);
    if (!s.isFile() || s.isSymbolicLink() || s.size!==item.bytes) throw new VideoError("CLEANUP_UNSAFE_PATH","local cleanup target changed");
    await unlink(item.target);
  }
  scalar("cleanup", "complete", { removed: removals.length + local.length });
}
