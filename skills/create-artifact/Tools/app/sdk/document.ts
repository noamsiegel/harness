import { BRIDGE_VERSION, validFileName, validAnchor, validReviewSubmission, anchorLabel, type Anchor, type TextAnchor, type AnchorActivation, type Appearance, type DocumentComment, type Init, type Request, type Response, type ReviewSubmission, type Saved, type Tally } from "./protocol";
import { elementTarget, findElement } from "./element-target";
import { installRevisions } from "./revisions";
import { measureLayout } from "./layout-measure";
import { updateLayoutFindings, type LayoutFinding } from "./layout-findings";
import axe from "axe-core";
export type { AnchorActivation } from "./protocol";
export class ArtifactFileRefused extends Error {
  readonly code = "file_refused";
  constructor() { super("File request refused"); }
}

export class ArtifactBridge extends EventTarget {
  readonly ready: Promise<Init>;
  private readonly hostOrigin: string;
  private readonly pending = new Map<string, { resolve: (value: Response) => void; reject: (error: Error) => void; timer: number }>();
  private state: Init | null = null;
  private readonly receive = (event: MessageEvent) => {
    if (event.source !== window.parent || event.origin !== this.hostOrigin || !event.data || event.data.version !== BRIDGE_VERSION) return;
    const data = event.data;
    if (data.type === "appearance" && (data.theme === "light" || data.theme === "dark") && [14, 16, 18, 20].includes(data.textSize)) {
      this.applyAppearance({ theme: data.theme, textSize: data.textSize });
      return;
    }
    const request = this.pending.get(data.id);
    if (!request || !["init", "saved", "tally", "comments", "file", "drafts", "review", "error"].includes(data.type)) return;
    this.pending.delete(data.id);
    clearTimeout(request.timer);
    if (data.type === "error") request.reject(data.code === "file_refused" ? new ArtifactFileRefused() : new Error(typeof data.error === "string" ? data.error : "Host request failed"));
    else request.resolve(data as Response); // the source/origin-verified host owns these response shapes
  };
  constructor() {
    super();
    const origin = new URLSearchParams(location.hash.slice(1)).get("artifacts-host");
    if (!origin || !/^https?:\/\//.test(origin) || new URL(origin).origin !== origin || window.parent === window) throw new Error("Open this document through its artifacts host");
    this.hostOrigin = origin;
    window.addEventListener("message", this.receive);
    this.ready = this.request({ type: "hello" }).then((response) => {
      if (response.type !== "init") throw new Error("Expected bridge init");
      this.state = response.value;
      this.applyAppearance({ theme: response.value.theme, textSize: response.value.textSize });
      return response.value;
    });
  }
  private applyAppearance(appearance: Appearance) {
    if (this.state) Object.assign(this.state, appearance);
    document.documentElement.dataset.theme = appearance.theme;
    document.documentElement.style.colorScheme = appearance.theme;
    document.documentElement.style.fontSize = `${appearance.textSize}px`;
    this.dispatchEvent(new CustomEvent("appearance", { detail: appearance }));
  }
  onAppearance(callback: (appearance: Appearance) => void) {
    const receive = (event: Event) => callback((event as CustomEvent<Appearance>).detail);
    this.addEventListener("appearance", receive);
    if (this.state) callback({ theme: this.state.theme, textSize: this.state.textSize });
    return () => this.removeEventListener("appearance", receive);
  }
  private request(message: Omit<Extract<Request, { type: "hello" }>, "version" | "id"> |
    Omit<Extract<Request, { type: "save" }>, "version" | "id"> | Omit<Extract<Request, { type: "tally" }>, "version" | "id"> |
    Omit<Extract<Request, { type: "comment" }>, "version" | "id"> | Omit<Extract<Request, { type: "comments" }>, "version" | "id"> |
    Omit<Extract<Request, { type: "file" }>, "version" | "id"> | Omit<Extract<Request, { type: "drafts" }>, "version" | "id"> |
    Omit<Extract<Request, { type: "review" }>, "version" | "id">): Promise<Response> {
    const id = crypto.randomUUID();
    const { promise, resolve, reject } = Promise.withResolvers<Response>();
    const timer = window.setTimeout(() => { this.pending.delete(id); reject(new Error("Artifacts host did not respond. Reload to reconnect.")); }, 20000);
    this.pending.set(id, { resolve, reject, timer });
    window.parent.postMessage({ ...message, version: BRIDGE_VERSION, id }, this.hostOrigin);
    return promise;
  }
  async save(key: string, body: Record<string, unknown>): Promise<Saved> {
    await this.ready;
    const response = await this.request({ type: "save", key, body });
    if (response.type !== "saved") throw new Error("Expected saved answer");
    this.state!.answers[key] = body;
    this.dispatchEvent(new Event("saved"));
    return response.value;
  }
  async tally(key: string): Promise<Tally> {
    await this.ready;
    const response = await this.request({ type: "tally", key });
    if (response.type !== "tally") throw new Error("Expected tally");
    return response.value;
  }
  async comments(): Promise<DocumentComment[]> {
    await this.ready;
    const response = await this.request({ type: "comments" });
    if (response.type !== "comments") throw new Error("Expected comments");
    return response.value;
  }
  async file(name: string): Promise<string> {
    if (!validFileName(name)) throw new ArtifactFileRefused();
    await this.ready;
    const response = await this.request({ type: "file", name });
    if (response.type !== "file") throw new Error("Expected file text");
    return response.value;
  }
  async comment(anchor: Anchor, text: string, key?: string): Promise<Saved> {
    await this.ready;
    const response = await this.request({ type: "comment", anchor, text, key });
    if (response.type !== "saved") throw new Error("Expected saved comment");
    this.dispatchEvent(new Event("commented"));
    return response.value;
  }
  async drafts(value?: string): Promise<string> {
    if (value !== undefined && value.length > 200000) throw new Error("Tab drafts exceed 200000 characters. Send a smaller set first.");
    await this.ready;
    const response = await this.request({ type: "drafts", ...(value === undefined ? {} : { value }) });
    if (response.type !== "drafts") throw new Error("Expected tab drafts");
    return response.value;
  }
  async review(batch: ReviewSubmission): Promise<{ id: string; deduplicated: boolean }> {
    if (!validReviewSubmission(batch)) throw new Error("Invalid review submission or more than 200000 characters. Send a smaller set.");
    await this.ready;
    const response = await this.request({ type: "review", batch });
    if (response.type !== "review") throw new Error("Expected review outbox acknowledgement");
    return response.value;
  }
  destroy() {
    window.removeEventListener("message", this.receive);
    for (const request of this.pending.values()) { clearTimeout(request.timer); request.reject(new Error("Bridge closed")); }
    this.pending.clear();
  }
}

export function createAnswerStore<T extends Record<string, unknown> = Record<string, unknown>>() {
  const bridge = new ArtifactBridge();
  return {
    bridge,
    async load(): Promise<Record<string, T>> { return (await bridge.ready).answers as Record<string, T>; },
    async save(key: string, answer: T): Promise<void> { await bridge.save(key, answer); },
  };
}

// Chunk keys are decision units: every row in a saved chunk shares its answer-first visibility.
export function chunkAnswers<T>(rows: readonly T[], rowsPerChunk: number, prefix = "chunk"): Record<string, { rows: T[] }> {
  if (!Number.isSafeInteger(rowsPerChunk) || rowsPerChunk < 1) throw new Error("rowsPerChunk must be a positive integer");
  if (!/^[A-Za-z0-9._:-]{1,180}$/.test(prefix)) throw new Error("invalid chunk key prefix");
  const chunks: Record<string, { rows: T[] }> = {};
  let part: T[] = [];
  let size = '{"rows":[]}'.length;
  let index = 0;
  const flush = () => { if (part.length) { chunks[`${prefix}-${index++}`] = { rows: part }; part = []; size = '{"rows":[]}'.length; } };
  for (const row of rows) {
    const encoded = JSON.stringify(row);
    if (encoded === undefined || encoded.length + '{"rows":[]}'.length > 20_000) throw new Error("one row exceeds the 20,000-character answer limit");
    const added = encoded.length + (part.length ? 1 : 0);
    if (part.length === rowsPerChunk || size + added > 20_000) flush();
    size += encoded.length + (part.length ? 1 : 0);
    part.push(row);
  }
  flush();
  return chunks;
}

export function readAnswerChunks<T>(chunks: Record<string, { rows: T[] }>, prefix = "chunk"): T[] {
  return Object.entries(chunks).filter(([key]) => key.startsWith(`${prefix}-`))
    .sort(([a], [b]) => Number(a.slice(prefix.length + 1)) - Number(b.slice(prefix.length + 1)))
    .flatMap(([, body]) => body.rows);
}

export function mergeAnswerChunks<T>(current: Record<string, { rows: T[] }>, saved: Record<string, { rows: T[] }>): Record<string, { rows: T[] }> {
  return { ...current, ...saved };
}

const EXCLUDED = "script,style,noscript,button,input,textarea,select,[data-artifacts-comments]";
function textNodes(root: Node): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (node) =>
    node.parentElement?.closest(EXCLUDED) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  return nodes;
}

