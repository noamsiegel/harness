import { PublishError, object, run, type DriveTransport } from "./core.ts";
const resources: Record<string, [string, string]> = {
  "drives.driveDrivesList": ["drives", "list"], "files.driveFilesList": ["files", "list"], "files.driveFilesGet": ["files", "get"],
  "permissions.drivePermissionsList": ["permissions", "list"], "revisions.driveRevisionsList": ["revisions", "list"],
  "revisions.driveRevisionsUpdate": ["revisions", "update"], "revisions.driveRevisionsDelete": ["revisions", "delete"],
  "files.driveFilesCreate": ["files", "create"],
};
function session(value: unknown) { if (typeof value !== "string") throw new PublishError("INVALID_SESSION", "missing resumable session"); const u = new URL(value); if (u.origin !== "https://www.googleapis.com" || !u.pathname.startsWith("/upload/drive/v3/files") || u.username || u.password || u.hash) throw new PublishError("INVALID_SESSION", "untrusted resumable session URL"); return u.href; }
export function createTransport(options: { fetch?: typeof fetch; token?: () => string | undefined } = {}): DriveTransport {
  const request = options.fetch ?? fetch, token = () => { const t = (options.token ?? (() => process.env.GOOGLE_WORKSPACE_CLI_TOKEN))(); if (!t || /[\r\n]/.test(t)) throw new PublishError("DRIVE_TOKEN_REQUIRED", "Resumable uploads require GOOGLE_WORKSPACE_CLI_TOKEN at runtime; it is never saved or printed"); return t; };
  return { async call(operation, input) {
    if (operation === "upload.start") {
      const size = input.size; if (!Number.isSafeInteger(size) || Number(size) <= 0 || typeof input.name !== "string" || typeof input.mimeType !== "string") throw new PublishError("INVALID_UPLOAD", "invalid upload metadata");
      const u = new URL(`https://www.googleapis.com/upload/drive/v3/files${input.fileId ? `/${encodeURIComponent(String(input.fileId))}` : ""}`);
      u.search = new URLSearchParams({ uploadType: "resumable", supportsAllDrives: "true", fields: "id,name,size,md5Checksum,webViewLink" }).toString();
      const response = await request(u, { method: input.fileId ? "PATCH" : "POST", redirect: "error", headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json", "X-Upload-Content-Type": input.mimeType, "X-Upload-Content-Length": String(size) }, body: JSON.stringify({ name: input.name, ...(!input.fileId ? { parents: [input.parentId] } : {}) }) });
      if (!response.ok) throw new PublishError("UPLOAD_START_FAILED", `Drive upload start returned HTTP ${response.status}`, 1);
      return { uploadId: session(response.headers.get("location")) };
    }
    if (operation === "upload.chunk") {
      const { offset, size, base64 } = input;
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || typeof base64 !== "string") throw new PublishError("INVALID_CHUNK", "invalid chunk metadata");
      const bytes = Buffer.from(base64, "base64"), end = Number(offset) + bytes.length;
      // HTTP 308 is a resumable acknowledgement, not a redirect to follow.
      const response = await request(session(input.uploadId), { method: "PUT", redirect: "manual", headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/octet-stream", "Content-Range": `bytes ${offset}-${end - 1}/${size}` }, body: bytes });
      if (response.status === 308) { const m = response.headers.get("range")?.match(/^bytes=0-(\d+)$/); if (!m) throw new PublishError("INVALID_ACK", "Drive did not acknowledge a byte range", 1); return { status: "incomplete", received: Number(m[1]) + 1 }; }
      if (!response.ok) throw new PublishError("UPLOAD_CHUNK_FAILED", `Drive upload returned HTTP ${response.status}; inspect the uncertain session`, 1);
      return { status: "complete", file: object(await response.json()) };
    }
    const command = resources[operation]; if (!command) throw new PublishError("UNSUPPORTED_OPERATION", "unsupported Drive transport operation");
    const params = { ...object(input.query ?? {}), ...object(input.path ?? {}) }, args = ["gws", "drive", ...command, "--params", JSON.stringify(params)];
    if (input.body !== undefined) args.push("--json", typeof input.body === "string" ? Buffer.from(input.body, "base64").toString("utf8") : JSON.stringify(input.body));
    const out = await run(args); return out.trim() ? object(JSON.parse(out)) : {};
  } };
}
