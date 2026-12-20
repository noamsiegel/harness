/// <reference lib="dom" />
// Pure token classification and a separately serializable rendered-text gate.
export type NoiseFinding = {
  kind: "uuid" | "hex-hash" | "snake-case" | "key-value" | "iso-timestamp" | "raw-cents";
  text: string;
  index: number;
};

export function detectMachineNoise(text: string, rawCents: readonly number[] = [], displayedUnit?: "USD" | "keyboard" | "page" | "count"): NoiseFinding[] {
  // Only exact, reviewed constants belong here, each with its concrete reason.
  // No exceptions have been approved; never accept an input-supplied allowlist.
  const reviewedAllowlist: readonly { text: string; reason: string }[] = [];
  const findings: NoiseFinding[] = [];
  const add = (kind: NoiseFinding["kind"], value: string, index: number) => {
    if (!reviewedAllowlist.some((entry) => entry.text === value && entry.reason.trim()))
      findings.push({ kind, text: value, index });
  };
  const patterns: [NoiseFinding["kind"], RegExp][] = [
    ["uuid", /\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/gi],
    ["hex-hash", /\b[\da-f]{32,}\b/gi],
    ["snake-case", /\b[a-z][a-z\d]*(?:_[a-z\d]+)+\b/gi],
    ["key-value", /\b[a-z][a-z\d]*=[\w-]+/gi],
    ["iso-timestamp", /\b\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[Zz]|[+-]\d{2}:?\d{2})?\b/g],
  ];
  for (const [kind, pattern] of patterns)
    for (const match of text.matchAll(pattern)) add(kind, match[0], match.index);
  // A trusted renderer may supply a separately painted currency label. This
  // changes only numeric-unit interpretation, never the other noise classes.
  if (displayedUnit === "USD") return findings.sort((a, b) => a.index - b.index || a.kind.localeCompare(b.kind));
  if (displayedUnit === "keyboard" || displayedUnit === "page" || displayedUnit === "count") return findings.sort((a, b) => a.index - b.index || a.kind.localeCompare(b.kind));

  // A number alone cannot establish its unit. Match producer cents values or
  // an explicit monetary label, rather than treating years/counts as money.
  const cents = new Set(rawCents.filter(Number.isSafeInteger));
  const dates = [...text.matchAll(/\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}\b(?:,?\s+\d{4}\b)?/gi)];
  for (const match of text.matchAll(/(?<![\p{L}\p{N}_.])[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?![\p{L}\p{N}_.])/gu)) {
    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length);
    const labelled = /\b(?:amount|balance|total|fine|record|credit)\s*[:=]?\s*$/i.test(before);
    if (!cents.has(Number(match[0].replaceAll(",", ""))) && !labelled) continue;
    if (dates.some((date) => match.index >= date.index && match.index < date.index + date[0].length)) continue;
    if (/[$€£¥]\s*[+-]?\s*$|\b(?:USD|dollars?|cents?)\s*[:=]?\s*$/i.test(before) ||
      /^\s*(?:\(\s*)?(?:USD\b|dollars?\b|cents?\b|¢)/i.test(after)) continue;
    if (!labelled && (
      /^\s*(?:(?:agreed|required|more|other)\s+)*(?:items?\b|pages?\b|votes?\b|voters?\b|notices?\b|fields?\b|letters?\b|events?\b|records?\b|references?\b|records?\b|accounts?\b|ledger lines?\b|answered\b|remaining\b|required\b|cited\b|of\b|\/|%)/i.test(after) ||
      /(?:\bof|\/)\s*$/i.test(before) ||
      // A parenthesized number after a label is a count: "Disagreements (250)".
      (/\p{L}\s*\(\s*$/u.test(before) && /^\s*\)/.test(after)) ||
      /(?:\b(?:items?|pages?|pdf|html|images?|fields?|notices?|references?|letters?|events?|records?|votes?|voters?|records?)\s*[:#]?\s*\(?|\bp\.)\s*$/i.test(before)
    )) continue;
    add("raw-cents", match[0], match.index);
  }
  return findings.sort((a, b) => a.index - b.index || a.kind.localeCompare(b.kind));
}

export function rawCentsValues(value: unknown): number[] {
  const cents = new Set<number>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== "object") return;
    for (const [key, child] of Object.entries(node)) {
      if (/(?:^|_)cents$/.test(key) && typeof child === "number" && Number.isSafeInteger(child)) cents.add(child);
      else visit(child);
    }
  };
  visit(value);
  return [...cents];
}