// Exact text plus context must identify one passage. Ambiguous matches stay detached.
export function findAnchor(anchor: Anchor, root: HTMLElement = document.body): Range | null {
  if (anchor.type === "ElementSelector") {
    const element = findElement(anchor, root);
    if (!element) return null;
    const range = document.createRange(); range.selectNodeContents(element); return range;
  }
  const blocks = anchor.block ? [root, ...root.querySelectorAll<HTMLElement>("[data-artifact-key]")].filter((node) => node.dataset.artifactKey === anchor.block) : [root];
  if (blocks.length !== 1) return null;
  const nodes = textNodes(blocks[0]);
  const text = nodes.map((node) => node.data).join("");
  const matches: number[] = [];
  for (let at = text.indexOf(anchor.exact); at >= 0; at = text.indexOf(anchor.exact, at + 1)) {
    if (text.slice(Math.max(0, at - anchor.prefix.length), at) === anchor.prefix &&
      text.slice(at + anchor.exact.length, at + anchor.exact.length + anchor.suffix.length) === anchor.suffix) matches.push(at);
  }
  if (matches.length !== 1) return null;
  const start = matches[0], end = start + anchor.exact.length;
  const range = document.createRange();
  let offset = 0;
  for (const node of nodes) {
    if (start >= offset && start < offset + node.length) range.setStart(node, start - offset);
    if (end > offset && end <= offset + node.length) { range.setEnd(node, end - offset); return range; }
    offset += node.length;
  }
  return null;
}

