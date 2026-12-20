import { PublishError as VideoError } from "./core.ts";
const idPattern = /^[a-z][a-z0-9_-]{0,63}$/;
const text = (value: unknown): value is string => typeof value === "string" && Boolean(value.trim()) && !/[\0\r\n]/.test(value);

export const driveChunkBytes = 8 * 1024 * 1024, driveChunkAlignmentBytes = 256 * 1024;
export function driveChunk(size: number, offset: number) {
  if (!Number.isSafeInteger(size) || size <= 0 || !Number.isSafeInteger(offset) || offset < 0 || offset > size || (offset !== size && offset % driveChunkAlignmentBytes !== 0)) throw new VideoError("INVALID_UPLOAD_OFFSET", "invalid upload size or chunk offset", 1);
  return { offset, end: Math.min(size, offset + driveChunkBytes) };
}
export function driveDestination(value?: string): { drive: string; folders: string[]; fileId?: never } | { fileId: string; drive?: never; folders: string[] } {
  if (value?.startsWith("https://")) {
    let url: URL;
    try { url = new URL(value); } catch { throw new VideoError("INVALID_DRIVE_PATH", "invalid Drive URL"); }
    const match = url.pathname.match(/^\/(?:drive\/(?:u\/\d+\/)?folders|file\/d)\/([A-Za-z0-9_-]+)(?:\/view)?\/?$/);
    if (url.origin !== "https://drive.google.com" || url.username || url.password || !match) throw new VideoError("INVALID_DRIVE_PATH", "--drive requires a drive.google.com file or folder URL");
    return { fileId: match[1]!, folders: [] };
  }
  const parts = value?.split("/") ?? [];
  if (parts.length < 2 || parts.some(part => !part || part !== part.trim() || part === "." || part === ".." || /[\u0000-\u001f\u007f\\]/.test(part))) {
    throw new VideoError("INVALID_DRIVE_PATH", '--drive requires "Shared drive name/folder path" or a Drive file or folder URL, without empty, dot or control-character segments');
  }
  return { drive: parts[0]!, folders: parts.slice(1) };
}
export function shareFiles(id: string, cheatsheet = false) {
  if (!idPattern.test(id)) throw new VideoError("INVALID_ID", "invalid export id");
  const stem = `${id}-drive`;
  return [
    { name: `${stem}.mp4`, mimeType: "video/mp4" },
    { name: `${stem}.srt`, mimeType: "application/x-subrip" },
    { name: `${stem}-transcript.txt`, mimeType: "text/plain" },
    { name: `${stem}-poster.png`, mimeType: "image/png" },
    ...(cheatsheet ? [{ name: `${id}-cheatsheet.pdf`, mimeType: "application/pdf" }] : []),
  ];
}
export function sharePlan(id: string, destination: string, sizes: number[], cheatsheet = false) {
  const target = driveDestination(destination), files = shareFiles(id, cheatsheet);
  if (sizes.length !== files.length) throw new VideoError("EXPORT_MISSING", `share requires the drive MP4, SRT, transcript and poster${cheatsheet ? ", plus the cheat sheet PDF" : ""}`, 1);
  return { ...target, files: files.map((file, i) => {
    const bytes = sizes[i]!;
    if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new VideoError("EXPORT_INVALID", `${file.name} must be a nonempty regular file`, 1);
    return { ...file, bytes };
  }) };
}
export function driveFileAction(name: string, matches: Record<string, unknown>[], replace: boolean) {
  if (matches.length > 1) throw new VideoError("DRIVE_FILE_AMBIGUOUS", `multiple same-named Drive items: ${name}`, 1);
  const file = matches[0];
  if (!file) return { action: "upload" as const };
  if (!replace) throw new VideoError("DRIVE_FILE_EXISTS", `refusing to overwrite same-named Drive item: ${name}; use --replace explicitly`, 1);
  if (file.name !== name || typeof file.id !== "string" || !file.id || typeof file.webViewLink !== "string" || !file.webViewLink || typeof file.mimeType !== "string" || file.mimeType.startsWith("application/vnd.google-apps.")) throw new VideoError("DRIVE_FILE_INVALID", `replacement requires an existing binary file with an ID and link: ${name}`, 1);
  return { action: "replace" as const, fileId: file.id, webViewLink: file.webViewLink };
}
export type ShareState = {
  destination: string; driveId: string; folderId: string;
  cleanupPending?: {fileId:string;revisionId:string;requestId:string;approvalRequired:boolean};
  files: { name: string; bytes: number; md5: string; action: "upload" | "replace"; fileId?: string; previousMd5?: string; previousRevisionId?: string; pinnedRevisionIds?: string[]; retention?: {requestId:string;approvalRequired:boolean}; phase: "ready" | "starting" | "pending" | "uploading" | "sending" | "complete"; offset: number; uploadId?: string; requestId?: string; approvalRequired?: boolean; id?: string; webViewLink?: string }[];
};
export function readShareState(value: unknown, expected: ShareState, replace = false): ShareState {
  const record = value as ShareState;
  // Drive's resolved IDs own identity; a path and URL may name the same folder.
  if (!record || !text(record.destination) || record.driveId !== expected.driveId || record.folderId !== expected.folderId || !Array.isArray(record.files)) throw new VideoError("SHARE_PLAN_CHANGED", "saved share destination differs; preserve .cache/share.json and resolve it before starting another share", 1);
  const appendedPdf = expected.files.length === 5 && record.files.length === 4 && expected.files[0]?.name.endsWith("-drive.mp4") && expected.files[4]?.name === expected.files[0].name.replace(/-drive\.mp4$/, "-cheatsheet.pdf");
  if (record.files.length !== expected.files.length && !appendedPdf) throw new VideoError("SHARE_PLAN_CHANGED", "saved share bundle differs; preserve .cache/share.json and resolve it before starting another share", 1);
  let changed = Boolean(appendedPdf);
  for (const [i, file] of record.files.entries()) {
    const original = expected.files[i]!;
    if (!file || file.name !== original.name) throw new VideoError("SHARE_PLAN_CHANGED", "saved share bundle differs", 1);
    if (!Number.isSafeInteger(file.bytes) || file.bytes <= 0 || !/^[a-f0-9]{32}$/.test(file.md5)) throw new VideoError("INVALID_SHARE_STATE", "invalid saved file size or MD5");
    changed ||= file.bytes !== original.bytes || file.md5 !== original.md5;
    // Journals written before replacement support only ever created new files.
    file.action ??= "upload";
    if (!["upload", "replace"].includes(file.action) || file.action === "replace" && (!replace || typeof file.fileId !== "string" || !file.fileId || !/^[a-f0-9]{32}$/.test(file.previousMd5 ?? "") || file.phase === "complete" && file.id !== file.fileId)) throw new VideoError("INVALID_SHARE_STATE", "saved replacement needs --replace, its original file ID and previous MD5", 1);
    if (!["ready", "starting", "pending", "uploading", "sending", "complete"].includes(file.phase) || !Number.isSafeInteger(file.offset) || file.offset < 0 || file.offset > file.bytes || (file.offset !== file.bytes && file.offset % driveChunkAlignmentBytes !== 0)) throw new VideoError("INVALID_SHARE_STATE", "invalid saved share progress", 1);
    const opaque = (v: unknown): v is string => typeof v === "string" && Boolean(v) && !/[\u0000-\u001f\u007f]/.test(v);
    if ((file.phase === "uploading" || file.phase === "sending") && !opaque(file.uploadId) || file.phase === "pending" && !opaque(file.requestId) || file.phase === "complete" && (!opaque(file.id) || !opaque(file.webViewLink) || file.offset !== file.bytes)) throw new VideoError("INVALID_SHARE_STATE", "saved share session is missing its authoritative identifier", 1);
    if (file.previousRevisionId !== undefined && !opaque(file.previousRevisionId) || file.pinnedRevisionIds !== undefined && (!Array.isArray(file.pinnedRevisionIds) || file.pinnedRevisionIds.some(id => !opaque(id)) || new Set(file.pinnedRevisionIds).size !== file.pinnedRevisionIds.length) || file.approvalRequired !== undefined && typeof file.approvalRequired !== "boolean") throw new VideoError("INVALID_SHARE_STATE", "invalid saved revision identifiers or approval kind", 1);
    if (file.retention && (!opaque(file.retention.requestId) || typeof file.retention.approvalRequired !== "boolean")) throw new VideoError("INVALID_SHARE_STATE","invalid pending retention approval");
    if ((file.phase === "ready" || file.phase === "starting" || file.phase === "pending") && file.offset !== 0) throw new VideoError("INVALID_SHARE_STATE", "unstarted upload has an offset", 1);
  }
  if (record.cleanupPending && (!text(record.cleanupPending.fileId) || !text(record.cleanupPending.revisionId) || !text(record.cleanupPending.requestId) || typeof record.cleanupPending.approvalRequired !== "boolean")) throw new VideoError("INVALID_SHARE_STATE","invalid pending cleanup approval");
  if (changed && record.cleanupPending) throw new VideoError("CLEANUP_PENDING","resolve the saved revision deletion before another edit",3,{request_id:record.cleanupPending.requestId});
  if (changed) {
    if (replace && record.files.every(file => file.phase === "complete" && (!file.previousRevisionId || file.pinnedRevisionIds?.includes(file.previousRevisionId)))) return {
      ...expected,
      files: expected.files.map((file, i) => ({ ...file, ...(record.files[i] ? { id: record.files[i]!.id, pinnedRevisionIds: record.files[i]!.pinnedRevisionIds } : {}) })),
    };
    throw new VideoError("SHARE_PLAN_CHANGED", "local export changed since sharing began; do not continue the old upload", 1);
  }
  return record;
}