// Pass detectMachineNoise explicitly when serializing into page.evaluate. This
// function has no module-level runtime dependencies. ARIA labels are semantic
// control context only, never counted as painted text.
export function measureVisibleNoise(detect: typeof detectMachineNoise, rawCents: readonly number[] = []) {
  type Box = { left: number; right: number; top: number; bottom: number };
  const issues: { gate: "visible-noise"; element: { tag: string }; detail: NoiseFinding }[] = [];
  const reviewedSurfaces = [
    { selector: "[data-raw-json]", reason: "Explicit Raw JSON answer editor, reached on demand." },
    { selector: "[data-case-data]", reason: "Explicit original-record or exact-reference disclosure, reached on demand." },
    { selector: ".react-pdf__Page", reason: "Original source evidence is reproduced verbatim; changing its labels or units would falsify the document. The app's viewer controls remain gated." },
  ] as const;
  const excluded = ['script,style,title,template,noscript,[hidden],.sr-only', ...reviewedSurfaces.filter((entry) => entry.reason.trim()).map((entry) => entry.selector)].join(",");
  const intersect = (a: Box, b: Box): Box => ({
    left: Math.max(a.left, b.left), right: Math.min(a.right, b.right),
    top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom),
  });
  const shown = (el: Element) => {
    if (el.closest(excluded)) return false;
    const color = getComputedStyle(el).color;
    if (color === "transparent" || /^rgba\([^)]*,\s*0\)$/.test(color)) return false;
    for (let ancestor: Element | null = el; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor);
      if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || Number(style.opacity) === 0 || style.contentVisibility === "hidden") return false;
    }
    return el.getClientRects().length > 0;
  };
  const visible = (el: Element, rect: Box) => {
    let box = intersect(rect, { left: 0, top: 0, right: innerWidth, bottom: innerHeight });
    for (let ancestor: Element | null = el; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor);
      const bounds = ancestor.getBoundingClientRect();
      if (/^(auto|scroll|clip|hidden)$/.test(style.overflowX)) box = intersect(box, { ...box, left: bounds.left, right: bounds.right });
      if (/^(auto|scroll|clip|hidden)$/.test(style.overflowY)) box = intersect(box, { ...box, top: bounds.top, bottom: bounds.bottom });
    }
    if (box.right <= box.left || box.bottom <= box.top) return false;
    // Ignore text completely covered by a sheet/sticky surface. Text descendants
    // and their containing element are both legitimate hit-test results.
    const hit = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    return !!hit && (el.contains(hit) || hit.contains(el));
  };
  type Part = { node: Node; element: Element; text: string; start: number };
  const groups = new Map<Element, { text: string; parts: Part[] }>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const el = node.parentElement;
    if (!el || !node.textContent || !shown(el) || el.closest("input,textarea,select")) continue;
    // Adjacent inline spans still paint one identifier. Group by the nearest
    // block, preserving real whitespace rather than inspecting hidden DOM text.
    let block = el.closest("kbd") ?? el;
    while (block.parentElement && block.tagName !== "KBD" && /^(inline|contents)$/.test(getComputedStyle(block).display)) block = block.parentElement;
    const group = groups.get(block) ?? { text: "", parts: [] as Part[] };
    group.parts.push({ node, element: el, text: node.textContent, start: group.text.length });
    group.text += node.textContent;
    groups.set(block, group);
  }
  for (const [block, group] of groups) {
    for (const finding of detect(group.text, rawCents, block.tagName === "KBD" ? "keyboard" : undefined)) {
      const painted = group.parts.some((part) => {
        const start = Math.max(0, finding.index - part.start);
        const end = Math.min(part.text.length, finding.index + finding.text.length - part.start);
        if (end <= start) return false;
        const range = document.createRange();
        range.setStart(part.node, start);
        range.setEnd(part.node, end);
        return [...range.getClientRects()].some((rect) => visible(part.element, rect));
      });
      if (painted) issues.push({ gate: "visible-noise", element: { tag: block.tagName.toLowerCase() }, detail: finding });
    }
  }
  // Native controls paint their value, not their DOM text nodes. A mirror gives
  // text ranges the control's real font/wrapping and scroll offsets, so hidden
  // textarea lines and horizontally scrolled input values are not false alarms.
  for (const control of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input,textarea,select")) {
    if (!shown(control) || control.matches('[type="hidden"],[type="password"],[type="checkbox"],[type="radio"],[type="file"],[type="range"],[type="color"]')) continue;
    const text = control.tagName === "SELECT"
      ? [...(control as HTMLSelectElement).selectedOptions].map((option) => option.text).join("\n")
      : control.value || (control as HTMLInputElement | HTMLTextAreaElement).placeholder || "";
    const displayedUnit = control.getAttribute("data-unit") === "USD" &&
      [control.previousElementSibling, control.nextElementSibling].some((unit) =>
        unit instanceof HTMLElement && /^(USD|\$)$/.test(unit.innerText.trim()) &&
        shown(unit) && visible(unit, unit.getBoundingClientRect())) ? "USD" : undefined;
    const controlLabel = [control.getAttribute("aria-label"), ...[...(control.labels ?? [])].map((label) => label.innerText)].filter(Boolean).join(" ");
    const quantityContext = /\bpage(?:\s+number)?\b/i.test(controlLabel) ? "page"
      : /\b(?:count|number of)\b/i.test(controlLabel) ? "count" : undefined;
    const candidates = detect(text, rawCents, displayedUnit ?? quantityContext);
    if (!candidates.length) continue;
    const rect = control.getBoundingClientRect();
    const style = getComputedStyle(control);
    const zoom = Number.parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
    const contentBox = {
      left: rect.left + Number.parseFloat(style.borderLeftWidth) * zoom,
      right: rect.right - Number.parseFloat(style.borderRightWidth) * zoom,
      top: rect.top + Number.parseFloat(style.borderTopWidth) * zoom,
      bottom: rect.bottom - Number.parseFloat(style.borderBottomWidth) * zoom,
    };
    const mirror = document.createElement("div");
    for (const property of ["font", "letter-spacing", "text-indent", "text-align", "line-height", "padding", "border-width", "box-sizing", "word-spacing", "tab-size"])
      mirror.style.setProperty(property, style.getPropertyValue(property));
    Object.assign(mirror.style, {
      position: "fixed", left: `${rect.left / zoom}px`, top: `${rect.top / zoom}px`, width: `${rect.width / zoom}px`,
      height: "auto", margin: "0", borderStyle: "solid", whiteSpace: control.tagName === "TEXTAREA" ? "pre-wrap" : "pre",
      overflowWrap: "break-word", pointerEvents: "none", opacity: "0",
      transform: `translate(${-control.scrollLeft}px, ${-control.scrollTop}px)`,
    });
    mirror.textContent = text;
    document.body.append(mirror);
    try {
      const node = mirror.firstChild!;
      for (const finding of candidates) {
        const range = document.createRange();
        range.setStart(node, finding.index);
        range.setEnd(node, finding.index + finding.text.length);
        if ([...range.getClientRects()].some((box) => visible(control, intersect(box, contentBox))))
          issues.push({ gate: "visible-noise", element: { tag: control.tagName.toLowerCase() }, detail: finding });
      }
    } finally { mirror.remove(); }
  }
  return { pass: issues.length === 0, issues };
}

// Both the shared-browser CLI and Playwright can evaluate this exact expression.
export function visibleNoiseScript(rawCents: readonly number[] = []): string {
  return `(${measureVisibleNoise.toString()})(${detectMachineNoise.toString()}, ${JSON.stringify(rawCents)})`;
}
