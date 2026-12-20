// Loaded only when a PDF source is opened, keeping pdf.js out of the review shell.
import { ChevronLeft, ChevronRight, Minus, Plus } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import { Button } from "@/components/ui/button";
import { pdfCitationHighlightClass } from "@/components/ui/document-highlight";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Text as BodyText } from "@/components/ui/typography";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
const documentOptions = { wasmUrl: "/pdfjs-wasm/" };
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

export default function PdfView({ url, startPage, quote, cited = false, citationPage }: { url: string; startPage: number; quote?: string; cited?: boolean; citationPage?: number }) {
  const [pages, setPages] = useState(0);
  const [page, setPage] = useState(startPage);
  const [pageInput, setPageInput] = useState(String(startPage));
  const [zoom, setZoom] = useState(1);
  const [failed, setFailed] = useState(false);
  const [quoteStatus, setQuoteStatus] = useState<"found" | "missing" | null>(null);
  const [scrollRef, width] = useWidth<HTMLDivElement>();
  const pageRef = useRef<HTMLDivElement>(null);
  const citedPage = citationPage ?? (Number.isInteger(startPage) && startPage > 0 ? startPage : 1);
  const hasCitedPage = cited && citationPage !== undefined;
  const failPdf = useCallback(() => setFailed(true), []);
  const quoteUnavailable = useCallback(() => setQuoteStatus("missing"), []);

  const goTo = (n: number) => {
    if (!Number.isInteger(n)) {
      setPageInput(String(page));
      return;
    }
    const target = Math.min(Math.max(n, 1), pages || 1);
    if (target === page) {
      setPageInput(String(target));
      highlightQuote();
      return;
    }
    setPage(target);
    setPageInput(String(target));
    setQuoteStatus(null);
    scrollRef.current?.scrollTo({ top: 0, left: 0 });
  };


  useEffect(() => {
    const target = pages ? Math.min(citedPage, pages) : citedPage;
    setPage(target);
    setPageInput(String(target));
    setQuoteStatus(null);
    scrollRef.current?.scrollTo({ top: 0, left: 0 });
  }, [url, citedPage, quote, pages, scrollRef]);

  const highlightQuote = useCallback(() => {
    const layer = pageRef.current?.querySelector<HTMLElement>(".react-pdf__Page__textContent");
    if (!layer) return;
    for (const mark of layer.querySelectorAll("mark[data-citation]")) {
      const parent = mark.parentNode;
      mark.replaceWith(...mark.childNodes);
      parent?.normalize();
    }
    const needle = quote?.replace(/\s+/g, "");
    if (!needle || page !== citedPage) {
      setQuoteStatus(null);
      return;
    }

    // PDF extractors disagree about spaces between positioned spans; retain offsets while ignoring whitespace.
    const nodes: { node: Text; start: number; end: number }[] = [];
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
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
      const char = text[i];
      if (/\s/.test(char)) continue;
      normalized += char;
      offsets.push(i);
    }
    const match = normalized.indexOf(needle);
    if (match < 0) {
      setQuoteStatus("missing");
      return;
    }
    const start = offsets[match];
    const end = offsets[match + needle.length - 1] + 1;
    let first: HTMLElement | null = null;
    for (const entry of nodes) {
      const from = Math.max(start, entry.start) - entry.start;
      const to = Math.min(end, entry.end) - entry.start;
      if (to <= from) continue;
      entry.node.splitText(to);
      const passage = entry.node.splitText(from);
      const mark = document.createElement("mark");
      mark.dataset.citation = "";
      mark.className = pdfCitationHighlightClass;
      passage.before(mark);
      mark.append(passage);
      first ??= mark;
    }
    setQuoteStatus("found");
    const scroller = scrollRef.current;
    if (first && scroller) {
      const passage = first.getBoundingClientRect();
      const viewport = scroller.getBoundingClientRect();
      scroller.scrollTo({
        top: scroller.scrollTop + passage.top - viewport.top - viewport.height / 3,
        left: Math.max(0, scroller.scrollLeft + passage.left - viewport.left - 24),
      });
    }
  }, [quote, page, citedPage, scrollRef]);

  useEffect(() => {
    highlightQuote();
  }, [highlightQuote]);

  if (failed)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>This PDF did not load</EmptyTitle>
          <EmptyDescription>Open it in a new tab with the button above, or reload the page.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b p-3">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" aria-label="Previous page" disabled={!pages || page <= 1} onClick={() => goTo(page - 1)}>
            <ChevronLeft />
          </Button>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              goTo(pageInput.trim() ? Number(pageInput) : NaN);
            }}
          >
            <Field orientation="horizontal" className="w-auto">
            <Input
              type="number"
              min={1}
              max={pages || undefined}
              step={1}
              aria-label="Page number"
              disabled={!pages}
              value={pageInput}
              onChange={(event) => setPageInput(event.target.value)}
              onBlur={() => goTo(pageInput.trim() ? Number(pageInput) : NaN)}
              className="w-20 text-center tabular-nums"
            />
              <BodyText tone="muted" className="whitespace-nowrap tabular-nums">/ {pages || "…"}</BodyText>
            </Field>
          </form>
          <Button variant="ghost" size="icon" aria-label="Next page" disabled={!pages || page >= pages} onClick={() => goTo(page + 1)}>
            <ChevronRight />
          </Button>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1">
          <Button variant="ghost" onClick={() => { setZoom(1); scrollRef.current?.scrollTo({ left: 0 }); }} aria-pressed={zoom === 1}>
            Fit width
          </Button>
          <Button variant="ghost" size="icon" aria-label="Zoom out" disabled={zoom <= 0.5} onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}>
            <Minus />
          </Button>
          <BodyText tone="muted" className="min-w-10 text-center tabular-nums">{Math.round(zoom * 100)}%</BodyText>
          <Button variant="ghost" size="icon" aria-label="Zoom in" disabled={zoom >= 3} onClick={() => setZoom((z) => Math.min(3, z + 0.25))}>
            <Plus />
          </Button>
        </div>
      </div>
      {(cited || citedPage > 1 || quote?.trim()) && (
        <div role="status" className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-2">
          <Button variant={page === citedPage ? "citation" : "secondary"} aria-pressed={page === citedPage} disabled={!pages || citedPage > pages} onClick={() => goTo(citedPage)}>
            {hasCitedPage ? "Cited" : "Reference"} p. {citedPage}
          </Button>
          <FieldDescription className="min-w-0 flex-1 basis-48">
            {cited && !hasCitedPage && "Page not cited. "}
            {citedPage > pages && pages ? "Referenced page is outside this PDF."
              : !quote?.trim() ? "Page reference only."
              : page !== citedPage ? `Return to the ${hasCitedPage ? "cited" : "reference"} page to see the passage.`
              : quoteStatus === "missing" ? `Quoted passage not found. Showing ${hasCitedPage ? "cited" : "document"} page only.`
              : quoteStatus === "found" ? "Quoted passage highlighted."
              : "Locating quoted passage…"}
          </FieldDescription>
        </div>
      )}
      <ScrollArea viewportRef={scrollRef} viewportProps={{ role: "region", className: "p-3", tabIndex: 0, "aria-label": "PDF pages" }} className="min-h-0 flex-1 bg-muted/60">
        <Document
          key={url}
          file={url}
          options={documentOptions}
          onLoadSuccess={({ numPages }) => setPages(numPages)}
          onLoadError={failPdf}
          loading={<Skeleton className="mx-auto aspect-[8.5/11] w-full" />}
          className="w-max min-w-full"
        >
          {width > 0 && pages > 0 && (
            <Page
              key={page}
              inputRef={pageRef}
              pageNumber={page}
              width={Math.max(1, Math.floor(width * zoom))}
              renderAnnotationLayer={false}
              onRenderTextLayerSuccess={highlightQuote}
              onGetTextError={quoteUnavailable}
              onRenderTextLayerError={quoteUnavailable}
              onLoadError={failPdf}
              onRenderError={failPdf}
              className="mx-auto w-fit shadow-sm"
            />
          )}
        </Document>
        <ScrollBar orientation="horizontal" />
      </ScrollArea>
    </div>
  );
}
