// Source documents beside the item: PDFs through react-pdf (pdf.js), images inline, HTML in a
// script-less sandboxed iframe (the Worker also serves it with `CSP: sandbox`).
import { ExternalLink, FileText } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { FieldDescription } from "@/components/ui/field";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Text as BodyText } from "@/components/ui/typography";
import type { Item } from "@/lib/api";
import type { Citation } from "../lib/evidence";
import { isObject, readableText } from "@/lib/values";

const PdfView = lazy(() => import("./pdf-view"));

type Source = NonNullable<Item["sources"]>[number];
const kindOf = (file: string) =>
  /\.(png|jpe?g|gif|webp)$/i.test(file) ? "image" : /\.(html?|txt)$/i.test(file) ? "html" : "pdf";

export function SourceViewer({ artifactId, sources, data, onCaseData, active, citedFiles, onActiveChange, fileUrl, citation }: {
  artifactId: string;
  sources: Source[];
  data?: Item["data"];
  onCaseData?: () => void;
  active: number | null;
  citedFiles: ReadonlySet<string>;
  onActiveChange: (i: number | null) => void;
  fileUrl: (artifactId: string, file: string) => string;
  citation?: Citation | null;
}) {
  const manifest = isObject(data?.source_manifest) && Array.isArray(data.source_manifest.sources) ? data.source_manifest.sources.filter(isObject) : [];
  const notices = isObject(data?.case_context) && Array.isArray(data.case_context.notices) ? data.case_context.notices.filter(isObject) : [];
  const sourceLabel = (source: Source) => {
    const entries = manifest.filter((entry) => typeof entry.file_path === "string" && entry.file_path.split("/").at(-1) === source.file);
    if (!entries.length) return readableText(source.label ?? "Source document");
    return entries.map((entry) => {
      const notice = notices.find((record) => record.notice_id === entry.notice_id);
      const date = typeof notice?.notice_date === "string" ? ` · ${readableText(notice.notice_date)}` : "";
      const kind = typeof entry.source_kind === "string" ? readableText(entry.source_kind) : "Document";
      const identity = notice && typeof entry.notice_id === "string" ? ` · Notice ${entry.notice_id.replace(/^.*:/, "").slice(0, 8)}` : "";
      return `${kind.charAt(0).toUpperCase()}${kind.slice(1)}${date}${identity}`;
    }).join("; ");
  };
  const [htmlCitation, setHtmlCitation] = useState<{
    source: string;
    quote: string;
    page?: number;
    url?: string;
    feedback: string;
  } | null>(null);
  const [secondarySelection, setSecondarySelection] = useState<{ artifactId: string; file: string } | null>(null);
  const primarySources: { source: Source; index: number }[] = [];
  const secondarySources: { source: Source; index: number }[] = [];
  for (const [index, source] of sources.entries()) {
    (source.label === "Complete case evidence bundle (JSON text)" ? secondarySources : primarySources).push({ source, index });
  }
  const requestedSource = active === null ? undefined : sources[active];
  const secondaryIsSelected = secondarySelection?.artifactId === artifactId && secondarySelection.file === requestedSource?.file;
  const idx = requestedSource?.label === "Complete case evidence bundle (JSON text)" && !secondaryIsSelected
    ? null : active;
  const src = idx === null ? undefined : sources[idx];
  const selectedCitation = citation && typeof citation.file === "string" && citation.file === src?.file ? citation : null;
  const quote = selectedCitation?.quote?.trim();
  const url = src ? fileUrl(artifactId, src.file) : "";
  const kind = src ? kindOf(src.file) : null;
  const citationPage = selectedCitation?.page;
  const currentHtmlCitation = htmlCitation?.source === url && htmlCitation.quote === quote && htmlCitation.page === citationPage
    ? htmlCitation : null;

  useEffect(() => {
    if (kind !== "html" || !quote) return;
    const controller = new AbortController();
    let blobUrl: string | undefined;
    const showSourceOnly = (feedback: string) => {
      if (!controller.signal.aborted) setHtmlCitation({ source: url, quote, page: citationPage, feedback });
    };
    void (async () => {
      try {
        const sourceUrl = new URL(url, window.location.href);
        if (sourceUrl.origin !== window.location.origin) {
          showSourceOnly("Source cannot be read for passage lookup. Showing source only.");
          return;
        }
        const response = await fetch(sourceUrl, { signal: controller.signal });
        if (!response.ok || new URL(response.url).origin !== window.location.origin) {
          showSourceOnly("Source could not be read for passage lookup. Showing source only.");
          return;
        }
        const sourceText = await response.text();
        if (controller.signal.aborted) return;
        const template = document.createElement("template");
        if (response.headers.get("Content-Type")?.startsWith("text/plain")) {
          const pre = document.createElement("pre");
          pre.textContent = sourceText;
          template.content.append(pre);
        } else {
          template.innerHTML = sourceText;
        }

        // Template content stays inert, including resource URLs, until the sandboxed Blob loads.
        const nodes: { node: Text; start: number; end: number }[] = [];
        const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
          acceptNode: (node) => (node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement)?.closest("script, style, noscript, template")
            ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
        });
        let text = "";
        while (walker.nextNode()) {
          const node = walker.currentNode;
          if (node.nodeType === Node.TEXT_NODE) {
            const start = text.length;
            text += node.textContent ?? "";
            nodes.push({ node: node as Text, start, end: text.length });
          } else if (node.nodeName === "BR") {
            text += " ";
          }
        }
        let normalized = "";
        const offsets: number[] = [];
        for (let i = 0; i < text.length; i++) {
          const char = /\s/.test(text[i]) ? " " : text[i];
          if (char === " " && normalized.endsWith(" ")) continue;
          normalized += char;
          offsets.push(i);
        }
        const needle = quote.replace(/\s+/g, " ");
        const match = normalized.indexOf(needle);
        if (match < 0) {
          showSourceOnly("Quoted passage not found. Showing source only.");
          return;
        }
        const start = offsets[match];
        const end = offsets[match + needle.length - 1] + 1;
        let fragment = "artifacts-citation";
        while (template.content.getElementById(fragment)) fragment += "-";
        let anchored = false;
        for (const entry of nodes) {
          const from = Math.max(start, entry.start) - entry.start;
          const to = Math.min(end, entry.end) - entry.start;
          if (to <= from) continue;
          entry.node.splitText(to);
          const passage = entry.node.splitText(from);
          const mark = document.createElement("mark");
          if (!anchored) {
            mark.id = fragment;
            anchored = true;
          }
          passage.before(mark);
          mark.append(passage);
        }
        const policy = document.createElement("meta");
        policy.httpEquiv = "Content-Security-Policy";
        // Meta cannot enforce these two directives; the iframe keeps sandbox="".
        policy.content = (response.headers.get("Content-Security-Policy") ?? "default-src 'none'; img-src data:; style-src 'unsafe-inline'")
          .split(";").filter((directive) => !/^\s*(sandbox|frame-ancestors)\b/i.test(directive)).join(";");
        blobUrl = URL.createObjectURL(new Blob(
          ["<!doctype html>", policy.outerHTML, template.innerHTML],
          { type: "text/html;charset=utf-8" },
        ));
        setHtmlCitation({ source: url, quote, page: citationPage, url: `${blobUrl}#${fragment}`, feedback: "Quoted passage marked." });
      } catch {
        showSourceOnly("Source could not be read for passage lookup. Showing source only.");
      }
    })();
    return () => {
      controller.abort();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [kind, url, quote, citationPage]);

  if (!sources.length)
    return (
      <Empty className="h-full">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FileText />
          </EmptyMedia>
          <EmptyTitle>No source documents</EmptyTitle>
          <EmptyDescription>This item was loaded without source files.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b p-3">
        {primarySources.length > 0 && src && sources.length !== 1 && (
          <div role="group" aria-label="Source documents" className="flex min-w-0 flex-auto flex-wrap items-center gap-1">
            {primarySources.map(({ source, index }) => (
              <Button
                key={source.file + index}
                type="button"
                variant={idx === index ? "secondary" : "ghost"}
                aria-label={`${kindOf(source.file) === "image" ? "Image" : kindOf(source.file).toUpperCase()} ${index + 1}: ${sourceLabel(source)}`}
                aria-pressed={idx === index}
                title={source.label ?? source.file}
                onClick={() => { setSecondarySelection(null); onActiveChange(index); }}
              >
                {kindOf(source.file) === "image" ? "Image" : kindOf(source.file).toUpperCase()} {index + 1}
              </Button>
            ))}
          </div>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-1">
          {secondarySources.length > 0 && onCaseData && <Button variant="link" onClick={onCaseData}>Case data</Button>}
          {src && (
            <Button variant="ghost" asChild>
              <a href={url} target="_blank" rel="noreferrer">
                Open <ExternalLink data-icon="inline-end" />
              </a>
            </Button>
          )}
        </div>
        {src && !citedFiles.has(src.file) && (
          <div className="flex basis-full flex-wrap items-center gap-2">
            <BodyText size="caption" tone="muted">Not cited by the AI reviewers</BodyText>
            {citedFiles.size === 0 && <Button type="button" variant="outline" className="h-auto min-h-8 whitespace-normal" onClick={() => { setSecondarySelection(null); onActiveChange(null); }}>Back to: no document cited</Button>}
          </div>
        )}
      </div>
      {src && sources.length !== 1 && <BodyText as="p" size="caption" tone="muted" className="break-words border-b px-3 py-2" title={src.label ?? src.file}>{sourceLabel(src)}</BodyText>}
      {!src && (
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyTitle>No document cited by the AI reviewers for this line</EmptyTitle>
            <EmptyDescription>{primarySources.length ? "Other documents on this case" : "Use Case data above to view the complete evidence bundle."}</EmptyDescription>
          </EmptyHeader>
          {primarySources.length > 0 && <div className="flex flex-col items-start gap-2">
            {primarySources.map(({ source, index }) => (
              <Button key={source.file} variant="outline" className="h-auto min-h-8 whitespace-normal" onClick={() => { setSecondarySelection(null); onActiveChange(index); }}>{sourceLabel(source)}</Button>
            ))}
          </div>}
        </Empty>
      )}
      {kind === "pdf" && (
        <Suspense fallback={<div role="status" className="flex flex-1 flex-col gap-3 p-4"><BodyText tone="muted">Loading PDF viewer...</BodyText><Skeleton className="aspect-[8.5/11] w-full" /></div>}>
          <PdfView key={url} url={url} startPage={selectedCitation?.page ?? src?.page ?? 1} quote={quote} cited={!!selectedCitation} citationPage={selectedCitation?.page} />
        </Suspense>
      )}
      {kind === "image" && (
        <>
          {/* An image has no text layer to highlight, so the cited passage is shown above it verbatim. */}
          {selectedCitation && (
            <FieldDescription role="status" className="border-b bg-muted/40 px-3 py-2">
              {quote ? <>Quoted{selectedCitation.page ? ` from page ${selectedCitation.page}` : ""}: <BodyText as="q" className="whitespace-pre-line">{quote}</BodyText></> : "No quote supplied. Showing the cited page only."}
            </FieldDescription>
          )}
          <ScrollArea viewportProps={{ className: "p-3" }} className="min-h-0 flex-1 bg-muted/60">
            <img src={url} alt={src?.label ?? src?.file ?? "Source document"} className="mx-auto max-w-full shadow-sm" />
          </ScrollArea>
        </>
      )}
      {kind === "html" && (
        <>
          {selectedCitation && (
            <FieldDescription role="status" className="border-b bg-muted/40 px-3 py-2">
              {quote ? currentHtmlCitation?.feedback || "Locating quoted passage…" : "HTML has no PDF page navigation. Showing source only."}
            </FieldDescription>
          )}
          <iframe key={currentHtmlCitation?.url ?? url} src={currentHtmlCitation?.url ?? url} sandbox="" title={src?.label ?? src?.file ?? "Source document"} className="min-h-0 w-full flex-1 bg-white" />
        </>
      )}
    </div>
  );
}