export function selectionAnchor(selection: Selection | null): TextAnchor | null {
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const start = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer as Element : range.startContainer.parentElement;
  const end = range.endContainer.nodeType === Node.ELEMENT_NODE ? range.endContainer as Element : range.endContainer.parentElement;
  if (!start || !end || start.closest(EXCLUDED) || end.closest(EXCLUDED)) return null;
  const block = start.closest<HTMLElement>("[data-artifact-key]");
  const root = block && block.contains(range.endContainer) ? block : document.body;
  const nodes = textNodes(root);
  const before = document.createRange();
  before.selectNodeContents(root); before.setEnd(range.startContainer, range.startOffset);
  const selected = nodes.filter((node) => range.intersectsNode(node));
  if (!selected.length) return null;
  const exact = selected.map((node) => node.data.slice(node === range.startContainer ? range.startOffset : 0, node === range.endContainer ? range.endOffset : node.length)).join("");
  if (!exact.trim() || exact.length > 4000) return null;
  const text = nodes.map((node) => node.data).join("");
  const at = nodes.filter((node) => before.intersectsNode(node)).reduce((n, node) => n + (node === range.startContainer ? range.startOffset : node.length), 0);
  return { type: "TextQuoteSelector", exact, prefix: text.slice(Math.max(0, at - 64), at), suffix: text.slice(at + exact.length, at + exact.length + 64),
    ...(block ? { block: block.dataset.artifactKey } : {}) };
}

