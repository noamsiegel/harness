import { useEffect, useRef } from "react";
import { TopBar } from "@/components/top-bar";
import { api, type ArtifactView } from "@/lib/api";
import { createDocumentBridge } from "@/lib/document-bridge";
import { BRIDGE_VERSION, DOCUMENT_SANDBOX } from "../../sdk/protocol";
import type { Theme } from "@/lib/theme";
import { useTextSize } from "@/lib/appearance";

export function Document({ view, theme, onToggleTheme }: { view: ArtifactView; theme: Theme; onToggleTheme: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const { textSize } = useTextSize(16);
  const appearance = useRef({ theme, textSize });
  useEffect(() => { appearance.current = { theme, textSize }; }, [theme, textSize]);
  const id = view.artifact.id;
  useEffect(() => {
    const target = frame.current?.contentWindow;
    if (!target) return;
    const bridge = createDocumentBridge(target, {
      init: () => api.document(id), save: (key, body) => api.documentAnswer(id, key, body),
      tally: (key) => api.tally(id, key), comments: () => api.comments(id),
      comment: (anchor, text, key) => api.comment(id, anchor, text, key),
      file: (name) => api.documentFile(view.artifact, name),
      review: async batch => {
        const response = await fetch(`/__review/${encodeURIComponent(id)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(batch), credentials: "same-origin" });
        if (!response.ok) throw new Error(`Local review outbox refused (${response.status})`);
        return response.json();
      },
    }, () => appearance.current, id);
    const receive = (event: MessageEvent) => { void bridge.receive(event); };
    window.addEventListener("message", receive);
    return () => { bridge.close(); window.removeEventListener("message", receive); };
  }, [id, view.artifact]);
  useEffect(() => {
    frame.current?.contentWindow?.postMessage({ version: BRIDGE_VERSION, type: "appearance", theme, textSize }, "*");
  }, [theme, textSize]);
  return <div className="flex h-svh flex-col">
    <TopBar title={view.artifact.title} email={view.me.email} theme={theme} onToggleTheme={onToggleTheme} defaultTextSize={16} />
    <main className="flex min-h-0 flex-1 flex-col">
      <iframe ref={frame} title={view.artifact.title} className="min-h-0 w-full flex-1 border-0"
        sandbox={DOCUMENT_SANDBOX} allow="fullscreen" referrerPolicy="no-referrer"
        src={`${api.fileUrl(id, view.artifact.entry!)}#artifacts-host=${encodeURIComponent(location.origin)}`} />
    </main>
  </div>;
}