const COMMENT_STYLE = `
:host{font-family:inherit;font-size:1rem;line-height:1.5;color:var(--ac-fg,#171717)}
*{box-sizing:border-box} [hidden]{display:none!important}
button,textarea{font:inherit}button{min-height:2rem;padding:.25rem .625rem;border:1px solid var(--ac-border,#d4d4d4);border-radius:.625rem;background:var(--ac-bg,#fff);color:inherit;cursor:pointer}button:hover{background:var(--ac-muted,#f5f5f5)}button:focus-visible,textarea:focus-visible{outline:2px solid var(--ac-fg,#171717);outline-offset:2px}button:disabled{opacity:.5;cursor:wait}
input[type=checkbox]{min-width:1.5rem;min-height:1.5rem;vertical-align:middle}
#pin{position:fixed;z-index:1000;background:var(--ac-fg,#171717);color:var(--ac-bg,#fff)}
#toggle{position:fixed;bottom:1rem;right:1rem;z-index:999}
aside{position:fixed;inset:0 0 0 auto;width:min(26rem,100%);z-index:1001;background:var(--ac-bg,#fff);border-left:1px solid var(--ac-border,#d4d4d4);padding:1.25rem;overflow:auto;box-shadow:-.5rem 0 1.5rem #0001}
header{display:flex;align-items:center;justify-content:space-between;gap:1rem}h2{font-size:1.125rem;line-height:1.75rem;margin:0}h3{font-size:1rem;margin:1.5rem 0 .5rem}p{overflow-wrap:break-word}blockquote{margin:1rem 0;padding:.75rem;background:var(--ac-muted,#f5f5f5);border-radius:.5rem}small{font-size:max(.75rem,12px)}textarea{width:100%;min-height:6rem;margin:.5rem 0;padding:.5rem .625rem;border:1px solid var(--ac-border,#d4d4d4);border-radius:.625rem;background:var(--ac-bg,#fff);color:inherit}article{border-bottom:1px solid var(--ac-border,#d4d4d4);padding:.75rem 0}label{display:block;margin-top:1rem}#status{white-space:pre-wrap}#threads button{text-align:left;width:100%;margin:.25rem 0}::selection{background:var(--ac-fg,#171717);color:var(--ac-bg,#fff)}
`;

// Stock-sized, keyboard-accessible selection pin and non-modal thread panel. All copy is textContent.
export function installComments(bridge: ArtifactBridge) {
  const host = document.createElement("div");
  host.dataset.artifactsComments = "";
  document.body.append(host);
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `<style>${COMMENT_STYLE}</style><button id="pin" hidden>Comment</button><button id="toggle" aria-expanded="false">Comments</button><aside hidden aria-label="Document comments"><header><h2>Comments</h2><button id="close" aria-label="Close comments">Close</button></header><div id="changes"></div><div id="threads"></div><section id="thread" hidden><h3>Thread</h3><blockquote id="quote"></blockquote><button id="jump" type="button" hidden>Jump to anchor</button><p id="detached" hidden>Detached: the target could not be found uniquely. Add a producer-owned key to unkeyed elements.</p><div id="messages"></div><label for="comment">Your comment</label><textarea id="comment" maxlength="20000"></textarea><button id="save" type="button">Save comment</button> <button id="queue" type="button">Queue note</button></section><section aria-label="Unsent annotations"><h3>Unsent annotations</h3><div id="drafts"></div><button id="send" type="button">Send selected notes</button><p>Send queues feedback only. It is never approval. Use the host's approval prompt or an explicit chat reply for approval.</p></section><section aria-label="Layout findings"><h3>Layout findings</h3><p>Advisory only. Existing release gates still apply.</p><button id="check" type="button">Check layout</button><div id="findings"></div></section><p id="status" role="status" aria-live="polite"></p></aside>`;
  const element = <T extends HTMLElement>(id: string) => shadow.getElementById(id) as T;
  const pin = element<HTMLButtonElement>("pin"), panel = shadow.querySelector("aside")!, toggle = element<HTMLButtonElement>("toggle");
  const status = element("status"), input = element<HTMLTextAreaElement>("comment");
  for (const id of ["pin", "comment", "save", "queue", "send", "check"]) element<HTMLButtonElement | HTMLTextAreaElement>(id).disabled = true;
  type Note = { id: string; anchor: Anchor; text: string; selected: boolean };
  type Drafts = { next: number; notes: Note[]; active: { anchor: Anchor; text: string; id?: string } | null; pending: ReviewSubmission | null; findings: LayoutFinding[] };
  let draft: Drafts = { next: 1, notes: [], active: null, pending: null, findings: [] };
  let anchor: Anchor | null = null, comments: DocumentComment[] = [], ranges: { range: Range; anchor: Anchor }[] = [], disposed = false;
  let activeComment: DocumentComment | undefined, activation = 0, editingId: string | undefined, ready = false;
  let draftSave: Promise<unknown> = Promise.resolve(), destroyRevisions = () => {};
  const signature = (value: Anchor) => JSON.stringify(value.type === "TextQuoteSelector" ? [value.exact, value.prefix, value.suffix, value.block ?? null] : value);
  const persist = () => {
    draft.active = anchor ? { anchor, text: input.value, ...(editingId ? { id: editingId } : {}) } : null;
    const value = JSON.stringify(draft);
    draftSave = draftSave.catch(() => {}).then(() => bridge.drafts(value));
    return draftSave;
  };
  const persistOrReport = () => { void persist().catch(error => { status.textContent = `Draft not persisted: ${error instanceof Error ? error.message : error}`; }); };
  const showPanel = (open: boolean) => { panel.hidden = !open; toggle.setAttribute("aria-expanded", String(open)); if (!open) toggle.focus(); };
  const queueActive = () => {
    if (!anchor || !input.value.trim()) return;
    if (draft.notes.length >= 100 && !editingId) throw new Error("Send the current 100 notes before adding another.");
    const id = editingId ?? `N${draft.next++}`;
    const note = { id, anchor, text: input.value, selected: true };
    const index = draft.notes.findIndex(n => n.id === id);
    if (index < 0) draft.notes.push(note); else draft.notes[index] = note;
    input.value = ""; editingId = undefined;
  };
  const showThread = (value: Anchor) => {
    if (anchor && signature(anchor) !== signature(value)) {
      queueActive(); input.value = ""; editingId = undefined;
    }
    anchor = value; pin.hidden = true; showPanel(true);
    activeComment = comments.find(comment => signature(comment.anchor) === signature(value));
    element("jump").hidden = !activeComment;
    element("thread").hidden = false; element("quote").textContent = anchorLabel(value);
    element("detached").hidden = !!findAnchor(value);
    const messages = element("messages"); messages.replaceChildren();
    for (const comment of comments.filter(comment => signature(comment.anchor) === signature(value))) {
      const article = document.createElement("article"), author = document.createElement("small"), text = document.createElement("p");
      author.textContent = `${comment.email} · ${new Date(comment.created_at).toLocaleString()}`; text.textContent = comment.text;
      article.append(author, text); messages.append(article);
    }
    renderDrafts(); input.focus();
  };
  const renderDrafts = () => {
    const list = element("drafts"); list.replaceChildren();
    for (const note of draft.notes) {
      const row = document.createElement("article"), select = document.createElement("input"), label = document.createElement("label"), edit = document.createElement("button");
      select.type = "checkbox"; select.checked = note.selected; select.setAttribute("aria-label", `Select ${note.id}`);
      select.onchange = () => { note.selected = select.checked; persistOrReport(); };
      label.append(select, document.createTextNode(` ${note.id} - Unsent annotation: ${anchorLabel(note.anchor)}`));
      const text = document.createElement("p"); text.textContent = note.text;
      edit.type = "button"; edit.textContent = `Edit ${note.id}`;
      edit.onclick = () => {
        if (input.value.trim() && editingId !== note.id) queueActive();
        input.value = ""; showThread(note.anchor); input.value = note.text; editingId = note.id; persistOrReport();
      };
      row.append(label, text, edit); list.append(row);
    }
    element<HTMLButtonElement>("send").disabled = !ready || (!draft.pending && !draft.notes.some(n => n.selected));
    element("send").textContent = draft.pending ? "Retry last send" : "Send selected notes";
  };
  const activateThread = async (comment: DocumentComment) => {
    const current = ++activation;
    const detail: AnchorActivation = { commentId: comment.id, block: comment.anchor.block ?? null, key: comment.key, quote: anchorLabel(comment.anchor), detached: !findAnchor(comment.anchor) };
    window.dispatchEvent(new CustomEvent("artifacts-anchor", { detail }));
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    if (disposed || current !== activation) return;
    const range = findAnchor(comment.anchor);
    ranges = comments.flatMap(stored => { const resolved = findAnchor(stored.anchor); return resolved ? [{ range: resolved, anchor: stored.anchor }] : []; });
    CSS.highlights.set("artifact-comments", new Highlight(...ranges.map(({ range }) => range)));
    showThread(comment.anchor);
    if (comment.anchor.type === "ElementSelector") findElement(comment.anchor)?.scrollIntoView({ block: "center" });
    else range?.startContainer.parentElement?.scrollIntoView({ block: "center" });
  };
  const refresh = async () => {
    try {
      const rows = await bridge.comments(); if (disposed) return; comments = rows;
      ranges = [];
      const threads = element("threads"); threads.replaceChildren();
      const grouped = new Map<string, DocumentComment[]>();
      for (const comment of comments) { const id = signature(comment.anchor); grouped.set(id, [...(grouped.get(id) ?? []), comment]); }
      for (const group of grouped.values()) {
        const value = group[0].anchor, range = findAnchor(value);
        if (range) ranges.push({ range, anchor: value });
        const button = document.createElement("button"); button.textContent = `${range ? "" : "Detached: "}${anchorLabel(value)} (${group.length})`;
        button.onclick = () => { void activateThread(group[0]); }; threads.append(button);
      }
      if (!comments.length) threads.textContent = "Select text or click an element to comment. Comments on unanswered keys remain private until you answer.";
      CSS.highlights.set("artifact-comments", new Highlight(...ranges.map(({ range }) => range)));
      if (anchor && !panel.hidden) showThread(anchor);
    } catch (error) { status.textContent = error instanceof Error ? error.message : "Could not load comments"; }
  };
  const style = document.createElement("style"); style.textContent = "::highlight(artifact-comments){background:#f4d879;color:#171717;text-decoration:underline}html[data-theme=dark]::highlight(artifact-comments){background:#6b5419;color:#fff}"; document.head.append(style);
  const theme = () => {
    const dark = document.documentElement.dataset.theme === "dark";
    host.style.setProperty("--ac-bg", dark ? "#171717" : "#fff"); host.style.setProperty("--ac-fg", dark ? "#fafafa" : "#171717");
    host.style.setProperty("--ac-border", dark ? "#525252" : "#d4d4d4"); host.style.setProperty("--ac-muted", dark ? "#262626" : "#f5f5f5");
  };
  let offered: Anchor | null = null;
  const offer = (value: Anchor, rect: DOMRect) => {
    offered = value;
    pin.style.left = `${Math.max(8, Math.min(window.innerWidth - 100, rect.right))}px`;
    pin.style.top = `${Math.max(8, Math.min(window.innerHeight - 40, rect.bottom + 8))}px`;
    pin.hidden = false;
  };
  const selection = () => {
    const selected = window.getSelection(), value = selectionAnchor(selected);
    if (!value || !selected) { if (offered?.type !== "ElementSelector") pin.hidden = true; return; }
    offer(value, selected.getRangeAt(0).getBoundingClientRect());
  };
  const openHighlight = (event: MouseEvent) => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest(`${EXCLUDED},a,label,summary,option,video,audio,[contenteditable],[role=button],[role=checkbox],[role=radio],[role=tab],[role=switch]`)) { pin.hidden = true; offered = null; return; }
    const selected = window.getSelection();
    if (selected && !selected.isCollapsed) return;
    const hit = ranges.find(({ range }) => [...range.getClientRects()].some(rect => event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom));
    if (hit) { const comment = comments.find(stored => signature(stored.anchor) === signature(hit.anchor)); if (comment) void activateThread(comment); }
    else offer(elementTarget(event.target), event.target.getBoundingClientRect());
  };
  const renderFindings = () => {
    const list = element("findings"); list.replaceChildren();
    for (const finding of draft.findings) {
      const row = document.createElement("article"), text = document.createElement("p");
      text.textContent = `${finding.status.toUpperCase()}: ${finding.gate} - ${finding.label} (${finding.viewport})`;
      row.append(text);
      if (finding.status !== "resolved" && finding.status !== "queued") {
        const queue = document.createElement("button"); queue.type = "button"; queue.textContent = "Queue finding";
        queue.onclick = () => {
          if (draft.notes.length >= 100) { status.textContent = "Send the current notes first."; return; }
          draft.notes.push({ id: `N${draft.next++}`, selected: true, text: `Layout: ${finding.gate} - ${finding.label} at ${finding.viewport}`, anchor: { type: "ElementSelector", tag: finding.tag, ...(finding.nodeId ? { nodeId: finding.nodeId } : {}), label: finding.label } });
          finding.status = "queued"; renderFindings(); renderDrafts(); persistOrReport();
        };
        row.append(queue);
      }
      list.append(row);
    }
  };
  const viewport = () => `${innerWidth}x${innerHeight}@${getComputedStyle(document.documentElement).zoom || "1"}`;
  element<HTMLButtonElement>("check").onclick = async () => {
    const check = element<HTMLButtonElement>("check"); check.disabled = true; status.textContent = "Checking layout (advisory)...";
    const at = viewport(), checkedAt = Date.now();
    try {
      await document.fonts.ready;
      Reflect.set(window, "axe", axe);
      const report = await measureLayout("document-page");
      if (at !== viewport()) throw new Error("Viewport changed; run a new full check.");
      draft.findings = updateLayoutFindings(draft.findings, { viewport: at, checkedAt, full: true, issues: report.issues });
      renderFindings(); await persist(); status.textContent = `Full layout check: ${report.issues.length} findings. Advisory only; release gates unchanged.`;
    } catch (error) { status.textContent = `Layout check incomplete: ${error instanceof Error ? error.message : error}`; }
    finally { check.disabled = false; }
  };
  document.addEventListener("selectionchange", selection); document.addEventListener("click", openHighlight);
  bridge.addEventListener("appearance", theme); bridge.addEventListener("saved", refresh); bridge.addEventListener("commented", refresh);
  pin.onpointerdown = event => event.preventDefault();
  pin.onclick = () => { if (offered) { showThread(offered); persistOrReport(); } };
  toggle.onclick = () => showPanel(panel.hidden === true);
  element("close").onclick = () => showPanel(false);
  element("jump").onclick = () => { if (activeComment) void activateThread(activeComment); };
  panel.addEventListener("keydown", event => { if (event.key === "Escape") showPanel(false); });
  input.oninput = () => persistOrReport();
  element("queue").onclick = () => {
    try { queueActive(); renderDrafts(); persistOrReport(); status.textContent = "Unsent annotation queued. Select notes, then Send."; }
    catch (error) { status.textContent = String(error); }
  };
  element<HTMLButtonElement>("save").onclick = async event => {
    event.preventDefault(); if (!anchor || !input.value.trim()) return;
    const save = element<HTMLButtonElement>("save"); save.disabled = true; status.textContent = "Saving...";
    const text = input.value, target = anchor;
    try {
      await bridge.comment(target, text);
      if (anchor === target && input.value === text) { input.value = ""; if (editingId) draft.notes = draft.notes.filter(n => n.id !== editingId); editingId = undefined; }
      await persist(); renderDrafts(); status.textContent = "Comment saved."; await refresh();
    } catch (error) { status.textContent = error instanceof Error ? error.message : "Comment not saved"; }
    finally { save.disabled = false; }
  };
  element<HTMLButtonElement>("send").onclick = async () => {
    const send = element<HTMLButtonElement>("send"); send.disabled = true;
    try {
      if (editingId) queueActive();
      if (!draft.pending) draft.pending = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), final: false,
        items: draft.notes.filter(n => n.selected).map(({ id, anchor, text }) => ({ id, anchor, text })) };
      const pending = draft.pending;
      await persist(); // Preserve the dedupe id before any delivery attempt.
      const ack = await bridge.review(pending);
      if (ack.id !== pending.id) throw new Error("Outbox acknowledgement id mismatch");
      draft.notes = draft.notes.filter(note => !pending.items.some(sent => sent.id === note.id && sent.text === note.text && signature(sent.anchor) === signature(note.anchor)));
      draft.pending = null; await persist(); status.textContent = `Queued ${ack.id}. Not approval. Per-note dispositions are tracked by review status.`;
    } catch (error) { status.textContent = `Send failed; drafts retained: ${error instanceof Error ? error.message : error}`; }
    finally { renderDrafts(); }
  };
  const initialized = (async () => {
    try {
      const saved = await bridge.drafts();
      if (disposed) return;
      if (saved) {
        const value = JSON.parse(saved) as Drafts;
        if (!Number.isSafeInteger(value.next) || value.next < 1 || !Array.isArray(value.notes) || value.notes.length > 100 || !Array.isArray(value.findings) ||
          !value.notes.every(n => n && validAnchor(n.anchor) && typeof n.text === "string" && n.text.length <= 20000 && typeof n.selected === "boolean" && /^N[1-9][0-9]*$/.test(n.id)) ||
          new Set(value.notes.map(n => n.id)).size !== value.notes.length ||
          value.pending !== null && !validReviewSubmission(value.pending) ||
          !value.findings.every(f => f && typeof f.id === "string" && typeof f.viewport === "string" && typeof f.gate === "string" &&
            typeof f.label === "string" && typeof f.tag === "string" && Number.isFinite(f.checkedAt) && ["open", "queued", "recurring", "resolved"].includes(f.status)) ||
          value.active && (!validAnchor(value.active.anchor) || typeof value.active.text !== "string" || value.active.text.length > 20000)) throw new Error("Invalid saved draft");
        draft = value;
      }
      if (draft.active) { showThread(draft.active.anchor); input.value = draft.active.text; editingId = draft.active.id; }
      if (draft.notes.length || draft.pending) showPanel(true);
      renderFindings();
      ready = true;
      destroyRevisions = await installRevisions(bridge, element("changes"));
      if (disposed) destroyRevisions();
    } catch (error) { status.textContent = `Review restoration: ${error instanceof Error ? error.message : error}`; }
    finally {
      for (const id of ["pin", "comment", "save", "queue", "check"]) element<HTMLButtonElement | HTMLTextAreaElement>(id).disabled = !ready;
      renderDrafts();
    }
  })();
  theme(); void refresh();
  return { refresh, initialized, open: () => showPanel(true), destroy() {
    disposed = true; document.removeEventListener("selectionchange", selection); document.removeEventListener("click", openHighlight);
    activation++; destroyRevisions();
    bridge.removeEventListener("appearance", theme); bridge.removeEventListener("saved", refresh); bridge.removeEventListener("commented", refresh);
    CSS.highlights.delete("artifact-comments"); host.remove(); style.remove();
  } };
}
